// oxlint-disable effecttsgo/node-builtin-import -- Tests exercise real local sockets, WebSockets, temp dirs, and ssh-keygen.
import * as NodeChildProcessSpawner from "@effect/platform-node/NodeChildProcessSpawner";
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodePathLayer from "@effect/platform-node/NodePath";
import * as NodeWS from "@effect/platform-node/NodeWS";
import { expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER,
  REMOTE_CURSOR_SSH_ROUTE,
  type RemoteCursorSshAccessRequest,
} from "@t3tools/shared/forkRemoteCursorSsh";
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronShell from "../../electron/ElectronShell.ts";
import * as ElectronWindow from "../../electron/ElectronWindow.ts";
import { REMOTE_CURSOR_SSH_ACCESS_REQUEST_CHANNEL } from "./channels.ts";
import * as DesktopRemoteCursorSsh from "./DesktopRemoteCursorSsh.ts";
import { generateOpenSshEd25519KeyPair } from "./opensshEd25519Key.ts";

const makeTempDir = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3x-desk-ssh-"))),
  (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
);

const startFakeRemoteWs = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{
        wss: NodeWS.WebSocketServer;
        port: number;
        headersSeen: Array<string | undefined>;
        closedPromise: Promise<void>;
      }>((resolve) => {
        const headersSeen: Array<string | undefined> = [];
        let markClosed!: () => void;
        const closedPromise = new Promise<void>((r) => (markClosed = r));
        const wss = new NodeWS.WebSocketServer({ host: "127.0.0.1", port: 0 });
        wss.on("connection", (ws, req) => {
          headersSeen.push(req.headers[REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER] as string | undefined);
          ws.on("message", (data) => {
            const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
            ws.send(Buffer.concat([Buffer.from("WS_ECHO:"), buf]));
          });
          ws.once("close", () => markClosed());
        });
        wss.once("listening", () => {
          resolve({
            wss,
            port: (wss.address() as NodeNet.AddressInfo).port,
            headersSeen,
            closedPromise,
          });
        });
      }),
  ),
  ({ wss }) => Effect.promise(() => new Promise<void>((resolve) => wss.close(() => resolve()))),
);

const buildService = (input: {
  readonly stateDir: string;
  readonly onOpenExternal: (url: string) => void;
  readonly accessQueue?: Queue.Queue<RemoteCursorSshAccessRequest>;
}) => {
  const fakeWindow = {
    isDestroyed: () => false,
    webContents: {
      send: (channel: string, payload: unknown) => {
        if (channel === REMOTE_CURSOR_SSH_ACCESS_REQUEST_CHANNEL && input.accessQueue) {
          Queue.offerUnsafe(input.accessQueue, payload as RemoteCursorSshAccessRequest);
        }
      },
    },
  } as unknown as Electron.BrowserWindow;

  const envLayer = Layer.effect(
    DesktopEnvironment.DesktopEnvironment,
    Effect.map(
      Path.Path,
      (effectPath) =>
        ({
          stateDir: input.stateDir,
          path: effectPath,
        }) as unknown as DesktopEnvironment.DesktopEnvironment["Service"],
    ),
  ).pipe(Layer.provide(NodePathLayer.layer));

  const windowLayer = Layer.succeed(ElectronWindow.ElectronWindow, {
    currentMainOrFirst: Effect.succeedSome(fakeWindow),
  } as unknown as ElectronWindow.ElectronWindow["Service"]);

  const shellLayer = Layer.succeed(ElectronShell.ElectronShell, {
    openExternal: (rawUrl: unknown) =>
      Effect.sync(() => {
        input.onOpenExternal(String(rawUrl));
        return true;
      }),
  } as unknown as ElectronShell.ElectronShell["Service"]);

  const hostLayer = Layer.mergeAll(
    // Bypass external lsof lookup in isolated unit tests; owner lookup is deterministic.
    Layer.succeed(HostProcess.Platform, "win32"),
    Layer.succeed(HostProcess.UserId, 501),
  );

  return DesktopRemoteCursorSsh.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        envLayer,
        windowLayer,
        shellLayer,
        hostLayer,
        NodeFileSystem.layer,
        NodeChildProcessSpawner.layer.pipe(
          Layer.provide(Layer.mergeAll(NodeFileSystem.layer, NodePathLayer.layer)),
        ),
      ),
    ),
  );
};

it.effect("generates valid OpenSSH Ed25519 key pairs readable by ssh-keygen", () =>
  Effect.gen(function* () {
    const dir = yield* makeTempDir;
    const pair = generateOpenSshEd25519KeyPair();
    const privPath = NodePath.join(dir, "id_ed25519");
    NodeFS.writeFileSync(privPath, pair.privateKeyPem, { mode: 0o600 });
    const derived = NodeChildProcess.execFileSync("ssh-keygen", ["-y", "-f", privPath], {
      encoding: "utf8",
    }).trim();
    expect(derived).toBe(pair.publicKeyLine.trim());
  }),
);

it.live(
  "opens Cursor with managed keys, reuses and pre-binds persisted ports, proxies over WS, and prunes removed environments",
  () =>
    Effect.gen(function* () {
      const stateDir = yield* makeTempDir;
      const fakeRemote = yield* startFakeRemoteWs;
      const openedUrls: string[] = [];
      const accessQueue = yield* Queue.unbounded<RemoteCursorSshAccessRequest>();

      const scope1 = yield* Scope.make();
      const ctx1 = yield* Layer.buildWithScope(
        buildService({
          stateDir,
          onOpenExternal: (url) => openedUrls.push(url),
          accessQueue,
        }),
        scope1,
      );
      const service1 = Context.get(ctx1, DesktopRemoteCursorSsh.DesktopRemoteCursorSsh);

      const responder = yield* Effect.gen(function* () {
        const req = yield* Queue.take(accessQueue);
        yield* service1.resolveAccess({
          requestId: req.requestId,
          url: `ws://127.0.0.1:${fakeRemote.port}${REMOTE_CURSOR_SSH_ROUTE}?wsTicket=t1`,
        });
      }).pipe(Effect.forkScoped);

      const opened1 = yield* service1.openInCursor({
        environmentId: "env-remote-1",
        alias: "t3x-devbox-12345678",
        username: "alice",
        absolutePath: "/home/alice/repo/app.ts",
        isFile: true,
      });
      expect(opened1).toBe(true);
      expect(openedUrls).toHaveLength(1);
      expect(openedUrls[0]!.startsWith("cursor://vscode-remote/ssh-remote+")).toBe(true);
      expect(openedUrls[0]!.endsWith("/home/alice/repo/app.ts:1:1")).toBe(true);

      const port1 = yield* service1.boundPort("env-remote-1");
      expect(port1).toBeTypeOf("number");

      const opened2 = yield* service1.openInCursor({
        environmentId: "env-remote-1",
        alias: "t3x-renamed-99999999",
        username: "alice",
        absolutePath: "/home/alice/repo/other.ts",
        isFile: true,
      });
      expect(opened2).toBe(true);
      expect(yield* service1.boundPort("env-remote-1")).toBe(port1);

      const reply = yield* Effect.promise(
        () =>
          new Promise<string>((resolve, reject) => {
            const client = NodeNet.connect({ host: "127.0.0.1", port: port1! });
            let out = "";
            client.once("connect", () => client.write("hello-ssh"));
            client.on("data", (chunk) => {
              out += chunk.toString("utf8");
              if (out.includes("WS_ECHO:hello-ssh")) {
                client.destroy();
                resolve(out);
              }
            });
            client.once("error", reject);
          }),
      );
      expect(reply).toBe("WS_ECHO:hello-ssh");
      yield* Fiber.await(responder);
      yield* Effect.promise(() => fakeRemote.closedPromise);
      expect(fakeRemote.headersSeen).toHaveLength(1);
      const decodedPub = Buffer.from(fakeRemote.headersSeen[0]!, "base64url").toString("utf8");
      expect(decodedPub.startsWith("ssh-ed25519 ")).toBe(true);

      yield* Scope.close(scope1, Exit.void);

      const scope2 = yield* Scope.make();
      const ctx2 = yield* Layer.buildWithScope(
        buildService({
          stateDir,
          onOpenExternal: () => {},
        }),
        scope2,
      );
      const service2 = Context.get(ctx2, DesktopRemoteCursorSsh.DesktopRemoteCursorSsh);
      expect(yield* service2.boundPort("env-remote-1")).toBe(port1);

      yield* service2.syncEnvironments([]);
      expect(yield* service2.boundPort("env-remote-1")).toBeNull();
      const persistedAfter = JSON.parse(
        NodeFS.readFileSync(NodePath.join(stateDir, "remote-cursor-ssh", "ports.json"), "utf8"),
      );
      expect(persistedAfter.entries).toEqual({});

      yield* Scope.close(scope2, Exit.void);
    }),
);
