// fork: manages local loopback SSH listeners and managed Ed25519 keys so Cursor Remote-SSH can
// reach remote POSIX environments over T3 Extend's authenticated `/api/fork/remote-ssh` WebSocket
// without modifying `~/.ssh/config` or requiring system `sshd` on the remote host.
// oxlint-disable effecttsgo/node-builtin-import -- Uses node:crypto only for atomic temp suffixes.
import * as NodeCrypto from "node:crypto";
import * as NodeSocket from "@effect/platform-node/NodeSocket";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import * as NodeWS from "@effect/platform-node/NodeWS";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  buildCursorRemoteTunnelUrl,
  isValidRemoteCursorSshAlias,
  REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER,
  REMOTE_CURSOR_SSH_ROUTE,
  type RemoteCursorSshAccessRequest,
  type RemoteCursorSshOpenInput,
} from "@t3tools/shared/forkRemoteCursorSsh";
import type { NonEmptyReadonlyArray } from "effect/Array";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import type * as NetAddress from "effect/net/NetAddress";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import * as Socket from "effect/socket/Socket";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronShell from "../../electron/ElectronShell.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { REMOTE_CURSOR_SSH_ACCESS_REQUEST_CHANNEL } from "./channels.ts";
import { generateOpenSshEd25519KeyPair } from "./opensshEd25519Key.ts";

const SSH_DIR_NAME = "remote-cursor-ssh";
const PRIVATE_KEY_FILE = "id_ed25519";
const PUBLIC_KEY_FILE = "id_ed25519.pub";
const KNOWN_HOSTS_FILE = "known_hosts";
const PORTS_FILE = "ports.json";

const DIR_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const PUBLIC_FILE_MODE = 0o644;

const ACCESS_TIMEOUT = "15 seconds";
const CONNECT_TIMEOUT = "10 seconds";
const OWNER_LOOKUP_TIMEOUT = "5 seconds";
const MAX_CONNECTIONS_PER_ENV = 16;

const TCP_TABLES = ["/proc/net/tcp", "/proc/net/tcp6"];

const PortEntrySchema = Schema.Struct({
  port: Schema.Number,
  alias: Schema.String,
});

const PortsDocumentSchema = Schema.Struct({
  version: Schema.Literal(1),
  entries: Schema.Record(Schema.String, PortEntrySchema),
});

const PortsDocumentJson = Schema.fromJsonString(PortsDocumentSchema);
const decodePortsDocument = Schema.decodeUnknownOption(PortsDocumentJson);
const encodePortsDocument = Schema.encodeSync(PortsDocumentJson);

interface ConnectionEnd {
  readonly address: string;
  readonly port: number;
}

const procAddresses = (ip: string, port: number) => {
  const octets = ip
    .replace(/^::ffff:/i, "")
    .split(".")
    .map(Number);
  const v4 = octets
    .reverse()
    .map((octet) => octet.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  const hexPort = port.toString(16).padStart(4, "0").toUpperCase();
  return [`${v4}:${hexPort}`, `0000000000000000FFFF0000${v4}:${hexPort}`];
};

const linuxConnectionOwner = (
  tables: ReadonlyArray<string>,
  client: ConnectionEnd,
  listener: ConnectionEnd,
) => {
  const clientEnds = procAddresses(client.address, client.port);
  const listenerEnds = procAddresses(listener.address, listener.port);
  for (const line of tables.flatMap((table) => table.split("\n").slice(1))) {
    const [, local, remote, , , , , uid] = line.trim().split(/\s+/);
    if (
      local !== undefined &&
      remote !== undefined &&
      clientEnds.includes(local.toUpperCase()) &&
      listenerEnds.includes(remote.toUpperCase())
    ) {
      return Number(uid);
    }
  }
  return undefined;
};

const macConnectionOwner = (output: string, client: ConnectionEnd, listener: ConnectionEnd) => {
  const socket = `n${client.address}:${client.port}->${listener.address}:${listener.port}`;
  let owner: number | undefined;
  for (const line of output.split("\n").map((line) => line.trim())) {
    if (line.startsWith("p")) owner = undefined;
    else if (line.startsWith("u")) owner = Number(line.slice(1));
    else if (line === socket) return owner;
  }
  return undefined;
};

const isValidTunnelUrl = (raw: string): boolean => {
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === "ws:" || parsed.protocol === "wss:") &&
      parsed.pathname.endsWith(REMOTE_CURSOR_SSH_ROUTE)
    );
  } catch {
    return false;
  }
};

const pump =
  /* Runs for the life of one SSH connection; per-chunk spans add no diagnostic value. */
  Effect.fnUntraced(function* (
    pull: Effect.Effect<NonEmptyReadonlyArray<Uint8Array>, Socket.SocketError>,
    writeAll: (
      chunks: NonEmptyReadonlyArray<Uint8Array>,
    ) => Effect.Effect<void, Socket.SocketError>,
  ) {
    while (true) yield* writeAll(yield* pull);
  });

const dialRemoteSshWebSocket = Effect.fn("DesktopRemoteCursorSsh.dialRemoteSshWebSocket")(
  function* (tunnelUrl: string, publicKeyHeaderValue: string) {
    const tunnel = yield* Effect.acquireRelease(
      Effect.sync(() =>
        new NodeWS.WebSocket(tunnelUrl, {
          headers: { [REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER]: publicKeyHeaderValue },
        }).on("error", () => undefined),
      ),
      (ws) => Effect.sync(() => ws.close()),
    );
    const socket = yield* Socket.fromWebSocket(Effect.succeed(tunnel), {
      openTimeout: CONNECT_TIMEOUT,
    });
    const sendAll = (chunks: NonEmptyReadonlyArray<Uint8Array>) =>
      Effect.callback<void>((resume) => {
        const last = chunks.length - 1;
        chunks.forEach((chunk, index) =>
          tunnel.send(chunk, index === last ? () => resume(Effect.void) : undefined),
        );
      });
    return {
      pull: yield* Socket.readerBytes(socket),
      writer: { write: (chunk: Uint8Array) => sendAll([chunk]), writeAll: sendAll },
    };
  },
);

export class DesktopRemoteCursorSshError extends Schema.TaggedError<DesktopRemoteCursorSshError>()(
  "DesktopRemoteCursorSshError",
  {
    environmentId: Schema.String,
    stage: Schema.Literals(["invalid-input", "key-setup", "listen"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `Failed to prepare the remote Cursor SSH tunnel for "${this.environmentId}" (${this.stage}).`;
  }
}

export class DesktopRemoteCursorSsh extends Context.Service<
  DesktopRemoteCursorSsh,
  {
    readonly openInCursor: (
      input: RemoteCursorSshOpenInput,
    ) => Effect.Effect<boolean, DesktopRemoteCursorSshError>;
    readonly resolveAccess: (input: {
      readonly requestId: string;
      readonly url: string | null;
    }) => Effect.Effect<void>;
    readonly syncEnvironments: (environmentIds: ReadonlyArray<string>) => Effect.Effect<void>;
    /** Test-only / diagnostics: returns currently bound local port for an environment. */
    readonly boundPort: (environmentId: string) => Effect.Effect<number | null>;
  }
>()("@t3tools/desktop/fork/remoteCursorSsh/DesktopRemoteCursorSsh") {}

interface ActiveListener {
  readonly port: number;
  readonly alias: string;
  readonly scope: Scope.Closeable;
}

interface ManagedKeyMaterial {
  readonly privateKeyPath: string;
  readonly publicKeyPath: string;
  readonly knownHostsPath: string;
  readonly publicKeyHeaderValue: string;
}

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronWindow = yield* ElectronWindow.ElectronWindow;
  const electronShell = yield* ElectronShell.ElectronShell;
  const fileSystem = yield* FileSystem.FileSystem;
  const platform = yield* HostProcess.Platform;
  const userId = yield* HostProcess.UserId;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const listenerScope = yield* Effect.scope;

  const sshDir = environment.path.join(environment.stateDir, SSH_DIR_NAME);
  const privateKeyPath = environment.path.join(sshDir, PRIVATE_KEY_FILE);
  const publicKeyPath = environment.path.join(sshDir, PUBLIC_KEY_FILE);
  const knownHostsPath = environment.path.join(sshDir, KNOWN_HOSTS_FILE);
  const portsPath = environment.path.join(sshDir, PORTS_FILE);

  const keyLock = yield* Semaphore.make(1);
  const listenerLock = yield* Semaphore.make(1);
  const listeners = new Map<string, ActiveListener>();
  const persistedPorts = new Map<string, { readonly port: number; readonly alias: string }>();
  const pendingAccess = new Map<string, Deferred.Deferred<string | null>>();
  let cachedKeys: ManagedKeyMaterial | null = null;
  let requestCounter = 0;

  const writeFileAtomic = Effect.fn("DesktopRemoteCursorSsh.writeFileAtomic")(function* (
    targetPath: string,
    content: string,
    mode: number,
  ) {
    const suffix = NodeCrypto.randomBytes(8).toString("hex");
    const tmpPath = `${targetPath}.${process.pid}.${suffix}.tmp`;
    yield* fileSystem.writeFileString(tmpPath, content, { mode }).pipe(
      Effect.andThen(fileSystem.rename(tmpPath, targetPath)),
      Effect.onError(() => fileSystem.remove(tmpPath, { force: true }).pipe(Effect.ignore)),
    );
  });

  const savePorts = Effect.fn("DesktopRemoteCursorSsh.savePorts")(function* () {
    const entries: Record<string, { port: number; alias: string }> = {};
    for (const [envId, entry] of persistedPorts.entries()) {
      entries[envId] = { port: entry.port, alias: entry.alias };
    }
    yield* fileSystem
      .makeDirectory(sshDir, { recursive: true, mode: DIR_MODE })
      .pipe(
        Effect.andThen(
          writeFileAtomic(
            portsPath,
            encodePortsDocument({ version: 1, entries }),
            PRIVATE_FILE_MODE,
          ),
        ),
        Effect.ignore,
      );
  });

  const loadPersistedPorts = Effect.fn("DesktopRemoteCursorSsh.loadPersistedPorts")(function* () {
    const raw = yield* fileSystem.readFileString(portsPath).pipe(Effect.option);
    if (Option.isNone(raw)) return;
    const decoded = decodePortsDocument(raw.value);
    if (Option.isNone(decoded)) return;
    for (const [envId, entry] of Object.entries(decoded.value.entries)) {
      if (
        Number.isInteger(entry.port) &&
        entry.port >= 1024 &&
        entry.port <= 65_535 &&
        isValidRemoteCursorSshAlias(entry.alias)
      ) {
        persistedPorts.set(envId, { port: entry.port, alias: entry.alias });
      }
    }
  });

  const ensureKeys = Effect.fn("DesktopRemoteCursorSsh.ensureKeys")(function* (
    environmentId: string,
  ) {
    if (cachedKeys !== null) return cachedKeys;
    yield* fileSystem
      .makeDirectory(sshDir, { recursive: true, mode: DIR_MODE })
      .pipe(
        Effect.mapError(
          (cause) => new DesktopRemoteCursorSshError({ environmentId, stage: "key-setup", cause }),
        ),
      );
    const existingPrivate = yield* fileSystem.readFileString(privateKeyPath).pipe(Effect.option);
    const existingPublic = yield* fileSystem.readFileString(publicKeyPath).pipe(Effect.option);

    let publicKeyLine: string;
    if (
      Option.isSome(existingPrivate) &&
      existingPrivate.value.includes("BEGIN OPENSSH PRIVATE KEY") &&
      Option.isSome(existingPublic) &&
      existingPublic.value.trim().startsWith("ssh-ed25519 ")
    ) {
      publicKeyLine = existingPublic.value.trim();
      yield* fileSystem.chmod(privateKeyPath, PRIVATE_FILE_MODE).pipe(Effect.ignore);
    } else {
      const pair = generateOpenSshEd25519KeyPair();
      yield* writeFileAtomic(privateKeyPath, pair.privateKeyPem, PRIVATE_FILE_MODE).pipe(
        Effect.andThen(writeFileAtomic(publicKeyPath, pair.publicKeyLine, PUBLIC_FILE_MODE)),
        Effect.mapError(
          (cause) => new DesktopRemoteCursorSshError({ environmentId, stage: "key-setup", cause }),
        ),
      );
      publicKeyLine = pair.publicKeyLine.trim();
    }

    const knownHostsExists = yield* fileSystem
      .exists(knownHostsPath)
      .pipe(Effect.orElseSucceed(() => false));
    if (!knownHostsExists) {
      yield* writeFileAtomic(knownHostsPath, "", PRIVATE_FILE_MODE).pipe(Effect.ignore);
    }

    cachedKeys = {
      privateKeyPath,
      publicKeyPath,
      knownHostsPath,
      publicKeyHeaderValue: Buffer.from(publicKeyLine, "utf8").toString("base64url"),
    };
    return cachedKeys;
  }, keyLock.withPermits(1));

  const requestAccess = Effect.fn("DesktopRemoteCursorSsh.requestAccess")(function* (
    environmentId: string,
  ) {
    const window = yield* electronWindow.currentMainOrFirst;
    if (Option.isNone(window) || window.value.isDestroyed()) return null;
    const requestId = `remote-cursor-ssh-${requestCounter++}`;
    const answer = yield* Deferred.make<string | null>();
    pendingAccess.set(requestId, answer);
    window.value.webContents.send(REMOTE_CURSOR_SSH_ACCESS_REQUEST_CHANNEL, {
      requestId,
      environmentId,
    } satisfies RemoteCursorSshAccessRequest);
    return yield* Deferred.await(answer).pipe(
      Effect.timeoutOption(ACCESS_TIMEOUT),
      Effect.map(Option.getOrNull),
      Effect.ensuring(Effect.sync(() => pendingAccess.delete(requestId))),
    );
  });

  const commandOutput = (command: string, args: ReadonlyArray<string>) =>
    spawner.string(ChildProcess.make(command, args, { stdin: "ignore", stderr: "ignore" })).pipe(
      Effect.timeoutOption(OWNER_LOOKUP_TIMEOUT),
      Effect.map(Option.getOrElse(() => "")),
      Effect.orElseSucceed(() => ""),
    );

  const isOwnConnection = Effect.fn("DesktopRemoteCursorSsh.isOwnConnection")(function* () {
    if (platform !== "linux" && platform !== "darwin") return true;
    const connection = yield* Effect.serviceOption(NodeSocket.NetSocket);
    if (Option.isNone(connection)) return false;
    const { remoteAddress, remotePort, localAddress, localPort } = connection.value;
    if (!remoteAddress || !remotePort || !localAddress || !localPort) return false;
    const plain = (address: string) => address.replace(/^::ffff:/i, "");
    const client = { address: plain(remoteAddress), port: remotePort };
    const listener = { address: plain(localAddress), port: localPort };
    if (platform === "linux") {
      const tables = yield* Effect.forEach(TCP_TABLES, (tablePath) =>
        fileSystem.readFileString(tablePath).pipe(Effect.orElseSucceed(() => "")),
      );
      const owner = linuxConnectionOwner(tables, client, listener);
      return owner !== undefined && owner === userId;
    }
    const sockets = yield* commandOutput("/usr/sbin/lsof", [
      "-nP",
      `-iTCP@${client.address}:${client.port}`,
      "-F",
      "un",
    ]);
    const owner = macConnectionOwner(sockets, client, listener);
    return owner !== undefined && owner === userId;
  });

  const serveConnection = (environmentId: string) => {
    let active = 0;
    return Effect.fn("DesktopRemoteCursorSsh.serveConnection")(
      function* (socket: Socket.Socket) {
        const pull = yield* Socket.readerBytes(socket);
        const writer = yield* socket.writer;
        if (active >= MAX_CONNECTIONS_PER_ENV) return;
        active++;
        yield* Effect.addFinalizer(() => Effect.sync(() => active--));
        if (!(yield* isOwnConnection())) return;
        const keys = yield* ensureKeys(environmentId);
        const tunnelUrl = yield* requestAccess(environmentId);
        if (tunnelUrl === null || !isValidTunnelUrl(tunnelUrl)) return;
        const destination = yield* dialRemoteSshWebSocket(tunnelUrl, keys.publicKeyHeaderValue);
        return yield* Effect.raceFirst(
          pump(pull, destination.writer.writeAll),
          pump(destination.pull, writer.writeAll),
        );
      },
      Effect.scoped,
      (effect) => Effect.ignoreCause(effect),
    );
  };

  const ensureListener = Effect.fn("DesktopRemoteCursorSsh.ensureListener")(function* (
    environmentId: string,
    requestedAlias: string,
  ) {
    const existing = listeners.get(environmentId);
    if (existing !== undefined) return existing;

    const remembered = persistedPorts.get(environmentId);
    const alias = remembered?.alias ?? requestedAlias;
    const preferredPort = remembered?.port;

    const scope = yield* Scope.fork(listenerScope);
    const bind = (port: number) =>
      NodeSocketServer.make({ port, host: "127.0.0.1" }).pipe(Scope.provide(scope));

    const server = yield* (
      preferredPort !== undefined ? bind(preferredPort).pipe(Effect.catch(() => bind(0))) : bind(0)
    ).pipe(
      Effect.onError(() => Scope.close(scope, Exit.void)),
      Effect.mapError(
        (cause) => new DesktopRemoteCursorSshError({ environmentId, stage: "listen", cause }),
      ),
    );

    const boundPort = (server.address as NetAddress.InetAddress).port;
    yield* server.run(serveConnection(environmentId)).pipe(Effect.forkIn(scope));

    const active: ActiveListener = { port: boundPort, alias, scope };
    listeners.set(environmentId, active);
    if (remembered?.port !== boundPort || remembered?.alias !== alias) {
      persistedPorts.set(environmentId, { port: boundPort, alias });
      yield* savePorts();
    }
    return active;
  }, listenerLock.withPermits(1));

  // Pre-bind previously used environments at startup so Cursor Recent entries work immediately.
  yield* loadPersistedPorts();
  const initialEntries = [...persistedPorts.entries()];
  if (initialEntries.length > 0) {
    yield* Effect.forEach(
      initialEntries,
      ([envId, entry]) => ensureListener(envId, entry.alias).pipe(Effect.ignore),
      { concurrency: "unbounded" },
    );
  }

  const openInCursor: DesktopRemoteCursorSsh["Service"]["openInCursor"] = Effect.fn(
    "DesktopRemoteCursorSsh.openInCursor",
  )(function* (input) {
    const absolutePath = input.absolutePath;
    if (
      input.environmentId.trim().length === 0 ||
      absolutePath.trim().length === 0 ||
      !isValidRemoteCursorSshAlias(input.alias)
    ) {
      return yield* new DesktopRemoteCursorSshError({
        environmentId: input.environmentId,
        stage: "invalid-input",
      });
    }
    const keys = yield* ensureKeys(input.environmentId);
    const active = yield* ensureListener(input.environmentId, input.alias);
    const url = buildCursorRemoteTunnelUrl({
      alias: active.alias,
      localPort: active.port,
      username: input.username,
      identityFile: keys.privateKeyPath,
      knownHostsFile: keys.knownHostsPath,
      absolutePath,
      isFile: input.isFile,
    });
    return yield* electronShell.openExternal(url);
  });

  const resolveAccess: DesktopRemoteCursorSsh["Service"]["resolveAccess"] = ({
    requestId,
    url,
  }) => {
    const answer = pendingAccess.get(requestId);
    return answer ? Deferred.succeed(answer, url).pipe(Effect.asVoid) : Effect.void;
  };

  const syncEnvironments: DesktopRemoteCursorSsh["Service"]["syncEnvironments"] = Effect.fn(
    "DesktopRemoteCursorSsh.syncEnvironments",
  )(function* (environmentIds) {
    const activeSet = new Set(environmentIds);
    let dirty = false;
    for (const [envId, active] of listeners.entries()) {
      if (activeSet.has(envId)) continue;
      listeners.delete(envId);
      yield* Scope.close(active.scope, Exit.void);
    }
    for (const envId of persistedPorts.keys()) {
      if (activeSet.has(envId)) continue;
      persistedPorts.delete(envId);
      dirty = true;
    }
    if (dirty) yield* savePorts();
  }, listenerLock.withPermits(1));

  const boundPort: DesktopRemoteCursorSsh["Service"]["boundPort"] = (environmentId) =>
    Effect.sync(() => listeners.get(environmentId)?.port ?? null);

  return DesktopRemoteCursorSsh.of({
    openInCursor,
    resolveAccess,
    syncEnvironments,
    boundPort,
  });
});

export const layer = Layer.effect(DesktopRemoteCursorSsh, make);
