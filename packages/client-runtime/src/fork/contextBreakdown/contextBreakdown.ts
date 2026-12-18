// fork: what the composer's context details show beyond the total: the prompt cache of the last
// request, and what the context window is made of. Shared by web and mobile.
import type {
  OrchestrationV2ProviderTurn,
  OrchestrationV2ProviderTurnTokenUsage,
  ContextBreakdownCategory,
  ContextBreakdownCategoryId,
  ContextBreakdownCategoryKind,
  ContextBreakdownItem,
  ThreadContextBreakdown,
} from "@t3tools/contracts";

import { keptProviderTurns, latestProviderTurnTokenUsage } from "../../state/contextWindow.ts";
import type { ThreadStructure } from "../../state/models.ts";

const BREAKDOWN_DRIVERS: ReadonlySet<string> = new Set(["claudeAgent", "codex", "antigravity"]);

export function supportsContextBreakdown(driver: string | null): boolean {
  return driver !== null && BREAKDOWN_DRIVERS.has(driver);
}

/** The prompt cache of the last request, in tokens; null where the provider does not report it. */
export interface ContextDetails extends CacheDetails {
  readonly lastTurn?: Pick<
    OrchestrationV2ProviderTurn,
    "model" | "turnTokenUsage" | "modelObservation"
  >;
  readonly driver: string | null;
}

export interface CacheDetails {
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
    "thread" | "contextTransfers" | "providerThreads" | "providerTurns" | "runs" | "attempts"
  >,
): ContextDetails {
  const providerThread = projection.providerThreads.find(
    (thread) => thread.id === projection.thread.activeProviderThreadId,
  );
  const driver = providerThread?.driver ?? null;
  const turns = keptProviderTurns(projection);
  const completed =
    providerThread &&
    turns.findLast(
      (turn) => turn.providerThreadId === providerThread.id && turn.status === "completed",
    );
  const lastTurn =
    completed &&
    (completed.model ||
      completed.modelObservation ||
      completed.turnTokenUsage?.usageStatus === "complete")
      ? { lastTurn: completed }
      : {};
  const usage = latestProviderTurnTokenUsage(turns, projection, providerThread);
  return { driver, ...lastTurn, ...deriveCacheDetails(usage) };
}

export function deriveCacheDetails(
  usage: OrchestrationV2ProviderTurnTokenUsage | null | undefined,
): CacheDetails {
  const prompt = usage?.inputTokens;
  if (prompt === undefined || prompt <= 0 || usage?.cachedInputTokens === undefined) {
    return {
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
  earlier_history: "slate",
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
  /** Unique among the rows, since a provider may report several rows as `other`. */
  readonly key: string;
  readonly id: ContextBreakdownCategoryId;
  readonly kind: ContextBreakdownCategoryKind;
  readonly tone: ContextCategoryTone;
  /** The provider's own name for a row this app has no name for. */
  readonly label: string | null;
  readonly tokens: number;
  /** Of the window, with one decimal. Null for a row loaded on demand, which takes no room yet. */
  readonly percent: number | null;
  readonly count: number | null;
  readonly items: ReadonlyArray<ContextBreakdownItem>;
  /** Items counted but not listed, because the list is capped. */
  readonly moreItems: number;
  /** A part that exists but was not counted this time. It has no number to show. */
  readonly notCounted: boolean;
}

export interface ContextBreakdownSegment {
  readonly id: ContextBreakdownCategoryId;
  readonly tone: ContextCategoryTone;
  /** Of the whole bar, which is the window. */
  readonly widthPercent: number;
}

export interface ContextBreakdownView {
  readonly rows: ReadonlyArray<ContextBreakdownRow>;
  /** The used parts, from the left. Free space is what is left between them and the reserve. */
  readonly segments: ReadonlyArray<ContextBreakdownSegment>;
  /** The room kept for auto-compact, drawn at the far right end of the bar. Null when none. */
  readonly reserve: { readonly widthPercent: number } | null;
  /** Sized from the session file and scaled to the provider's total. */
  readonly estimated: boolean;
  readonly antigravity: boolean;
  /** A short-lived copy of the session counted this, which holds no MCP tools. */
  readonly mcpNotCounted: boolean;
  /** The session continues an earlier one whose parts are not known, only their total. */
  readonly hasEarlierHistory: boolean;
}

/**
 * `windowTokens` is the window the composer's ring is measured against. A provider may report a
 * smaller one (Claude with an auto-compact window), so free space is worked out again against it
 * and the rows add up to the total the header shows.
 */
export function buildContextBreakdownView(
  breakdown: ThreadContextBreakdown,
  windowTokens?: number,
): ContextBreakdownView {
  const window =
    windowTokens !== undefined && windowTokens > 0 ? windowTokens : breakdown.maxTokens;
  const percentOf = (tokens: number) =>
    window > 0 ? roundTenth(Math.min(100, (tokens / window) * 100)) : 0;
  const widthOf = (tokens: number) => (window > 0 ? Math.min(100, (tokens / window) * 100) : 0);

  const counted = breakdown.categories.filter(
    (category) => category.tokens > 0 || category.kind === "deferred" || category.count,
  );
  const used = counted.filter((category) => category.kind === "used");
  const deferred = counted.filter((category) => category.kind === "deferred");
  const buffer = counted.filter((category) => category.kind === "buffer");
  const reserveTokens = buffer.reduce((sum, category) => sum + category.tokens, 0);
  const usedTokens = used.reduce((sum, category) => sum + category.tokens, 0);
  const free: ReadonlyArray<ContextBreakdownCategory> =
    window === breakdown.maxTokens
      ? counted.filter((category) => category.kind === "free")
      : [
          {
            id: "free_space",
            kind: "free",
            tokens: Math.max(0, window - usedTokens - reserveTokens),
          },
        ];

  const toRow = (category: ContextBreakdownCategory): ContextBreakdownRow => {
    const list = LIST_OF[category.id];
    const listed = list === undefined ? [] : breakdown[list];
    // MCP tools sit in one list; the loaded ones and the ones fetched on demand are two rows.
    const items =
      category.id === "mcp_tools"
        ? listed.filter((item) => item.deferred !== true)
        : category.id === "mcp_tools_deferred"
          ? breakdown.mcpTools.filter((item) => item.deferred === true)
          : listed;
    const count = category.count ?? null;
    return {
      key: category.id,
      id: category.id,
      kind: category.kind,
      tone: TONES[category.id],
      label: category.label ?? null,
      tokens: category.tokens,
      percent: category.kind === "deferred" ? null : percentOf(category.tokens),
      count,
      items,
      moreItems: count === null ? 0 : Math.max(0, count - items.length),
      notCounted: false,
    };
  };

  const seen = new Map<string, number>();
  const rows = [...used, ...deferred, ...free, ...buffer].map((category) => {
    const row = toRow(category);
    const earlier = seen.get(row.id) ?? 0;
    seen.set(row.id, earlier + 1);
    return earlier === 0 ? row : { ...row, key: `${row.id}:${earlier}` };
  });
  const mcpNotCounted = breakdown.source === "resumed";
  if (mcpNotCounted && !rows.some((row) => row.id === "mcp_tools")) {
    const at = rows.findIndex((row) => row.kind === "free");
    rows.splice(at === -1 ? rows.length : at, 0, {
      key: "mcp_tools",
      id: "mcp_tools",
      kind: "used",
      tone: TONES.mcp_tools,
      label: null,
      tokens: 0,
      percent: null,
      count: null,
      items: [],
      moreItems: 0,
      notCounted: true,
    });
  }
  return {
    rows,
    segments: used
      .filter((category) => category.tokens > 0)
      .map((category): ContextBreakdownSegment => ({
        id: category.id,
        tone: TONES[category.id],
        widthPercent: widthOf(category.tokens),
      })),
    reserve: reserveTokens > 0 ? { widthPercent: widthOf(reserveTokens) } : null,
    estimated: breakdown.basis === "estimated",
    antigravity: breakdown.provider === "antigravity",
    mcpNotCounted,
    hasEarlierHistory: rows.some((row) => row.id === "earlier_history"),
  };
}
