// fork: what the composer's context details show beyond the total: the prompt cache of the last
// request, and what the context window is made of. Shared by web and mobile.
import type {
  ContextBreakdownCategoryId,
  ContextBreakdownCategoryKind,
  ContextBreakdownItem,
  ThreadContextBreakdown,
} from "@t3tools/contracts";

import { latestProviderTurnTokenUsage } from "../../state/contextWindow.ts";
import type { ThreadStructure } from "../../state/models.ts";

/** Providers that can say what their context is made of; the others show the total only. */
const BREAKDOWN_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "codex"]);

export function supportsContextBreakdown(driver: string | null): boolean {
  return driver !== null && BREAKDOWN_DRIVERS.has(driver);
}

/** The prompt cache of the last request, in tokens; null where the provider does not report it. */
export interface ContextDetails {
  readonly driver: string | null;
  readonly promptTokens: number | null;
  readonly cacheReadTokens: number | null;
  /** Null for a provider that does not report what a request wrote to the cache. */
  readonly cacheWriteTokens: number | null;
  readonly uncachedTokens: number | null;
  /** Read over prompt, with one decimal. */
  readonly hitPercent: number | null;
}

const roundTenth = (value: number) => Math.round(value * 10) / 10;

export function deriveThreadContextDetails(
  projection: Pick<
    ThreadStructure,
    "thread" | "contextTransfers" | "providerThreads" | "providerTurns"
  >,
): ContextDetails {
  const providerThread = projection.providerThreads.find(
    (thread) => thread.id === projection.thread.activeProviderThreadId,
  );
  const driver = providerThread?.driver ?? null;
  const usage = latestProviderTurnTokenUsage(projection.providerTurns, projection, providerThread);
  const prompt = usage?.inputTokens;
  if (
    usage === null ||
    prompt === undefined ||
    prompt <= 0 ||
    usage.cachedInputTokens === undefined
  ) {
    return {
      driver,
      promptTokens: null,
      cacheReadTokens: null,
      cacheWriteTokens: null,
      uncachedTokens: null,
      hitPercent: null,
    };
  }
  const read = Math.min(usage.cachedInputTokens, prompt);
  const write = usage.cacheCreationInputTokens ?? null;
  return {
    driver,
    promptTokens: prompt,
    cacheReadTokens: read,
    cacheWriteTokens: write,
    uncachedTokens: Math.max(0, prompt - read - (write ?? 0)),
    // Rounded down, so a prompt with anything uncached never reads 100%.
    hitPercent: Math.floor((read / prompt) * 1000) / 10,
  };
}

/** A color slot per kind of row; each app maps a slot to its own palette. */
export type ContextCategoryTone =
  | "violet"
  | "orange"
  | "green"
  | "yellow"
  | "pink"
  | "red"
  | "blue"
  | "teal"
  | "slate";

const TONES: Readonly<Record<ContextBreakdownCategoryId, ContextCategoryTone>> = {
  system_prompt: "violet",
  system_tools: "orange",
  system_tools_deferred: "orange",
  mcp_tools: "green",
  mcp_tools_deferred: "green",
  mcp_instructions: "teal",
  custom_agents: "red",
  memory_files: "yellow",
  skills: "pink",
  messages: "blue",
  tool_calls: "teal",
  reasoning: "red",
  autocompact_buffer: "slate",
  compact_buffer: "slate",
  free_space: "slate",
  other: "slate",
};

type ItemList = "memoryFiles" | "skills" | "agents" | "mcpTools";

const LIST_OF: Partial<Record<ContextBreakdownCategoryId, ItemList>> = {
  memory_files: "memoryFiles",
  skills: "skills",
  custom_agents: "agents",
  mcp_tools: "mcpTools",
};

export interface ContextBreakdownRow {
  readonly id: ContextBreakdownCategoryId;
  readonly kind: ContextBreakdownCategoryKind;
  readonly tone: ContextCategoryTone;
  readonly tokens: number;
  /** Of the window, with one decimal. Null for a row loaded on demand, which takes no room yet. */
  readonly percent: number | null;
  readonly count: number | null;
  readonly items: ReadonlyArray<ContextBreakdownItem>;
}

export interface ContextBreakdownSegment {
  readonly id: ContextBreakdownCategoryId;
  readonly tone: ContextCategoryTone;
  readonly hatched: boolean;
  /** Of the whole bar, which is the window. */
  readonly widthPercent: number;
}

export interface ContextBreakdownView {
  readonly rows: ReadonlyArray<ContextBreakdownRow>;
  readonly segments: ReadonlyArray<ContextBreakdownSegment>;
  /** Sized from the session file and scaled to the provider's total. */
  readonly estimated: boolean;
  /** A short-lived copy of the session counted this, which holds no MCP tools. */
  readonly mcpNotCounted: boolean;
}

export function buildContextBreakdownView(breakdown: ThreadContextBreakdown): ContextBreakdownView {
  const window = breakdown.maxTokens;
  const percentOf = (tokens: number) =>
    window > 0 ? roundTenth(Math.min(100, (tokens / window) * 100)) : 0;
  const rows = breakdown.categories
    .filter((category) => category.tokens > 0 || category.kind === "deferred" || category.count)
    .map((category): ContextBreakdownRow => {
      const list = LIST_OF[category.id];
      return {
        id: category.id,
        kind: category.kind,
        tone: TONES[category.id],
        tokens: category.tokens,
        percent: category.kind === "deferred" ? null : percentOf(category.tokens),
        count: category.count ?? null,
        items: list === undefined ? [] : breakdown[list],
      };
    });
  const segments = rows
    .filter((row) => (row.kind === "used" || row.kind === "buffer") && row.tokens > 0)
    .map((row): ContextBreakdownSegment => ({
      id: row.id,
      tone: row.tone,
      hatched: row.kind === "buffer",
      widthPercent: window > 0 ? Math.min(100, (row.tokens / window) * 100) : 0,
    }));
  return {
    rows,
    segments,
    estimated: breakdown.basis === "estimated",
    mcpNotCounted: breakdown.source === "resumed",
  };
}
