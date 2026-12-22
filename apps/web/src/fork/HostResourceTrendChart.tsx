// fork: dual-line SVG sparkline chart for host CPU% and Memory% rolling history.
import {
  formatGaugePercent,
  formatTrendTickLabel,
  formatTrendWindowSpan,
  trendSpansMultipleDays,
} from "@t3tools/client-runtime/fork/hostResources/summary";
import type { HostResourceHistoryPoint } from "@t3tools/contracts";
import { useId, useState, type MouseEvent } from "react";

import { useT } from "../hooks/useT";

const WIDTH = 252;
const HEIGHT = 38;
const X_LEFT = 18;
const X_RIGHT = 248;
const Y_TOP = 3;
const Y_BOTTOM = 26;
const PLOT_WIDTH = X_RIGHT - X_LEFT;
const PLOT_HEIGHT = Y_BOTTOM - Y_TOP;

function yForPercent(percent: number): number {
  const clamped = Math.max(0, Math.min(100, percent));
  return Y_BOTTOM - (clamped / 100) * PLOT_HEIGHT;
}

function xForIndex(index: number, total: number): number {
  if (total <= 1) return X_LEFT + PLOT_WIDTH / 2;
  return X_LEFT + (index / (total - 1)) * PLOT_WIDTH;
}

function buildPolylinePoints(
  points: readonly HostResourceHistoryPoint[],
  read: (point: HostResourceHistoryPoint) => number | null,
): string {
  const coords: string[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const value = read(points[index]!);
    if (value === null) continue;
    coords.push(`${xForIndex(index, points.length).toFixed(1)},${yForPercent(value).toFixed(1)}`);
  }
  return coords.join(" ");
}

function buildCpuAreaPath(points: readonly HostResourceHistoryPoint[]): string | null {
  const valid: Array<{ readonly x: number; readonly y: number }> = [];
  for (let index = 0; index < points.length; index += 1) {
    const value = points[index]!.cpuPercent;
    if (value === null) continue;
    valid.push({ x: xForIndex(index, points.length), y: yForPercent(value) });
  }
  if (valid.length < 2) return null;
  const first = valid[0]!;
  const last = valid[valid.length - 1]!;
  const line = valid
    .map((pt, index) => `${index === 0 ? "M" : "L"} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(" ");
  return `${line} L ${last.x.toFixed(1)} ${Y_BOTTOM} L ${first.x.toFixed(1)} ${Y_BOTTOM} Z`;
}

function selectAxisTickIndices(count: number): readonly number[] {
  if (count <= 0) return [];
  if (count === 1) return [0];
  if (count === 2) return [0, 1];
  return [0, Math.floor((count - 1) / 2), count - 1];
}

export function HostResourceTrendChart({
  history,
}: {
  readonly history: readonly HostResourceHistoryPoint[];
}) {
  const t = useT();
  const gradientId = useId();
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);

  if (history.length === 0) return null;

  const span = formatTrendWindowSpan(history);
  const spanLabel =
    span === null ? null : span.kind === "hours" ? `${span.value}h` : `${span.value}m`;
  const firstAt = history[0]!.sampledAt;
  const lastAt = history[history.length - 1]!.sampledAt;
  const spansMultipleDays = trendSpansMultipleDays(firstAt, lastAt);

  const cpuPolyline = buildPolylinePoints(history, (point) => point.cpuPercent);
  const memoryPolyline = buildPolylinePoints(history, (point) => point.memoryPercent);
  const cpuArea = buildCpuAreaPath(history);
  const tickIndices = selectAxisTickIndices(history.length);

  const safeHoverIndex =
    hoverIndex !== null && hoverIndex >= 0 && hoverIndex < history.length ? hoverIndex : null;
  const hoveredPoint = safeHoverIndex === null ? null : history[safeHoverIndex]!;

  const handleMouseMove = (event: MouseEvent<SVGSVGElement>) => {
    if (history.length === 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((event.clientX - rect.left) / rect.width) * WIDTH;
    const ratio = Math.max(0, Math.min(1, (svgX - X_LEFT) / PLOT_WIDTH));
    const index = history.length === 1 ? 0 : Math.round(ratio * (history.length - 1));
    setHoverIndex(index);
  };

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between gap-1.5 text-3xs">
        <div className="flex shrink-0 items-center gap-2 text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <span className="h-0.5 w-2 rounded-full bg-primary" aria-hidden />
            <span>{t("CPU %")}</span>
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-0.5 w-2 rounded-full bg-guest" aria-hidden />
            <span>{t("Memory %")}</span>
          </span>
        </div>
        <span className="truncate text-muted-foreground/85 tabular-nums">
          {hoveredPoint !== null
            ? `${formatTrendTickLabel(hoveredPoint.sampledAt, false)} · ${t("CPU")} ${formatGaugePercent(hoveredPoint.cpuPercent)} · ${t("Memory")} ${formatGaugePercent(hoveredPoint.memoryPercent)}`
            : spanLabel !== null
              ? t("Trend {window} · {count} pts", { window: spanLabel, count: history.length })
              : t("Collecting trend · {count} pt", { count: history.length })}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="h-9 w-full select-none overflow-visible"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIndex(null)}
        role="img"
        aria-label={t("CPU and memory trend")}
      >
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--primary)" stopOpacity="0.14" />
            <stop offset="100%" stopColor="var(--primary)" stopOpacity="0" />
          </linearGradient>
        </defs>

        {[100, 50, 0].map((level) => {
          const y = yForPercent(level);
          return (
            <g key={level}>
              <line
                x1={X_LEFT}
                y1={y}
                x2={X_RIGHT}
                y2={y}
                stroke="currentColor"
                strokeWidth="0.75"
                strokeDasharray="2 3"
                className="text-foreground/14"
              />
              <text
                x={X_LEFT - 4}
                y={y + 2.5}
                textAnchor="end"
                className="fill-muted-foreground/75 text-4xs tabular-nums"
              >
                {level}
              </text>
            </g>
          );
        })}

        {cpuArea !== null ? <path d={cpuArea} fill={`url(#${gradientId})`} /> : null}

        {history.length >= 2 ? (
          <>
            {memoryPolyline ? (
              <polyline
                fill="none"
                strokeWidth="1.35"
                strokeLinecap="round"
                strokeLinejoin="round"
                className="stroke-guest"
                points={memoryPolyline}
              />
            ) : null}
            {cpuPolyline ? (
              <polyline
                fill="none"
                stroke="var(--primary)"
                strokeWidth="1.35"
                strokeLinecap="round"
                strokeLinejoin="round"
                points={cpuPolyline}
              />
            ) : null}
          </>
        ) : (
          <>
            <circle
              cx={xForIndex(0, 1)}
              cy={yForPercent(history[0]!.memoryPercent)}
              r="2.2"
              className="fill-guest"
            />
            {history[0]!.cpuPercent !== null ? (
              <circle
                cx={xForIndex(0, 1)}
                cy={yForPercent(history[0]!.cpuPercent)}
                r="2.2"
                fill="var(--primary)"
              />
            ) : null}
          </>
        )}

        {hoveredPoint !== null && safeHoverIndex !== null ? (
          <g>
            <line
              x1={xForIndex(safeHoverIndex, history.length)}
              y1={Y_TOP}
              x2={xForIndex(safeHoverIndex, history.length)}
              y2={Y_BOTTOM}
              stroke="currentColor"
              strokeWidth="0.75"
              strokeDasharray="2 2"
              className="text-foreground/30"
            />
            <circle
              cx={xForIndex(safeHoverIndex, history.length)}
              cy={yForPercent(hoveredPoint.memoryPercent)}
              r="2.4"
              stroke="var(--popover)"
              strokeWidth="1.1"
              className="fill-guest"
            />
            {hoveredPoint.cpuPercent !== null ? (
              <circle
                cx={xForIndex(safeHoverIndex, history.length)}
                cy={yForPercent(hoveredPoint.cpuPercent)}
                r="2.4"
                fill="var(--primary)"
                stroke="var(--popover)"
                strokeWidth="1.1"
              />
            ) : null}
          </g>
        ) : null}

        {tickIndices.map((index, position) => {
          const x = xForIndex(index, history.length);
          const anchor =
            tickIndices.length === 1
              ? "middle"
              : position === 0
                ? "start"
                : position === tickIndices.length - 1
                  ? "end"
                  : "middle";
          return (
            <text
              key={index}
              x={x}
              y={HEIGHT - 2}
              textAnchor={anchor}
              className="fill-muted-foreground/80 text-4xs tabular-nums"
            >
              {formatTrendTickLabel(history[index]!.sampledAt, spansMultipleDays)}
            </text>
          );
        })}
      </svg>
    </div>
  );
}
