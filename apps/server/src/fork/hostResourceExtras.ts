// fork: host network throughput, load/uptime normalization, and rolling 24h CPU/memory history
// attached to HostResourcesSnapshot.
import type { HostResourceHistoryPoint } from "@t3tools/contracts";

export interface HostNetworkCounters {
  readonly rxBytes: number;
  readonly txBytes: number;
}

export interface HostNetworkRate {
  readonly rxBytesPerSecond: number;
  readonly txBytesPerSecond: number;
}

const LINUX_VIRTUAL_IFACE =
  /^(?:lo|docker\d*|veth|br-|virbr|cni|flannel|cali|tun\d*|tap\d*|tailscale\d*|wg\d*|utun\d*)/;
const DARWIN_PRIMARY_IFACE = /^(?:en|pdp_ip)\d+$/;
const DARWIN_EXCLUDED_IFACE = /^(?:lo|gif|stf|utun|awdl|llw|anpi|ap|bridge)/;

/**
 * Sum received and transmitted bytes from Linux `/proc/net/dev`. Prefers physical interfaces so
 * Docker bridges and VPN tunnels do not double-count traffic; falls back to all non-loopback
 * interfaces when only virtual NICs exist (for example inside a container).
 */
export function parseLinuxNetDev(text: string): HostNetworkCounters | null {
  let primaryRx = 0;
  let primaryTx = 0;
  let primaryCount = 0;
  let fallbackRx = 0;
  let fallbackTx = 0;
  let fallbackCount = 0;

  for (const rawLine of text.split("\n")) {
    const colon = rawLine.indexOf(":");
    if (colon === -1) continue;
    const iface = rawLine.slice(0, colon).trim();
    if (!iface || iface === "lo") continue;
    const fields = rawLine
      .slice(colon + 1)
      .trim()
      .split(/\s+/);
    const rx = Number(fields[0]);
    const tx = Number(fields[8]);
    if (!Number.isFinite(rx) || !Number.isFinite(tx) || rx < 0 || tx < 0) continue;
    fallbackRx += rx;
    fallbackTx += tx;
    fallbackCount += 1;
    if (!LINUX_VIRTUAL_IFACE.test(iface)) {
      primaryRx += rx;
      primaryTx += tx;
      primaryCount += 1;
    }
  }

  if (primaryCount > 0) return { rxBytes: primaryRx, txBytes: primaryTx };
  if (fallbackCount > 0) return { rxBytes: fallbackRx, txBytes: fallbackTx };
  return null;
}

/**
 * Sum received and transmitted bytes from macOS `/usr/sbin/netstat -ibn` `<Link#N>` rows.
 * Parses from the end of each row so interfaces without a MAC address column still align.
 */
export function parseDarwinNetstat(output: string): HostNetworkCounters | null {
  const seen = new Set<string>();
  let primaryRx = 0;
  let primaryTx = 0;
  let primaryCount = 0;
  let fallbackRx = 0;
  let fallbackTx = 0;
  let fallbackCount = 0;

  for (const rawLine of output.split("\n")) {
    const tokens = rawLine.trim().split(/\s+/);
    if (tokens.length < 10) continue;
    const iface = tokens[0]!.replace(/\*$/, "");
    const network = tokens[2] ?? "";
    if (!network.startsWith("<Link#")) continue;
    if (seen.has(iface)) continue;
    seen.add(iface);
    const rx = Number(tokens[tokens.length - 5]);
    const tx = Number(tokens[tokens.length - 2]);
    if (!Number.isFinite(rx) || !Number.isFinite(tx) || rx < 0 || tx < 0) continue;
    if (DARWIN_PRIMARY_IFACE.test(iface)) {
      primaryRx += rx;
      primaryTx += tx;
      primaryCount += 1;
    } else if (!DARWIN_EXCLUDED_IFACE.test(iface)) {
      fallbackRx += rx;
      fallbackTx += tx;
      fallbackCount += 1;
    }
  }

  if (primaryCount > 0) return { rxBytes: primaryRx, txBytes: primaryTx };
  if (fallbackCount > 0) return { rxBytes: fallbackRx, txBytes: fallbackTx };
  return null;
}

/** Aggregate Linux `/proc/stat` top `cpu ` line into idle and total ticks. */
export function parseLinuxProcStatCpu(
  text: string,
): { readonly idle: number; readonly total: number } | null {
  const match = /^cpu\s+(.+)$/m.exec(text);
  if (!match) return null;
  const values = match[1]!.trim().split(/\s+/).map(Number);
  if (values.length < 4 || values.some((value) => !Number.isFinite(value) || value < 0)) {
    return null;
  }
  const at = (index: number) => values[index] ?? 0;
  const idle = at(3) + at(4);
  const total = idle + at(0) + at(1) + at(2) + at(5) + at(6) + at(7);
  return total > 0 ? { idle, total } : null;
}

/** Used memory percentage (0..100, 1 decimal) from Linux `/proc/meminfo`. */
export function parseLinuxMeminfoPercent(text: string): number | null {
  const total = /^MemTotal:\s+(\d+)\s+kB$/m.exec(text)?.[1];
  const available = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(text)?.[1];
  if (total === undefined || available === undefined) return null;
  const totalKb = Number(total);
  const availableKb = Number(available);
  if (!Number.isFinite(totalKb) || !Number.isFinite(availableKb) || totalKb <= 0) return null;
  const usedFraction = Math.min(1, Math.max(0, 1 - availableKb / totalKb));
  return roundTenths(usedFraction * 100);
}

function roundTenths(value: number): number {
  return Math.round(value * 10) / 10;
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return roundTenths(Math.min(100, Math.max(0, value)));
}

export function formatLoadAverageTriple(
  values: ReadonlyArray<number>,
): readonly [number, number, number] | null {
  if (values.length < 3) return null;
  const [l1, l5, l15] = values;
  if (
    l1 === undefined ||
    l5 === undefined ||
    l15 === undefined ||
    !Number.isFinite(l1) ||
    !Number.isFinite(l5) ||
    !Number.isFinite(l15) ||
    l1 < 0 ||
    l5 < 0 ||
    l15 < 0
  ) {
    return null;
  }
  const round2 = (value: number) => Math.round(value * 100) / 100;
  return [round2(l1), round2(l5), round2(l15)];
}

export function formatUptimeSeconds(value: number): number | null {
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

const NETWORK_WARMUP_MAX_AGE_MS = 60_000;
const NETWORK_DELTA_MAX_AGE_MS = 300_000;

export class HostNetworkRateTracker {
  private last: (HostNetworkCounters & { readonly atMs: number }) | null = null;

  needsWarmup(nowMs: number): boolean {
    return (
      this.last === null ||
      nowMs <= this.last.atMs ||
      nowMs - this.last.atMs > NETWORK_WARMUP_MAX_AGE_MS
    );
  }

  record(nowMs: number, counters: HostNetworkCounters): HostNetworkRate | null {
    const previous = this.last;
    this.last = { atMs: nowMs, rxBytes: counters.rxBytes, txBytes: counters.txBytes };
    if (previous === null) return null;
    const elapsedMs = nowMs - previous.atMs;
    if (elapsedMs <= 0 || elapsedMs > NETWORK_DELTA_MAX_AGE_MS) return null;
    const rxDelta = counters.rxBytes - previous.rxBytes;
    const txDelta = counters.txBytes - previous.txBytes;
    if (rxDelta < 0 || txDelta < 0) return null;
    const elapsedSec = elapsedMs / 1_000;
    return {
      rxBytesPerSecond: roundTenths(rxDelta / elapsedSec),
      txBytesPerSecond: roundTenths(txDelta / elapsedSec),
    };
  }
}

const FINE_WINDOW_MS = 60 * 60_000;
const FINE_MIN_SPACING_MS = 14_000;
const COARSE_WINDOW_MS = 24 * 60 * 60_000;
const COARSE_BUCKET_MS = 10 * 60_000;
const MAX_RETURNED_POINTS = 145;

interface CoarseBucket {
  readonly slotMs: number;
  cpuSum: number;
  cpuCount: number;
  memorySum: number;
  count: number;
  latestAtMs: number;
}

/**
 * Bounded 24-hour rolling history of host CPU% and memory%. Keeps fine-grained samples for the
 * most recent hour (when the server has been sampling <1h) and 10-minute buckets across 24h so
 * serialized responses stay within 145 points.
 */
export class HostResourceHistoryBuffer {
  private fine: Array<HostResourceHistoryPoint> = [];
  private coarse: Array<CoarseBucket> = [];
  private latest: HostResourceHistoryPoint | null = null;

  latestSampledAt(): number {
    return this.latest?.sampledAt ?? 0;
  }

  push(point: HostResourceHistoryPoint): void {
    const normalized: HostResourceHistoryPoint = {
      sampledAt: Math.max(0, Math.floor(point.sampledAt)),
      cpuPercent: point.cpuPercent === null ? null : clampPercent(point.cpuPercent),
      memoryPercent: clampPercent(point.memoryPercent),
    };
    if (this.latest !== null && normalized.sampledAt < this.latest.sampledAt) return;
    this.latest = normalized;

    const lastFine = this.fine[this.fine.length - 1];
    if (
      lastFine === undefined ||
      normalized.sampledAt - lastFine.sampledAt >= FINE_MIN_SPACING_MS
    ) {
      this.fine.push(normalized);
    } else {
      this.fine[this.fine.length - 1] = normalized;
    }

    const slotMs = Math.floor(normalized.sampledAt / COARSE_BUCKET_MS) * COARSE_BUCKET_MS;
    const lastBucket = this.coarse[this.coarse.length - 1];
    if (lastBucket !== undefined && lastBucket.slotMs === slotMs) {
      if (normalized.cpuPercent !== null) {
        lastBucket.cpuSum += normalized.cpuPercent;
        lastBucket.cpuCount += 1;
      }
      lastBucket.memorySum += normalized.memoryPercent;
      lastBucket.count += 1;
      lastBucket.latestAtMs = normalized.sampledAt;
    } else {
      this.coarse.push({
        slotMs,
        cpuSum: normalized.cpuPercent ?? 0,
        cpuCount: normalized.cpuPercent === null ? 0 : 1,
        memorySum: normalized.memoryPercent,
        count: 1,
        latestAtMs: normalized.sampledAt,
      });
    }

    this.prune(normalized.sampledAt);
  }

  private prune(nowMs: number): void {
    const fineCutoff = nowMs - FINE_WINDOW_MS;
    if (this.fine.length > 0 && this.fine[0]!.sampledAt < fineCutoff) {
      this.fine = this.fine.filter((entry) => entry.sampledAt >= fineCutoff);
    }
    const coarseCutoff = nowMs - COARSE_WINDOW_MS;
    if (this.coarse.length > 0 && this.coarse[0]!.latestAtMs < coarseCutoff) {
      this.coarse = this.coarse.filter((bucket) => bucket.latestAtMs >= coarseCutoff);
    }
  }

  snapshot(nowMs: number): ReadonlyArray<HostResourceHistoryPoint> {
    this.prune(nowMs);
    if (this.coarse.length === 0) return [];
    const earliestCoarseAt = this.coarse[0]!.latestAtMs;
    const latestAt = this.latest?.sampledAt ?? nowMs;
    if (latestAt - earliestCoarseAt <= FINE_WINDOW_MS && this.fine.length > 0) {
      return downsamplePoints(this.fine, MAX_RETURNED_POINTS);
    }
    const points: Array<HostResourceHistoryPoint> = this.coarse.map((bucket) => ({
      sampledAt: bucket.latestAtMs,
      cpuPercent: bucket.cpuCount > 0 ? clampPercent(bucket.cpuSum / bucket.cpuCount) : null,
      memoryPercent: clampPercent(bucket.memorySum / bucket.count),
    }));
    if (
      this.latest !== null &&
      points.length > 0 &&
      points[points.length - 1]!.sampledAt < this.latest.sampledAt
    ) {
      points.push(this.latest);
    }
    return downsamplePoints(points, MAX_RETURNED_POINTS);
  }
}

function downsamplePoints(
  points: ReadonlyArray<HostResourceHistoryPoint>,
  maxPoints: number,
): ReadonlyArray<HostResourceHistoryPoint> {
  if (points.length <= maxPoints) return [...points];
  const result: Array<HostResourceHistoryPoint> = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let index = 0; index < maxPoints; index += 1) {
    const sourceIndex = index === maxPoints - 1 ? points.length - 1 : Math.round(index * step);
    result.push(points[sourceIndex]!);
  }
  return result;
}
