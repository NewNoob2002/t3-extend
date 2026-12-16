// fork: both clients use the same evidence and count only complete, attributable usage.
import type { Translator } from "../../i18n/store.ts";
import type { ContextDetails } from "./contextBreakdown.ts";

export function turnDetails(turn: ContextDetails["lastTurn"], t: Translator) {
  if (!turn) return null;
  const observed = turn.modelObservation;
  const entries = observed?.responses ?? [];
  const differs =
    observed !== undefined &&
    (observed.reroutedModel !== undefined ||
      entries.some(
        (item) =>
          item.initialModel || item.model.toLowerCase() !== observed.requestedModel.toLowerCase(),
      ));
  const rows: Array<{ label: string; value: string }> = [];
  const notes: string[] = [];
  if (observed) {
    rows.push({ label: t("Requested model"), value: observed.requestedModel });
    if (observed.reroutedModel)
      rows.push({ label: t("Rerouted to"), value: observed.reroutedModel });
    if (entries.length > 0)
      rows.push({
        label: t("Response model"),
        value: [...new Set(entries.map((item) => item.model))].join(", "),
      });
    const partial = entries.length !== observed.responseCount;
    if (differs) notes.push(t("Model names differ"));
    if (!entries.length) notes.push(t("No response model reported"));
    else if (!differs && !partial) notes.push(t("Model names match"));
    if (partial) notes.push(t("Partial response data"));
    if (observed.responseCount)
      notes.push(
        t("Responses with a model: {seen} / {count}", {
          seen: entries.length,
          count: observed.responseCount,
        }),
      );
  } else if (turn.model) {
    rows.push({ label: t("Reported model"), value: turn.model });
  }
  const usage = turn.turnTokenUsage;
  if (usage?.usageStatus === "complete" && !usage.localCommand) {
    notes.push(
      t("Input {input} · Output {output}", {
        input: usage.inputTokens.toLocaleString("en-US"),
        output: usage.outputTokens.toLocaleString("en-US"),
      }),
    );
    if (usage.reasoningTokens !== undefined)
      notes.push(
        t("Reasoning {count} · included in output", {
          count: usage.reasoningTokens.toLocaleString("en-US"),
        }),
      );
  }
  if (!rows.length && !notes.length) return null;
  const responses = entries.map((item) => ({
    ordinal: item.ordinal,
    text: [
      item.initialModel ? item.initialModel + " → " + item.model : item.model,
      item.effort && t("Effort {effort}", { effort: item.effort }),
      item.serviceTier && t("Tier {tier}", { tier: item.serviceTier }),
    ]
      .filter(Boolean)
      .join(" · "),
  }));
  return { rows, notes, responses, differs };
}
