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
    <div className="mt-1 flex flex-col gap-1.5" data-context-cache="">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-muted-foreground">{t("Cache hit rate")}</span>
        <span className="font-semibold tabular-nums text-success-foreground">
          {details.hitPercent.toFixed(1)}%
        </span>
      </div>
      <div className="flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
        <div className="bg-success" style={{ width: details.hitPercent + "%" }} />
        {details.cacheWriteTokens && details.promptTokens ? (
          <div
            className="bg-guest"
            style={{ width: (100 * details.cacheWriteTokens) / details.promptTokens + "%" }}
          />
        ) : null}
      </div>
      <span className="text-2xs tabular-nums text-muted-foreground">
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
