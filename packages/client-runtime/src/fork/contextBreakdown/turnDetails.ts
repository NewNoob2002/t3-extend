// fork: model evidence and token totals have the same semantics on web and mobile.
import type { Translator } from "../../i18n/store.ts";
import type { ContextDetails } from "./contextBreakdown.ts";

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
    reported: turn.model,
    source,
    names,
    status,
    rerouted: observed?.reroutedModel,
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
