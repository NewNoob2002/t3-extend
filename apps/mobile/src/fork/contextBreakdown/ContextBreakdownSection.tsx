// fork: context breakdown. What the context window of a thread is made of, in the composer's
// context card: a colored bar, a row per part, and the lists behind memory files, skills, custom
// agents and MCP tools.
import {
  buildContextBreakdownView,
  type ContextBreakdownRow,
  type ContextCategoryTone,
} from "@t3tools/client-runtime/fork/contextBreakdown/contextBreakdown";
import {
  breakdownFailureLabel,
  breakdownMcpNotCountedLabel,
  breakdownSourceLabel,
  categoryLabel,
} from "@t3tools/client-runtime/fork/contextBreakdown/labels";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { useState } from "react";
import { Pressable, View } from "react-native";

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

/** Rows of a list shown at once; the rest are counted, since a phone has no room for hundreds. */
const MAX_LIST_ROWS = 25;

function BreakdownRow(props: { readonly row: ContextBreakdownRow; readonly estimated: boolean }) {
  const { row, estimated } = props;
  const t = useT();
  const [open, setOpen] = useState(false);
  const approximate = estimated ? "~" : "";
  const expandable = row.items.length > 0;
  const label = categoryLabel(t, row.id);
  const swatch = (
    <View
      className={cn(
        "size-2.5 rounded-sm",
        row.kind === "used" && TONE_CLASS_NAME[row.tone],
        row.kind === "buffer" && "bg-subtle-strong",
        row.kind === "free" && "border border-foreground-muted",
        row.kind === "deferred" && "border border-dashed border-foreground-muted",
      )}
    />
  );
  const figures = (
    <>
      <Text className="text-sm text-foreground">
        {row.kind === "deferred" ? "-" : `${approximate}${formatTokens(row.tokens)}`}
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
          {row.items.slice(0, MAX_LIST_ROWS).map((item) => (
            <View
              key={`${item.name}\u0000${item.detail ?? ""}`}
              className="flex-row items-baseline gap-2"
            >
              <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
                {item.name}
              </Text>
              <Text className="text-xs text-foreground-muted">
                {item.deferred === true
                  ? t("On demand")
                  : `${approximate}${formatTokens(item.tokens)}`}
              </Text>
            </View>
          ))}
          {row.items.length > MAX_LIST_ROWS ? (
            <Text className="text-xs text-foreground-muted">
              {t("And {count} more", { count: row.items.length - MAX_LIST_ROWS })}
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
  readonly onHide: () => void;
}) {
  const t = useT();
  const { state, refresh } = useContextBreakdown(props.environmentId, props.threadId);
  const view = state.status === "ready" ? buildContextBreakdownView(state.breakdown) : null;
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
                className={cn(
                  "h-full",
                  segment.hatched ? "bg-subtle-strong" : TONE_CLASS_NAME[segment.tone],
                )}
                style={{ width: `${segment.widthPercent}%` }}
              />
            ))}
          </View>
          <View>
            {view.rows.map((row) => (
              <BreakdownRow key={row.id} row={row} estimated={view.estimated} />
            ))}
          </View>
          {view.mcpNotCounted ? (
            <Text className="text-xs text-foreground-muted">{breakdownMcpNotCountedLabel(t)}</Text>
          ) : null}
          <Text className="text-xs text-foreground-muted">
            {breakdownSourceLabel(t, view.estimated)}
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
