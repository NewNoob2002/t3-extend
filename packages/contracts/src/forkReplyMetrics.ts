// fork: measurements for a single reply outside the current page.
import * as Schema from "effect/Schema";
import { OrchestrationV2ProviderTurn } from "./orchestrationV2.ts";
import { NonNegativeInt, ProviderTurnId, ThreadId } from "./baseSchemas.ts";

export const ReplyMetricsInput = Schema.Struct({
  threadId: ThreadId,
  providerTurnId: ProviderTurnId,
});
export type ReplyMetricsInput = typeof ReplyMetricsInput.Type;
const fields = OrchestrationV2ProviderTurn.fields;
export const ReplyMetrics = Schema.Struct({
  id: fields.id,
  providerThreadId: fields.providerThreadId,
  model: fields.model,
  modelObservation: fields.modelObservation,
  tokenUsage: fields.tokenUsage,
  turnTokenUsage: fields.turnTokenUsage,
  speed: Schema.NullOr(
    Schema.Struct({
      firstTokenMs: Schema.NullOr(NonNegativeInt),
      turnMs: Schema.NullOr(NonNegativeInt),
      tokensPerSecond: Schema.Finite,
    }),
  ),
});
export type ReplyMetrics = typeof ReplyMetrics.Type;
