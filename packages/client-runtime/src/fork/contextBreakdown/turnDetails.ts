import type { ReplyMetrics } from "@t3tools/contracts";
// fork: model evidence and token totals have the same semantics on web and mobile.
import type { Translator } from "../../i18n/store.ts";
import type { ThreadStructure, ThreadStructureVisibleTurnItem } from "../../state/models.ts";
import {
  deriveTurnSpeed,
  formatTokensPerSecond,
  formatTurnSeconds,
} from "../../state/turnSpeed.ts";
import { deriveCacheDetails, type ContextDetails } from "./contextBreakdown.ts";

// A single run attempt can span multiple provider turns. A history page can omit the
// referenced turn altogether, so neither the run nor the latest report is a substitute.
export function replyTurnDetails(
  projection: Pick<ThreadStructure, "thread" | "providerTurns" | "turnItems"> | undefined,
  reply: ThreadStructureVisibleTurnItem,
  t: Translator,
) {
  const { providerTurnId, providerThreadId } = reply.item;
  if (!projection || projection.thread.id !== reply.sourceThreadId || !providerTurnId) return null;
  const turn = projection.providerTurns.find((candidate) => candidate.id === providerTurnId);
  if (!turn || (providerThreadId && turn.providerThreadId !== providerThreadId)) return null;

  return formatReplyMetrics({ ...turn, speed: deriveTurnSpeed(turn, projection.turnItems) }, t);
}

export function formatReplyMetrics(turn: ReplyMetrics, t: Translator) {
  const summary = turnDetails(turn, t);
  const cache = deriveCacheDetails(turn.tokenUsage);
  if (!summary && cache.hitPercent === null) return null;
  const { speed } = turn;
  const timing: string[] = [];
  if (speed) {
    timing.push(t("~{speed} tok/s", { speed: formatTokensPerSecond(speed.tokensPerSecond) }));
    if (speed.firstTokenMs !== null) {
      timing.push(t("First token") + " " + formatTurnSeconds(speed.firstTokenMs));
    }
    if (speed.turnMs !== null) timing.push(t("Total time") + " " + formatTurnSeconds(speed.turnMs));
  }
  return { summary, cache, timing: timing.join(" · ") };
}

export function turnDetails(turn: ContextDetails["lastTurn"], t: Translator) {
  if (!turn) return null;
  const observed = turn.modelObservation;
  const usage = turn.turnTokenUsage;
  const totals = usage?.usageStatus === "complete" && !usage.localCommand ? usage : undefined;
  if (!observed && !turn.model && !totals) return null;
  const requested = observed?.requestedModel;
  const comparable =
    requested && !/^(?:auto|default|inherit|antigravity-default|auto\/.*)$/i.test(requested);
  const responses = (observed?.responses ?? []).map((item) => ({
    ...item,
    changed:
      !!item.initialModel ||
      (!!comparable && item.model.toLowerCase() !== requested?.toLowerCase()),
  }));
  const hasEffort = responses.some((row) => row.effort !== undefined);
  const hasTier = responses.some((row) => row.serviceTier !== undefined);
  const count = observed?.responseCount ?? 0;
  const partial = responses.length < count;
  const differs = !!observed?.reroutedModel || responses.some((row) => row.changed);
  const matched = !!comparable && !partial && !differs && responses.length > 0;
  const source = observed
    ? {
        claude: "Claude SDK",
        pi: t("Pi response"),
        omp: t("omp upstream"),
        antigravity: t("Antigravity session"),
        codex: t("Codex response"),
      }[observed.source ?? "codex"]
    : undefined;
  const names = [...new Set(responses.map((row) => row.model))];
  const models = [
    { label: t("Requested model"), value: matched ? undefined : requested },
    { label: t("Rerouted to"), value: observed?.reroutedModel },
    {
      label: names.length ? t("Response model") : t("Reported model"),
      value: names.length ? names.join(", ") : turn.model,
    },
  ].filter((row) => row.value);
  const status = differs
    ? t("Model names differ")
    : matched
      ? t("Model names match")
      : partial && responses.length
        ? t("Partial response data")
        : responses.length
          ? t("Response model")
          : t("Reported model");
  const metrics = totals
    ? [
        { kind: "input", label: t("Input", undefined, "usage"), value: totals.inputTokens },
        { kind: "output", label: t("Output"), value: totals.outputTokens },
        ...(totals.reasoningTokens !== undefined
          ? [
              {
                kind: "reasoning",
                label: t("Reasoning", undefined, "usage"),
                value: totals.reasoningTokens,
              },
            ]
          : []),
      ]
    : [];
  return {
    requested,
    models,
    source,
    names,
    status,
    differs,
    matched,
    partial,
    metrics,
    responses,
    count,
    hasEffort,
    hasTier,
  };
}
