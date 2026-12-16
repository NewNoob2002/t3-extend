import type { CompactNowBlocker, ContextMeter } from "@t3tools/client-runtime/state/context-window";
import { formatTokensPerSecond, formatTurnSeconds } from "@t3tools/client-runtime/state/turn-speed";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react"; // fork: context breakdown
import { supportsContextBreakdown } from "@t3tools/client-runtime/fork/contextBreakdown/contextBreakdown"; // fork: context breakdown
import { turnDetails } from "@t3tools/client-runtime/fork/contextBreakdown/turnDetails"; // fork:
import { TurnObservation } from "../../fork/contextBreakdown/TurnObservation"; // fork:
import { Pressable, View, ScrollView, useWindowDimensions } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { ComposerInlineControl } from "../../components/ComposerToolbar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useT } from "../../hooks/useT";
import { cn } from "../../lib/cn";
import {
  useThreadContextDetails, // fork: context breakdown
  useThreadContextMeter,
  useThreadContextRing,
  useThreadLastTurnSpeed,
} from "../../state/use-thread-context-meter";
import { contextBreakdownCommand } from "../../fork/contextBreakdown/contextBreakdownCommand"; // fork: context breakdown
import { ContextBreakdownSection } from "../../fork/contextBreakdown/ContextBreakdownSection"; // fork: context breakdown
import { ContextCacheDetails } from "../../fork/contextBreakdown/ContextCacheDetails"; // fork: context breakdown
import { useContextBreakdownOpen } from "../../fork/contextBreakdown/useContextBreakdownOpen"; // fork: context breakdown
import { withUniwind } from "uniwind";

const RING_RADIUS = 6;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function toneTextClassName(tone: ContextMeter["tone"]) {
  return tone === "error"
    ? "text-danger-foreground"
    : tone === "warning"
      ? "text-warning-foreground"
      : "text-foreground-muted";
}

const ThemedSvg = withUniwind(Svg);

function ContextRing(props: { size: number; percent: number; tone: ContextMeter["tone"] }) {
  return (
    <ThemedSvg
      width={props.size}
      height={props.size}
      viewBox="0 0 16 16"
      colorClassName={
        props.tone === "error"
          ? "accent-danger-foreground"
          : props.tone === "warning"
            ? "accent-warning-foreground"
            : "accent-icon-muted"
      }
    >
      <Circle
        cx="8"
        cy="8"
        r={RING_RADIUS}
        stroke="currentColor"
        strokeOpacity={0.45}
        strokeWidth={2}
        fill="none"
      />
      {props.percent > 0 ? (
        <Circle
          cx="8"
          cy="8"
          r={RING_RADIUS}
          stroke="currentColor"
          strokeWidth={2}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${(RING_CIRCUMFERENCE * props.percent) / 100} ${RING_CIRCUMFERENCE}`}
          rotation={-90}
          origin="8, 8"
        />
      ) : null}
    </ThemedSvg>
  );
}

/** The ring in the composer toolbar; the percentage shows when the toolbar has room. */
export function ContextMeterControl(props: {
  readonly threadRef: ScopedThreadRef;
  readonly size: "regular" | "large";
  readonly showPercent: boolean;
  readonly open: boolean;
  readonly onPress: () => void;
}) {
  const t = useT();
  const ring = useThreadContextRing(props.threadRef);
  if (ring === null) return null;
  return (
    <ComposerInlineControl
      size={props.size}
      label={`${ring.percent}%`}
      accessibilityLabel={`${t("Context usage")} ${ring.percent}%`}
      renderIcon={(size) => <ContextRing size={size} percent={ring.percent} tone={ring.tone} />}
      iconOnly={!props.showPercent}
      minTouchWidth={44}
      showChevron={false}
      selected={props.open}
      onPress={props.onPress}
    />
  );
}

/** The last turn's speed, where the toolbar has room; the card always carries it too. */
export function TurnSpeedControl(props: {
  readonly threadRef: ScopedThreadRef;
  readonly size: "regular" | "large";
  readonly onPress: () => void;
}) {
  const t = useT();
  const speed = useThreadLastTurnSpeed(props.threadRef);
  if (speed === null) return null;
  return (
    <ComposerInlineControl
      size={props.size}
      label={t("~{speed} tok/s", { speed: formatTokensPerSecond(speed.tokensPerSecond) })}
      showChevron={false}
      onPress={props.onPress}
    />
  );
}

function useBlockerLabel() {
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

/** Usage, auto-compact point, last-turn speed and Compact now, in the card style of the usage limits. */
export function ContextMeterCard(props: {
  readonly threadRef: ScopedThreadRef;
  readonly compactBlocker: CompactNowBlocker | null;
  readonly onCompact: () => void;
  readonly onClose: () => void;
}) {
  const { compactBlocker } = props;
  const t = useT();
  const blockerLabel = useBlockerLabel();
  const meter = useThreadContextMeter(props.threadRef);
  const speed = useThreadLastTurnSpeed(props.threadRef);
  const details = useThreadContextDetails(props.threadRef); // fork: context breakdown
  const last = turnDetails(details?.lastTurn, t); // fork:
  const { height } = useWindowDimensions(); // fork:
  const canBreakDown = useAtomValue(
    contextBreakdownCommand.permissionAtom(props.threadRef.environmentId),
  ); // fork: context breakdown
  const breakdown = useContextBreakdownOpen(); // fork: context breakdown
  // The speed control can open this card on a thread whose provider reports no context window.
  if (meter === null && speed === null) return null;
  return (
    <View className="mb-2 rounded-[20px] border-continuous bg-card px-4 pb-2 pt-1">
      <View className="flex-row items-center gap-3">
        <View className="size-2.5 rounded-full bg-blue-500" />
        <Text className="min-w-0 flex-1 text-base font-t3-medium text-foreground">
          {meter !== null ? t("Context usage") : t("Last turn")}
        </Text>
        {meter !== null ? (
          <Text
            className={cn(
              "text-xl font-t3-medium tabular-nums",
              meter.tone ? toneTextClassName(meter.tone) : "text-primary-text",
            )}
          >
            {meter.percent}%
          </Text>
        ) : null}
        <Pressable
          accessibilityLabel={t("Close")}
          accessibilityRole="button"
          onPress={props.onClose}
          style={{ minHeight: 44, minWidth: 44 }}
          className="-me-3 items-center justify-center active:opacity-60"
        >
          <SymbolView
            name="xmark"
            size={15}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      </View>
      <ScrollView style={{ maxHeight: height * 0.52 }} keyboardShouldPersistTaps="handled">
        <View className="gap-3 pb-1">
          {meter ? (
            <View className="gap-1.5">
              <View className="h-2 rounded-full bg-border">
                <View
                  className={cn(
                    "h-full rounded-full",
                    meter.tone === "error"
                      ? "bg-red-500"
                      : meter.tone === "warning"
                        ? "bg-amber-500"
                        : "bg-blue-500",
                  )}
                  style={{ width: `${Math.min(100, meter.percent)}%` }}
                />
                {meter.autoCompactPercent !== null ? (
                  <View
                    className="absolute -top-0.5 h-3 w-0.5 rounded bg-foreground-muted"
                    style={{ left: `${Math.min(100, meter.autoCompactPercent)}%` }}
                  />
                ) : null}
              </View>
              <View className="flex-row flex-wrap justify-between gap-1">
                <Text className="text-xs text-foreground-muted tabular-nums">
                  {t("{used} / {max} tokens", {
                    used: meter.usedTokens.toLocaleString("en-US"),
                    max: meter.maxTokens.toLocaleString("en-US"),
                  })}
                </Text>
                {meter.autoCompactPercent !== null ? (
                  <Text className="text-xs text-foreground-muted">
                    {t("Compacts automatically at {percent}%", {
                      percent: meter.autoCompactPercent,
                    })}
                  </Text>
                ) : null}
              </View>
            </View>
          ) : null}
          {details?.hitPercent == null ? null : <ContextCacheDetails details={details} />}
          {speed ? (
            <View className="flex-row flex-wrap items-center justify-between gap-1">
              <Text className="text-xs font-t3-medium text-primary-text tabular-nums">
                {t("~{speed} tok/s", { speed: formatTokensPerSecond(speed.tokensPerSecond) })}
              </Text>
              {speed.firstTokenMs !== null ? (
                <Text className="text-xs text-foreground-muted tabular-nums">
                  {t("First token")} {formatTurnSeconds(speed.firstTokenMs)}
                </Text>
              ) : null}
              {speed.turnMs !== null ? (
                <Text className="text-xs text-foreground-muted tabular-nums">
                  {t("Total time")} {formatTurnSeconds(speed.turnMs)}
                </Text>
              ) : null}
            </View>
          ) : null}
          {last ? <TurnObservation last={last} /> : null}
          {speed && !last?.metrics.length ? (
            <Text className="text-xs text-foreground-muted">
              {t("Output")}{" "}
              {t("{tokens} tokens", { tokens: speed.outputTokens.toLocaleString("en-US") })}
            </Text>
          ) : null}
          {canBreakDown && supportsContextBreakdown(details?.driver ?? null) ? (
            breakdown.open ? (
              <ContextBreakdownSection
                key={props.threadRef.threadId}
                environmentId={props.threadRef.environmentId}
                threadId={props.threadRef.threadId}
                windowTokens={meter?.maxTokens}
                onHide={() => breakdown.setOpen(false)}
              />
            ) : (
              <Button
                label={t("View breakdown")}
                size="compact"
                tone="text"
                onPress={() => breakdown.setOpen(true)}
              />
            )
          ) : null}
        </View>
      </ScrollView>
      <View className="flex-row items-center justify-between gap-2 border-t border-border pt-2">
        {compactBlocker !== null ? (
          <Text className="flex-1 text-xs text-foreground-muted">
            {blockerLabel(compactBlocker)}
          </Text>
        ) : null}
        <Button
          label={t("Compact now")}
          size="compact"
          disabled={compactBlocker !== null}
          onPress={props.onCompact}
        />
      </View>
    </View>
  );
}
