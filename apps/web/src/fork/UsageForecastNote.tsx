// fork: shared burn-rate forecast callout and tooltip copy for subscription usage windows.
import type { WindowUsageForecast } from "@t3tools/shared/fork/usageForecast";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import * as DateTime from "effect/DateTime";
import { useMessages } from "gt-react";

import { usePrimarySettings } from "../hooks/useSettings";
import { useT } from "../hooks/useT";
import { cn } from "../lib/utils";
import { formatUpcomingTimestamp } from "../timestampFormat";

export function useUsageForecastText(
  forecast: WindowUsageForecast | null,
  now: number,
): {
  readonly badge: string | null;
  readonly summary: string | null;
  readonly dailyBudget: string | null;
} {
  const t = useT();
  const m = useMessages();
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);

  if (!forecast) {
    return { badge: null, summary: null, dailyBudget: null };
  }

  const dailyBudget =
    forecast.dailyAvailablePercent !== null
      ? t("~{percent}%/day left", { percent: forecast.dailyAvailablePercent })
      : null;

  if (
    forecast.willRunOutEarly &&
    forecast.runsOutAtMs !== null &&
    forecast.waitUntilResetMs !== null
  ) {
    const time = formatUpcomingTimestamp(
      DateTime.formatIso(DateTime.makeUnsafe(forecast.runsOutAtMs)),
      timestampFormat,
      now,
      undefined,
      m,
    );
    const gap = formatDuration(forecast.waitUntilResetMs, m);
    return {
      badge: t("Will run out early"),
      summary: t("At this pace, runs out around {time}; ~{gap} wait until reset", { time, gap }),
      dailyBudget,
    };
  }

  if (forecast.hasBurnRate && forecast.projectedRemainingAtReset !== null) {
    return {
      badge: null,
      summary:
        forecast.projectedRemainingAtReset > 0
          ? t("At this pace, ~{remaining}% left at reset", {
              remaining: forecast.projectedRemainingAtReset,
            })
          : t("At this pace, lasts until reset"),
      dailyBudget,
    };
  }

  return { badge: null, summary: null, dailyBudget };
}

export function EarlyExhaustionCallout({
  forecast,
  now,
  compact = false,
  showDailyBudget = false,
  prefix,
  className,
}: {
  readonly forecast: WindowUsageForecast | null;
  readonly now: number;
  readonly compact?: boolean;
  readonly showDailyBudget?: boolean;
  readonly prefix?: string | null | undefined;
  readonly className?: string;
}) {
  const { badge, summary, dailyBudget } = useUsageForecastText(forecast, now);
  if (!forecast?.willRunOutEarly || !badge || !summary) return null;
  const danger = forecast.severity === "danger";

  return (
    <p className={cn("leading-relaxed tabular-nums", compact ? "text-3xs" : "text-2xs", className)}>
      <span
        className={cn(
          "me-1.5 inline-flex items-center rounded-md px-1.5 py-0.5 align-baseline font-medium leading-none",
          danger
            ? "bg-destructive/12 text-destructive-foreground"
            : "bg-warning/15 text-warning-foreground",
        )}
      >
        {badge}
      </span>
      <span className={danger ? "text-destructive-foreground/90" : "text-warning-foreground/90"}>
        {prefix ? `${prefix} · ` : ""}
        {summary}
        {showDailyBudget && dailyBudget ? ` · ${dailyBudget}` : ""}
      </span>
    </p>
  );
}
