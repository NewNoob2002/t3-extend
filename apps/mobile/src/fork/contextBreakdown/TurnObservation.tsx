// fork: the model declared in the response is distinct from the configured model.
import type { turnDetails } from "@t3tools/client-runtime/fork/contextBreakdown/turnDetails";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useT } from "../../hooks/useT";
import { cn } from "../../lib/cn";

type Summary = NonNullable<ReturnType<typeof turnDetails>>;
export function TurnObservation({ last }: { readonly last: Summary }) {
  const [expanded, setExpanded] = useState(false);
  const t = useT();
  const { requested, reported, matched, differs, responses, names } = last;
  return (
    <View className="gap-2 border-t border-border pt-3">
      <View className="flex-row flex-wrap items-center justify-between gap-1">
        <Text className="text-sm font-t3-medium text-foreground">{t("Last completed turn")}</Text>
        {reported || requested ? (
          <View
            className={cn(
              "flex-row items-center gap-1 rounded-full px-2 py-1",
              differs ? "bg-warning" : matched ? "bg-emerald-500/15" : "bg-subtle",
            )}
          >
            <SymbolView
              name={differs ? "arrow.branch" : matched ? "checkmark.circle" : "info.circle"}
              size={13}
              tintColorClassName={
                differs
                  ? "accent-warning-foreground"
                  : matched
                    ? "accent-emerald-600"
                    : "accent-icon-muted"
              }
            />
            <Text
              className={cn(
                "text-xs font-t3-medium",
                differs
                  ? "text-warning-foreground"
                  : matched
                    ? "text-foreground"
                    : "text-foreground-muted",
              )}
            >
              {last.status}
            </Text>
          </View>
        ) : null}
      </View>
      {requested && !matched ? (
        <Text className="text-xs text-foreground-muted">
          {t("Requested model")}
          {"   "}
          <Text className="font-t3-medium text-foreground">{requested}</Text>
        </Text>
      ) : null}
      {last.rerouted ? (
        <Text className="text-xs text-foreground-muted">
          {t("Rerouted to")}
          {"   "}
          <Text className="font-t3-medium text-warning-foreground">{last.rerouted}</Text>
        </Text>
      ) : null}
      {names.length || reported ? (
        <View className="flex-row items-baseline gap-2">
          <Text className="text-xs text-foreground-muted">
            {names.length ? t("Response model") : t("Reported model")}
          </Text>
          <View className="flex-1 flex-row flex-wrap gap-1">
            {(names.length ? names : [reported]).map((name) => {
              const changed = responses.some((item) => item.model === name && item.changed);
              return (
                <Text
                  key={name}
                  accessibilityLabel={
                    t(names.length ? "Response model" : "Reported model") + " " + name
                  }
                  className={cn(
                    "max-w-full rounded-md px-1.5 py-0.5 text-xs font-t3-medium",
                    changed
                      ? "bg-warning text-warning-foreground"
                      : "bg-update text-update-foreground",
                  )}
                >
                  {name}
                </Text>
              );
            })}
          </View>
        </View>
      ) : null}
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
              <View className="flex-row items-center gap-1">
                <View
                  className={cn(
                    "size-2 rounded-full",
                    kind === "input"
                      ? "bg-blue-500"
                      : kind === "output"
                        ? "bg-teal-500"
                        : "bg-violet-500",
                  )}
                />
                <Text className="text-xs text-foreground-muted">{label}</Text>
              </View>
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
                  "h-2.5 flex-1 rounded-sm",
                  row.changed ? "bg-amber-500" : "bg-teal-500",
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
              className={cn(
                "flex-row items-center gap-2 border-t border-border py-1.5",
                row.changed && "bg-warning",
              )}
            >
              <Text className="w-5 text-xs text-foreground-muted">{row.ordinal}</Text>
              <Text
                className={cn(
                  "flex-1 text-xs font-t3-medium",
                  row.changed ? "text-warning-foreground" : "text-foreground",
                )}
              >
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
