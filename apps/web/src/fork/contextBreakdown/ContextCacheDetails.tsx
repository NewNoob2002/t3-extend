// fork: context breakdown. How much of the last request's prompt came from the cache.
import type { ContextDetails } from "@t3tools/client-runtime/fork/contextBreakdown/contextBreakdown";
import { formatTokens } from "@t3tools/shared/usageFormat";

import { useT } from "~/hooks/useT";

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
    <div className="flex flex-col gap-0.5" data-context-cache="">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-muted-foreground">{t("Cache hit rate")}</span>
        <span className="font-medium tabular-nums text-foreground">
          {details.hitPercent.toFixed(1)}%
        </span>
      </div>
      <span className="tabular-nums text-muted-foreground">
        {details.cacheWriteTokens === null
          ? t("Read {read} · Uncached {uncached}", { read, uncached })
          : t("Read {read} · Written {written} · Uncached {uncached}", {
              read,
              written: formatTokens(details.cacheWriteTokens),
              uncached,
            })}
      </span>
    </div>
  );
}
