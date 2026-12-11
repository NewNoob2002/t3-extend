// fork: context breakdown
import { createContextBreakdownCommand } from "@t3tools/client-runtime/fork/contextBreakdown/command";

import { connectionAtomRuntime } from "../../connection/runtime";

export const contextBreakdownCommand = createContextBreakdownCommand(connectionAtomRuntime);
