// fork: a compact route summary, with per-response evidence available on demand.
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

export function TurnObservation({ last }: { readonly last: Summary }) {
  const t = useT();
  const { requested, reported, names, differs, matched, responses, metrics } = last;
  const StatusIcon = differs ? GitBranch : matched ? CircleCheck : Info;
  return (
    <section className="flex flex-col gap-2.5 border-t border-border pt-3" data-turn-observation="">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <span className="font-medium text-foreground">{t("Last completed turn")}</span>
        {requested || reported ? (
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium",
              differs
                ? "bg-warning/15 text-warning-foreground"
                : matched
                  ? "bg-success/12 text-success-foreground"
                  : "bg-muted text-muted-foreground",
            )}
          >
            <StatusIcon className="size-3" aria-hidden="true" />
            {last.status}
          </span>
        ) : null}
      </div>
      {requested || reported ? (
        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1.5">
          {requested && !matched ? (
            <>
              <span className="text-muted-foreground">{t("Requested model")}</span>
              <span className="font-mono [overflow-wrap:anywhere]">{requested}</span>
            </>
          ) : null}
          {last.rerouted ? (
            <>
              <span className="text-muted-foreground">{t("Rerouted to")}</span>
              <span className="font-mono text-warning-foreground [overflow-wrap:anywhere]">
                {last.rerouted}
              </span>
            </>
          ) : null}
          {names.length || reported ? (
            <>
              <span className="text-muted-foreground">
                {names.length ? t("Response model") : t("Reported model")}
              </span>
              <span className="flex min-w-0 flex-wrap gap-1.5">
                {(names.length ? names : [reported]).map((name) => (
                  <span
                    key={name}
                    className={cn(
                      "min-w-0 rounded px-1.5 py-0.5 font-mono font-medium [overflow-wrap:anywhere]",
                      responses.some((item) => item.model === name && item.changed)
                        ? "bg-warning/12 text-warning-foreground"
                        : "bg-info/10 text-info-foreground",
                    )}
                  >
                    {name}
                  </span>
                ))}
              </span>
            </>
          ) : null}
        </div>
      ) : null}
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
                  <Icon
                    aria-hidden="true"
                    className={cn(
                      "size-3.5 shrink-0",
                      kind === "input"
                        ? "text-info"
                        : kind === "output"
                          ? "text-success"
                          : "text-guest",
                    )}
                  />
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
          <summary className="flex cursor-pointer list-none items-center gap-2 rounded py-1 font-medium -outline-offset-1 hover:text-primary">
            <ChevronRight className="size-3.5 group-open:rotate-90" aria-hidden="true" />
            <span>{t("Response details")}</span>
            <span aria-hidden="true" className="ms-auto flex h-2.5 w-20 gap-0.5">
              {responses.map((row) => (
                <span
                  key={row.ordinal}
                  className={cn("flex-1 rounded-sm", row.changed ? "bg-warning" : "bg-success")}
                />
              ))}
            </span>
            <span
              aria-label={t("Responses with a model: {seen} / {count}", {
                seen: responses.length,
                count: last.count,
              })}
              className="tabular-nums text-muted-foreground"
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
                <th className="w-7 pb-1 font-normal">#</th>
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
                <tr key={row.ordinal} className={row.changed ? "bg-warning/10" : undefined}>
                  <td className="py-1.5 text-muted-foreground">{row.ordinal}</td>
                  <td
                    className={cn(
                      "py-1.5 font-mono [overflow-wrap:anywhere]",
                      row.changed && "text-warning-foreground",
                    )}
                  >
                    {row.initialModel ? row.initialModel + " → " : ""}
                    {row.model}
                  </td>
                  {last.hasEffort ? (
                    <td className="text-right [overflow-wrap:anywhere]">{row.effort ?? "–"}</td>
                  ) : null}
                  {last.hasTier ? (
                    <td className="text-right text-muted-foreground [overflow-wrap:anywhere]">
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
