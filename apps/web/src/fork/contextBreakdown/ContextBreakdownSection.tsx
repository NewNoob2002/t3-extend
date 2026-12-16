// fork: context breakdown. What the context window of a thread is made of, in the composer's
// context details: a colored bar, a row per part, and the lists behind memory files, skills,
// custom agents and MCP tools.
import {
  buildContextBreakdownView,
  type ContextBreakdownRow,
  type ContextBreakdownView,
  type ContextCategoryTone,
} from "@t3tools/client-runtime/fork/contextBreakdown/contextBreakdown";
import {
  breakdownEarlierHistoryLabel,
  breakdownFailureLabel,
  breakdownMcpNotCountedLabel,
  breakdownSourceLabel,
  rowLabel,
} from "@t3tools/client-runtime/fork/contextBreakdown/labels";
import type { Translator } from "@t3tools/client-runtime/i18n";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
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

/** Static diagonal stripes in the text color: the room kept for auto-compact, in the bar and the legend. */
const RESERVE_STRIPES = {
  backgroundImage: "repeating-linear-gradient(135deg, currentColor 0 1px, transparent 1px 4px)",
} as const;

function Swatch(props: { readonly row: ContextBreakdownRow }) {
  const { row } = props;
  return (
    <span
      aria-hidden
      className={cn(
        "size-2.5 shrink-0 rounded-xs",
        row.kind === "free" && "border border-muted-foreground/50",
        row.kind === "deferred" && "border border-dashed border-muted-foreground/60",
        row.kind === "buffer" && "border border-muted-foreground/60 text-muted-foreground/70",
        row.kind === "used" && TONE_CLASS_NAME[row.tone],
      )}
      style={row.kind === "buffer" ? RESERVE_STRIPES : undefined}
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
  const expandable = row.items.length > 0 || row.moreItems > 0;
  const label = rowLabel(t, row);
  return (
    <li className="flex flex-col" data-context-breakdown-row="">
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
        <span
          className={cn(
            "text-end tabular-nums",
            row.kind === "deferred" || row.notCounted ? "text-muted-foreground" : "text-foreground",
          )}
        >
          {row.notCounted ? t("Not counted") : `${approximate}${formatTokens(row.tokens)}`}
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
                {item.deferred === true ? `${t("On demand")} ` : ""}
                {`${approximate}${formatTokens(item.tokens)}`}
              </span>
            </li>
          ))}
          {row.moreItems > 0 ? (
            <li className="text-muted-foreground">
              {t("And {count} more", { count: row.moreItems })}
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

function SourceNote(props: { readonly view: ContextBreakdownView; readonly t: Translator }) {
  const { view, t } = props;
  return (
    <div className="flex flex-col gap-1 text-muted-foreground" data-context-breakdown-source="">
      {view.hasEarlierHistory ? (
        <span data-context-breakdown-earlier-note="">{breakdownEarlierHistoryLabel(t)}</span>
      ) : null}
      {view.mcpNotCounted ? (
        <span data-context-breakdown-mcp-note="">{breakdownMcpNotCountedLabel(t)}</span>
      ) : null}
      <span>{breakdownSourceLabel(t, view.estimated, view.antigravity)}</span>
    </div>
  );
}

/** Mount it only once the breakdown is wanted: mounting is what asks the environment. */
export function ContextBreakdownSection(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** The window the context ring is measured against, so the parts add up to its total. */
  readonly windowTokens: number;
  readonly onHide: () => void;
}) {
  const t = useT();
  const { state, refresh } = useContextBreakdown(props.environmentId, props.threadId);
  const view =
    state.status === "ready"
      ? buildContextBreakdownView(state.breakdown, props.windowTokens)
      : null;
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
          {breakdownFailureLabel(t, state.reason)}
        </span>
      ) : null}
      {view !== null && state.status === "ready" ? (
        <>
          <div
            role="img"
            data-context-breakdown-bar=""
            aria-label={t("Context breakdown")}
            className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
          >
            {view.segments.map((segment) => (
              <span
                key={segment.id}
                className={cn("h-full", TONE_CLASS_NAME[segment.tone])}
                style={{ width: `${segment.widthPercent}%` }}
              />
            ))}
            {view.reserve === null ? null : (
              <span
                aria-hidden
                className="ms-auto h-full text-muted-foreground/70"
                style={{ ...RESERVE_STRIPES, width: `${view.reserve.widthPercent}%` }}
              />
            )}
          </div>
          <ul className="flex flex-col gap-1">
            {view.rows.map((row) => (
              <BreakdownRow key={row.key} row={row} estimated={view.estimated} t={t} />
            ))}
          </ul>
          <SourceNote view={view} t={t} />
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
