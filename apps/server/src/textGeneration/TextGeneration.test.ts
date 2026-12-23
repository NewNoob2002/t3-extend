import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import {
  DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  TextGenerationError,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import type { ManagedServerProvider } from "@t3tools/provider-core/server/snapshot";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";
import * as Quiescence from "@t3tools/shared/Quiescence";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { expect } from "vite-plus/test";

import * as Calls from "../../testkit/story/Calls.ts";
import * as StubAdapter from "../../testkit/story/StubAdapter.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as TextGeneration from "./TextGeneration.ts";

const makeStaticSnapshot = (snapshot: ServerProvider): ManagedServerProvider => ({
  resolveMaintenance: () =>
    Effect.succeed({ provider: snapshot.driver, packageName: null, update: null }),
  getSnapshot: Effect.succeed(snapshot),
  refresh: Effect.succeed(snapshot),
  streamChanges: Stream.empty,
  applyUsageLimits: () => Effect.void,
});

const makeTestOrchestrationAdapter = (instanceId: ProviderInstanceId, driver: ProviderDriverKind) =>
  StubAdapter.make({
    key: instanceId,
    config: { driver },
    calls: Calls.make(Quiescence.makeController().tracker),
    turns: new Map(),
  });

const makeRecordingTextGeneration = (
  calls: ModelSelection[],
  replyJson: string,
  options: { readonly investigatesCheckout?: boolean } = {},
) => {
  const runner: TextGenerationOperations.Runner = (request) =>
    Effect.sync(() => {
      calls.push(request.modelSelection);
    }).pipe(Effect.andThen(TextGenerationOperations.decodeJsonReply(request, "Test", replyJson)));
  return TextGenerationOperations.fromRunner(
    "Test",
    options.investigatesCheckout === false
      ? TextGenerationOperations.withoutInvestigation("Test", runner)
      : runner,
  );
};

const layerProviderInstanceRegistry = (instances: ReadonlyArray<ProviderInstance>) =>
  Layer.effect(
    ProviderInstanceRegistry.ProviderInstanceRegistry,
    Effect.map(ProviderInstanceRegistry.ProviderInstanceRegistry, (empty) =>
      ProviderInstanceRegistry.ProviderInstanceRegistry.of({
        ...empty,
        listInstances: Effect.succeed(instances),
        getInstance: (id) =>
          Effect.succeed(instances.find((instance) => instance.instanceId === id)),
      }),
    ),
  ).pipe(Layer.provide(ProviderInstanceRegistry.layerEmpty));

const layerEmptySourceControlRegistry = Layer.effect(
  SourceControlProviderRegistry.SourceControlProviderRegistry,
  SourceControlProviderRegistry.makeWithProviders([]),
).pipe(
  Layer.provide(
    Layer.mergeAll(
      VcsDriverRegistry.layer.pipe(Layer.provide(VcsProcess.layer)),
      TestSourceControlHost.layer(),
      ServerConfig.layerTest(process.cwd(), { prefix: "t3code-text-generation-test-" }),
    ),
  ),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

const PREFLIGHT_PRIMARY_STATES = [
  "ready",
  "pending",
  "exhausted",
  "not installed",
  "disabled",
  "disabled, thread default model cannot generate text",
  "disabled, fallback disabled for project",
] as const;

it.effect.each(PREFLIGHT_PRIMARY_STATES)("text generation preflight: %s", (primaryState) =>
  Effect.gen(function* () {
    const primary = ProviderInstanceId.make("codex");
    const fallback = ProviderInstanceId.make("claude_work");
    const projectId = ProjectId.make("project-a");
    const selection = {
      instanceId: primary,
      model: "chat-model",
      options: [{ id: "effort", value: "high" }],
    };
    const threadDefault = {
      instanceId: fallback,
      model: "z-ai/glm-5.3-flash",
      options: [{ id: "thinking", value: false }],
    };
    const calls: ModelSelection[] = [];
    const instances: ProviderInstance[] = [primary, fallback].map((instanceId) => {
      const driver = ProviderDriverKind.make(instanceId === primary ? "codex" : "claudeAgent");
      const snapshot: ServerProvider = {
        instanceId,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        checkedAt: "1970-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
        ...(primaryState === "pending" && instanceId === primary
          ? { installed: false, status: "warning", auth: { status: "unknown" } }
          : {}),
        ...(primaryState === "not installed" && instanceId === primary
          ? { installed: false, status: "error", auth: { status: "unknown" } }
          : {}),
        ...(primaryState === "disabled, thread default model cannot generate text" &&
        instanceId === fallback
          ? {
              models: [
                {
                  slug: threadDefault.model,
                  name: threadDefault.model,
                  isCustom: true,
                  supportsTextGeneration: false,
                  capabilities: null,
                },
              ],
            }
          : {}),
        ...(primaryState.startsWith("disabled") && instanceId === primary
          ? { enabled: false, status: "disabled" }
          : {}),
        ...(primaryState === "exhausted" && instanceId === primary
          ? {
              usageLimits: {
                checkedAt: "1970-01-01T00:00:00Z",
                windows: [{ id: "session", kind: "session", label: "Session", usedPercent: 100 }],
              },
            }
          : {}),
      };
      return {
        instanceId,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: instanceId },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(snapshot),
        orchestrationAdapter: makeTestOrchestrationAdapter(instanceId, driver),
        textGeneration: makeRecordingTextGeneration(
          calls,
          JSON.stringify({ title: "Generated title" }),
        ),
      };
    });
    const settingsLayer = ServerSettings.layerTest({
      providerInstances: {
        [fallback]: {
          driver: ProviderDriverKind.make("claudeAgent"),
          config: { customModels: [threadDefault.model] },
        },
      },
      defaultModelSelection: threadDefault,
      ...(primaryState === "disabled, fallback disabled for project"
        ? {
            projectSettingsOverrides: {
              [projectId]: { providerInstances: { [fallback]: { enabled: false } } },
            },
          }
        : {}),
    });
    const service = yield* TextGeneration.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          layerProviderInstanceRegistry(instances),
          layerEmptySourceControlRegistry,
          ProviderInstallationGate.layer,
        ).pipe(Layer.provideMerge(settingsLayer)),
      ),
    );
    const generated = yield* service
      .generateThreadTitle({
        cwd: "/tmp",
        message: "hello",
        linkedContext: "",
        modelSelection:
          primaryState === "disabled, thread default model cannot generate text"
            ? threadDefault
            : selection,
        projectId,
      })
      .pipe(Effect.exit);
    if (primaryState === "disabled, fallback disabled for project") {
      expect(Exit.isFailure(generated)).toBe(true);
      expect(calls).toEqual([]);
      return;
    }
    expect(generated).toEqual(Exit.succeed({ title: "Generated title" }));
    expect(calls).toEqual([
      primaryState === "ready" || primaryState === "pending"
        ? selection
        : primaryState === "disabled, thread default model cannot generate text"
          ? {
              instanceId: fallback,
              model:
                DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[ProviderDriverKind.make("claudeAgent")],
            }
          : threadDefault,
    ]);
  }),
);

it.effect.each(["missing", "opencode"] as const)(
  "a review guide aimed at %s falls back to an agent that can read the checkout",
  (writer) =>
    Effect.gen(function* () {
      const claude = ProviderInstanceId.make("claudeAgent");
      const driver = ProviderDriverKind.make("claudeAgent");
      const calls: ModelSelection[] = [];
      const claudeSnapshot: ServerProvider = {
        instanceId: claude,
        driver,
        enabled: true,
        installed: true,
        status: "ready",
        auth: { status: "authenticated" },
        version: null,
        checkedAt: "1970-01-01T00:00:00Z",
        models: [],
        slashCommands: [],
        skills: [],
      };
      const instance = {
        instanceId: claude,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: claude },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(claudeSnapshot),
        orchestrationAdapter: makeTestOrchestrationAdapter(claude, driver),
        investigatesCheckout: true,
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ stops: [] })),
      } satisfies ProviderInstance;
      const writerId = ProviderInstanceId.make(writer);
      const openCodeDriver = ProviderDriverKind.make("opencode");
      const openCode = {
        ...instance,
        instanceId: writerId,
        driverKind: openCodeDriver,
        continuationIdentity: { driverKind: openCodeDriver, continuationKey: writerId },
        snapshot: makeStaticSnapshot({
          ...claudeSnapshot,
          instanceId: writerId,
          driver: openCodeDriver,
          supportsTextGeneration: true,
        }),
        orchestrationAdapter: makeTestOrchestrationAdapter(writerId, openCodeDriver),
        investigatesCheckout: false,
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ stops: [] }), {
          investigatesCheckout: false,
        }),
      } satisfies ProviderInstance;
      const serviceWith = (instances: ReadonlyArray<ProviderInstance>) =>
        TextGeneration.make.pipe(
          Effect.provide(
            Layer.mergeAll(
              layerProviderInstanceRegistry(instances),
              layerEmptySourceControlRegistry,
              ProviderInstallationGate.layer,
            ).pipe(Layer.provideMerge(ServerSettings.layerTest({}))),
          ),
        );
      const input = {
        cwd: "/tmp",
        projectCwd: "/tmp",
        number: 1,
        title: "Change",
        description: "",
        baseBranch: "main",
        baseCommit: "abc",
        settledReview: "",
        modelSelection: { instanceId: writerId, model: "some/model" },
      };
      const writers = writer === "opencode" ? [openCode] : [];
      yield* (yield* serviceWith([...writers, instance])).generateReviewGuide(input);
      expect(calls.map((selection) => selection.instanceId)).toEqual([claude]);

      // With no agent ready, it says what is missing instead of calling the selected writer.
      const failure = yield* Effect.flip((yield* serviceWith(writers)).generateReviewGuide(input));
      expect(failure.detail).toMatch(
        /^Review guides need a coding agent that can read the checkout/,
      );
    }),
);

const makeFailingTextGeneration = (
  calls: ModelSelection[],
  makeError: (operation: string) => TextGenerationError,
  options: { readonly investigatesCheckout?: boolean } = {},
) => {
  const runner: TextGenerationOperations.Runner = (request) =>
    Effect.sync(() => {
      calls.push(request.modelSelection);
    }).pipe(Effect.andThen(Effect.fail(makeError(request.operation))));
  return TextGenerationOperations.fromRunner(
    "Test",
    options.investigatesCheckout === false
      ? TextGenerationOperations.withoutInvestigation("Test", runner)
      : runner,
  );
};

const makeReadySnapshot = (
  instanceId: ProviderInstanceId,
  driver: ProviderDriverKind,
): ServerProvider => ({
  instanceId,
  driver,
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  version: null,
  checkedAt: "1970-01-01T00:00:00Z",
  models: [],
  slashCommands: [],
  skills: [],
  supportsTextGeneration: true,
});

it.effect(
  "falls back to another ready provider on runtime ENOENT failure and refreshes stale snapshots with cooldown",
  () =>
    Effect.gen(function* () {
      const codexId = ProviderInstanceId.make("codex");
      const claudeId = ProviderInstanceId.make("claudeAgent");
      const codexDriver = ProviderDriverKind.make("codex");
      const claudeDriver = ProviderDriverKind.make("claudeAgent");
      const calls: ModelSelection[] = [];
      let refreshCount = 0;
      const firstRefreshDone = yield* Deferred.make<void>();
      const secondRefreshDone = yield* Deferred.make<void>();

      const codexSnapshot = makeReadySnapshot(codexId, codexDriver);
      const codexManagedSnapshot: ManagedServerProvider = {
        ...makeStaticSnapshot(codexSnapshot),
        refresh: Effect.gen(function* () {
          refreshCount += 1;
          if (refreshCount === 1) {
            yield* Deferred.succeed(firstRefreshDone, undefined);
          } else if (refreshCount === 2) {
            yield* Deferred.succeed(secondRefreshDone, undefined);
          }
          return codexSnapshot;
        }),
      };

      const instances: ProviderInstance[] = [
        {
          instanceId: codexId,
          driverKind: codexDriver,
          continuationIdentity: { driverKind: codexDriver, continuationKey: codexId },
          displayName: undefined,
          enabled: true,
          snapshot: codexManagedSnapshot,
          orchestrationAdapter: makeTestOrchestrationAdapter(codexId, codexDriver),
          textGeneration: makeFailingTextGeneration(
            calls,
            (operation) =>
              new TextGenerationError({
                operation,
                detail: "Codex CLI (`codex`) is required but not available on PATH.",
                cause: Object.assign(new Error("spawn codex ENOENT"), { code: "ENOENT" }),
              }),
          ),
        },
        {
          instanceId: claudeId,
          driverKind: claudeDriver,
          continuationIdentity: { driverKind: claudeDriver, continuationKey: claudeId },
          displayName: undefined,
          enabled: true,
          snapshot: makeStaticSnapshot(makeReadySnapshot(claudeId, claudeDriver)),
          orchestrationAdapter: makeTestOrchestrationAdapter(claudeId, claudeDriver),
          textGeneration: makeRecordingTextGeneration(
            calls,
            JSON.stringify({ title: "Recovered title" }),
          ),
        },
      ];

      const service = yield* TextGeneration.make.pipe(
        Effect.provide(
          Layer.mergeAll(
            layerProviderInstanceRegistry(instances),
            layerEmptySourceControlRegistry,
            ProviderInstallationGate.layer,
          ).pipe(Layer.provideMerge(ServerSettings.layerTest({}))),
        ),
      );

      const input = {
        cwd: "/tmp",
        message: "hello",
        linkedContext: "",
        modelSelection: { instanceId: codexId, model: "gpt-5.4-mini" },
      };

      const firstResult = yield* service.generateThreadTitle(input);
      expect(firstResult).toEqual({ title: "Recovered title" });
      expect(calls.map((selection) => selection.instanceId)).toEqual([codexId, claudeId]);
      yield* Deferred.await(firstRefreshDone);
      expect(refreshCount).toBe(1);

      // Within the 60s cooldown window, another ENOENT failure still falls back without re-triggering refresh.
      const secondResult = yield* service.generateThreadTitle(input);
      expect(secondResult).toEqual({ title: "Recovered title" });
      expect(refreshCount).toBe(1);

      // Once the cooldown elapses, stale snapshot self-healing triggers again.
      yield* TestClock.adjust("61 seconds");
      const thirdResult = yield* service.generateThreadTitle(input);
      expect(thirdResult).toEqual({ title: "Recovered title" });
      yield* Deferred.await(secondRefreshDone);
      expect(refreshCount).toBe(2);
    }),
);

it.effect(
  "returns the primary provider's original error when all runtime fallback providers fail without retrying failed instances",
  () =>
    Effect.gen(function* () {
      const codexId = ProviderInstanceId.make("codex");
      const claudeId = ProviderInstanceId.make("claudeAgent");
      const cursorId = ProviderInstanceId.make("cursor");
      const piId = ProviderInstanceId.make("pi");
      const calls: ModelSelection[] = [];

      const makeBroken = (
        instanceId: ProviderInstanceId,
        driver: ProviderDriverKind,
        detail: string,
      ): ProviderInstance => ({
        instanceId,
        driverKind: driver,
        continuationIdentity: { driverKind: driver, continuationKey: instanceId },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(makeReadySnapshot(instanceId, driver)),
        orchestrationAdapter: makeTestOrchestrationAdapter(instanceId, driver),
        textGeneration: makeFailingTextGeneration(
          calls,
          (operation) => new TextGenerationError({ operation, detail }),
        ),
      });

      const instances: ProviderInstance[] = [
        makeBroken(codexId, ProviderDriverKind.make("codex"), "Primary codex ENOENT failure"),
        makeBroken(
          claudeId,
          ProviderDriverKind.make("claudeAgent"),
          "Claude runtime fallback failure",
        ),
        makeBroken(cursorId, ProviderDriverKind.make("cursor"), "Cursor runtime fallback failure"),
        makeBroken(piId, ProviderDriverKind.make("pi"), "Pi should not be reached beyond cap"),
      ];

      const service = yield* TextGeneration.make.pipe(
        Effect.provide(
          Layer.mergeAll(
            layerProviderInstanceRegistry(instances),
            layerEmptySourceControlRegistry,
            ProviderInstallationGate.layer,
          ).pipe(
            Layer.provideMerge(
              ServerSettings.layerTest({
                providerInstances: {
                  [cursorId]: {
                    driver: ProviderDriverKind.make("cursor"),
                    enabled: true,
                    config: {},
                  },
                  [piId]: {
                    driver: ProviderDriverKind.make("pi"),
                    enabled: true,
                    config: {},
                  },
                },
              }),
            ),
          ),
        ),
      );

      const error = yield* Effect.flip(
        service.generateThreadTitle({
          cwd: "/tmp",
          message: "hello",
          linkedContext: "",
          modelSelection: { instanceId: codexId, model: "gpt-5.4-mini" },
        }),
      );

      expect(error.detail).toBe("Primary codex ENOENT failure");
      // Primary + at most 2 cross-instance fallbacks, each attempted once.
      expect(calls.map((selection) => selection.instanceId)).toEqual([codexId, claudeId, cursorId]);
    }),
);

it.effect(
  "generateReviewGuide runtime fallback only selects instances that can investigate the checkout",
  () =>
    Effect.gen(function* () {
      const codexId = ProviderInstanceId.make("codex");
      const opencodeId = ProviderInstanceId.make("opencode");
      const claudeId = ProviderInstanceId.make("claudeAgent");
      const codexDriver = ProviderDriverKind.make("codex");
      const opencodeDriver = ProviderDriverKind.make("opencode");
      const claudeDriver = ProviderDriverKind.make("claudeAgent");
      const calls: ModelSelection[] = [];

      const codex: ProviderInstance = {
        instanceId: codexId,
        driverKind: codexDriver,
        continuationIdentity: { driverKind: codexDriver, continuationKey: codexId },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(makeReadySnapshot(codexId, codexDriver)),
        orchestrationAdapter: makeTestOrchestrationAdapter(codexId, codexDriver),
        investigatesCheckout: true,
        textGeneration: makeFailingTextGeneration(
          calls,
          (operation) =>
            new TextGenerationError({
              operation,
              detail: "Codex could not list its MCP servers to turn them off for this request.",
            }),
        ),
      };
      const opencode: ProviderInstance = {
        instanceId: opencodeId,
        driverKind: opencodeDriver,
        continuationIdentity: { driverKind: opencodeDriver, continuationKey: opencodeId },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(makeReadySnapshot(opencodeId, opencodeDriver)),
        orchestrationAdapter: makeTestOrchestrationAdapter(opencodeId, opencodeDriver),
        investigatesCheckout: false,
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ stops: [] }), {
          investigatesCheckout: false,
        }),
      };
      const claude: ProviderInstance = {
        instanceId: claudeId,
        driverKind: claudeDriver,
        continuationIdentity: { driverKind: claudeDriver, continuationKey: claudeId },
        displayName: undefined,
        enabled: true,
        snapshot: makeStaticSnapshot(makeReadySnapshot(claudeId, claudeDriver)),
        orchestrationAdapter: makeTestOrchestrationAdapter(claudeId, claudeDriver),
        investigatesCheckout: true,
        textGeneration: makeRecordingTextGeneration(calls, JSON.stringify({ stops: [] })),
      };

      const serviceWith = (instances: ReadonlyArray<ProviderInstance>) =>
        TextGeneration.make.pipe(
          Effect.provide(
            Layer.mergeAll(
              layerProviderInstanceRegistry(instances),
              layerEmptySourceControlRegistry,
              ProviderInstallationGate.layer,
            ).pipe(
              Layer.provideMerge(
                ServerSettings.layerTest({
                  providerInstances: {
                    [opencodeId]: {
                      driver: opencodeDriver,
                      enabled: true,
                      config: {},
                    },
                  },
                }),
              ),
            ),
          ),
        );

      const input = {
        cwd: "/tmp",
        projectCwd: "/tmp",
        number: 42,
        title: "Review runtime fallback",
        description: "",
        baseBranch: "main",
        baseCommit: "abc",
        settledReview: "",
        modelSelection: { instanceId: codexId, model: "gpt-5.4-mini" },
      };

      // Skips non-investigating opencode and falls back to investigating claudeAgent.
      yield* (yield* serviceWith([codex, opencode, claude])).generateReviewGuide(input);
      expect(calls.map((selection) => selection.instanceId)).toEqual([codexId, claudeId]);

      // When only non-investigating opencode remains, fails with codex's original error without calling opencode.
      calls.length = 0;
      const failure = yield* Effect.flip(
        (yield* serviceWith([codex, opencode])).generateReviewGuide(input),
      );
      expect(failure.detail).toContain("could not list its MCP servers");
      expect(calls.map((selection) => selection.instanceId)).toEqual([codexId]);
    }),
);
