// fork: a compact route summary, with per-response evidence available on demand.
import { Fragment } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Brain,
  ChevronRight,
  CircleCheck,
  GitBranch,
  Info,
} from "lucide-react";
import type { turnDetails } from "@t3tools/client-runtime/fork/contextBreakdown/turnDetails";
import { useT } from "~/hooks/useT";
import { cn } from "~/lib/utils";

type Summary = NonNullable<ReturnType<typeof turnDetails>>;

export function TurnObservation({
  last,
  inReply = false,
}: {
  readonly last: Summary;
  readonly inReply?: boolean;
}) {
  const t = useT();
  const { requested, models, differs, matched, responses, metrics } = last;
  const StatusIcon = differs ? GitBranch : matched ? CircleCheck : Info;
  return (
    <section
      className={cn("flex flex-col gap-2.5", !inReply && "border-t border-border pt-3")}
      data-turn-observation=""
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="font-medium text-foreground">
          {inReply ? t("Request details") : t("Last completed turn")}
        </span>
        {requested || models.length ? (
          <span className="inline-flex items-center gap-1 text-2xs text-muted-foreground">
            <StatusIcon
              className={cn("size-3.5", differs && "text-warning-foreground")}
              aria-hidden="true"
            />
            {last.status}
          </span>
        ) : null}
      </div>
      {models.length > 0 && (
        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-4 gap-y-1.5">
          {models.map(({ label, value }) => (
            <Fragment key={label}>
              <span className="text-muted-foreground">{label}</span>
              <span className="font-mono text-foreground [overflow-wrap:anywhere]">{value}</span>
            </Fragment>
          ))}
        </div>
      )}
      {last.source && !responses.length ? (
        <span className="text-muted-foreground">{t("No response model reported")}</span>
      ) : null}
      {metrics.length ? (
        <div className="flex divide-x divide-border rounded-lg bg-muted/60 py-2.5">
          {metrics.map(({ kind, label, value }) => {
            const Icon =
              kind === "input" ? ArrowDownLeft : kind === "output" ? ArrowUpRight : Brain;
            return (
              <div key={kind} className="min-w-0 flex-1 px-2.5">
                <div className="flex items-center gap-1 text-2xs text-muted-foreground">
                  <Icon aria-hidden="true" className="size-3.5 shrink-0" />
                  {label}
                </div>
                <div className="mt-0.5 text-sm font-semibold tabular-nums tracking-tight [overflow-wrap:anywhere]">
                  {value.toLocaleString("en-US")}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}
      {responses.length ? (
        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded py-1 font-medium -outline-offset-1 hover:text-primary pointer-coarse:min-h-11">
            <ChevronRight className="size-3.5 group-open:rotate-90" aria-hidden="true" />
            <span>{t("Response details")}</span>
            <span
              aria-hidden="true"
              className="ms-auto flex h-1.5 min-w-0 w-20 gap-0.5 overflow-hidden"
            >
              {responses.map((row) => (
                <span
                  key={row.ordinal}
                  className={cn(
                    "flex-1 rounded-sm",
                    row.changed ? "bg-warning" : "bg-muted-foreground/30",
                  )}
                />
              ))}
            </span>
            <span
              aria-label={t("Responses with a model: {seen} / {count}", {
                seen: responses.length,
                count: last.count,
              })}
              className="shrink-0 tabular-nums text-muted-foreground"
            >
              {responses.length} / {last.count}
            </span>
          </summary>
          <div className="mt-1 flex items-center justify-between gap-2 text-2xs text-muted-foreground">
            <span>{t("Response source")}</span>
            {last.source}
          </div>
          <table className="mt-2 w-full table-fixed text-left text-2xs tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                <th className="w-9 pb-1 font-normal">#</th>
                <th className="pb-1 font-normal">{t("Response model")}</th>
                {last.hasEffort ? (
                  <th className="w-[23%] pb-1 text-right font-normal">{t("Reasoning effort")}</th>
                ) : null}
                {last.hasTier ? (
                  <th className="w-[22%] pb-1 text-right font-normal">{t("Service tier")}</th>
                ) : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {responses.map((row) => (
                <tr key={row.ordinal}>
                  <td className="py-1.5 align-top text-muted-foreground">
                    <span
                      className={cn(
                        "me-1 inline-block size-1.5 rounded-full",
                        row.changed && "bg-warning",
                      )}
                    />
                    {row.ordinal}
                  </td>
                  <td className="py-1.5 font-mono [overflow-wrap:anywhere]">
                    {row.initialModel ? row.initialModel + " → " : ""}
                    {row.model}
                  </td>
                  {last.hasEffort ? (
                    <td className="py-1.5 text-right align-top [overflow-wrap:anywhere]">
                      {row.effort ?? "–"}
                    </td>
                  ) : null}
                  {last.hasTier ? (
                    <td className="py-1.5 text-right align-top text-muted-foreground [overflow-wrap:anywhere]">
                      {row.serviceTier ?? "–"}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
      {differs && last.partial ? (
        <span className="text-muted-foreground">{t("Partial response data")}</span>
      ) : null}
    </section>
  );
}
