// fork: Claude's `/context` data in the shape the composer's context details draw.
import {
  CONTEXT_BREAKDOWN_MAX_ITEMS,
  type ContextBreakdownCategory,
  type ContextBreakdownCategoryId,
  type ContextBreakdownCategoryKind,
  type ContextBreakdownItem,
  type ThreadContextBreakdown,
} from "@t3tools/contracts";
import type { SDKControlGetContextUsageResponse } from "@anthropic-ai/claude-agent-sdk";

const KNOWN_CATEGORY_IDS: ReadonlySet<string> = new Set<ContextBreakdownCategoryId>([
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
  "autocompact_buffer",
  "compact_buffer",
  "free_space",
]);

/** What a short-lived process, which starts no MCP servers, cannot say anything true about. */
const MCP_CATEGORY_IDS: ReadonlySet<string> = new Set([
  "mcp_tools",
  "mcp_tools_deferred",
  "mcp_instructions",
]);

const tokenCount = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.round(value) : 0;

const clip = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);

/** Largest first, so the cap keeps what matters. */
function topItems(items: ReadonlyArray<ContextBreakdownItem>): ReadonlyArray<ContextBreakdownItem> {
  return items.toSorted((a, b) => b.tokens - a.tokens).slice(0, CONTEXT_BREAKDOWN_MAX_ITEMS);
}

/** A CLI that predates `kind` still names the row, so the id says what it is. */
function kindOf(
  category: SDKControlGetContextUsageResponse["categories"][number],
): ContextBreakdownCategoryKind {
  if (category.kind === "used" || category.kind === "free") return category.kind;
  if (category.kind === "buffer" || category.kind === "deferred") return category.kind;
  if (category.id === "free_space") return "free";
  if (category.id === "autocompact_buffer" || category.id === "compact_buffer") return "buffer";
  return category.isDeferred === true || category.id?.endsWith("_deferred") === true
    ? "deferred"
    : "used";
}

/**
 * A row is classified by the `id` and `kind` Claude reports, never by its English name. A row a
 * newer Claude adds, or an older one never labelled, comes through as `other` with Claude's own
 * name for it, so the person still sees what it is.
 */
export function claudeContextBreakdown(
  usage: SDKControlGetContextUsageResponse,
  source: "live" | "resumed",
  generatedAt: string,
): ThreadContextBreakdown {
  const withoutMcp = source === "resumed";
  const memoryFiles = (usage.memoryFiles ?? []).map((file): ContextBreakdownItem => ({
    name: clip(file.path, 512),
    detail: clip(file.type, 512),
    tokens: tokenCount(file.tokens),
  }));
  const skills = (usage.skills?.skillFrontmatter ?? []).map((skill): ContextBreakdownItem => ({
    name: clip(skill.name, 512),
    detail: clip(skill.pluginName ?? skill.source, 512),
    tokens: tokenCount(skill.tokens),
  }));
  const agents = (usage.agents ?? []).map((agent): ContextBreakdownItem => ({
    name: clip(agent.agentType, 512),
    detail: clip(agent.source, 512),
    tokens: tokenCount(agent.tokens),
  }));
  const mcpTools = withoutMcp
    ? []
    : (usage.mcpTools ?? []).map((tool): ContextBreakdownItem => ({
        name: clip(tool.name, 512),
        detail: clip(tool.serverName, 512),
        tokens: tokenCount(tool.tokens),
        ...(tool.isLoaded === false ? { deferred: true } : {}),
      }));
  const counts = new Map<string, number>([
    ["memory_files", memoryFiles.length],
    ["skills", skills.length],
    ["custom_agents", agents.length],
    ["mcp_tools", mcpTools.filter((tool) => tool.deferred !== true).length],
    ["mcp_tools_deferred", mcpTools.filter((tool) => tool.deferred === true).length],
  ]);
  const categories = usage.categories
    .filter(
      (category) => !(withoutMcp && category.id !== undefined && MCP_CATEGORY_IDS.has(category.id)),
    )
    .map((category): ContextBreakdownCategory => {
      const known = category.id !== undefined && KNOWN_CATEGORY_IDS.has(category.id);
      const id: ContextBreakdownCategoryId = known ? category.id! : "other";
      const count = counts.get(id);
      return {
        id,
        kind: kindOf(category),
        tokens: tokenCount(category.tokens),
        ...(count === undefined || count === 0 ? {} : { count }),
        ...(known || category.name === undefined ? {} : { label: clip(category.name, 128) }),
      };
    });
  return {
    basis: "exact",
    source,
    model: usage.model === "" ? null : clip(usage.model, 256),
    totalTokens: tokenCount(usage.totalTokens),
    maxTokens: tokenCount(usage.maxTokens),
    categories,
    memoryFiles: topItems(memoryFiles),
    skills: topItems(skills),
    agents: topItems(agents),
    mcpTools: topItems(mcpTools),
    generatedAt,
  };
}
