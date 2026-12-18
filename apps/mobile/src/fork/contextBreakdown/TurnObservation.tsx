// fork: the model declared in the response is distinct from the configured model.
import type { turnDetails } from "@t3tools/client-runtime/fork/contextBreakdown/turnDetails";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useT } from "../../hooks/useT";
import { cn } from "../../lib/cn";

type Summary = NonNullable<ReturnType<typeof turnDetails>>;
export function TurnObservation({
  last,
  inReply = false,
}: {
  readonly last: Summary;
  readonly inReply?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const t = useT();
  const { requested, models, matched, differs, responses } = last;
  return (
    <View className={cn("gap-2", !inReply && "border-t border-border pt-3")}>
      <View className="flex-row flex-wrap items-center justify-between gap-1">
        <Text className="text-sm font-t3-medium text-foreground">
          {inReply ? t("Request details") : t("Last completed turn")}
        </Text>
        {requested || models.length ? (
          <View className="flex-row items-center gap-1">
            <SymbolView
              name={differs ? "arrow.branch" : matched ? "checkmark.circle" : "info.circle"}
              size={13}
              tintColorClassName={differs ? "accent-warning-foreground" : "accent-icon-muted"}
            />
            <Text className="text-xs text-foreground-muted">{last.status}</Text>
          </View>
        ) : null}
      </View>
      {models.map(({ label, value }) => (
        <View key={label} className="flex-row items-baseline gap-2">
          <Text className="w-1/3 text-xs text-foreground-muted">{label}</Text>
          <Text
            className="flex-1 text-xs font-t3-medium text-foreground"
            accessibilityLabel={label + " " + value}
          >
            {value}
          </Text>
        </View>
      ))}
      {last.source && !responses.length ? (
        <Text className="text-xs text-foreground-muted">{t("No response model reported")}</Text>
      ) : null}
      {last.metrics.length ? (
        <View className="flex-row rounded-xl bg-subtle py-2">
          {last.metrics.map(({ kind, label, value }, i) => (
            <View
              key={kind}
              className={cn("flex-1 gap-1 px-2.5", i > 0 && "border-l border-border")}
            >
              <Text className="text-xs text-foreground-muted">{label}</Text>
              <Text
                className="text-base font-t3-medium text-foreground tabular-nums"
                adjustsFontSizeToFit
                numberOfLines={1}
              >
                {value.toLocaleString("en-US")}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {responses.length ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={t("Response details")}
          accessibilityValue={{
            text: t("Responses with a model: {seen} / {count}", {
              seen: responses.length,
              count: last.count,
            }),
          }}
          onPress={() => setExpanded(!expanded)}
          style={{ minHeight: 44 }}
          className="flex-row items-center gap-1.5 active:opacity-70"
        >
          <SymbolView
            name={expanded ? "chevron.down" : "chevron.right"}
            size={12}
            tintColorClassName="accent-icon-muted"
          />
          <Text className="flex-1 text-sm font-t3-medium text-foreground">
            {t("Response details")}
          </Text>
          <View className="w-24 flex-row gap-0.5">
            {responses.map((row) => (
              <View
                key={row.ordinal}
                className={cn(
                  "h-1.5 flex-1 rounded-sm",
                  row.changed ? "bg-amber-500" : "bg-border",
                )}
              />
            ))}
          </View>
          <Text className="text-xs text-foreground-muted tabular-nums">
            {responses.length} / {last.count}
          </Text>
        </Pressable>
      ) : null}
      {last.partial && differs ? (
        <Text className="text-xs text-foreground-muted">{t("Partial response data")}</Text>
      ) : null}
      {expanded && responses.length ? (
        <View className="gap-2">
          <Text className="text-xs text-foreground-muted">
            {t("Response source")}
            {"  "}
            {last.source}
          </Text>
          <View className="flex-row items-center gap-2">
            <Text className="w-5 text-xs text-foreground-muted">#</Text>
            <Text className="flex-1 text-xs text-foreground-muted">{t("Response model")}</Text>
            {last.hasEffort ? (
              <Text className="w-16 text-right text-xs text-foreground-muted">
                {t("Reasoning effort")}
              </Text>
            ) : null}
            {last.hasTier ? (
              <Text className="w-16 text-right text-xs text-foreground-muted">
                {t("Service tier")}
              </Text>
            ) : null}
          </View>
          {responses.map((row) => (
            <View
              key={row.ordinal}
              className="flex-row items-start gap-2 border-t border-border py-1.5"
            >
              <Text
                className={cn(
                  "w-5 text-xs",
                  row.changed ? "text-warning-foreground" : "text-foreground-muted",
                )}
              >
                {row.ordinal}
              </Text>
              <Text className="flex-1 text-xs font-t3-medium text-foreground">
                {row.initialModel ? row.initialModel + " → " : ""}
                {row.model}
              </Text>
              {last.hasEffort ? (
                <Text className="w-16 text-right text-xs text-foreground">{row.effort ?? "–"}</Text>
              ) : null}
              {last.hasTier ? (
                <Text className="w-16 text-right text-xs text-foreground-muted">
                  {row.serviceTier ?? "–"}
                </Text>
              ) : null}
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
