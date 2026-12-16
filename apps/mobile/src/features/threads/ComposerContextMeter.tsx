import type { CompactNowBlocker, ContextMeter } from "@t3tools/client-runtime/state/context-window";
import { formatTokensPerSecond, formatTurnSeconds } from "@t3tools/client-runtime/state/turn-speed";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react"; // fork: context breakdown
import { supportsContextBreakdown } from "@t3tools/client-runtime/fork/contextBreakdown/contextBreakdown"; // fork: context breakdown
import { turnDetails } from "@t3tools/client-runtime/fork/contextBreakdown/turnDetails"; // fork:
import { useState } from "react"; // fork:
import { Pressable, View, ScrollView } from "react-native";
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
  const [showResponses, setShowResponses] = useState(false); // fork:
  const canBreakDown = useAtomValue(
    contextBreakdownCommand.permissionAtom(props.threadRef.environmentId),
  ); // fork: context breakdown
  const breakdown = useContextBreakdownOpen(); // fork: context breakdown
  // The speed control can open this card on a thread whose provider reports no context window.
  if (meter === null && speed === null) return null;
  return (
    <View className="mb-2 gap-2 rounded-[20px] border-continuous bg-card px-4 py-3">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="min-w-0 flex-1 text-base font-t3-medium text-foreground">
          {meter !== null ? t("Context usage") : t("Last turn")}
        </Text>
        {meter !== null ? (
          <Text className={cn("text-base font-t3-medium", toneTextClassName(meter.tone))}>
            {meter.percent}%
          </Text>
        ) : null}
        <Pressable
          accessibilityLabel={t("Close")}
          accessibilityRole="button"
          hitSlop={12}
          onPress={props.onClose}
          className="-me-1 p-1 active:opacity-60"
        >
          <SymbolView
            name="xmark"
            size={14}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      </View>
      <Button
        label={t("Compact now")}
        size="compact"
        disabled={compactBlocker !== null}
        onPress={props.onCompact}
      />
      {compactBlocker !== null ? (
        <Text className="text-xs text-foreground-muted">{blockerLabel(compactBlocker)}</Text>
      ) : null}
      <View className="gap-0.5">
        {meter !== null ? (
          <Text className="text-sm text-foreground-muted">
            {t("{used} / {max} tokens", {
              used: meter.usedTokens.toLocaleString("en-US"),
              max: meter.maxTokens.toLocaleString("en-US"),
            })}
          </Text>
        ) : null}
        {meter !== null && meter.autoCompactPercent !== null ? (
          <Text className="text-sm text-foreground-muted">
            {t("Compacts automatically at {percent}%", { percent: meter.autoCompactPercent })}
          </Text>
        ) : null}
        {speed !== null ? (
          <Text className="text-sm text-foreground-muted">
            {speed.firstTokenMs !== null
              ? t("Last turn ~{speed} tok/s · first token {latency}", {
                  speed: formatTokensPerSecond(speed.tokensPerSecond),
                  latency: formatTurnSeconds(speed.firstTokenMs),
                })
              : t("Last turn ~{speed} tok/s", {
                  speed: formatTokensPerSecond(speed.tokensPerSecond),
                })}
          </Text>
        ) : null}
        {speed !== null && speed.turnMs !== null ? (
          <Text className="text-sm text-foreground-muted">
            {`${t("Total time")} ${formatTurnSeconds(speed.turnMs)}`}
            {details?.lastTurn?.turnTokenUsage?.usageStatus === "complete"
              ? null
              : ` · ${t("Output")} ${t("{tokens} tokens", { tokens: speed.outputTokens.toLocaleString("en-US") })}`}
          </Text>
        ) : null}
      </View>
      {details === null || details.hitPercent === null ? null : (
        <ContextCacheDetails details={details} />
      )}
      {/* fork: model and usage details */}
      {last ? (
        <View className="gap-1">
          <Text className="text-sm font-t3-medium text-foreground">{t("Last completed turn")}</Text>
          {last.rows.map(({ label, value }) => (
            <Text key={label} className="text-sm text-foreground-muted">
              {label}
              {"  "}
              <Text className="text-sm text-foreground">{value}</Text>
            </Text>
          ))}
          {last.notes.map((note, index) => (
            <Text
              key={note}
              className={cn(
                "text-xs text-foreground-muted",
                index === 0 && last.differs && "text-warning-foreground",
              )}
            >
              {note}
            </Text>
          ))}
          {last.responses.length ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: showResponses }}
              onPress={() => setShowResponses((open) => !open)}
              style={{ minHeight: 44 }}
              className="justify-center py-2"
            >
              <Text className="text-sm font-t3-medium text-foreground">
                {t("Response details")} {showResponses ? "−" : "+"}
              </Text>
            </Pressable>
          ) : null}
          {showResponses && last.responses.length ? (
            <ScrollView className="max-h-32" nestedScrollEnabled>
              {last.responses.map(({ ordinal, text }) => (
                <Text key={ordinal} className="py-1 text-xs text-foreground-muted">
                  #{ordinal} {text}
                </Text>
              ))}
            </ScrollView>
          ) : null}
        </View>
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
  );
}
