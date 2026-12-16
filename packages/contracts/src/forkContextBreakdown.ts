import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { AuthOrchestrationOperateScope, EnvironmentAuthorizationError } from "./auth.ts";
import { NonNegativeInt, ThreadId } from "./baseSchemas.ts";

// fork: what the context window of a thread is made of. It is asked for on demand, when someone
// opens the composer's context details, and never pushed with thread events. Claude answers from
// its own `/context` data; Codex is estimated from its session transcript.

export const FORK_CONTEXT_BREAKDOWN_WS_METHODS = {
  get: "threads.getContextBreakdown",
} as const;

/** The most rows one list (skills, MCP tools, ...) carries; the rest are counted, not sent. */
export const CONTEXT_BREAKDOWN_MAX_ITEMS = 300;

/**
 * `earlier_history` is what a continued session's file does not hold: the total minus the parts
 * sized from the file. `other` stands for a row a newer provider version adds.
 */
export const ContextBreakdownCategoryId = Schema.Literals([
  "system_prompt",
  "system_tools",
  "system_tools_deferred",
  "mcp_tools",
  "mcp_tools_deferred",
  "mcp_instructions",
  "custom_agents",
  "memory_files",
  "skills",
  "messages",
  "tool_calls",
  "reasoning",
  "earlier_history",
  "autocompact_buffer",
  "compact_buffer",
  "free_space",
  "other",
]);
export type ContextBreakdownCategoryId = typeof ContextBreakdownCategoryId.Type;

/** `used` fills the window, `free` is what is left, `buffer` is reserved, `deferred` is loaded on demand. */
export const ContextBreakdownCategoryKind = Schema.Literals(["used", "free", "buffer", "deferred"]);
export type ContextBreakdownCategoryKind = typeof ContextBreakdownCategoryKind.Type;

export const ContextBreakdownCategory = Schema.Struct({
  id: ContextBreakdownCategoryId,
  kind: ContextBreakdownCategoryKind,
  tokens: NonNegativeInt,
  /** How many entries sit behind the row, when it has a list. */
  count: Schema.optional(NonNegativeInt),
  /** The provider's own name for a row this version has no `id` for. */
  label: Schema.optional(Schema.String.check(Schema.isMaxLength(128))),
});
export type ContextBreakdownCategory = typeof ContextBreakdownCategory.Type;

export const ContextBreakdownItem = Schema.Struct({
  name: Schema.String.check(Schema.isMaxLength(512)),
  /** Where it comes from: a file's kind, a skill's source, an MCP tool's server. */
  detail: Schema.optional(Schema.String.check(Schema.isMaxLength(512))),
  /** What the entry takes once it is loaded. */
  tokens: NonNegativeInt,
  /** Loaded on demand: `tokens` is what it would take, not what it takes now. */
  deferred: Schema.optional(Schema.Boolean),
});
export type ContextBreakdownItem = typeof ContextBreakdownItem.Type;

const ContextBreakdownItems = Schema.Array(ContextBreakdownItem).check(
  Schema.isMaxLength(CONTEXT_BREAKDOWN_MAX_ITEMS),
);

export const ThreadContextBreakdown = Schema.Struct({
  /** `estimated` numbers are sized from the transcript and scaled to the provider's own total. */
  basis: Schema.Literals(["exact", "estimated"]),
  /**
   * `live` is the running session; `resumed` a short-lived copy of it, which does not hold the
   * MCP tools; `transcript` the provider's session file.
   */
  source: Schema.Literals(["live", "resumed", "transcript"]),
  provider: Schema.optional(Schema.Literal("antigravity")),
  model: Schema.NullOr(Schema.String.check(Schema.isMaxLength(256))),
  totalTokens: NonNegativeInt,
  maxTokens: NonNegativeInt,
  categories: Schema.Array(ContextBreakdownCategory).check(Schema.isMaxLength(32)),
  memoryFiles: ContextBreakdownItems,
  skills: ContextBreakdownItems,
  agents: ContextBreakdownItems,
  mcpTools: ContextBreakdownItems,
  generatedAt: Schema.String,
});
export type ThreadContextBreakdown = typeof ThreadContextBreakdown.Type;

export const ThreadContextBreakdownInput = Schema.Struct({
  threadId: ThreadId,
  /** Skips the answer kept since the thread's last turn began. */
  refresh: Schema.optional(Schema.Boolean),
});
export type ThreadContextBreakdownInput = typeof ThreadContextBreakdownInput.Type;

const THREAD_CONTEXT_BREAKDOWN_ERROR_REASONS = [
  "not_found",
  "unsupported",
  "no_session",
  "starting",
  "too_large",
  "timeout",
  "failed",
] as const;

export class ThreadContextBreakdownError extends Schema.TaggedError<ThreadContextBreakdownError>()(
  "ThreadContextBreakdownError",
  {
    threadId: ThreadId,
    reason: Schema.Literals(THREAD_CONTEXT_BREAKDOWN_ERROR_REASONS),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not_found":
        return "This thread is no longer here.";
      case "unsupported":
        return "This agent cannot break its context down.";
      case "no_session":
        return "This thread has not run yet, so it has no context to break down.";
      case "starting":
        return "The agent is still starting. Try again in a few seconds.";
      case "too_large":
        return "This conversation's session file is too large to read.";
      case "timeout":
        return "Reading the context took too long.";
      case "failed":
        return "Could not read what the context is made of.";
    }
  }
}

const WsThreadContextBreakdownRpc = Rpc.make(FORK_CONTEXT_BREAKDOWN_WS_METHODS.get, {
  payload: ThreadContextBreakdownInput,
  success: ThreadContextBreakdown,
  error: Schema.Union([ThreadContextBreakdownError, EnvironmentAuthorizationError]),
});

export const FORK_CONTEXT_BREAKDOWN_RPCS = [WsThreadContextBreakdownRpc] as const;

/** It can start a short-lived agent process that counts tokens through the provider, so it takes the operate grant. */
export const FORK_CONTEXT_BREAKDOWN_GUARDED_RPC_SCOPES = {
  [FORK_CONTEXT_BREAKDOWN_WS_METHODS.get]: AuthOrchestrationOperateScope,
} as const;
