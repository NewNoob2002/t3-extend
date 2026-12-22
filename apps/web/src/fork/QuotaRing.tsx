// fork: Magpie-inspired circular conic-gradient quota dial with optional even-pace tick.
import { cn } from "../lib/utils";
import type { FooterLimitSeverity } from "./footerLimits.logic";

const RING_SIZE = {
  sm: { outer: "size-9", inner: "size-[29px]", text: "text-[10px]" },
  md: { outer: "size-10", inner: "size-[32px]", text: "text-[11px]" },
  lg: { outer: "size-12", inner: "size-[39px]", text: "text-xs" },
} as const;

const RING_TEXT_TONE: Record<FooterLimitSeverity, string> = {
  ok: "text-foreground",
  warning: "text-warning-foreground",
  danger: "text-destructive-foreground",
};

function ringFillColor(color: string, tone: FooterLimitSeverity): string {
  if (tone === "danger") return "var(--destructive)";
  if (tone === "warning") return "var(--warning)";
  return color;
}

/**
 * Pure CSS conic-gradient circular gauge (no animated repaint loop).
 * `percent` is the filled share from 0 to 100 (either remaining% or used% depending on display mode).
 * `pacePercent` marks where even spending would sit along the same 0..100 scale.
 */
export function QuotaRing({
  percent,
  color,
  tone = "ok",
  size = "md",
  pacePercent = null,
  innerSurfaceClassName = "bg-card",
  label,
}: {
  readonly percent: number;
  readonly color: string;
  readonly tone?: FooterLimitSeverity;
  readonly size?: keyof typeof RING_SIZE;
  readonly pacePercent?: number | null;
  readonly innerSurfaceClassName?: string;
  readonly label?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const fill = ringFillColor(color, tone);
  const track =
    tone === "danger"
      ? "color-mix(in srgb, var(--destructive) 16%, transparent)"
      : tone === "warning"
        ? "color-mix(in srgb, var(--warning) 18%, transparent)"
        : "color-mix(in srgb, var(--foreground) 10%, transparent)";
  const dims = RING_SIZE[size];
  const tickDegrees = pacePercent === null ? null : Math.max(0, Math.min(100, pacePercent)) * 3.6;

  return (
    <span
      aria-hidden
      className={cn("relative inline-grid shrink-0 place-items-center rounded-full", dims.outer)}
      style={{
        background: `conic-gradient(${fill} ${clamped}%, ${track} 0)`,
      }}
    >
      <span
        className={cn(
          "relative z-10 grid place-items-center rounded-full font-semibold leading-none tabular-nums",
          dims.inner,
          dims.text,
          innerSurfaceClassName,
          RING_TEXT_TONE[tone],
        )}
      >
        {label ?? `${clamped}%`}
      </span>
      {tickDegrees !== null ? (
        <span
          className="pointer-events-none absolute inset-0"
          style={{ transform: `rotate(${tickDegrees}deg)` }}
        >
          <span
            className={cn(
              "mx-auto block w-0.5 -translate-y-0.5 rounded-full bg-foreground ring-1 ring-popover",
              size === "sm" ? "h-1.5" : "h-2",
            )}
          />
        </span>
      ) : null}
    </span>
  );
}
