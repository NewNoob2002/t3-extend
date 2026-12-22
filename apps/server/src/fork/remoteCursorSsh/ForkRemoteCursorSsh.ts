// fork: serves `/api/fork/remote-ssh` on POSIX hosts so T3 Extend desktop can open Cursor
// Remote-SSH sessions over T3's existing authenticated WebSocket connection without system sshd.
import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import { allowsPreviewTunnel, AuthTerminalOperateScope } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  REMOTE_CURSOR_SSH_DISABLED_HEADER,
  REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER,
  REMOTE_CURSOR_SSH_ROUTE,
  REMOTE_CURSOR_SSH_UNSUPPORTED_HEADER,
} from "@t3tools/shared/forkRemoteCursorSsh";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import type * as Socket from "effect/socket/Socket";
import type { ParsedKey } from "ssh2";

import { authenticateMediaRequest } from "../../auth/http.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import * as ServerConfig from "../../config.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { writeFileAtomic } from "../deviceKeys/atomicWrite.ts";
import {
  generateEd25519HostKeyPem,
  parseAuthorizedPublicKeyHeader,
  runInjectedSshSession,
} from "./sshSessionBridge.ts";

const HOST_KEY_FILE_NAME = "fork-remote-ssh-host-ed25519";
const HOST_KEY_FILE_MODE = 0o600;
const SECRETS_DIR_MODE = 0o700;
const MAX_ACTIVE_SESSIONS = 32;

export class RemoteCursorSshDisabledError extends Schema.TaggedError<RemoteCursorSshDisabledError>()(
  "RemoteCursorSshDisabledError",
  {},
) {
  override get message(): string {
    return "Remote Cursor SSH tunnel is turned off on this T3 Extend server.";
  }
}

export class RemoteCursorSshUnsupportedPlatformError extends Schema.TaggedError<RemoteCursorSshUnsupportedPlatformError>()(
  "RemoteCursorSshUnsupportedPlatformError",
  { platform: Schema.String },
) {
  override get message(): string {
    return `Remote Cursor SSH tunnel is not supported on ${this.platform} hosts yet.`;
  }
}

export class RemoteCursorSshInvalidKeyError extends Schema.TaggedError<RemoteCursorSshInvalidKeyError>()(
  "RemoteCursorSshInvalidKeyError",
  {},
) {
  override get message(): string {
    return "A valid SSH public key header is required to open a remote Cursor SSH tunnel.";
  }
}

export class RemoteCursorSshCapacityError extends Schema.TaggedError<RemoteCursorSshCapacityError>()(
  "RemoteCursorSshCapacityError",
  { limit: Schema.Number },
) {
  override get message(): string {
    return `Too many active remote Cursor SSH sessions (limit ${this.limit}).`;
  }
}

export class RemoteCursorSshHostKeyError extends Schema.TaggedError<RemoteCursorSshHostKeyError>()(
  "RemoteCursorSshHostKeyError",
  { path: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Failed to prepare the remote Cursor SSH host key at ${this.path}.`;
  }
}

export interface PreparedRemoteCursorSshSession {
  readonly hostKeyPem: string;
  readonly allowedPublicKey: ParsedKey;
  readonly watchTurnedOff: Effect.Effect<void>;
}

export class ForkRemoteCursorSsh extends Context.Service<
  ForkRemoteCursorSsh,
  {
    readonly prepare: (input: {
      readonly publicKeyHeader: string | undefined;
    }) => Effect.Effect<
      PreparedRemoteCursorSshSession,
      | RemoteCursorSshDisabledError
      | RemoteCursorSshUnsupportedPlatformError
      | RemoteCursorSshInvalidKeyError
      | RemoteCursorSshCapacityError
      | RemoteCursorSshHostKeyError,
      Scope.Scope
    >;
    readonly runSession: (input: {
      readonly prepared: PreparedRemoteCursorSshSession;
      readonly socket: Socket.Socket;
      readonly underlyingConnection: ReturnType<
        typeof NodeHttpServerRequest.toIncomingMessage
      >["socket"];
      readonly servedPort: number | undefined;
      readonly sessionInvalidated: Effect.Effect<void>;
    }) => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/fork/remoteCursorSsh/ForkRemoteCursorSsh") {}

const make = Effect.gen(function* () {
  const serverSettings = yield* ServerSettingsService;
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const managedPolicy = serverSettings.managedPolicy;
  const hostKeyLock = yield* Semaphore.make(1);
  let cachedHostKeyPem: string | null = null;
  let activeSessions = 0;

  const allowedBy = (settings: { readonly enablePreviewTunnel: boolean }) =>
    allowsPreviewTunnel({ settings, managedPolicy });

  // Unreadable settings fail closed: this endpoint gives interactive shell + loopback forwarding.
  const enabled = serverSettings.getSettings.pipe(
    Effect.map(allowedBy),
    Effect.orElseSucceed(() => false),
  );

  const watchTurnedOff = serverSettings.subscribeChanges.pipe(
    Effect.map((changes) =>
      changes.pipe(
        Stream.filter((settings) => !allowedBy(settings)),
        Stream.runHead,
        Effect.flatMap((change) => (Option.isSome(change) ? Effect.void : Effect.never)),
      ),
    ),
  );

  const ensureHostKey = Effect.fn("ForkRemoteCursorSsh.ensureHostKey")(function* () {
    if (cachedHostKeyPem !== null) return cachedHostKeyPem;
    const keyPath = path.join(config.secretsDir, HOST_KEY_FILE_NAME);
    const existing = yield* fileSystem.readFileString(keyPath).pipe(Effect.option);
    if (Option.isSome(existing) && existing.value.includes("BEGIN OPENSSH PRIVATE KEY")) {
      cachedHostKeyPem = existing.value;
      return cachedHostKeyPem;
    }
    const generated = generateEd25519HostKeyPem();
    yield* fileSystem
      .makeDirectory(config.secretsDir, { recursive: true, mode: SECRETS_DIR_MODE })
      .pipe(
        Effect.andThen(
          writeFileAtomic(keyPath, generated, HOST_KEY_FILE_MODE).pipe(
            Effect.provideService(FileSystem.FileSystem, fileSystem),
          ),
        ),
        Effect.mapError((cause) => new RemoteCursorSshHostKeyError({ path: keyPath, cause })),
      );
    cachedHostKeyPem = generated;
    return generated;
  }, hostKeyLock.withPermits(1));

  const prepare: ForkRemoteCursorSsh["Service"]["prepare"] = Effect.fn(
    "ForkRemoteCursorSsh.prepare",
  )(function* ({ publicKeyHeader }) {
    if (platform === "win32") {
      return yield* new RemoteCursorSshUnsupportedPlatformError({ platform });
    }
    const turnedOff = yield* watchTurnedOff;
    if (!(yield* enabled)) {
      return yield* new RemoteCursorSshDisabledError();
    }
    const allowedPublicKey = parseAuthorizedPublicKeyHeader(publicKeyHeader);
    if (allowedPublicKey === null) {
      return yield* new RemoteCursorSshInvalidKeyError();
    }
    if (activeSessions >= MAX_ACTIVE_SESSIONS) {
      return yield* new RemoteCursorSshCapacityError({ limit: MAX_ACTIVE_SESSIONS });
    }
    const hostKeyPem = yield* ensureHostKey();
    activeSessions++;
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        activeSessions = Math.max(0, activeSessions - 1);
      }),
    );
    return {
      hostKeyPem,
      allowedPublicKey,
      watchTurnedOff: turnedOff,
    };
  });

  const runSession: ForkRemoteCursorSsh["Service"]["runSession"] = Effect.fn(
    "ForkRemoteCursorSsh.runSession",
  )(function* ({ prepared, socket, underlyingConnection, servedPort, sessionInvalidated }) {
    yield* Effect.raceFirst(
      runInjectedSshSession({
        socket,
        underlyingConnection,
        hostKeyPem: prepared.hostKeyPem,
        allowedPublicKey: prepared.allowedPublicKey,
        servedPort,
        remoteAddress: underlyingConnection.remoteAddress ?? "127.0.0.1",
        remoteFamily: underlyingConnection.remoteFamily ?? "IPv4",
        remotePort: underlyingConnection.remotePort ?? 0,
      }),
      Effect.raceFirst(sessionInvalidated, prepared.watchTurnedOff),
    ).pipe(Effect.ignoreCause);
  });

  return ForkRemoteCursorSsh.of({ prepare, runSession });
});

export const layer = Layer.effect(ForkRemoteCursorSsh, make);

const DISABLED_HEADERS = { [REMOTE_CURSOR_SSH_DISABLED_HEADER]: "1" };
const UNSUPPORTED_HEADERS = { [REMOTE_CURSOR_SSH_UNSUPPORTED_HEADER]: "1" };

const handler = Effect.gen(function* () {
  const request = yield* HttpServerRequest.HttpServerRequest;
  if (request.headers.upgrade?.toLowerCase() !== "websocket") {
    return HttpServerResponse.text("Bad Request", { status: 400 });
  }
  const session = yield* authenticateMediaRequest(AuthTerminalOperateScope);
  const sessions = yield* SessionStore.SessionStore;
  const service = yield* ForkRemoteCursorSsh;
  const underlyingConnection = NodeHttpServerRequest.toIncomingMessage(request).socket;
  const servedPort = underlyingConnection.localPort;
  const publicKeyHeader = request.headers[REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER];

  return yield* Effect.gen(function* () {
    const prepared = yield* service.prepare({ publicKeyHeader });
    const socket = yield* request.upgrade;
    yield* service.runSession({
      prepared,
      socket,
      underlyingConnection,
      servedPort,
      sessionInvalidated: sessions
        .awaitInvalidation(session.sessionId, session.proofKeyThumbprint)
        .pipe(Effect.ignoreCause),
    });
    return HttpServerResponse.empty();
  }).pipe(
    Effect.scoped,
    Effect.catchTags({
      RemoteCursorSshDisabledError: (error) =>
        Effect.succeed(
          HttpServerResponse.text(error.message, { status: 403, headers: DISABLED_HEADERS }),
        ),
      RemoteCursorSshUnsupportedPlatformError: (error) =>
        Effect.succeed(
          HttpServerResponse.text(error.message, { status: 501, headers: UNSUPPORTED_HEADERS }),
        ),
      RemoteCursorSshInvalidKeyError: (error) =>
        Effect.succeed(HttpServerResponse.text(error.message, { status: 400 })),
      RemoteCursorSshCapacityError: (error) =>
        Effect.succeed(HttpServerResponse.text(error.message, { status: 503 })),
      RemoteCursorSshHostKeyError: (error) =>
        Effect.succeed(HttpServerResponse.text(error.message, { status: 500 })),
    }),
  );
});

export const routeLayer = HttpRouter.add("GET", REMOTE_CURSOR_SSH_ROUTE, handler);
