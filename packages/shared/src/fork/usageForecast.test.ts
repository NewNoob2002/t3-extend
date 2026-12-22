import { describe, expect, it } from "vite-plus/test";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { forecastWindowUsage } from "./usageForecast.ts";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-22T11:00:00.000Z");
const isoAt = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

function makeWindow(overrides: Partial<ServerProviderUsageWindow>): ServerProviderUsageWindow {
  return {
    id: "weekly",
    kind: "weekly",
    label: "Weekly",
    usedPercent: 50,
    windowDurationMins: 7 * 24 * 60,
    resetsAt: isoAt(NOW + 2 * DAY),
    ...overrides,
  };
}

describe("forecastWindowUsage", () => {
  it("matches the weekly exhaustion, wait gap, and daily budget math", () => {
    // 7d window, 48h remaining (120h elapsed), 88% used (12% left)
    // ETA = (12/88) * 120h = 16.3636h, gap = 31.6364h (~32h), daily = 12% / 2d = 6%
    const forecast = forecastWindowUsage(
      makeWindow({ usedPercent: 88, resetsAt: isoAt(NOW + 48 * HOUR) }),
      NOW,
    );
    expect(forecast).not.toBeNull();
    expect(forecast?.hasBurnRate).toBe(true);
    expect(forecast?.willRunOutEarly).toBe(true);
    expect(forecast?.dailyAvailablePercent).toBe(6);
    expect(forecast?.severity).toBe("danger");
    expect(Math.round((forecast?.etaMs ?? 0) / HOUR)).toBe(16);
    expect(Math.round((forecast?.waitUntilResetMs ?? 0) / HOUR)).toBe(32);
    expect(forecast?.runsOutAtMs).toBeCloseTo(NOW + (12 / 88) * 120 * HOUR, -2);
  });

  it("projects short 5-hour session exhaustion without a daily budget", () => {
    // 5h window, 3h 41m (221m) remaining -> 79m elapsed, 96% used (4% left)
    const forecast = forecastWindowUsage(
      makeWindow({
        id: "session",
        kind: "session",
        label: "5-hour",
        usedPercent: 96,
        windowDurationMins: 300,
        resetsAt: isoAt(NOW + 221 * 60_000),
      }),
      NOW,
    );
    expect(forecast?.willRunOutEarly).toBe(true);
    expect(forecast?.dailyAvailablePercent).toBeNull();
    expect(forecast?.severity).toBe("danger");
    expect(Math.round((forecast?.waitUntilResetMs ?? 0) / 60_000)).toBe(218);
  });

  it("suppresses early-window noise while preserving daily budget on calm multi-day windows", () => {
    // 7d window, only 2% used with 5 days left -> no noisy burn-rate warning, still computes ~20%/day
    const forecast = forecastWindowUsage(
      makeWindow({ usedPercent: 2, resetsAt: isoAt(NOW + 5 * DAY) }),
      NOW,
    );
    expect(forecast).toEqual({
      hasBurnRate: false,
      willRunOutEarly: false,
      runsOutAtMs: null,
      etaMs: null,
      waitUntilResetMs: null,
      projectedRemainingAtReset: null,
      dailyAvailablePercent: 20,
      severity: "ok",
    });
  });

  it("still warns on a sharp early-window burn spike", () => {
    // 7d window, only 2h elapsed (<3% share) but already 25% consumed
    const forecast = forecastWindowUsage(
      makeWindow({
        usedPercent: 25,
        resetsAt: isoAt(NOW + (168 - 2) * HOUR),
      }),
      NOW,
    );
    expect(forecast?.hasBurnRate).toBe(true);
    expect(forecast?.willRunOutEarly).toBe(true);
    expect(Math.round((forecast?.etaMs ?? 0) / HOUR)).toBe(6);
  });

  it("reports projected remaining at reset when spending under pace", () => {
    // 7d window, half elapsed (3.5d), 30% used -> projects 60% used / 40% left at reset
    const forecast = forecastWindowUsage(
      makeWindow({ usedPercent: 30, resetsAt: isoAt(NOW + 3.5 * DAY) }),
      NOW,
    );
    expect(forecast?.hasBurnRate).toBe(true);
    expect(forecast?.willRunOutEarly).toBe(false);
    expect(forecast?.projectedRemainingAtReset).toBe(40);
    expect(forecast?.dailyAvailablePercent).toBe(20);
    expect(forecast?.severity).toBe("ok");
  });

  it("returns null for exhausted or missing-clock windows", () => {
    expect(forecastWindowUsage(makeWindow({ usedPercent: 100 }), NOW)).toBeNull();
    expect(forecastWindowUsage(makeWindow({ resetsAt: undefined }), NOW)).toBeNull();
    expect(forecastWindowUsage(makeWindow({ windowDurationMins: undefined }), NOW)).toBeNull();
  });

  it("keeps forecasting for older readings inside the same window and rejects prior-cycle readings", () => {
    // 5h window, 2h 31m left (started 2h 29m ago), reading taken 45m ago is still inside this cycle
    const sessionWin = makeWindow({
      id: "gemini-5h",
      kind: "session",
      label: "Gemini · 5-hour",
      usedPercent: 96,
      windowDurationMins: 300,
      resetsAt: isoAt(NOW + 151 * 60_000),
    });
    const inWindow = forecastWindowUsage(sessionWin, NOW, isoAt(NOW - 45 * 60_000));
    expect(inWindow?.willRunOutEarly).toBe(true);
    expect(inWindow?.severity).toBe("danger");
    expect(Math.round((inWindow?.waitUntilResetMs ?? 0) / 60_000)).toBe(145);

    // Reading taken 4 hours ago predates the 5h window's start (2h 29m ago) -> rejected
    expect(forecastWindowUsage(sessionWin, NOW, isoAt(NOW - 4 * HOUR))).toBeNull();
  });
});
