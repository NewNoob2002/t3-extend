// fork: what a thread's context window is made of, read when someone asks for it.
import {
  ThreadContextBreakdownError,
  type ModelSelection,
  type ThreadContextBreakdown,
  type ThreadContextBreakdownInput,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ProjectStore from "../../orchestration-v2/ProjectStore.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";

const isBreakdownError = Schema.is(ThreadContextBreakdownError);

/** A running process answers within seconds; a stuck one should not hold the popover open. */
const LIVE_TIMEOUT = "60 seconds";
/** The ceiling over everything one read does, including a short-lived process starting. */
const READ_TIMEOUT = "120 seconds";
/** Answers kept at once. A thread past this many others is read again. */
const MAX_CACHED_THREADS = 32;

/**
 * A running session answers first, then the provider's adapter. One read runs per thread at a
 * time, and its answer stays until the thread's next turn begins (a mid-turn one, until it ends).
 * `refresh` skips a kept answer, not a read that is already running.
 */
export class ContextBreakdown extends Context.Service<
  ContextBreakdown,
  {
    readonly get: (
      input: ThreadContextBreakdownInput,
    ) => Effect.Effect<ThreadContextBreakdown, ThreadContextBreakdownError>;
  }
>()("t3/fork/contextBreakdown/ContextBreakdown") {}

interface Settled {
  readonly key: string;
  readonly value: ThreadContextBreakdown;
}

interface InFlight {
  readonly key: string;
  readonly done: Deferred.Deferred<ThreadContextBreakdown, ThreadContextBreakdownError>;
}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const adapters = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;
  const projects = yield* ProjectStore.ProjectStoreV2;
  // Reads outlive the request that started them, so the answer is kept for the next asker.
  const scope = yield* Effect.scope;
  const settled = new Map<ThreadId, Settled>();
  const inFlight = new Map<ThreadId, InFlight>();

  const remember = (threadId: ThreadId, entry: Settled) => {
    settled.delete(threadId);
    settled.set(threadId, entry);
    const oldest = settled.keys().next();
    if (settled.size > MAX_CACHED_THREADS && oldest.done !== true) settled.delete(oldest.value);
  };

  /** The model the session runs on: the thread's choice, unless it moved to another instance since. */
  const sessionModel = (
    selected: ModelSelection,
    providerInstanceId: ModelSelection["instanceId"],
    sessionModelId: string | null | undefined,
  ): ModelSelection | undefined =>
    selected.instanceId === providerInstanceId
      ? selected
      : sessionModelId == null
        ? undefined
        : { instanceId: providerInstanceId, model: sessionModelId };

  const read = Effect.fn("ContextBreakdown.read")(function* (input: ThreadContextBreakdownInput) {
    const fail = (reason: ThreadContextBreakdownError["reason"]) => (cause?: unknown) =>
      new ThreadContextBreakdownError({
        threadId: input.threadId,
        reason,
        ...(cause === undefined ? {} : { cause }),
      });
    const records = yield* threads
      .getThreadRecords(input.threadId, ["providerThreads", "providerSessions"])
      .pipe(Effect.mapError(fail("not_found")));
    const providerThread =
      records.providerThreads.find(
        (candidate) => candidate.id === records.thread.activeProviderThreadId,
      ) ?? records.providerThreads.at(-1);
    if (providerThread === undefined || providerThread.nativeThreadRef == null) {
      return yield* fail("no_session")();
    }
    const providerSession = records.providerSessions.find(
      (candidate) => candidate.id === providerThread.providerSessionId,
    );
    const live =
      providerThread.providerSessionId === null
        ? Option.none()
        : yield* sessions.get(providerThread.providerSessionId);
    if (Option.isSome(live) && live.value.contextBreakdown !== undefined) {
      const answered = yield* live.value
        .contextBreakdown({ threadId: input.threadId, providerThread })
        .pipe(
          Effect.timeoutOrElse({
            duration: LIVE_TIMEOUT,
            orElse: () => Effect.fail(fail("timeout")()),
          }),
        );
      if (answered !== undefined) return answered;
    }
    const adapter = yield* adapters.get(providerThread.providerInstanceId);
    if (adapter.contextBreakdown === undefined) return yield* fail("unsupported")();
    const modelSelection = sessionModel(
      records.thread.modelSelection,
      providerThread.providerInstanceId,
      providerSession?.model,
    );
    if (modelSelection === undefined) return yield* fail("no_session")();
    const project = yield* projects.get(records.thread.projectId).pipe(
      Effect.map(Option.getOrUndefined),
      Effect.orElseSucceed(() => undefined),
    );
    const answer = yield* adapter.contextBreakdown({
      threadId: input.threadId,
      providerThread,
      modelSelection,
      cwd: providerSession?.cwd ?? records.thread.worktreePath ?? project?.workspaceRoot ?? null,
    });
    return answer;
  });

  /**
   * What names a state of the conversation: the provider thread, which turn it is on, and whether
   * that turn is running. The answer to a running turn is out of date once the turn ends.
   */
  const keyOf = Effect.fn("ContextBreakdown.key")(function* (threadId: ThreadId) {
    const records = yield* threads.getThreadRecords(threadId, ["providerThreads"]);
    const providerThread =
      records.providerThreads.find(
        (candidate) => candidate.id === records.thread.activeProviderThreadId,
      ) ?? records.providerThreads.at(-1);
    return providerThread === undefined
      ? "none"
      : `${providerThread.id}:${providerThread.lastRunOrdinal ?? 0}:${providerThread.status === "active" ? "running" : "idle"}`;
  });

  const get = Effect.fn("ContextBreakdown.get")(function* (input: ThreadContextBreakdownInput) {
    const key = yield* keyOf(input.threadId).pipe(
      Effect.mapError(
        (cause) =>
          new ThreadContextBreakdownError({
            threadId: input.threadId,
            reason: "not_found",
            cause,
          }),
      ),
    );
    const kept = settled.get(input.threadId);
    if (input.refresh !== true && kept?.key === key) return kept.value;
    const running = inFlight.get(input.threadId);
    if (running !== undefined && running.key === key) return yield* Deferred.await(running.done);

    const done = yield* Deferred.make<ThreadContextBreakdown, ThreadContextBreakdownError>();
    const entry: InFlight = { key, done };
    inFlight.set(input.threadId, entry);
    yield* read(input).pipe(
      Effect.timeoutOrElse({
        duration: READ_TIMEOUT,
        orElse: () =>
          Effect.fail(
            new ThreadContextBreakdownError({ threadId: input.threadId, reason: "timeout" }),
          ),
      }),
      Effect.mapError((cause) =>
        isBreakdownError(cause)
          ? cause
          : new ThreadContextBreakdownError({ threadId: input.threadId, reason: "failed", cause }),
      ),
      Effect.exit,
      Effect.flatMap((exit) =>
        Effect.sync(() => {
          if (inFlight.get(input.threadId) === entry) inFlight.delete(input.threadId);
          if (Exit.isSuccess(exit)) remember(input.threadId, { key, value: exit.value });
        }).pipe(Effect.andThen(Deferred.done(done, exit))),
      ),
      Effect.forkIn(scope),
    );
    return yield* Deferred.await(done);
  });

  return ContextBreakdown.of({ get });
});

export const layer = Layer.effect(ContextBreakdown, make);
