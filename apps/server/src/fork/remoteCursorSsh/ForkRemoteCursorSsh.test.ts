// oxlint-disable effecttsgo/node-builtin-import -- Tests exercise real Node sockets, ssh2 client, and temp dirs.
import * as NodeFileSystem from "@effect/platform-node/NodeFileSystem";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodePathLayer from "@effect/platform-node/NodePath";
import * as NodeWS from "@effect/platform-node/NodeWS";
import { expect, it } from "@effect/vitest";
import {
  AuthOrchestrationReadScope,
  AuthSessionId,
  AuthTerminalOperateScope,
  DEFAULT_SERVER_SETTINGS,
  type ManagedPolicySummary,
  type ServerSettings,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import {
  REMOTE_CURSOR_SSH_DISABLED_HEADER,
  REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER,
  REMOTE_CURSOR_SSH_ROUTE,
  REMOTE_CURSOR_SSH_UNSUPPORTED_HEADER,
} from "@t3tools/shared/forkRemoteCursorSsh";
import * as NodeFS from "node:fs";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeStream from "node:stream";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { HttpRouter, HttpServer } from "effect/http";
import ssh2 from "ssh2";

import * as EnvironmentAuth from "../../auth/EnvironmentAuth.ts";
import * as SessionStore from "../../auth/SessionStore.ts";
import * as ServerConfig from "../../config.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import * as ForkRemoteCursorSsh from "./ForkRemoteCursorSsh.ts";

const { Client: SshClient, utils: sshUtils } = ssh2;

class TestSshConnectError extends Schema.TaggedError<TestSshConnectError>()("TestSshConnectError", {
  cause: Schema.Defect(),
}) {}

const makeClientKeys = () => {
  const pair = sshUtils.generateKeyPairSync("ed25519");
  return {
    privateKey: pair.private,
    publicKey: pair.public,
    headerValue: Buffer.from(pair.public, "utf8").toString("base64url"),
  };
};

const makeSettings = Effect.fn(function* (
  enablePreviewTunnel = true,
  managedPolicy?: ManagedPolicySummary,
) {
  const current = yield* Ref.make<ServerSettings>({
    ...DEFAULT_SERVER_SETTINGS,
    enablePreviewTunnel,
  });
  const changes = yield* PubSub.unbounded<ServerSettings>();
  const set = (patch: Partial<ServerSettings>) =>
    Ref.updateAndGet(current, (settings) => ({ ...settings, ...patch })).pipe(
      Effect.flatMap((settings) => PubSub.publish(changes, settings)),
    );
  const service = {
    managedPolicy,
    getSettings: Ref.get(current),
    streamChanges: Stream.fromPubSub(changes),
    subscribeChanges: PubSub.subscribe(changes).pipe(Effect.map(Stream.fromSubscription)),
  } as unknown as ServerSettingsService["Service"];
  return {
    set,
    layer: Layer.succeed(ServerSettingsService, service),
  };
});

const makeTempDir = Effect.acquireRelease(
  Effect.sync(() => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3x-remote-ssh-"))),
  (dir) => Effect.sync(() => NodeFS.rmSync(dir, { recursive: true, force: true })),
);

const serveRoute = (options?: {
  readonly sessionInvalidated?: Effect.Effect<void>;
  readonly settingsLayer?: Layer.Layer<ServerSettingsService>;
  readonly platform?: NodeJS.Platform;
}) =>
  Effect.gen(function* () {
    const tempDir = yield* makeTempDir;
    const settingsLayer = options?.settingsLayer ?? (yield* makeSettings()).layer;
    const nodeBaseLayer = Layer.mergeAll(NodeFileSystem.layer, NodePathLayer.layer);
    const serverConfigLayer = ServerConfig.ServerConfig.layerTest(tempDir, tempDir).pipe(
      Layer.provide(nodeBaseLayer),
    );
    const hostProcessLayer = Layer.succeed(HostProcess.Platform, options?.platform ?? "darwin");
    const sessionStoreStub = {
      cookieName: "t3_session",
      legacyCookieName: undefined,
      awaitInvalidation: () => options?.sessionInvalidated ?? Effect.never,
    } as unknown as SessionStore.SessionStore["Service"];
    const authStub = {
      authenticateWebSocketUpgrade: (request: { readonly url: string }) =>
        Effect.succeed({
          sessionId: AuthSessionId.make("ssh-tunnel-test"),
          subject: "ssh-tunnel-test",
          method: "bearer-access-token" as const,
          scopes: request.url.includes("wsTicket=reader")
            ? [AuthOrchestrationReadScope]
            : [AuthOrchestrationReadScope, AuthTerminalOperateScope],
        }),
    } as unknown as EnvironmentAuth.EnvironmentAuth["Service"];

    const services = yield* Layer.build(
      HttpRouter.serve(ForkRemoteCursorSsh.routeLayer, { disableListenLog: true }).pipe(
        Layer.provideMerge(NodeHttpServer.layerTest),
        Layer.provide(
          ForkRemoteCursorSsh.layer.pipe(
            Layer.provide(
              Layer.mergeAll(settingsLayer, serverConfigLayer, hostProcessLayer, nodeBaseLayer),
            ),
          ),
        ),
        Layer.provide(Layer.succeed(SessionStore.SessionStore, sessionStoreStub)),
        Layer.provide(Layer.succeed(EnvironmentAuth.EnvironmentAuth, authStub)),
      ),
    );
    const origin = new URL(
      HttpServer.formatAddress(Context.get(services, HttpServer.HttpServer).address),
    );
    return { origin: `ws://${origin.host}`, port: Number(origin.port) };
  });

const openWs = (url: string, headers?: Record<string, string>) =>
  Effect.acquireRelease(
    Effect.sync(() => new NodeWS.WebSocket(url, headers ? { headers } : undefined)),
    (socket) => Effect.sync(() => socket.terminate()),
  );

const expectRefusal = (client: NodeWS.WebSocket) =>
  Effect.promise(
    () =>
      new Promise<{ status: number | undefined; headers: Record<string, unknown> }>(
        (resolve, reject) => {
          client.on("unexpected-response", (_request, response) =>
            resolve({
              status: response.statusCode,
              headers: response.headers,
            }),
          );
          client.on("open", () => reject(new Error("expected websocket refusal, got open")));
          client.on("error", reject);
        },
      ),
  );

const wrapWsAsDuplex = (ws: NodeWS.WebSocket): NodeStream.Duplex => {
  const duplex = new NodeStream.Duplex({
    read() {},
    write(chunk, _enc, cb) {
      if (ws.readyState !== NodeWS.WebSocket.OPEN) {
        cb(new Error("WebSocket closed"));
        return;
      }
      ws.send(chunk, (err) => cb(err ?? null));
    },
    final(cb) {
      if (ws.readyState === NodeWS.WebSocket.OPEN) ws.close();
      cb();
    },
  });
  ws.on("message", (data) => {
    const buf = Buffer.isBuffer(data)
      ? data
      : Array.isArray(data)
        ? Buffer.concat(data)
        : Buffer.from(data);
    duplex.push(buf);
  });
  ws.once("close", () => {
    duplex.push(null);
    duplex.destroy();
  });
  ws.once("error", (err) => duplex.destroy(err));
  return duplex;
};

const connectSshOverWs = (input: {
  readonly url: string;
  readonly headerValue: string;
  readonly privateKey: string;
}) =>
  Effect.acquireRelease(
    Effect.tryPromise({
      try: () =>
        new Promise<{ client: ssh2.Client; ws: NodeWS.WebSocket }>((resolve, reject) => {
          const ws = new NodeWS.WebSocket(input.url, {
            headers: { [REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER]: input.headerValue },
          });
          let settled = false;
          const fail = (err: unknown) => {
            if (settled) return;
            settled = true;
            ws.terminate();
            reject(err);
          };
          ws.once("error", fail);
          ws.once("unexpected-response", (_req, res) => fail(`WS refused with ${res.statusCode}`));
          ws.once("open", () => {
            const wsStream = wrapWsAsDuplex(ws);
            const client = new SshClient();
            client.on("error", fail);
            client.once("ready", () => {
              if (settled) return;
              settled = true;
              resolve({ client, ws });
            });
            client.connect({
              sock: wsStream,
              username: NodeOS.userInfo().username,
              privateKey: input.privateKey,
            });
          });
        }),
      catch: (cause) => new TestSshConnectError({ cause }),
    }),
    ({ client, ws }) =>
      Effect.sync(() => {
        client.end();
        ws.terminate();
      }),
  );

it.effect("refuses connections when preview tunnel is disabled or denied by policy", () =>
  Effect.gen(function* () {
    const keys = makeClientKeys();
    const disabled = yield* makeSettings(false);
    const server1 = yield* serveRoute({ settingsLayer: disabled.layer });
    const ws1 = yield* openWs(`${server1.origin}${REMOTE_CURSOR_SSH_ROUTE}`, {
      [REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER]: keys.headerValue,
    });
    const res1 = yield* expectRefusal(ws1);
    expect(res1.status).toBe(403);
    expect(res1.headers[REMOTE_CURSOR_SSH_DISABLED_HEADER]).toBe("1");

    const policyDenied = yield* makeSettings(true, {
      organization: "Example Corp",
      lockedSettings: [],
      limits: { previewTunnel: false },
    });
    const server2 = yield* serveRoute({ settingsLayer: policyDenied.layer });
    const ws2 = yield* openWs(`${server2.origin}${REMOTE_CURSOR_SSH_ROUTE}`, {
      [REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER]: keys.headerValue,
    });
    const res2 = yield* expectRefusal(ws2);
    expect(res2.status).toBe(403);
    expect(res2.headers[REMOTE_CURSOR_SSH_DISABLED_HEADER]).toBe("1");
  }),
);

it.effect("returns 501 on Windows hosts and 400 on missing or invalid public key", () =>
  Effect.gen(function* () {
    const keys = makeClientKeys();
    const winServer = yield* serveRoute({ platform: "win32" });
    const wsWin = yield* openWs(`${winServer.origin}${REMOTE_CURSOR_SSH_ROUTE}`, {
      [REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER]: keys.headerValue,
    });
    const resWin = yield* expectRefusal(wsWin);
    expect(resWin.status).toBe(501);
    expect(resWin.headers[REMOTE_CURSOR_SSH_UNSUPPORTED_HEADER]).toBe("1");

    const server = yield* serveRoute();
    const wsMissing = yield* openWs(`${server.origin}${REMOTE_CURSOR_SSH_ROUTE}`);
    expect((yield* expectRefusal(wsMissing)).status).toBe(400);

    const wsBad = yield* openWs(`${server.origin}${REMOTE_CURSOR_SSH_ROUTE}`, {
      [REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER]: Buffer.from("not-a-key").toString("base64url"),
    });
    expect((yield* expectRefusal(wsBad)).status).toBe(400);
  }),
);

it.effect("requires terminal:operate scope and rejects mismatched SSH private keys", () =>
  Effect.gen(function* () {
    const keys = makeClientKeys();
    const otherKeys = makeClientKeys();
    const server = yield* serveRoute();

    const readerWs = yield* openWs(`${server.origin}${REMOTE_CURSOR_SSH_ROUTE}?wsTicket=reader`, {
      [REMOTE_CURSOR_SSH_PUBLIC_KEY_HEADER]: keys.headerValue,
    });
    expect((yield* expectRefusal(readerWs)).status).toBe(403);

    const wrongKeyResult = yield* connectSshOverWs({
      url: `${server.origin}${REMOTE_CURSOR_SSH_ROUTE}`,
      headerValue: keys.headerValue,
      privateKey: otherKeys.privateKey,
    }).pipe(Effect.result);
    expect(wrongKeyResult._tag).toBe("Failure");
  }),
);

it.effect(
  "executes POSIX commands, forwards loopback TCP and Unix sockets, and refuses non-loopback or server port",
  () =>
    Effect.gen(function* () {
      const keys = makeClientKeys();
      const server = yield* serveRoute();
      const { client } = yield* connectSshOverWs({
        url: `${server.origin}${REMOTE_CURSOR_SSH_ROUTE}`,
        headerValue: keys.headerValue,
        privateKey: keys.privateKey,
      });

      const execResult = yield* Effect.promise(
        () =>
          new Promise<{ stdout: string; stderr: string; code: number | null }>(
            (resolve, reject) => {
              client.exec("echo HELLO_OUT; echo HELLO_ERR >&2; exit 7", (err, stream) => {
                if (err) return reject(err);
                let stdout = "";
                let stderr = "";
                stream.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
                stream.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
                stream.on("close", (code: number | null) => resolve({ stdout, stderr, code }));
              });
            },
          ),
      );
      expect(execResult.stdout.trim()).toBe("HELLO_OUT");
      expect(execResult.stderr.trim()).toBe("HELLO_ERR");
      expect(execResult.code).toBe(7);

      const tcpEcho = yield* Effect.acquireRelease(
        Effect.promise(
          () =>
            new Promise<NodeNet.Server>((resolve) => {
              const s = NodeNet.createServer((sock) => {
                sock.on("data", (d) => {
                  sock.write(Buffer.concat([Buffer.from("ECHO:"), d]));
                  sock.end();
                });
              });
              s.listen(0, "127.0.0.1", () => resolve(s));
            }),
        ),
        (s) => Effect.promise(() => new Promise<void>((r) => s.close(() => r()))),
      );
      const echoPort = (tcpEcho.address() as NodeNet.AddressInfo).port;
      const tcpReply = yield* Effect.promise(
        () =>
          new Promise<string>((resolve, reject) => {
            client.forwardOut("127.0.0.1", 0, "127.0.0.1", echoPort, (err, stream) => {
              if (err) return reject(err);
              let out = "";
              stream.on("data", (d: Buffer) => (out += d.toString("utf8")));
              stream.on("end", () => resolve(out));
              stream.end("ping");
            });
          }),
      );
      expect(tcpReply).toBe("ECHO:ping");

      const nonLoopbackErr = yield* Effect.promise(
        () =>
          new Promise<Error | null>((resolve) => {
            client.forwardOut("127.0.0.1", 0, "10.0.0.1", 80, (err) => resolve(err ?? null));
          }),
      );
      expect(nonLoopbackErr).not.toBeNull();

      const selfPortErr = yield* Effect.promise(
        () =>
          new Promise<Error | null>((resolve) => {
            client.forwardOut("127.0.0.1", 0, "127.0.0.1", server.port, (err) =>
              resolve(err ?? null),
            );
          }),
      );
      expect(selfPortErr).not.toBeNull();

      const sockPath = NodePath.join(NodeOS.tmpdir(), `t3x-ssh-test-${process.pid}.sock`);
      NodeFS.rmSync(sockPath, { force: true });
      yield* Effect.acquireRelease(
        Effect.promise(
          () =>
            new Promise<NodeNet.Server>((resolve) => {
              const s = NodeNet.createServer((sock) => {
                sock.on("data", (d) => {
                  sock.write(Buffer.concat([Buffer.from("UNIX:"), d]));
                  sock.end();
                });
              });
              s.listen(sockPath, () => resolve(s));
            }),
        ),
        (s) =>
          Effect.promise(
            () =>
              new Promise<void>((r) =>
                s.close(() => {
                  NodeFS.rmSync(sockPath, { force: true });
                  r();
                }),
              ),
          ),
      );
      const unixReply = yield* Effect.promise(
        () =>
          new Promise<string>((resolve, reject) => {
            client.openssh_forwardOutStreamLocal(sockPath, (err, stream) => {
              if (err) return reject(err);
              let out = "";
              stream.on("data", (d: Buffer) => (out += d.toString("utf8")));
              stream.on("end", () => resolve(out));
              stream.end("hi");
            });
          }),
      );
      expect(unixReply).toBe("UNIX:hi");
    }),
);

it.effect(
  "closes active SSH sessions immediately when preview tunnel is turned off or session is invalidated",
  () =>
    Effect.gen(function* () {
      const keys = makeClientKeys();
      const settings = yield* makeSettings(true);
      const invalidated = yield* Deferred.make<void>();
      const server = yield* serveRoute({
        settingsLayer: settings.layer,
        sessionInvalidated: Deferred.await(invalidated),
      });

      const first = yield* connectSshOverWs({
        url: `${server.origin}${REMOTE_CURSOR_SSH_ROUTE}`,
        headerValue: keys.headerValue,
        privateKey: keys.privateKey,
      });
      const firstClosed = Promise.withResolvers<void>();
      first.ws.once("close", () => firstClosed.resolve());
      yield* settings.set({ enablePreviewTunnel: false });
      yield* Effect.promise(() => firstClosed.promise);

      yield* settings.set({ enablePreviewTunnel: true });
      const second = yield* connectSshOverWs({
        url: `${server.origin}${REMOTE_CURSOR_SSH_ROUTE}`,
        headerValue: keys.headerValue,
        privateKey: keys.privateKey,
      });
      const secondClosed = Promise.withResolvers<void>();
      second.ws.once("close", () => secondClosed.resolve());
      yield* Deferred.succeed(invalidated, undefined);
      yield* Effect.promise(() => secondClosed.promise);
    }),
);
