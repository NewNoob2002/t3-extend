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
    <View className="gap-0.5">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="text-sm text-foreground-muted">{t("Cache hit rate")}</Text>
        <Text className="text-sm font-t3-medium text-foreground">
          {details.hitPercent.toFixed(1)}%
        </Text>
      </View>
      <Text className="text-sm text-foreground-muted">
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
