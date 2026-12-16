// fork: context breakdown. What the context window of a thread is made of, in the composer's
// context card: a colored bar, a row per part, and the lists behind memory files, skills, custom
// agents and MCP tools.
import {
  buildContextBreakdownView,
  type ContextBreakdownRow,
  type ContextCategoryTone,
} from "@t3tools/client-runtime/fork/contextBreakdown/contextBreakdown";
import {
  breakdownEarlierHistoryLabel,
  breakdownFailureLabel,
  breakdownMcpNotCountedLabel,
  breakdownSourceLabel,
  rowLabel,
} from "@t3tools/client-runtime/fork/contextBreakdown/labels";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { useState } from "react";
import { Pressable, View } from "react-native";
import Svg, { Defs, Line, Pattern, Rect } from "react-native-svg";
import { withUniwind } from "uniwind";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useT } from "../../hooks/useT";
import { cn } from "../../lib/cn";
import { useContextBreakdown } from "./useContextBreakdown";

const TONE_CLASS_NAME: Readonly<Record<ContextCategoryTone, string>> = {
  violet: "bg-violet-500",
  orange: "bg-orange-500",
  green: "bg-emerald-500",
  yellow: "bg-amber-500",
  pink: "bg-pink-500",
  red: "bg-red-500",
  blue: "bg-blue-500",
  teal: "bg-teal-500",
  slate: "bg-subtle-strong",
};

const ThemedSvg = withUniwind(Svg);

/** The room kept for auto-compact: diagonal stripes, so it reads as reserved, not as used. */
function ReserveStripes(props: { readonly className?: string; readonly widthPercent?: number }) {
  return (
    <View
      className={props.className ?? "h-full"}
      style={props.widthPercent === undefined ? undefined : { width: `${props.widthPercent}%` }}
    >
      <ThemedSvg width="100%" height="100%" colorClassName="accent-icon-muted">
        <Defs>
          <Pattern id="reserve" width={4} height={4} patternUnits="userSpaceOnUse">
            <Line x1={0} y1={4} x2={4} y2={0} stroke="currentColor" strokeWidth={1} />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#reserve)" />
      </ThemedSvg>
    </View>
  );
}

/** Rows of a list shown at once; the rest are counted, since a phone has no room for hundreds. */
const MAX_LIST_ROWS = 25;

function BreakdownRow(props: { readonly row: ContextBreakdownRow; readonly estimated: boolean }) {
  const { row, estimated } = props;
  const t = useT();
  const [open, setOpen] = useState(false);
  const approximate = estimated ? "~" : "";
  const expandable = row.items.length > 0 || row.moreItems > 0;
  const shownItems = row.items.slice(0, MAX_LIST_ROWS);
  const moreItems = row.moreItems + (row.items.length - shownItems.length);
  const label = rowLabel(t, row);
  const swatch =
    row.kind === "buffer" ? (
      <ReserveStripes className="size-2.5 overflow-hidden rounded-sm border border-foreground-muted" />
    ) : (
      <View
        className={cn(
          "size-2.5 rounded-sm",
          row.kind === "used" && TONE_CLASS_NAME[row.tone],
          row.kind === "free" && "border border-foreground-muted",
          row.kind === "deferred" && "border border-dashed border-foreground-muted",
        )}
      />
    );
  const figures = (
    <>
      <Text
        className={cn(
          "text-sm",
          row.kind === "deferred" || row.notCounted ? "text-foreground-muted" : "text-foreground",
        )}
      >
        {row.notCounted ? t("Not counted") : `${approximate}${formatTokens(row.tokens)}`}
      </Text>
      <Text className="w-12 text-end text-sm text-foreground-muted">
        {row.percent === null ? "-" : `${row.percent.toFixed(1)}%`}
      </Text>
    </>
  );
  return (
    <View>
      {expandable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityState={{ expanded: open }}
          onPress={() => setOpen((value) => !value)}
          className="flex-row items-center gap-2 py-1 active:opacity-60"
        >
          {swatch}
          <Text className="min-w-0 shrink text-sm text-foreground" numberOfLines={1}>
            {label}
          </Text>
          {row.count === null ? null : (
            <Text className="text-sm text-foreground-muted">{row.count}</Text>
          )}
          <SymbolView
            name={open ? "chevron.down" : "chevron.right"}
            size={10}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
          <View className="flex-1" />
          {figures}
        </Pressable>
      ) : (
        <View className="flex-row items-center gap-2 py-1">
          {swatch}
          <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
            {label}
          </Text>
          {figures}
        </View>
      )}
      {open ? (
        <View className="ms-[18px] gap-0.5 pb-1">
          {shownItems.map((item) => (
            <View
              key={`${item.name}\u0000${item.detail ?? ""}`}
              className="flex-row items-baseline gap-2"
            >
              <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
                {item.name}
              </Text>
              <Text className="text-xs text-foreground-muted">
                {item.deferred === true ? `${t("On demand")} ` : ""}
                {`${approximate}${formatTokens(item.tokens)}`}
              </Text>
            </View>
          ))}
          {moreItems > 0 ? (
            <Text className="text-xs text-foreground-muted">
              {t("And {count} more", { count: moreItems })}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Mount it only once the breakdown is wanted: mounting is what asks the environment. */
export function ContextBreakdownSection(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** The window the context ring is measured against, so the parts add up to its total. */
  readonly windowTokens?: number;
  readonly onHide: () => void;
}) {
  const t = useT();
  const { state, refresh } = useContextBreakdown(props.environmentId, props.threadId);
  const view =
    state.status === "ready"
      ? buildContextBreakdownView(state.breakdown, props.windowTokens)
      : null;
  return (
    <View className="gap-2 border-t border-border pt-2">
      {state.status === "loading" ? (
        <Text className="text-sm text-foreground-muted">{t("Reading the context…")}</Text>
      ) : null}
      {state.status === "error" ? (
        <Text accessibilityRole="alert" className="text-sm text-warning-foreground">
          {breakdownFailureLabel(t, state.reason)}
        </Text>
      ) : null}
      {view !== null ? (
        <>
          <View
            accessibilityRole="image"
            accessibilityLabel={t("Context breakdown")}
            className="h-2 flex-row overflow-hidden rounded-full bg-subtle"
          >
            {view.segments.map((segment) => (
              <View
                key={segment.id}
                className={cn("h-full", TONE_CLASS_NAME[segment.tone])}
                style={{ width: `${segment.widthPercent}%` }}
              />
            ))}
            <View className="flex-1" />
            {view.reserve === null ? null : (
              <ReserveStripes widthPercent={view.reserve.widthPercent} />
            )}
          </View>
          <View>
            {view.rows.map((row) => (
              <BreakdownRow key={row.key} row={row} estimated={view.estimated} />
            ))}
          </View>
          {view.hasEarlierHistory ? (
            <Text className="text-xs text-foreground-muted">{breakdownEarlierHistoryLabel(t)}</Text>
          ) : null}
          {view.mcpNotCounted ? (
            <Text className="text-xs text-foreground-muted">{breakdownMcpNotCountedLabel(t)}</Text>
          ) : null}
          <Text className="text-xs text-foreground-muted">
            {breakdownSourceLabel(t, view.estimated, view.antigravity)}
          </Text>
        </>
      ) : null}
      <View className="flex-row items-center justify-between">
        <Button
          label={t("Refresh")}
          size="compact"
          tone="text"
          disabled={state.status === "loading"}
          onPress={refresh}
        />
        <Button label={t("Hide breakdown")} size="compact" tone="text" onPress={props.onHide} />
      </View>
    </View>
  );
}
