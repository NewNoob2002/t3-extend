// fork: what a thread's context window is made of, read when someone asks for it.
import {
  ThreadContextBreakdownError,
  type ThreadContextBreakdown,
  type ThreadContextBreakdownInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";

const isBreakdownError = Schema.is(ThreadContextBreakdownError);

/**
 * A running session answers first, since it holds everything the agent has loaded. Without one
 * the provider's adapter reconstructs the answer from the conversation it saved.
 */
export class ContextBreakdown extends Context.Service<
  ContextBreakdown,
  {
    readonly get: (
      input: ThreadContextBreakdownInput,
    ) => Effect.Effect<ThreadContextBreakdown, ThreadContextBreakdownError>;
  }
>()("t3/fork/contextBreakdown/ContextBreakdown") {}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagement.ThreadManagementService;
  const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
  const adapters = yield* ProviderAdapterRegistry.ProviderAdapterRegistryV2;

  const get = Effect.fn("ContextBreakdown.get")(
    function* (input: ThreadContextBreakdownInput) {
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
        const answered = yield* live.value.contextBreakdown({ providerThread });
        if (answered !== undefined) return answered;
      }
      const adapter = yield* adapters.get(providerThread.providerInstanceId);
      if (adapter.contextBreakdown === undefined) return yield* fail("unsupported")();
      return yield* adapter.contextBreakdown({
        threadId: input.threadId,
        providerThread,
        modelSelection: records.thread.modelSelection,
        cwd: providerSession?.cwd ?? records.thread.worktreePath ?? null,
      });
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError((cause) =>
          isBreakdownError(cause)
            ? cause
            : new ThreadContextBreakdownError({
                threadId: input.threadId,
                reason: "failed",
                cause,
              }),
        ),
      ),
  );

  return ContextBreakdown.of({ get });
});

export const layer = Layer.effect(ContextBreakdown, make);
