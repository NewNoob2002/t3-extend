import type { CompactNowBlocker, ContextMeter } from "@t3tools/client-runtime/state/context-window";
import {
  formatTokensPerSecond,
  formatTurnSeconds,
  type TurnSpeed,
} from "@t3tools/client-runtime/state/turn-speed";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef, ThreadId } from "@t3tools/contracts";
import { memo, useState } from "react";
import { useAtomValue } from "@effect/atom-react"; // fork: context breakdown
import { turnDetails } from "@t3tools/client-runtime/fork/contextBreakdown/turnDetails"; // fork:
import { supportsContextBreakdown } from "@t3tools/client-runtime/fork/contextBreakdown/contextBreakdown"; // fork: context breakdown
import * as Schema from "effect/Schema"; // fork: context breakdown

import { useT } from "~/hooks/useT";
import { contextBreakdownCommand } from "~/fork/contextBreakdown/contextBreakdownCommand"; // fork: context breakdown
import { ContextCacheDetails } from "~/fork/contextBreakdown/ContextCacheDetails"; // fork: context breakdown
import { ContextBreakdownSection } from "~/fork/contextBreakdown/ContextBreakdownSection"; // fork: context breakdown
import { useLocalStorage } from "~/hooks/useLocalStorage"; // fork: context breakdown
import {
  useThreadContextDetails, // fork: context breakdown
  useThreadContextMeter,
  useThreadContextRing,
  useThreadLastTurnSpeed,
} from "~/state/entities";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";

const CONTEXT_BREAKDOWN_OPEN_KEY = "t3code:context-breakdown-open"; // fork: context breakdown
const RING_RADIUS = 6;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function ContextRing(props: { percent: number; tone: ContextMeter["tone"] }) {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5" fill="none" strokeWidth={2} aria-hidden="true">
      <circle cx="8" cy="8" r={RING_RADIUS} className="stroke-muted-foreground/45" />
      {props.percent > 0 ? (
        <circle
          cx="8"
          cy="8"
          r={RING_RADIUS}
          transform="rotate(-90 8 8)"
          strokeLinecap="round"
          strokeDasharray={`${(RING_CIRCUMFERENCE * props.percent) / 100} ${RING_CIRCUMFERENCE}`}
          className={cn(
            props.tone === "error"
              ? "stroke-error"
              : props.tone === "warning"
                ? "stroke-warning"
                : "stroke-current",
          )}
        />
      ) : null}
    </svg>
  );
}

function toneTextClassName(tone: ContextMeter["tone"]) {
  return tone === "error"
    ? "text-error-foreground"
    : tone === "warning"
      ? "text-warning-foreground"
      : undefined;
}

function useCompactBlockerLabel() {
  const t = useT();
  return (blocker: CompactNowBlocker) => {
    switch (blocker) {
      case "offline":
        return t("Not connected to this environment.");
      case "permission":
        return t("You don't have permission to operate this thread.");
      case "provider":
        return t("This provider doesn't support /compact.");
      case "empty":
        return t("There is nothing to compact yet.");
      case "working":
        return t("Wait for the current turn to finish.");
      case "pending":
        return t("Answer the pending request first.");
      case "other":
        return t("Compaction isn't available right now.");
    }
  };
}

function ContextMeterDetails(props: {
  threadRef: ScopedThreadRef;
  compactBlocker: CompactNowBlocker | null;
  onCompact: () => void;
  breakdownOpen: boolean; // fork: context breakdown
  onBreakdownOpenChange: (open: boolean) => void; // fork: context breakdown
}) {
  const { compactBlocker, onCompact, threadRef } = props;
  const t = useT();
  const meter = useThreadContextMeter(threadRef);
  const speed = useThreadLastTurnSpeed(threadRef);
  const details = useThreadContextDetails(threadRef); // fork: context breakdown
  const last = turnDetails(details?.lastTurn, t); // fork:
  const canBreakDown = useAtomValue(
    contextBreakdownCommand.permissionAtom(threadRef.environmentId),
  ); // fork: context breakdown
  const { breakdownOpen, onBreakdownOpenChange: setBreakdownOpen } = props;
  const blockerLabel = useCompactBlockerLabel();
  if (meter === null) return null;
  const breakdownAvailable = canBreakDown && supportsContextBreakdown(details?.driver ?? null);
  return (
    <div
      className="flex max-h-[70vh] w-full flex-col gap-2 overflow-y-auto text-xs"
      data-context-meter-details=""
    >
      <div className="flex flex-col items-start gap-1">
        <Button
          type="button"
          size="xs"
          variant="outline"
          disabled={compactBlocker !== null}
          onClick={onCompact}
        >
          {t("Compact now")}
        </Button>
        {compactBlocker !== null ? (
          <span className="text-muted-foreground" data-compact-blocker="">
            {blockerLabel(compactBlocker)}
          </span>
        ) : null}
      </div>
      <div className="flex items-baseline justify-between gap-3">
        <span className="font-medium text-foreground">{t("Context usage")}</span>
        <span className={cn("font-medium tabular-nums", toneTextClassName(meter.tone))}>
          {meter.percent}%
        </span>
      </div>
      <div className="flex flex-col gap-0.5 text-muted-foreground">
        <span className="tabular-nums">
          {t("{used} / {max} tokens", {
            used: meter.usedTokens.toLocaleString("en-US"),
            max: meter.maxTokens.toLocaleString("en-US"),
          })}
        </span>
        {meter.autoCompactPercent !== null ? (
          <span>
            {t("Compacts automatically at {percent}%", { percent: meter.autoCompactPercent })}
          </span>
        ) : null}
      </div>
      {details?.hitPercent == null ? null : <ContextCacheDetails details={details} />}
      {speed !== null ? (
        <span className="tabular-nums text-muted-foreground">
          {speed.firstTokenMs !== null
            ? t("Last turn ~{speed} tok/s · first token {latency}", {
                speed: formatTokensPerSecond(speed.tokensPerSecond),
                latency: formatTurnSeconds(speed.firstTokenMs),
              })
            : t("Last turn ~{speed} tok/s", {
                speed: formatTokensPerSecond(speed.tokensPerSecond),
              })}
        </span>
      ) : null}
      {/* fork: only the response body can confirm a response model. */}
      {last ? (
        <div className="flex flex-col gap-1 border-t border-border pt-2" data-turn-observation="">
          <span className="font-medium">{t("Last completed turn")}</span>
          {last.rows.map(({ label, value }) => (
            <div key={label} className="flex items-baseline justify-between gap-3">
              <span className="shrink-0 text-muted-foreground">{label}</span>
              <span className="min-w-0 text-end [overflow-wrap:anywhere]">{value}</span>
            </div>
          ))}
          {last.notes.map((note, index) => (
            <span
              key={note}
              className={cn(
                "tabular-nums text-muted-foreground",
                index === 0 && last.differs && "text-warning-foreground",
              )}
            >
              {note}
            </span>
          ))}
          {last.responses.length ? (
            <details>
              <summary className="cursor-pointer font-medium">{t("Response details")}</summary>
              <ol className="mt-1 space-y-1">
                {last.responses.map(({ ordinal, text }) => (
                  <li key={ordinal} className="text-muted-foreground [overflow-wrap:anywhere]">
                    #{ordinal} {text}
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </div>
      ) : null}
      {breakdownAvailable && !breakdownOpen ? (
        <Button
          type="button"
          size="xs"
          variant="ghost-muted"
          className="self-start"
          onClick={() => setBreakdownOpen(true)}
        >
          {t("View breakdown")}
        </Button>
      ) : null}
      {breakdownAvailable && breakdownOpen ? (
        <ContextBreakdownSection
          key={threadRef.threadId}
          environmentId={threadRef.environmentId}
          threadId={threadRef.threadId}
          windowTokens={meter.maxTokens}
          onHide={() => setBreakdownOpen(false)}
        />
      ) : null}
    </div>
  );
}

function TurnSpeedDetails(props: { speed: TurnSpeed }) {
  const { speed } = props;
  const t = useT();
  return (
    <div className="flex w-full flex-col gap-2 text-xs" data-turn-speed-details="">
      <span className="font-medium text-foreground">{t("Last turn")}</span>
      <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 tabular-nums">
        {speed.turnMs !== null ? (
          <>
            <span className="text-muted-foreground">{t("Total time")}</span>
            <span className="text-end">{formatTurnSeconds(speed.turnMs)}</span>
          </>
        ) : null}
        {speed.firstTokenMs !== null ? (
          <>
            <span className="text-muted-foreground">{t("First token")}</span>
            <span className="text-end">{formatTurnSeconds(speed.firstTokenMs)}</span>
          </>
        ) : null}
        <span className="text-muted-foreground">{t("Output")}</span>
        <span className="text-end">
          {t("{tokens} tokens", { tokens: speed.outputTokens.toLocaleString("en-US") })}
        </span>
      </div>
      <span className="text-muted-foreground">
        {t("Approximate: counts the time spent writing, not tool calls.")}
      </span>
    </div>
  );
}

/**
 * Context usage ring and last-turn speed in the composer footer. It reads its own atoms, which
 * hold still until the shown percentage or a finished turn's speed changes, so a streaming reply
 * does not re-render the composer. Each part renders only with data.
 */
export const ComposerContextMeter = memo(function ComposerContextMeter(props: {
  environmentId: EnvironmentId;
  threadId: ThreadId | null;
  /** Narrow footer: the ring alone, without its percentage or the speed label. */
  compact: boolean;
  /** In a tiled pane: the speed label has no room, the ring and percentage do. */
  hideSpeed?: boolean;
  compactBlocker: CompactNowBlocker | null;
  onCompact: () => void;
}) {
  const { environmentId, threadId, compact, hideSpeed = false, compactBlocker, onCompact } = props;
  const t = useT();
  const threadRef = threadId === null ? null : scopeThreadRef(environmentId, threadId);
  const ring = useThreadContextRing(threadRef);
  const speed = useThreadLastTurnSpeed(threadRef);
  const [meterOpen, setMeterOpen] = useState(false);
  // fork: context breakdown. Whether the details show the breakdown is remembered on this device.
  const [breakdownOpen, setBreakdownOpen] = useLocalStorage(
    CONTEXT_BREAKDOWN_OPEN_KEY,
    false,
    Schema.Boolean,
  );
  const contextDetails = useThreadContextDetails(threadRef);
  const meterWidth =
    breakdownOpen && supportsContextBreakdown(contextDetails?.driver ?? null) ? "md" : "sm";
  if (threadRef === null || (ring === null && speed === null)) return null;
  return (
    <div
      data-chat-composer-context-meter=""
      className="flex shrink-0 items-center gap-0.5 text-muted-foreground"
    >
      {ring !== null ? (
        <Popover open={meterOpen} onOpenChange={setMeterOpen}>
          <PopoverTrigger
            openOnHover
            delay={300}
            closeDelay={150}
            render={
              <Button
                type="button"
                size="xs"
                variant="ghost-muted"
                aria-label={`${t("Context usage")} ${ring.percent}%`}
                data-context-meter-trigger=""
              />
            }
          >
            <ContextRing percent={ring.percent} tone={ring.tone} />
            {compact ? null : (
              <span className={cn("tabular-nums", toneTextClassName(ring.tone))}>
                {ring.percent}%
              </span>
            )}
          </PopoverTrigger>
          <PopoverPopup
            side="top"
            align="end"
            width={meterWidth}
            padding="compact"
            variant="solid"
            initialFocus={false}
          >
            <ContextMeterDetails
              threadRef={threadRef}
              compactBlocker={compactBlocker}
              breakdownOpen={breakdownOpen}
              onBreakdownOpenChange={setBreakdownOpen}
              onCompact={() => {
                setMeterOpen(false);
                onCompact();
              }}
            />
          </PopoverPopup>
        </Popover>
      ) : null}
      {speed !== null && !compact && !hideSpeed ? (
        <Popover>
          <PopoverTrigger
            openOnHover
            delay={300}
            closeDelay={150}
            render={
              <Button type="button" size="xs" variant="ghost-muted" data-turn-speed-trigger="" />
            }
          >
            <span className="tabular-nums">
              {t("~{speed} tok/s", { speed: formatTokensPerSecond(speed.tokensPerSecond) })}
            </span>
          </PopoverTrigger>
          <PopoverPopup
            side="top"
            align="end"
            width="sm"
            padding="compact"
            variant="solid"
            initialFocus={false}
          >
            <TurnSpeedDetails speed={speed} />
          </PopoverPopup>
        </Popover>
      ) : null}
    </div>
  );
});
