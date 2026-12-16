// fork: message snapshots can repeat across stream updates, tool blocks and final replies.
import type { TurnModelObservation } from "@t3tools/contracts";

export function observedModel(value: unknown) {
  if (typeof value !== "string") return undefined;
  const model = value.trim();
  return model.length > 0 && model.length <= 160 && !/[\p{Cc}<>]/u.test(model) ? model : undefined;
}

export function makeResponseModels(source: NonNullable<TurnModelObservation["source"]>) {
  const byId = new Map<string, number>();
  const recent = new Map<number, TurnModelObservation["responses"][number]>();
  let responseCount = 0;

  function record(id: string | undefined, raw: unknown, tier?: unknown) {
    let ordinal = id ? byId.get(id) : undefined;
    if (ordinal === undefined) {
      ordinal = ++responseCount;
      if (id) byId.set(id, ordinal);
      recent.delete(ordinal - 32);
    }
    const model = observedModel(raw);
    if (!model || ordinal <= responseCount - 32) return;
    const first = recent.get(ordinal);
    const initialModel = first?.initialModel ?? first?.model;
    const serviceTier = observedModel(tier) ?? first?.serviceTier;
    recent.set(ordinal, {
      ordinal,
      model,
      ...(serviceTier ? { serviceTier } : {}),
      ...(initialModel && initialModel !== model ? { initialModel } : {}),
    });
  }

  function snapshot(requestedModel: string): TurnModelObservation | undefined {
    if (!responseCount) return undefined;
    return {
      source,
      requestedModel,
      responseCount,
      responses: [...recent.values()].sort((a, b) => a.ordinal - b.ordinal),
    };
  }

  return { record, snapshot };
}
