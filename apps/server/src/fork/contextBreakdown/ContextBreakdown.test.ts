import { assert, describe, it } from "@effect/vitest";
import {
  ProjectId,
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ThreadId,
  type ThreadContextBreakdown,
} from "@t3tools/contracts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ContextBreakdown from "./ContextBreakdown.ts";

const threadId = ThreadId.make("thread:breakdown");
const claude = ProviderInstanceId.make("claudeAgent");
const codex = ProviderInstanceId.make("codex");
const providerSessionId = ProviderSessionId.make("session:breakdown");
const breakdown = (source: ThreadContextBreakdown["source"]): ThreadContextBreakdown => ({
  basis: "exact",
  source,
  model: null,
  totalTokens: 1,
  maxTokens: 2,
  categories: [],
  memoryFiles: [],
  skills: [],
  agents: [],
  mcpTools: [],
  generatedAt: "2026-12-11T00:00:00.000Z",
});

interface Setup {
  /** What the running session answers; absent: no session. */
  readonly live?: ThreadContextBreakdown | undefined;
  readonly adapterAnswers?: boolean;
  readonly lastRunOrdinal?: number;
  readonly selected?: ProviderInstanceId;
  readonly sessionModel?: string | null;
  readonly worktreePath?: string | null;
  readonly sessionCwd?: string;
  readonly adapterGate?: Deferred.Deferred<void>;
}

/** A service over one thread whose state a test can move between reads. */
const harness = (setup: Setup) => {
  const state = { ordinal: setup.lastRunOrdinal ?? 1, adapterCalls: 0, seen: [] as unknown[] };
  const records = () => ({
    thread: {
      activeProviderThreadId: ProviderThreadId.make("pt"),
      modelSelection: { instanceId: setup.selected ?? claude, model: "haiku" },
      worktreePath: setup.worktreePath ?? null,
      projectId: ProjectId.make("project"),
    },
    providerThreads: [
      {
        id: ProviderThreadId.make("pt"),
        providerInstanceId: claude,
        providerSessionId,
        nativeThreadRef: { driver: "claudeAgent", nativeId: "native", strength: "strong" },
        lastRunOrdinal: state.ordinal,
        status: "idle",
      },
    ],
    providerSessions: [
      {
        id: providerSessionId,
        cwd: setup.sessionCwd,
        model: setup.sessionModel === undefined ? "session-model" : setup.sessionModel,
      },
    ],
  });
  const layer = ContextBreakdown.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadRecords: () => Effect.succeed(records() as never),
        }),
        Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({
          get: () =>
            Effect.succeed(
              setup.live === undefined
                ? Option.none()
                : (Option.some({ contextBreakdown: () => Effect.succeed(setup.live) }) as never),
            ),
        }),
        Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
          get: () =>
            Effect.succeed(
              (setup.adapterAnswers === false
                ? {}
                : {
                    contextBreakdown: (input: unknown) =>
                      Effect.gen(function* () {
                        state.adapterCalls += 1;
                        state.seen.push(input);
                        if (setup.adapterGate !== undefined)
                          yield* Deferred.await(setup.adapterGate);
                        return breakdown("resumed");
                      }),
                  }) as never,
            ),
        }),
        Layer.mock(ProjectStore.ProjectStoreV2)({
          get: () => Effect.succeed(Option.some({ workspaceRoot: "/project/root" }) as never),
        }),
      ),
    ),
  );
  const get = (refresh?: boolean) =>
    Effect.gen(function* () {
      return yield* (yield* ContextBreakdown.ContextBreakdown).get({
        threadId,
        ...(refresh === undefined ? {} : { refresh }),
      });
    }).pipe(Effect.provide(layer));
  return { state, layer, get };
};

describe("ContextBreakdown", () => {
  it.effect("prefers the live session, then the adapter, and refuses what has neither", () =>
    Effect.gen(function* () {
      assert.equal((yield* harness({ live: breakdown("live") }).get()).source, "live");
      assert.equal((yield* harness({ live: undefined }).get()).source, "resumed");
      const exit = yield* Effect.exit(harness({ adapterAnswers: false }).get());
      assert.isTrue(Exit.isFailure(exit));
      assert.include(JSON.stringify(exit), "unsupported");
    }),
  );

  it.effect("runs one read at a time per thread and keeps its answer until the next turn", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const { state, layer } = harness({ adapterGate: gate });
      yield* Effect.gen(function* () {
        const service = yield* ContextBreakdown.ContextBreakdown;
        const first = yield* Effect.forkChild(service.get({ threadId }));
        const second = yield* Effect.forkChild(service.get({ threadId }));
        const third = yield* Effect.forkChild(service.get({ threadId, refresh: true }));
        yield* Effect.yieldNow;
        yield* Deferred.succeed(gate, undefined);
        yield* Fiber.joinAll([first, second, third]);
        // Three askers, one process, refresh included: it only skips an answer already kept.
        assert.equal(state.adapterCalls, 1);

        yield* service.get({ threadId });
        assert.equal(state.adapterCalls, 1);
        yield* service.get({ threadId, refresh: true });
        assert.equal(state.adapterCalls, 2);
        // The next turn begins: what was kept describes an older conversation.
        state.ordinal += 1;
        yield* service.get({ threadId });
        assert.equal(state.adapterCalls, 3);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("keeps counting when the person stops waiting", () =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      const { state, layer } = harness({ adapterGate: gate });
      yield* Effect.gen(function* () {
        const service = yield* ContextBreakdown.ContextBreakdown;
        const first = yield* Effect.forkChild(service.get({ threadId }));
        yield* Effect.yieldNow;
        yield* Fiber.interrupt(first);
        yield* Deferred.succeed(gate, undefined);
        yield* service.get({ threadId });
        assert.equal(state.adapterCalls, 1);
      }).pipe(Effect.provide(layer));
    }),
  );

  it.effect("counts with the session's own model after the thread moved to another agent", () =>
    Effect.gen(function* () {
      const same = harness({});
      yield* same.get();
      assert.deepEqual((same.state.seen[0] as { modelSelection: unknown }).modelSelection, {
        instanceId: claude,
        model: "haiku",
      });
      const moved = harness({ selected: codex, sessionModel: "claude-haiku-5-5" });
      yield* moved.get();
      assert.deepEqual((moved.state.seen[0] as { modelSelection: unknown }).modelSelection, {
        instanceId: claude,
        model: "claude-haiku-5-5",
      });
      const unknown = yield* Effect.exit(harness({ selected: codex, sessionModel: null }).get());
      assert.include(JSON.stringify(unknown), "no_session");
    }),
  );

  it.effect("looks for the conversation where it ran, then in the worktree, then the project", () =>
    Effect.gen(function* () {
      const cwdOf = (h: ReturnType<typeof harness>) =>
        h.get().pipe(Effect.map(() => (h.state.seen[0] as { cwd: string | null }).cwd));
      assert.equal(
        yield* cwdOf(harness({ sessionCwd: "/session", worktreePath: "/wt" })),
        "/session",
      );
      assert.equal(yield* cwdOf(harness({ worktreePath: "/wt" })), "/wt");
      assert.equal(yield* cwdOf(harness({})), "/project/root");
    }),
  );
});
