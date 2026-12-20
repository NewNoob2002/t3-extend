import { EnvironmentId, ORCHESTRATION_PROTOCOL_VERSION, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as TestClock from "effect/testing/TestClock";

import type * as RemoteEnvironmentAuthorization from "../src/authorization/service.ts";
import * as TokenStore from "../src/authorization/tokenStore.ts";
import { BearerConnectionProfile, type ConnectionCatalogEntry } from "../src/connection/catalog.ts";
import * as ConnectionLayer from "../src/connection/layer.ts";
import {
  BearerConnectionTarget,
  ConnectionTransientError,
  type PreparedConnection,
} from "../src/connection/model.ts";
import { connectionRoutes } from "../src/connection/routes.ts";
import * as ManagedRelay from "../src/relay/managedRelay.ts";
import * as RpcHttp from "../src/rpc/http.ts";
import { resolveDeviceHubAccess } from "../src/state/deviceHubAccess.ts";
import { fetchEnvironmentBoundedThreadSnapshot } from "../src/state/boundedThreadSnapshotHttp.ts";
import * as PullRequestDiffLoader from "../src/state/pullRequestDiffHttp.ts";
import { fetchEnvironmentSessionState } from "../src/state/session.ts";
import { fetchEnvironmentShellSnapshot } from "../src/state/shellSnapshotHttp.ts";
import { fetchEnvironmentThreadHistoryPage } from "../src/state/threadHistoryHttp.ts";
import { fetchEnvironmentThreadTranscript } from "../src/state/threadTranscriptHttp.ts";
import {
  DeviceEnvironmentIndex,
  DeviceKeyAuthorization,
  blockedDeviceKeyAuthorization,
  deviceConnectionId,
  makeDeviceEnvironmentIndex,
  type DeviceKeyAuthorizationShape,
} from "../src/fork/deviceKeys/DeviceKeyAuthorization.ts";
import { reconcileDeviceEnvironments } from "../src/fork/deviceKeys/deviceEnvironmentSync.ts";
import { computer, view } from "../src/fork/deviceKeys/deviceAuthorization.testkit.ts";
import { makeFakePlatform } from "../testkit/FakePlatform.ts";
import { makeFakeDpopSigner, makeFakeRelay } from "../testkit/FakeRelay.ts";
import { doStep, expectStep } from "../testkit/story/Actors.ts";
import * as Story from "../testkit/story/Story.ts";

const { Auth, HttpAuth } = Story;

const DEVICE_ENV_ID = EnvironmentId.make("environment-mac");
const DEVICE_CONNECTION_ID = deviceConnectionId("mac");
const DEVICE_ORIGIN = "https://mac.t3.example.test";
const DEVICE_WS_ORIGIN = "wss://mac.t3.example.test";
const LAN_ORIGIN = "http://192.168.1.20:3873";
const TAILNET_ORIGIN = "https://mac.tail1234.ts.net:8443";

const makeDeviceTarget = (
  environmentId: EnvironmentId,
  connectionId: string,
  label = "Mac",
): BearerConnectionTarget =>
  new BearerConnectionTarget({
    environmentId,
    label,
    connectionId,
  });

const makeDeviceProfile = (
  environmentId: EnvironmentId,
  connectionId: string,
  httpBaseUrl: string,
  options?: {
    readonly label?: string;
    readonly authorization?: "t3x-device";
    readonly learned?: true;
  },
): BearerConnectionProfile =>
  new BearerConnectionProfile({
    connectionId,
    environmentId,
    label: options?.label ?? "Mac",
    httpBaseUrl,
    wsBaseUrl: httpBaseUrl.replace(/^http/, "ws"),
    ...(options?.authorization === undefined ? {} : { authorization: options.authorization }),
    ...(options?.learned === undefined ? {} : { learned: options.learned }),
  });

const labelsOf = (entry: ConnectionCatalogEntry | undefined) =>
  (entry === undefined ? [] : connectionRoutes(entry)).map((saved) => saved.target.label);

describe("Spec (fork): Self-Hosted Device Keys & Coexistence Guards", () => {
  // fork: a route learned on 443 now reaches official T3 Code, whose environment id differs.
  it.effect(
    "sends no relay DPoP token to a direct Tailscale HTTPS address that answers as another machine",
    () => {
      const box = Story.Host.define("environment-1", {
        label: "Tailnet Box",
        httpBaseUrl: "https://box.tail1234.ts.net",
        dpopEnabled: true,
      });

      return Story.make({
        name: "fork-tailscale-443-impostor-guard",
        initialCloudAccount: { accountId: "account-1" },
        hosts: [box],
      })(
        Story.Relay.linkHost(box, { httpBaseUrl: "https://relay-box.example.test" }),
        doStep("seed cached relay DPoP token", (state) =>
          Effect.map(Clock.currentTimeMillis, (now) => {
            state.storage.dpopTokens.set(
              box.environmentId,
              new TokenStore.RemoteDpopAccessToken({
                environmentId: box.environmentId,
                accountId: "account-1",
                label: "Tailnet Box",
                endpoint: {
                  httpBaseUrl: "https://relay-box.example.test/",
                  wsBaseUrl: "wss://relay-box.example.test/",
                  providerKind: "t3_relay",
                },
                accessToken: "cached-access-token",
                expiresAtEpochMs: now + 3_600_000,
                dpopThumbprint: state.dpopSigner.thumbprint,
              }),
            );
          }),
        ),
        Auth.setIdentity(box, "someone-else"),
        Auth.rememberCounts(box),
        Auth.authorize(box, {
          mode: "dpop",
          directEndpoint: {
            httpBaseUrl: "https://box.tail1234.ts.net/",
            wsBaseUrl: "wss://box.tail1234.ts.net/",
          },
          expectFailure: { tag: "ConnectionBlockedError", reason: "configuration" },
        }),
        Auth.expectCounts(box, {
          descriptorFetchesDelta: 1,
          wsTicketFetchesDelta: 0,
          tokenExchangesDelta: 0,
          relayConnectsDelta: 0,
        }),
        expectStep("cached token remains intact", (state) => {
          expect(state.storage.dpopTokens.get(box.environmentId)?.accessToken).toBe(
            "cached-access-token",
          );
        }),
      );
    },
  );

  // fork: a device-managed environment never gets a relay token, whatever stamp its connection carries.
  it.effect(
    "refuses relay authorization for a device-managed environment before any request or relay call",
    () => {
      const deviceHost = Story.Host.define(DEVICE_ENV_ID, {
        label: "Mac",
        httpBaseUrl: DEVICE_ORIGIN,
      });
      const index = makeDeviceEnvironmentIndex();

      return Story.make({
        name: "fork-device-env-refuses-relay-auth",
        initialCloudAccount: { accountId: "account-1" },
        hosts: [deviceHost],
        extraLayer: Layer.succeed(DeviceEnvironmentIndex, index),
        seedStorage: (storage) => {
          const target = makeDeviceTarget(DEVICE_ENV_ID, DEVICE_CONNECTION_ID);
          const profile = makeDeviceProfile(DEVICE_ENV_ID, DEVICE_CONNECTION_ID, DEVICE_ORIGIN, {
            authorization: "t3x-device",
          });
          storage.targetsByEnv.set(DEVICE_ENV_ID, [target]);
          storage.profiles.set(DEVICE_CONNECTION_ID, profile);
        },
      })(
        Story.Relay.linkHost(deviceHost, { httpBaseUrl: "https://relay-mac.example.test" }),
        expectStep("all relay auth entrypoints fail closed with hop=device", (state) =>
          Effect.gen(function* () {
            const remote = state.auth();
            const failures = [
              yield* Effect.flip(
                remote.authorizeDpopHttp({ expectedEnvironmentId: DEVICE_ENV_ID }),
              ),
              yield* Effect.flip(remote.authorizeDpop({ expectedEnvironmentId: DEVICE_ENV_ID })),
              yield* Effect.flip(
                remote.authorizeDpop({
                  expectedEnvironmentId: DEVICE_ENV_ID,
                  directEndpoint: {
                    httpBaseUrl: `${DEVICE_ORIGIN}/`,
                    wsBaseUrl: `${DEVICE_WS_ORIGIN}/`,
                  },
                }),
              ),
            ];
            const renewal = yield* remote
              .renewDpopBeforeExpiry({
                expectedEnvironmentId: DEVICE_ENV_ID,
                expiresAtEpochMs: 60_000,
              })
              .pipe(Effect.flip, Effect.forkChild);
            yield* TestClock.adjust("5 seconds");
            failures.push(yield* Fiber.join(renewal));
            for (const failure of failures) {
              expect(failure).toMatchObject({ _tag: "ConnectionBlockedError", hop: "device" });
            }
            expect(state.host(deviceHost).httpRequests).toEqual([]);
            expect(state.relay.connectCalls).toEqual([]);
          }),
        ),
      );
    },
  );

  // fork: self-hosted devices. A restored device environment must be known before anything connects.
  it.effect("tells the device index about restored device environments of every registry", () =>
    Effect.gen(function* () {
      const bearerEnv = EnvironmentId.make("environment-bearer");
      const deviceEnv1 = EnvironmentId.make("environment-device");
      const deviceEnv2 = EnvironmentId.make("environment-device-2");
      const index = makeDeviceEnvironmentIndex({ failClosedUntilBound: true });
      expect(index.notReady()).toBe(true);

      const buildRegistryScope = Effect.fn("ForkDeviceKeys.buildRegistryScope")(function* (
        deviceId: string,
        deviceEnv: EnvironmentId,
      ) {
        const platform = yield* makeFakePlatform();
        const relay = yield* makeFakeRelay();
        const dpopSigner = makeFakeDpopSigner();
        const connId = deviceConnectionId(deviceId);
        const deviceTarget = makeDeviceTarget(deviceEnv, connId, "Computer");
        const deviceProfile = makeDeviceProfile(
          deviceEnv,
          connId,
          `https://${deviceId}.example.test`,
          { label: "Computer", authorization: "t3x-device" },
        );
        const bearerTarget = makeDeviceTarget(bearerEnv, "bearer-1", "Bearer");
        const bearerProfile = makeDeviceProfile(
          bearerEnv,
          "bearer-1",
          "https://bearer.example.test",
          { label: "Bearer" },
        );
        platform.storage.targetsByEnv.set(deviceEnv, [deviceTarget]);
        platform.storage.targetsByEnv.set(bearerEnv, [bearerTarget]);
        platform.storage.profiles.set(connId, deviceProfile);
        platform.storage.profiles.set("bearer-1", bearerProfile);

        const layerHttp = RpcHttp.layerRemoteHttpClient(() =>
          Promise.reject(new Error("no network expected during registry build")),
        );
        const layerWs = Layer.succeed(Socket.WebSocketConstructor, () => {
          throw new Error("no socket expected during registry build");
        });
        const baseDeps = Layer.mergeAll(
          platform.makeLayer(),
          layerHttp,
          layerWs,
          dpopSigner.layer,
          relay.layerClient.pipe(Layer.provide(Layer.mergeAll(layerHttp, dpopSigner.layer))),
          Layer.succeed(DeviceEnvironmentIndex, index),
        );
        const scope = yield* Scope.make();
        yield* Layer.buildWithScope(
          ConnectionLayer.layerWithOptions({}).pipe(Layer.provideMerge(baseDeps)),
          scope,
        );
        return scope;
      });

      const firstScope = yield* buildRegistryScope("mac", deviceEnv1);
      expect(index.notReady()).toBe(false);
      expect(index.get(deviceEnv1)).toBe("mac");
      expect(index.get(bearerEnv)).toBeUndefined();

      const secondScope = yield* buildRegistryScope("pc", deviceEnv2);
      expect(index.get(deviceEnv2)).toBe("pc");
      expect(index.get(deviceEnv1)).toBe("mac");

      yield* Scope.close(secondScope, Exit.void);
      expect(index.get(deviceEnv2)).toBeUndefined();
      expect(index.get(deviceEnv1)).toBe("mac");

      yield* Scope.close(firstScope, Exit.void);
      expect(index.notReady()).toBe(true);
    }),
  );

  // fork: learned LAN and tailnet routes keep the registry's https route behind them;
  // server labels must not override the device list's name, and renames/removals reach every route.
  it.effect(
    "keeps the device list's label against server snapshots and syncs renames and removals across learned routes",
    () => {
      const macHost = Story.Host.define(DEVICE_ENV_ID, {
        label: "mac.local",
        httpBaseUrl: DEVICE_ORIGIN,
        aliasOrigins: [LAN_ORIGIN, TAILNET_ORIGIN],
      });
      const forgotten = Ref.makeUnsafe<ReadonlyArray<string>>([]);
      const deviceAuth: DeviceKeyAuthorizationShape = {
        ...blockedDeviceKeyAuthorization,
        prepare: (input) =>
          Effect.map(Clock.currentTimeMillis, (now) => ({
            environmentId: DEVICE_ENV_ID,
            label: "Mac",
            httpBaseUrl: input.httpBaseUrl,
            socketUrl: `${input.wsBaseUrl.replace(/\/+$/, "")}/ws?wsTicket=device`,
            httpAuthorization: {
              _tag: "Dpop",
              accessToken: "device-session",
              expiresAtEpochMs: now + 3_600_000,
            },
            descriptor: {
              environmentId: DEVICE_ENV_ID,
              label: "mac.local",
              platform: { os: "darwin", arch: "arm64" },
              serverVersion: "0.0.0-test",
              orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
              capabilities: { repositoryIdentity: true },
            },
          })),
        forget: (id) => Ref.update(forgotten, (all) => [...all, id]),
      };
      const lanId = "learned:mac:lan";
      const tailnetId = "learned:mac:tailnet";

      return Story.make({
        name: "fork-device-learned-routes-label-and-sync",
        hosts: [macHost],
        extraLayer: Layer.succeed(DeviceKeyAuthorization, deviceAuth),
        seedStorage: (storage) => {
          const lanTarget = makeDeviceTarget(DEVICE_ENV_ID, lanId, "Mac");
          const tailnetTarget = makeDeviceTarget(DEVICE_ENV_ID, tailnetId, "Mac");
          const registryTarget = makeDeviceTarget(DEVICE_ENV_ID, DEVICE_CONNECTION_ID, "Mac");
          storage.targetsByEnv.set(DEVICE_ENV_ID, [lanTarget, tailnetTarget, registryTarget]);
          storage.profiles.set(
            lanId,
            makeDeviceProfile(DEVICE_ENV_ID, lanId, `${LAN_ORIGIN}/`, {
              authorization: "t3x-device",
              learned: true,
            }),
          );
          storage.profiles.set(
            tailnetId,
            makeDeviceProfile(DEVICE_ENV_ID, tailnetId, `${TAILNET_ORIGIN}/`, {
              authorization: "t3x-device",
              learned: true,
            }),
          );
          storage.profiles.set(
            DEVICE_CONNECTION_ID,
            makeDeviceProfile(DEVICE_ENV_ID, DEVICE_CONNECTION_ID, DEVICE_ORIGIN, {
              authorization: "t3x-device",
            }),
          );
        },
      })(
        Story.Client.awaitConnected(macHost, { minGeneration: 1 }),
        doStep("host pushes snapshot advertising mac.local", (state) => {
          const host = state.host(macHost);
          host.pushServerConfig({
            version: 1,
            type: "snapshot",
            config: host.serverConfig,
          });
        }),
        Story.advance("1 second"),
        expectStep("followLabel keeps the device list name on all 3 routes", (state) =>
          Effect.gen(function* () {
            const entry = (yield* SubscriptionRef.get(state.registry().entries)).get(DEVICE_ENV_ID);
            expect(labelsOf(entry)).toEqual(["Mac", "Mac", "Mac"]);
          }),
        ),
        doStep("reconcile unchanged, renamed, and removed device views", (state) =>
          Effect.gen(function* () {
            const socketsBefore = state.host(macHost).sockets.length;
            const listed = (name: string) =>
              view([
                computer({
                  deviceId: "mac",
                  name,
                  url: DEVICE_ORIGIN,
                  environmentId: DEVICE_ENV_ID,
                }),
              ]);
            const runSync = (next: ReturnType<typeof view>) =>
              reconcileDeviceEnvironments(next).pipe(
                Effect.provide(state.runtimeLayer()),
                Effect.provideService(DeviceKeyAuthorization, deviceAuth),
              );

            // Unchanged view does not tear down or reconnect the active session.
            yield* runSync(listed("Mac"));
            expect(state.host(macHost).sockets.length).toBe(socketsBefore);

            // Rename propagates to every learned and registry route without reconnecting.
            yield* runSync(listed("Studio Mac"));
            const renamed = (yield* SubscriptionRef.get(state.registry().entries)).get(
              DEVICE_ENV_ID,
            );
            expect(labelsOf(renamed)).toEqual(["Studio Mac", "Studio Mac", "Studio Mac"]);
            expect(state.host(macHost).sockets.length).toBe(socketsBefore);

            // Removal drops all routes and forgets the device session.
            yield* runSync(view([]));
            expect((yield* SubscriptionRef.get(state.registry().entries)).has(DEVICE_ENV_ID)).toBe(
              false,
            );
            expect(yield* Ref.get(forgotten)).toEqual([DEVICE_ENV_ID]);
          }),
        ),
      );
    },
  );

  // fork: ConnectionResolver handling of t3x-device profiles.
  it.effect(
    "resolves t3x-device profiles strictly through DeviceKeyAuthorization without bearer or relay fallback",
    () => {
      const macHost = Story.Host.define(DEVICE_ENV_ID, {
        label: "Mac",
        httpBaseUrl: DEVICE_ORIGIN,
      });
      const deviceTarget = makeDeviceTarget(DEVICE_ENV_ID, DEVICE_CONNECTION_ID, "Mac");
      const entryWith = (
        profile: Option.Option<BearerConnectionProfile>,
      ): ConnectionCatalogEntry => ({
        target: deviceTarget,
        enabled: true,
        profile,
      });

      return Story.make({
        name: "fork-device-resolver",
        hosts: [macHost],
      })(
        expectStep("blocks when no DeviceKeyAuthorization service is provided", (state) =>
          Effect.gen(function* () {
            const error = yield* Effect.flip(
              state.resolver().prepare(
                entryWith(
                  Option.some(
                    makeDeviceProfile(DEVICE_ENV_ID, DEVICE_CONNECTION_ID, DEVICE_ORIGIN, {
                      authorization: "t3x-device",
                    }),
                  ),
                ),
              ),
            );
            expect(error).toMatchObject({
              _tag: "ConnectionBlockedError",
              reason: "configuration",
            });
          }),
        ),
        expectStep("stamps authorizer=t3x-device and forwards clientMetadata surface", (state) =>
          Effect.gen(function* () {
            let surface: string | undefined;
            const prepared = yield* state
              .resolver()
              .prepare(
                entryWith(
                  Option.some(
                    makeDeviceProfile(DEVICE_ENV_ID, DEVICE_CONNECTION_ID, DEVICE_ORIGIN, {
                      authorization: "t3x-device",
                    }),
                  ),
                ),
              )
              .pipe(
                Effect.provideService(DeviceKeyAuthorization, {
                  ...blockedDeviceKeyAuthorization,
                  prepare: (input) => {
                    surface = input.clientMetadata?.surface;
                    return Effect.succeed({
                      environmentId: DEVICE_ENV_ID,
                      label: "Mac",
                      httpBaseUrl: input.httpBaseUrl,
                      socketUrl: `${DEVICE_WS_ORIGIN}/ws?wsTicket=device`,
                      httpAuthorization: {
                        _tag: "Dpop",
                        accessToken: "device-session",
                        expiresAtEpochMs: 1,
                      },
                      descriptor: {
                        environmentId: DEVICE_ENV_ID,
                        label: "Mac",
                        platform: { os: "darwin", arch: "arm64" },
                        serverVersion: "0.0.0-test",
                        orchestrationProtocolVersion: ORCHESTRATION_PROTOCOL_VERSION,
                        capabilities: { repositoryIdentity: true },
                      },
                    });
                  },
                }),
              );
            expect(prepared.authorizer).toBe("t3x-device");
            expect(prepared.target).toBe(deviceTarget);
            expect(surface).toBe("web");
            expect(prepared.httpAuthorization).toMatchObject({ _tag: "Dpop" });
          }),
        ),
        expectStep("passes DeviceKeyAuthorization failures through without fallback", (state) =>
          Effect.gen(function* () {
            const failure = new ConnectionTransientError({
              reason: "network",
              detail: "unreachable",
            });
            const error = yield* Effect.flip(
              state
                .resolver()
                .prepare(
                  entryWith(
                    Option.some(
                      makeDeviceProfile(DEVICE_ENV_ID, DEVICE_CONNECTION_ID, DEVICE_ORIGIN, {
                        authorization: "t3x-device",
                      }),
                    ),
                  ),
                )
                .pipe(
                  Effect.provideService(DeviceKeyAuthorization, {
                    ...blockedDeviceKeyAuthorization,
                    prepare: () => Effect.fail(failure),
                  }),
                ),
            );
            expect(error).toBe(failure);
            expect(state.host(macHost).httpRequests).toEqual([]);
            expect(state.relay.connectCalls).toEqual([]);
          }),
        ),
        expectStep("blocks missing, mismatched, or unmarked device profiles", (state) =>
          Effect.gen(function* () {
            expect(
              yield* Effect.flip(state.resolver().prepare(entryWith(Option.none()))),
            ).toMatchObject({ _tag: "ConnectionBlockedError" });
            const mismatched = makeDeviceProfile(
              EnvironmentId.make("another"),
              DEVICE_CONNECTION_ID,
              DEVICE_ORIGIN,
              { authorization: "t3x-device" },
            );
            expect(
              yield* Effect.flip(state.resolver().prepare(entryWith(Option.some(mismatched)))),
            ).toMatchObject({ _tag: "ConnectionBlockedError", reason: "configuration" });

            // Without the t3x-device marker and with no bearer credential, auth fails closed.
            const unmarked = makeDeviceProfile(DEVICE_ENV_ID, DEVICE_CONNECTION_ID, DEVICE_ORIGIN);
            expect(
              yield* Effect.flip(state.resolver().prepare(entryWith(Option.some(unmarked)))),
            ).toMatchObject({ _tag: "ConnectionBlockedError", reason: "authentication" });
          }),
        ),
      );
    },
  );

  it("decodes the t3x-device profile marker and rejects unknown authorization markers", () => {
    const decode = Schema.decodeUnknownSync(BearerConnectionProfile);
    const encoded = {
      _tag: "BearerConnectionProfile",
      connectionId: "c",
      environmentId: "e",
      label: "l",
      httpBaseUrl: "https://a/",
      wsBaseUrl: "wss://a/",
    };
    expect(decode({ ...encoded, authorization: "t3x-device" }).authorization).toBe("t3x-device");
    expect(() => decode({ ...encoded, authorization: "t3x-future" })).toThrow();
  });

  // fork: a stamped device connection is authorized by DeviceKeyAuthorization, never the relay's.
  it.effect(
    "authorizes all HTTP loaders and device hub ticket via DeviceKeyAuthorization and blocks without it",
    () => {
      const macHost = HttpAuth.host(DEVICE_ENV_ID, {
        httpBaseUrl: DEVICE_ORIGIN,
        dpopEnabled: true,
      });
      const devicePrepared: PreparedConnection = {
        environmentId: DEVICE_ENV_ID,
        label: "Mac",
        httpBaseUrl: DEVICE_ORIGIN,
        socketUrl: `${DEVICE_WS_ORIGIN}/ws`,
        httpAuthorization: {
          _tag: "Dpop",
          accessToken: "initial-device-token",
          expiresAtEpochMs: 3_600_000,
        },
        target: makeDeviceTarget(DEVICE_ENV_ID, DEVICE_CONNECTION_ID, "Mac"),
        authorizer: "t3x-device",
      };
      const authorizedCalls: Array<{ expectedEnvironmentId: string; httpBaseUrl: string }> = [];
      const deviceAuth: DeviceKeyAuthorizationShape = {
        ...blockedDeviceKeyAuthorization,
        authorizeHttp: (input) =>
          Effect.sync(() => {
            authorizedCalls.push(input);
            return {
              environmentId: DEVICE_ENV_ID,
              label: "",
              httpBaseUrl: input.httpBaseUrl,
              httpAuthorization: {
                _tag: "Dpop",
                accessToken: "device-token",
                expiresAtEpochMs: 3_600_000,
              },
            };
          }),
      };

      const threadId = HttpAuth.THREAD.projection.thread.id;
      const diff = {
        projectId: ProjectId.make("project-1"),
        repository: "owner/repository",
        number: 42,
      };
      type LoaderInput = {
        readonly prepared: PreparedConnection;
        readonly signer: Option.Option<ManagedRelay.ManagedRelayDpopSigner["Service"]>;
        readonly remoteAuthorization: Option.Option<
          RemoteEnvironmentAuthorization.RemoteEnvironmentAuthorization["Service"]
        >;
      };
      type LoaderEntry = {
        readonly name: string;
        readonly method: string;
        readonly expected: unknown;
        readonly run: (
          input: LoaderInput,
        ) => Effect.Effect<
          unknown,
          | RpcHttp.RemoteEnvironmentRequestError
          | PullRequestDiffLoader.PullRequestDiffCredentialRejectedError,
          HttpClient.HttpClient
        >;
      };
      const loaders: ReadonlyArray<LoaderEntry> = [
        {
          name: "pr-diff",
          method: "POST",
          expected: HttpAuth.DIFF_RESULT,
          run: (input) => PullRequestDiffLoader.fetchEnvironmentPullRequestDiff({ ...input, diff }),
        },
        {
          name: "session",
          method: "GET",
          expected: HttpAuth.SESSION,
          run: fetchEnvironmentSessionState,
        },
        {
          name: "shell",
          method: "GET",
          expected: HttpAuth.SHELL,
          run: fetchEnvironmentShellSnapshot,
        },
        {
          name: "bounded-thread",
          method: "GET",
          expected: HttpAuth.BOUNDED_THREAD,
          run: (input) => fetchEnvironmentBoundedThreadSnapshot({ ...input, threadId }),
        },
        {
          name: "thread-history",
          method: "GET",
          expected: HttpAuth.THREAD_HISTORY,
          run: (input) =>
            fetchEnvironmentThreadHistoryPage({ ...input, threadId, cursor: "older-page" }),
        },
        {
          name: "thread-transcript",
          method: "GET",
          expected: undefined,
          run: (input) => fetchEnvironmentThreadTranscript({ ...input, threadId }),
        },
      ];

      return Story.make({
        name: "fork-device-http-auth",
        hosts: [macHost],
      })(
        HttpAuth.serveAllLoaders(macHost),
        Story.Host.configure(macHost, "serve device hub media ticket", (host) => {
          host.setHttpHandler("/api/auth/websocket-ticket/media", () =>
            Effect.succeed(
              Response.json({ ticket: "hub-ticket", expiresAt: "2026-06-06T01:00:00.000Z" }),
            ),
          );
        }),
        expectStep("every HTTP loader authorizes via DeviceKeyAuthorization, not relay", (state) =>
          Effect.gen(function* () {
            const httpClient = Context.get(state.runtimeContext(), HttpClient.HttpClient);
            const signer = Option.some(
              Context.get(state.runtimeContext(), ManagedRelay.ManagedRelayDpopSigner),
            );
            const remoteAuthorization = Option.some(state.auth());

            for (const loader of loaders) {
              const reqStart = state.host(macHost).httpRequests.length;
              const proofStart = state.dpopSigner.proofs.length;
              authorizedCalls.length = 0;

              const result = yield* loader
                .run({ prepared: devicePrepared, signer, remoteAuthorization })
                .pipe(
                  Effect.provideService(DeviceKeyAuthorization, deviceAuth),
                  Effect.provideService(HttpClient.HttpClient, httpClient),
                );
              if (loader.expected !== undefined) expect(result).toEqual(loader.expected);
              const calls = state.host(macHost).httpRequests.slice(reqStart);
              expect(calls).toHaveLength(1);
              expect(new URL(calls[0]!.url).origin).toBe(DEVICE_ORIGIN);
              expect(calls[0]!.headers.authorization).toBe("DPoP device-token");
              expect(calls[0]!.headers.dpop).toBeTruthy();
              expect(authorizedCalls).toEqual([
                { expectedEnvironmentId: DEVICE_ENV_ID, httpBaseUrl: DEVICE_ORIGIN },
              ]);
              const proofs = state.dpopSigner.proofs.slice(proofStart);
              expect(proofs).toHaveLength(1);
              expect(proofs[0]).toMatchObject({
                method: loader.method,
                url: calls[0]!.url,
                accessToken: "device-token",
              });
              expect(state.relay.connectCalls).toEqual([]);
            }
          }),
        ),
        expectStep(
          "every HTTP loader sends nothing when no DeviceKeyAuthorization exists",
          (state) =>
            Effect.gen(function* () {
              const httpClient = Context.get(state.runtimeContext(), HttpClient.HttpClient);
              const signer = Option.some(
                Context.get(state.runtimeContext(), ManagedRelay.ManagedRelayDpopSigner),
              );
              const remoteAuthorization = Option.some(state.auth());

              for (const loader of loaders) {
                const reqStart = state.host(macHost).httpRequests.length;
                const error = yield* loader
                  .run({ prepared: devicePrepared, signer, remoteAuthorization })
                  .pipe(
                    Effect.provideService(HttpClient.HttpClient, httpClient),
                    Effect.asVoid,
                    Effect.flip,
                  );
                expect(error).toMatchObject({ _tag: "RemoteEnvironmentAuthFetchError" });
                expect(state.host(macHost).httpRequests.slice(reqStart)).toEqual([]);
                expect(state.relay.connectCalls).toEqual([]);
              }
            }),
        ),
        expectStep("device hub ticket authorizes via DeviceKeyAuthorization", (state) =>
          Effect.gen(function* () {
            const reqStart = state.host(macHost).httpRequests.length;
            yield* resolveDeviceHubAccess({
              prepared: devicePrepared,
              hubBasePath: "/api/hub",
            }).pipe(
              Effect.provide(state.runtimeLayer()),
              Effect.provideService(DeviceKeyAuthorization, deviceAuth),
            );
            const calls = state.host(macHost).httpRequests.slice(reqStart);
            expect(calls).toHaveLength(1);
            expect(new URL(calls[0]!.url).origin).toBe(DEVICE_ORIGIN);
            expect(calls[0]!.headers.authorization).toBe("DPoP device-token");
            expect(state.relay.connectCalls).toEqual([]);
          }),
        ),
      );
    },
  );
});
