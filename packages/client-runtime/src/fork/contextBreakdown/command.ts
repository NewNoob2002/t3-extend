// fork: asks the environment what a thread's context is made of. Only the details popover does,
// and only once the person has opened the breakdown.
import { FORK_CONTEXT_BREAKDOWN_WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../../connection/registry.ts";
import { createEnvironmentRpcCommand } from "../../state/runtime.ts";

export function createContextBreakdownCommand<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return createEnvironmentRpcCommand(runtime, {
    label: "environment-data:context-breakdown:get",
    tag: FORK_CONTEXT_BREAKDOWN_WS_METHODS.get,
  });
}
