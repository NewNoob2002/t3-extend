// fork: context breakdown. Asks the environment once when the breakdown is shown, and again on request.
// The same file sits in apps/mobile/src/fork/contextBreakdown; change both together.
import { RegistryContext } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  ThreadContextBreakdownError,
  type EnvironmentId,
  type ThreadContextBreakdown,
  type ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useContext, useEffect, useState } from "react";

import { contextBreakdownCommand } from "./contextBreakdownCommand";

export type ContextBreakdownState =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly breakdown: ThreadContextBreakdown }
  | { readonly status: "error"; readonly reason: ThreadContextBreakdownError["reason"] };

const isBreakdownError = Schema.is(ThreadContextBreakdownError);

/** Mount it under a key that names the thread, so a new thread starts from `loading`. */
export function useContextBreakdown(environmentId: EnvironmentId, threadId: ThreadId) {
  const registry = useContext(RegistryContext);
  const [state, setState] = useState<ContextBreakdownState>({ status: "loading" });
  const [requested, setRequested] = useState(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server, an external system, what the context is made of
  useEffect(() => {
    const controller = new AbortController();
    void runAtomCommand(
      registry,
      contextBreakdownCommand,
      // The first ask may be answered from what the server already read this turn; a refresh may not.
      { environmentId, input: { threadId, refresh: requested > 0 } },
      { reportFailure: false, reportDefect: false, signal: controller.signal },
    ).then((result) => {
      if (controller.signal.aborted || isAtomCommandInterrupted(result)) return;
      if (result._tag === "Success") {
        setState({ status: "ready", breakdown: result.value });
        return;
      }
      const failure = squashAtomCommandFailure(result);
      setState({ status: "error", reason: isBreakdownError(failure) ? failure.reason : "failed" });
    });
    return () => controller.abort();
  }, [registry, environmentId, threadId, requested]);

  const refresh = () => {
    setState({ status: "loading" });
    setRequested((count) => count + 1);
  };
  return { state, refresh };
}
