// fork: how much of an account's limits is left for one model, shown where a model is chosen.
import type { ProviderInstanceId, ServerProvider } from "@t3tools/contracts";
import {
  exhaustedUsageWindow,
  remainingPercent,
  usageLimitDisplayPercent,
} from "@t3tools/shared/usageLimits";
import { limitsNotice } from "@t3tools/shared/usageLimitsCopy";

export interface ModelLimitReading {
  /** Whole percent left before a limit blocks the model. */
  readonly left: number;
  /** The percent to print, following the "show used" setting. */
  readonly displayed: number;
  readonly tone: "error" | "warning" | null;
}

/**
 * Asks the rule that blocks a model at 100% at which level it would block now, so per-model caps
 * and each provider's separate pools count exactly as they do when they run out. An instance with
 * no reading of its own, such as one behind a hub, has none here.
 */
export function readModelLimit(input: {
  readonly instanceId: ProviderInstanceId;
  readonly model: string;
  readonly providers: readonly ServerProvider[];
  readonly now: number;
  readonly showUsed: boolean;
}): ModelLimitReading | null {
  const provider = input.providers.find((entry) => entry.instanceId === input.instanceId);
  const limits = provider?.usageLimits;
  if (!provider || !limits || limitsNotice(limits) !== null) return null;
  // Codex lists models served by other companies as `vendor/model`; its own limits do not cover them.
  if (provider.driver === "codex" && input.model.includes("/")) return null;

  const blocksFrom = (usedPercent: number) =>
    exhaustedUsageWindow(
      {
        ...provider,
        usageLimits: {
          ...limits,
          windows: limits.windows.map((window) => ({
            ...window,
            usedPercent: window.usedPercent >= usedPercent ? 100 : 0,
          })),
        },
      },
      input.now,
      input.model,
    ) !== undefined;

  const tightest = [...limits.windows]
    .sort((a, b) => b.usedPercent - a.usedPercent)
    .find((window) => blocksFrom(window.usedPercent));
  if (tightest === undefined) return null;
  const left = remainingPercent(tightest);
  return {
    left,
    displayed: usageLimitDisplayPercent(left, input.showUsed),
    tone: left <= 10 ? "error" : left <= 20 ? "warning" : null,
  };
}
