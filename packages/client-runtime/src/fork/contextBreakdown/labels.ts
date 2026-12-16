// fork: the words of the context breakdown, shared by web and mobile.
import type { Translator } from "../../i18n/store.ts";
import type { ContextBreakdownCategoryId, ThreadContextBreakdownError } from "@t3tools/contracts";

/** A row's name: the provider's own for a part this app has no name for. */
export function rowLabel(
  t: Translator,
  row: { readonly id: ContextBreakdownCategoryId; readonly label: string | null },
): string {
  return row.id === "other" && row.label !== null ? row.label : categoryLabel(t, row.id);
}

function categoryLabel(t: Translator, id: ContextBreakdownCategoryId): string {
  switch (id) {
    case "system_prompt":
      return t("System prompt");
    case "system_tools":
      return t("System tools");
    case "system_tools_deferred":
      return t("System tools (on demand)");
    case "mcp_tools":
      return t("MCP tools");
    case "mcp_tools_deferred":
      return t("MCP tools (on demand)");
    case "mcp_instructions":
      return t("MCP instructions");
    case "custom_agents":
      return t("Custom agents");
    case "memory_files":
      return t("Memory files");
    case "skills":
      return t("Skills");
    case "messages":
      return t("Messages");
    case "tool_calls":
      return t("Tool calls and results");
    case "reasoning":
      return t("Reasoning");
    case "earlier_history":
      return t("Earlier history (not recorded)");
    case "autocompact_buffer":
      return t("Auto-compact reserve");
    case "compact_buffer":
      return t("Compaction reserve");
    case "free_space":
      return t("Free space");
    case "other":
      return t("Other");
  }
}

export function breakdownFailureLabel(
  t: Translator,
  reason: ThreadContextBreakdownError["reason"],
): string {
  switch (reason) {
    case "not_found":
      return t("This thread is no longer here.");
    case "no_session":
      return t("Send a message first. There is nothing to break down yet.");
    case "unsupported":
      return t("This agent can't break its context down.");
    case "starting":
      return t("The agent is still starting. Try again in a few seconds.");
    case "too_large":
      return t("The conversation's record is too long to estimate its parts.");
    case "timeout":
      return t("Reading the context took too long.");
    case "failed":
      return t("Could not read what the context is made of.");
  }
}

export function breakdownSourceLabel(
  t: Translator,
  estimated: boolean,
  antigravity = false,
): string {
  if (antigravity)
    return t("Estimated from the latest Antigravity context breakdown, scaled to the input size.");
  return estimated
    ? t(
        "Estimated. The total and reasoning are what Codex reported for its last request; the rest is sized from the length of the content in its session file. Tool definitions are what is left of a request's input, and show only when the file holds the whole history.",
      )
    : t(
        "Numbers from Claude Code. Its /context command counts tool definitions under messages; here they are listed on their own. On-demand rows read higher than a standalone /context because T3 sessions also load T3's own MCP tools. The total is the same.",
      );
}

export function breakdownMcpNotCountedLabel(t: Translator): string {
  return t(
    "MCP tools weren't counted, because this session has been idle. Send a message, then look again for the full number.",
  );
}

export function breakdownEarlierHistoryLabel(t: Translator): string {
  return t(
    "This conversation continues an earlier one. Only the total is known for the earlier part, so it can't be split.",
  );
}
