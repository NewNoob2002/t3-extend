// fork: context breakdown. How much of the last request's prompt came from the cache.
import type { ContextDetails } from "@t3tools/client-runtime/fork/contextBreakdown/contextBreakdown";
import { formatTokens } from "@t3tools/shared/usageFormat";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useT } from "../../hooks/useT";

export function ContextCacheDetails(props: { readonly details: ContextDetails }) {
  const { details } = props;
  const t = useT();
  if (
    details.hitPercent === null ||
    details.cacheReadTokens === null ||
    details.uncachedTokens === null
  ) {
    return null;
  }
  const read = formatTokens(details.cacheReadTokens);
  const uncached = formatTokens(details.uncachedTokens);
  return (
    <View className="gap-1.5">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="text-sm text-foreground-muted">{t("Cache hit rate")}</Text>
        <Text
          accessibilityLabel={t("Cache hit rate") + " " + details.hitPercent.toFixed(1) + "%"}
          className="text-sm font-t3-medium text-foreground"
        >
          {details.hitPercent.toFixed(1)}%
        </Text>
      </View>
      <View className="flex-row h-1.5 overflow-hidden rounded-full bg-border">
        <View className="bg-teal-500" style={{ width: `${details.hitPercent}%` }} />
        {details.cacheWriteTokens && details.promptTokens ? (
          <View
            className="bg-violet-400"
            style={{ width: `${(details.cacheWriteTokens / details.promptTokens) * 100}%` }}
          />
        ) : null}
      </View>
      <Text className="text-xs text-foreground-muted tabular-nums">
        {details.cacheWriteTokens === null
          ? t("Read {read} · Uncached {uncached}", { read, uncached })
          : t("Read {read} · Written {written} · Uncached {uncached}", {
              read,
              written: formatTokens(details.cacheWriteTokens),
              uncached,
            })}
      </Text>
    </View>
  );
}
