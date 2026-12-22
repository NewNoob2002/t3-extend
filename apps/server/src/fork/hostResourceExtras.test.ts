import { describe, expect, it } from "vite-plus/test";

import {
  formatLoadAverageTriple,
  formatUptimeSeconds,
  HostNetworkRateTracker,
  HostResourceHistoryBuffer,
  parseDarwinNetstat,
  parseLinuxMeminfoPercent,
  parseLinuxNetDev,
  parseLinuxProcStatCpu,
} from "./hostResourceExtras.ts";

describe("hostResourceExtras", () => {
  it("parses Linux /proc/net/dev preferring physical interfaces over loopback and virtual bridges", () => {
    const procNetDev = [
      "Inter-|   Receive                                                |  Transmit",
      " face |bytes    packets errs drop fifo frame compressed multicast|bytes    packets errs drop fifo colls carrier compressed",
      "    lo: 99999999   1000    0    0    0     0          0         0 99999999   1000    0    0    0     0       0          0",
      "docker0: 5000000     10    0    0    0     0          0         0  4000000     10    0    0    0     0       0          0",
      "  eth0: 12345678   5000    0    0    0     0          0         0 87654321   4000    0    0    0     0       0          0",
      " wlan0:   100000    100    0    0    0     0          0         0   200000    100    0    0    0     0       0          0",
    ].join("\n");

    expect(parseLinuxNetDev(procNetDev)).toEqual({
      rxBytes: 12445678,
      txBytes: 87854321,
    });
  });

  it("falls back to non-loopback virtual NICs when no physical NIC is present", () => {
    const procNetDev = [
      "    lo: 500 1 0 0 0 0 0 0 500 1 0 0 0 0 0 0",
      "  tun0: 1200 1 0 0 0 0 0 0 3400 1 0 0 0 0 0 0",
    ].join("\n");

    expect(parseLinuxNetDev(procNetDev)).toEqual({ rxBytes: 1200, txBytes: 3400 });
  });

  it("parses macOS netstat -ibn Link rows without double counting IP aliases or utun", () => {
    const netstat = [
      "Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll",
      "lo0        16384 <Link#1>                      87589395     0 122796396956 87589395     0 122796396956     0",
      "utun0      1280  <Link#11>                     15140468     0 5598434822 11693277     0 5757204983     0",
      "en1        1500  <Link#13>   22:d6:08:2a:4d:4d 89695348     0 74934659148 107391404     0 69671377512     0",
      "en1        1500  192.168.2     192.168.2.22    89695348     - 74934659148 107391404     - 69671377512     -",
      "en0        1500  <Link#6>    5c:1b:f4:76:54:5e       10     0       1000       20     0       2000     0",
    ].join("\n");

    expect(parseDarwinNetstat(netstat)).toEqual({
      rxBytes: 74934660148,
      txBytes: 69671379512,
    });
  });

  it("tracks network rates across intervals and ignores counter resets", () => {
    const tracker = new HostNetworkRateTracker();
    expect(tracker.needsWarmup(1_000)).toBe(true);
    expect(tracker.record(1_000, { rxBytes: 10_000, txBytes: 20_000 })).toBeNull();
    expect(tracker.needsWarmup(2_000)).toBe(false);
    expect(tracker.record(3_000, { rxBytes: 15_000, txBytes: 28_000 })).toEqual({
      rxBytesPerSecond: 2_500,
      txBytesPerSecond: 4_000,
    });
    // Counter reset yields null rather than a negative rate.
    expect(tracker.record(5_000, { rxBytes: 100, txBytes: 200 })).toBeNull();
  });

  it("parses Linux /proc/stat CPU ticks and /proc/meminfo used percentage", () => {
    expect(parseLinuxProcStatCpu("cpu  100 10 30 800 60 0 0 0 0 0\ncpu0 50 5 15 400 30\n")).toEqual(
      { idle: 860, total: 1000 },
    );
    expect(
      parseLinuxMeminfoPercent("MemTotal:       1000000 kB\nMemAvailable:    750000 kB\n"),
    ).toBe(25);
  });

  it("normalizes load averages and uptime", () => {
    expect(formatLoadAverageTriple([0.356, 0.264, 0.201])).toEqual([0.36, 0.26, 0.2]);
    expect(formatLoadAverageTriple([0.1, Number.NaN, 0.2])).toBeNull();
    expect(formatUptimeSeconds(6_382_812.9)).toBe(6_382_812);
    expect(formatUptimeSeconds(-1)).toBeNull();
  });

  it("retains fine points within 1 hour and compacts multi-hour history up to 24h within 145 points", () => {
    const buffer = new HostResourceHistoryBuffer();
    const start = 1_700_000_000_000;
    for (let i = 0; i < 6; i += 1) {
      buffer.push({
        sampledAt: start + i * 30_000,
        cpuPercent: 10 + i,
        memoryPercent: 40 + i,
      });
    }
    const shortSnap = buffer.snapshot(start + 5 * 30_000);
    expect(shortSnap).toHaveLength(6);
    expect(shortSnap[0]?.cpuPercent).toBe(10);
    expect(shortSnap[5]?.cpuPercent).toBe(15);

    // Advance across 26 hours at 5-minute intervals: should prune older than 24h and cap at <= 145 points.
    let now = start;
    for (let step = 1; step <= 26 * 12; step += 1) {
      now = start + step * 5 * 60_000;
      buffer.push({
        sampledAt: now,
        cpuPercent: 20 + (step % 10),
        memoryPercent: 55,
      });
    }
    const longSnap = buffer.snapshot(now);
    expect(longSnap.length).toBeGreaterThan(100);
    expect(longSnap.length).toBeLessThanOrEqual(145);
    expect(longSnap[0]!.sampledAt).toBeGreaterThanOrEqual(now - 24 * 60 * 60_000);
    expect(longSnap[longSnap.length - 1]!.sampledAt).toBe(now);
  });
});
