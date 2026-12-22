import type { HostResourcesSnapshot } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  deriveHostMetricSeverity,
  formatGaugePercent,
  formatLoadAverage,
  formatTrendWindowSpan,
  formatUptimeParts,
  summarizeHostResourcesOverview,
} from "./summary.ts";

const GiB = 1024 ** 3;

describe("hostResources summary", () => {
  it("computes gauges, disk free space, tones, and metadata from a full snapshot", () => {
    const snapshot: HostResourcesSnapshot = {
      sampledAt: 1_700_000_000_000,
      cpuUtilization: 0.022,
      cpuCount: 4,
      availableMemoryBytes: Math.round(5.4 * GiB),
      totalMemoryBytes: Math.round(7.1 * GiB),
      diskFreeBytes: Math.round(139.2 * GiB),
      diskTotalBytes: 177 * GiB,
      disks: [
        {
          mount: "/",
          freeBytes: Math.round(139.2 * GiB),
          totalBytes: 177 * GiB,
          isT3Storage: true,
        },
        {
          mount: "/Volumes/Data",
          label: "Data",
          freeBytes: 400 * GiB,
          totalBytes: 1000 * GiB,
        },
      ],
      loadAverage: [0.36, 0.26, 0.2],
      uptimeSeconds: 73 * 86_400 + 21 * 3_600 + 15 * 60,
      networkRxBytesPerSecond: 75_366,
      networkTxBytesPerSecond: 76_185,
      history: [
        { sampledAt: 1_700_000_000_000 - 3_600_000, cpuPercent: 1.5, memoryPercent: 22.1 },
        { sampledAt: 1_700_000_000_000, cpuPercent: 2.2, memoryPercent: 23.9 },
      ],
    };

    const overview = summarizeHostResourcesOverview(snapshot);
    expect(overview.cpuPercent).toBe(2.2);
    expect(overview.cpuCount).toBe(4);
    expect(overview.memoryPercent).toBe(23.9);
    expect(overview.disk?.primary.usedPercent).toBe(21.4);
    expect(overview.disk?.primary.freeBytes).toBe(Math.round(139.2 * GiB));
    expect(overview.disk?.disks).toHaveLength(2);
    expect(overview.disk?.disks[1]?.displayName).toBe("Data");
    expect(overview.loadAverageText).toBe("0.36/0.26/0.20");
    expect(overview.uptime).toEqual({ kind: "daysHours", days: 73, hours: 21 });
    expect(overview.hasSystemStats).toBe(true);
    expect(overview.worstTone).toBe("ok");
  });

  it("handles older servers omitting optional fields gracefully", () => {
    const snapshot: HostResourcesSnapshot = {
      sampledAt: 1_700_000_000_000,
      cpuUtilization: null,
      cpuCount: 8,
      availableMemoryBytes: 8 * GiB,
      totalMemoryBytes: 16 * GiB,
    };

    const overview = summarizeHostResourcesOverview(snapshot);
    expect(overview.cpuPercent).toBeNull();
    expect(overview.disk).toBeNull();
    expect(overview.hasSystemStats).toBe(false);
    expect(overview.history).toEqual([]);
  });

  it("grades severity from pressure levels and utilization thresholds", () => {
    expect(deriveHostMetricSeverity(50, "severe")).toBe("danger");
    expect(deriveHostMetricSeverity(50, "elevated")).toBe("warning");
    expect(deriveHostMetricSeverity(93, "none")).toBe("danger");
    expect(deriveHostMetricSeverity(82, undefined)).toBe("warning");
    expect(deriveHostMetricSeverity(45, "none")).toBe("ok");
  });

  it("formats load average, uptime, gauge percents, and trend spans", () => {
    expect(formatLoadAverage([1, 0.5, 0.25])).toBe("1.00/0.50/0.25");
    expect(formatLoadAverage(null)).toBeNull();
    expect(formatUptimeParts(2 * 3_600 + 35 * 60)).toEqual({
      kind: "hoursMinutes",
      hours: 2,
      minutes: 35,
    });
    expect(formatUptimeParts(420)).toEqual({ kind: "minutes", minutes: 7 });
    expect(formatGaugePercent(2.24)).toBe("2.2%");
    expect(formatGaugePercent(100)).toBe("100%");
    expect(formatGaugePercent(null)).toBe("-");
    expect(
      formatTrendWindowSpan([
        { sampledAt: 0, cpuPercent: 1, memoryPercent: 20 },
        { sampledAt: 24 * 60 * 60_000, cpuPercent: 2, memoryPercent: 25 },
      ]),
    ).toEqual({ kind: "hours", value: 24 });
    expect(
      formatTrendWindowSpan([
        { sampledAt: 0, cpuPercent: 1, memoryPercent: 20 },
        { sampledAt: 15 * 60_000, cpuPercent: 2, memoryPercent: 25 },
      ]),
    ).toEqual({ kind: "minutes", value: 15 });
  });
});
