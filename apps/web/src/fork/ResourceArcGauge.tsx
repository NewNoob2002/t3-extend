// fork: 270-degree semi-open SVG arc dial gauge for host CPU, memory, and disk utilization.
import {
  formatGaugePercent,
  type HostMetricSeverity,
} from "@t3tools/client-runtime/fork/hostResources/summary";
import type { ReactNode } from "react";

import { cn } from "../lib/utils";
import { FOOTER_TONE_CLASS } from "./FooterChip";

const CX = 60;
const CY = 56;
const RADIUS = 41;
const START_DEG = 135;
const SWEEP_DEG = 270;
const THRESHOLD_PERCENT = 80;
const TICK_COUNT = 9;

function polarToCartesian(cx: number, cy: number, radius: number, angleDeg: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return {
    x: cx + radius * Math.cos(rad),
    y: cy + radius * Math.sin(rad),
  };
}

function describeArc(
  cx: number,
  cy: number,
  radius: number,
  startDeg: number,
  endDeg: number,
): string {
  const start = polarToCartesian(cx, cy, radius, startDeg);
  const end = polarToCartesian(cx, cy, radius, endDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${radius} ${radius} 0 ${largeArc} 1 ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

const TRACK_PATH = describeArc(CX, CY, RADIUS, START_DEG, START_DEG + SWEEP_DEG);

const OUTER_TICKS = Array.from({ length: TICK_COUNT }, (_, index) => {
  const angle = START_DEG + (index / (TICK_COUNT - 1)) * SWEEP_DEG;
  const inner = polarToCartesian(CX, CY, 50.5, angle);
  const outer = polarToCartesian(CX, CY, 53.5, angle);
  return { index, inner, outer };
});

const THRESHOLD_ANGLE = START_DEG + (THRESHOLD_PERCENT / 100) * SWEEP_DEG;
const THRESHOLD_INNER = polarToCartesian(CX, CY, 36, THRESHOLD_ANGLE);
const THRESHOLD_OUTER = polarToCartesian(CX, CY, 48, THRESHOLD_ANGLE);

function gaugeStrokeColor(tone: HostMetricSeverity): string {
  if (tone === "danger") return "var(--destructive)";
  if (tone === "warning") return "var(--warning)";
  return "var(--primary)";
}

export function ResourceArcGauge({
  percent,
  label,
  tone = "ok",
  primaryCaption,
  secondaryCaption,
  primaryCaptionClassName,
  onClick,
  ariaLabel,
  ariaExpanded,
}: {
  readonly percent: number | null;
  readonly label: string;
  readonly tone?: HostMetricSeverity;
  readonly primaryCaption: ReactNode;
  readonly secondaryCaption?: ReactNode;
  readonly primaryCaptionClassName?: string;
  readonly onClick?: () => void;
  readonly ariaLabel?: string;
  readonly ariaExpanded?: boolean;
}) {
  const clamped =
    percent === null || !Number.isFinite(percent) ? null : Math.max(0, Math.min(100, percent));
  const valuePath =
    clamped !== null && clamped > 0
      ? describeArc(
          CX,
          CY,
          RADIUS,
          START_DEG,
          START_DEG + (Math.max(clamped, 0.8) / 100) * SWEEP_DEG,
        )
      : null;
  const strokeColor = gaugeStrokeColor(tone);

  const content = (
    <>
      <div className="relative h-[94px] w-[108px] shrink-0">
        <svg viewBox="0 0 120 104" className="size-full overflow-visible" aria-hidden>
          {OUTER_TICKS.map((tick) => (
            <line
              key={tick.index}
              x1={tick.inner.x.toFixed(2)}
              y1={tick.inner.y.toFixed(2)}
              x2={tick.outer.x.toFixed(2)}
              y2={tick.outer.y.toFixed(2)}
              stroke="currentColor"
              strokeWidth="1.2"
              strokeLinecap="round"
              className="text-foreground/22"
            />
          ))}
          <path
            d={TRACK_PATH}
            fill="none"
            stroke="currentColor"
            strokeWidth="8"
            strokeLinecap="round"
            className="text-foreground/10"
          />
          {valuePath !== null ? (
            <path
              d={valuePath}
              fill="none"
              stroke={strokeColor}
              strokeWidth="8"
              strokeLinecap="round"
            />
          ) : null}
          <line
            x1={THRESHOLD_INNER.x.toFixed(2)}
            y1={THRESHOLD_INNER.y.toFixed(2)}
            x2={THRESHOLD_OUTER.x.toFixed(2)}
            y2={THRESHOLD_OUTER.y.toFixed(2)}
            stroke="var(--destructive)"
            strokeWidth="1.65"
            strokeLinecap="round"
            opacity="0.8"
          />
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center pt-1.5">
          <span
            className={cn(
              "text-lg font-semibold leading-none tracking-tight tabular-nums",
              tone === "ok" ? "text-foreground" : FOOTER_TONE_CLASS[tone],
            )}
          >
            {formatGaugePercent(clamped)}
          </span>
          <span className="mt-1 text-2xs leading-none text-muted-foreground">{label}</span>
        </div>
      </div>
      <div className="mt-0.5 flex min-w-0 max-w-full flex-col items-center gap-0.5 text-center">
        <span
          className={cn(
            "max-w-full truncate text-2xs leading-tight text-muted-foreground tabular-nums",
            primaryCaptionClassName,
          )}
        >
          {primaryCaption}
        </span>
        {secondaryCaption ? (
          <span className="max-w-full truncate text-3xs leading-tight text-muted-foreground/75 tabular-nums">
            {secondaryCaption}
          </span>
        ) : null}
      </div>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        aria-expanded={ariaExpanded}
        className="group flex min-w-0 cursor-pointer flex-col items-center rounded-lg px-1 py-1 transition-colors outline-none hover:bg-muted/35 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        {content}
      </button>
    );
  }

  return (
    <div className="flex min-w-0 flex-col items-center rounded-lg px-1 py-1 transition-colors hover:bg-muted/25">
      {content}
    </div>
  );
}
