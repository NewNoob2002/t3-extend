// fork: context breakdown. What the context window of a thread is made of, in the composer's
// context details: a colored bar, a row per part, and the lists behind memory files, skills,
// custom agents and MCP tools.
import {
  buildContextBreakdownView,
  type ContextBreakdownRow,
  type ContextCategoryTone,
} from "@t3tools/client-runtime/fork/contextBreakdown/contextBreakdown";
import type { Translator } from "@t3tools/client-runtime/i18n";
import type {
  ContextBreakdownCategoryId,
  EnvironmentId,
  ThreadContextBreakdown,
  ThreadId,
} from "@t3tools/contracts";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "~/components/ui/button";
import { RefreshIcon } from "~/components/ui/refresh-icon";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useT } from "~/hooks/useT";
import { cn } from "~/lib/utils";
import { useContextBreakdown } from "./useContextBreakdown";

const TONE_CLASS_NAME: Readonly<Record<ContextCategoryTone, string>> = {
  violet: "bg-violet-500",
  orange: "bg-orange-500",
  green: "bg-emerald-500",
  yellow: "bg-amber-400",
  pink: "bg-pink-400",
  red: "bg-red-500",
  blue: "bg-blue-500",
  teal: "bg-teal-500",
  slate: "bg-muted-foreground/50",
};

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

function Swatch(props: { readonly row: ContextBreakdownRow }) {
  const { row } = props;
  return (
    <span
      aria-hidden
      className={cn(
        "size-2.5 shrink-0 rounded-xs",
        row.kind === "free" && "border border-muted-foreground/50",
        row.kind === "deferred" && "border border-dashed border-muted-foreground/60",
        row.kind === "buffer" && "border border-muted-foreground/60 bg-muted-foreground/30",
        row.kind === "used" && TONE_CLASS_NAME[row.tone],
      )}
    />
  );
}

function BreakdownRow(props: {
  readonly row: ContextBreakdownRow;
  readonly estimated: boolean;
  readonly t: Translator;
}) {
  const { row, estimated, t } = props;
  const [open, setOpen] = useState(false);
  const approximate = estimated ? "~" : "";
  const expandable = row.items.length > 0;
  const label = categoryLabel(t, row.id);
  return (
    <li className="flex flex-col">
      <div className="flex items-center gap-2">
        <Swatch row={row} />
        {expandable ? (
          <button
            type="button"
            aria-expanded={open}
            aria-label={label}
            className="flex min-w-0 flex-1 items-center gap-1 text-start text-foreground"
            onClick={() => setOpen((value) => !value)}
          >
            <span className="truncate">{label}</span>
            {row.count === null ? null : (
              <span className="text-muted-foreground tabular-nums">{row.count}</span>
            )}
            <ChevronRightIcon
              aria-hidden
              className={cn("size-3 shrink-0 text-muted-foreground", open && "rotate-90")}
            />
          </button>
        ) : (
          <span className="min-w-0 flex-1 truncate text-foreground">{label}</span>
        )}
        <span className="text-end tabular-nums text-foreground">
          {row.kind === "deferred" ? "-" : `${approximate}${formatTokens(row.tokens)}`}
        </span>
        <span className="w-11 text-end tabular-nums text-muted-foreground">
          {row.percent === null ? "-" : `${row.percent.toFixed(1)}%`}
        </span>
      </div>
      {open ? (
        <ul className="ms-4.5 mt-1 flex max-h-36 flex-col gap-0.5 overflow-y-auto pe-1">
          {row.items.map((item) => (
            <li
              key={`${item.name}\u0000${item.detail ?? ""}`}
              className="flex items-baseline gap-2"
            >
              <Tooltip>
                <TooltipTrigger
                  render={<span className="min-w-0 flex-1 truncate text-muted-foreground" />}
                >
                  {item.name}
                </TooltipTrigger>
                <TooltipPopup side="left">
                  {item.detail === undefined ? item.name : `${item.name} (${item.detail})`}
                </TooltipPopup>
              </Tooltip>
              <span className="shrink-0 text-end tabular-nums text-muted-foreground">
                {item.tokens === null
                  ? t("On demand")
                  : `${approximate}${formatTokens(item.tokens)}`}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function SourceNote(props: { readonly breakdown: ThreadContextBreakdown; readonly t: Translator }) {
  const { breakdown, t } = props;
  const view = buildContextBreakdownView(breakdown);
  return (
    <div className="flex flex-col gap-1 text-muted-foreground" data-context-breakdown-source="">
      {view.mcpNotCounted ? (
        <span data-context-breakdown-mcp-note="">
          {t(
            "MCP tools weren't counted, because this session has been idle. Send a message, then look again for the full number.",
          )}
        </span>
      ) : null}
      <span>
        {view.estimated
          ? t(
              "Estimated. The total and reasoning are what Codex reported for its last request; the rest is sized from the length of the content in its session file, and tool definitions are worked out from its first request.",
            )
          : t("Numbers from Claude Code's /context.")}
      </span>
    </div>
  );
}

/** Mount it only once the breakdown is wanted: mounting is what asks the environment. */
export function ContextBreakdownSection(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onHide: () => void;
}) {
  const t = useT();
  const { state, refresh } = useContextBreakdown(props.environmentId, props.threadId);
  const view = state.status === "ready" ? buildContextBreakdownView(state.breakdown) : null;
  return (
    <div
      className="flex flex-col gap-2 border-t pt-2"
      data-context-breakdown=""
      aria-busy={state.status === "loading"}
    >
      {state.status === "loading" ? (
        <span className="text-muted-foreground">{t("Reading the context…")}</span>
      ) : null}
      {state.status === "error" ? (
        <span role="alert" className="text-warning-foreground">
          {state.reason === "not_found"
            ? t("This thread is no longer here.")
            : state.reason === "no_session"
              ? t("Send a message first. There is nothing to break down yet.")
              : state.reason === "unsupported"
                ? t("This agent can't break its context down.")
                : t("Could not read what the context is made of.")}
        </span>
      ) : null}
      {view !== null && state.status === "ready" ? (
        <>
          <div
            role="img"
            aria-label={t("Context breakdown")}
            className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
          >
            {view.segments.map((segment) => (
              <span
                key={segment.id}
                className={cn(
                  "h-full",
                  segment.hatched ? "bg-muted-foreground/30" : TONE_CLASS_NAME[segment.tone],
                )}
                style={{ width: `${segment.widthPercent}%` }}
              />
            ))}
          </div>
          <ul className="flex flex-col gap-1">
            {view.rows.map((row) => (
              <BreakdownRow key={row.id} row={row} estimated={view.estimated} t={t} />
            ))}
          </ul>
          <SourceNote breakdown={state.breakdown} t={t} />
        </>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          disabled={state.status === "loading"}
          onClick={refresh}
        >
          <RefreshIcon refreshing={state.status === "loading"} />
          {t("Refresh")}
        </Button>
        <Button type="button" size="xs" variant="ghost-muted" onClick={props.onHide}>
          {t("Hide breakdown")}
        </Button>
      </div>
    </div>
  );
}
