// fork: linear burn-rate forecast and daily quota budget (CodexBar UsagePace model).
import type { ServerProviderUsageWindow } from "@t3tools/contracts";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

const MIN_ELAPSED_SHARE = 0.03;
const MIN_ELAPSED_MS = 5 * MINUTE_MS;
const MIN_USED_PERCENT = 3;
const EARLY_SPIKE_USED_PERCENT = 15;
// Matches `paceOf` ("ahead") in usageLimits.ts so early-exhaustion cues agree with the pace icon.
const AHEAD_OF_PACE_GAP_PERCENT = 5;
const SHORT_WINDOW_MAX_MS = 12 * HOUR_MS;
const MIN_GAP_SHORT_WINDOW_MS = 5 * MINUTE_MS;
const MIN_GAP_LONG_WINDOW_MS = 30 * MINUTE_MS;
const MULTI_DAY_WINDOW_MIN_MS = 36 * HOUR_MS;

export interface WindowUsageForecast {
  /** True when the elapsed window's burn rate passed noise gates and can project reset state. */
  readonly hasBurnRate: boolean;
  /** True when maintaining the window's average burn rate will hit 0% meaningfully before reset. */
  readonly willRunOutEarly: boolean;
  /** Projected epoch ms when remaining hits 0% (only when `willRunOutEarly` is true). */
  readonly runsOutAtMs: number | null;
  /** Projected time until exhaustion in ms (only when `willRunOutEarly` is true). */
  readonly etaMs: number | null;
  /** Projected empty wait gap between exhaustion and next reset in ms (only when `willRunOutEarly` is true). */
  readonly waitUntilResetMs: number | null;
  /** Projected remaining % when the window resets (0 when `willRunOutEarly` is true). */
  readonly projectedRemainingAtReset: number | null;
  /** Rounded daily available budget (% per day) for multi-day windows with >= 24h left. */
  readonly dailyAvailablePercent: number | null;
  /** Severity for styling the early-exhaustion cue. */
  readonly severity: "ok" | "warning" | "danger";
}

/**
 * Projects quota depletion time, wait-until-reset gap, and daily budget from a window's elapsed
 * consumption. Suppresses early-window extrapolation noise unless consumption spikes sharply.
 * When `checkedAt` is provided, rejects readings taken before the active window started while
 * still allowing older in-window snapshots (using `now` as a conservative elapsed lower bound).
 */
export function forecastWindowUsage(
  window: ServerProviderUsageWindow,
  now: number,
  checkedAt?: string | number | null,
): WindowUsageForecast | null {
  if (!window.resetsAt || window.windowDurationMins === undefined) return null;
  const resetsAtMs = Date.parse(window.resetsAt);
  const durationMs = window.windowDurationMins * MINUTE_MS;
  if (!Number.isFinite(resetsAtMs) || durationMs <= 0) return null;

  const remainingMs = resetsAtMs - now;
  if (remainingMs <= 0 || remainingMs > durationMs) return null;

  if (checkedAt !== undefined && checkedAt !== null) {
    const checkedAtMs = typeof checkedAt === "number" ? checkedAt : Date.parse(checkedAt);
    const windowStartMs = resetsAtMs - durationMs;
    if (Number.isFinite(checkedAtMs) && checkedAtMs < windowStartMs - MINUTE_MS) {
      return null;
    }
  }

  const used = Math.max(0, Math.min(100, window.usedPercent));
  const remaining = 100 - used;
  if (remaining <= 0) return null;

  const dailyAvailablePercent =
    durationMs >= MULTI_DAY_WINDOW_MIN_MS && remainingMs >= DAY_MS
      ? Math.max(1, Math.round(remaining / (remainingMs / DAY_MS)))
      : null;

  const elapsedMs = durationMs - remainingMs;
  const elapsedShare = elapsedMs / durationMs;
  const hasEnoughSignal =
    elapsedMs >= MIN_ELAPSED_MS &&
    used >= MIN_USED_PERCENT &&
    (elapsedShare >= MIN_ELAPSED_SHARE || used >= EARLY_SPIKE_USED_PERCENT);

  if (!hasEnoughSignal) {
    if (dailyAvailablePercent === null) return null;
    return {
      hasBurnRate: false,
      willRunOutEarly: false,
      runsOutAtMs: null,
      etaMs: null,
      waitUntilResetMs: null,
      projectedRemainingAtReset: null,
      dailyAvailablePercent,
      severity: "ok",
    };
  }

  const burnRatePerMs = used / elapsedMs;
  const etaMs = remaining / burnRatePerMs;
  const waitUntilResetMs = remainingMs - etaMs;
  const minGapMs =
    durationMs <= SHORT_WINDOW_MAX_MS ? MIN_GAP_SHORT_WINDOW_MS : MIN_GAP_LONG_WINDOW_MS;
  const aheadOfPace = used - elapsedShare * 100 > AHEAD_OF_PACE_GAP_PERCENT;
  const willRunOutEarly = aheadOfPace && waitUntilResetMs >= minGapMs;

  if (willRunOutEarly) {
    const severe = remaining <= 15 || waitUntilResetMs >= remainingMs * 0.5;
    return {
      hasBurnRate: true,
      willRunOutEarly: true,
      runsOutAtMs: now + etaMs,
      etaMs,
      waitUntilResetMs,
      projectedRemainingAtReset: 0,
      dailyAvailablePercent,
      severity: severe ? "danger" : "warning",
    };
  }

  const projectedUsedAtReset = Math.min(100, Math.round(burnRatePerMs * durationMs));
  return {
    hasBurnRate: true,
    willRunOutEarly: false,
    runsOutAtMs: null,
    etaMs: null,
    waitUntilResetMs: null,
    projectedRemainingAtReset: Math.max(0, 100 - projectedUsedAtReset),
    dailyAvailablePercent,
    severity: "ok",
  };
}
