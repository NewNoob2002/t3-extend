// fork: retrieve one earlier reply when the client only has its message.
import {
  type ReplyMetrics as Measurements,
  type ReplyMetricsInput,
  OrchestrationV2ProviderTurnJson,
  UsageReadError,
} from "@t3tools/contracts";
import { deriveTurnSpeed, TOOL_ITEM_TYPES } from "@t3tools/shared/fork/turnSpeed";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const ITEM_LIMIT = 512;
const decodeTurn = Schema.decodeUnknownOption(
  Schema.fromJsonString(OrchestrationV2ProviderTurnJson),
);

const decodeItems = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Tuple([
        Schema.String,
        Schema.NullOr(Schema.DateTimeUtcFromString),
        Schema.NullOr(Schema.DateTimeUtcFromString),
        Schema.DateTimeUtcFromString,
      ]),
    ),
  ),
);

export class ReplyMetrics extends Context.Service<
  ReplyMetrics,
  {
    readonly read: (input: ReplyMetricsInput) => Effect.Effect<Measurements | null, UsageReadError>;
  }
>()("t3/fork/ReplyMetrics") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const itemTimings = sql`
        (SELECT json_group_array(json_array(type, started, ended, updated_at)) FROM (
          SELECT i.type, json_extract(i.payload_json,'$.startedAt') AS started,
            json_extract(i.payload_json,'$.completedAt') AS ended, i.updated_at
          FROM orchestration_v2_projection_turn_items i
          WHERE i.provider_turn_id = p.provider_turn_id AND i.thread_id = p.thread_id
            AND i.type IN ${sql.in([
              ...TOOL_ITEM_TYPES,
              "approval_request",
              "user_input_request",
              "assistant_message",
              "reasoning",
            ])}
          LIMIT ${ITEM_LIMIT + 1}
        ))`;
  const read = Effect.fn("ReplyMetrics.read")(
    function* ({ threadId, providerTurnId }: ReplyMetricsInput) {
      const [row] = yield* sql<{ payload_json: string; items: string }>`
      SELECT p.payload_json, ${itemTimings} AS items
      FROM orchestration_v2_projection_provider_turns p
      JOIN orchestration_v2_projection_threads t ON t.thread_id=p.thread_id
      LEFT JOIN orchestration_v2_projection_run_attempts a ON a.attempt_id=p.run_attempt_id
      LEFT JOIN orchestration_v2_projection_runs r ON r.run_id=a.run_id
      WHERE p.thread_id=${threadId} AND p.provider_turn_id=${providerTurnId}
        AND t.deleted_at IS NULL AND r.status IS NOT 'rolled_back'`;
      if (!row) return null;
      const decoded = decodeTurn(row.payload_json);
      if (decoded._tag === "None" || decoded.value.id !== providerTurnId) return null;
      const turn = decoded.value;
      const items = decodeItems(row.items);
      const timings =
        items._tag === "Some" && items.value.length <= ITEM_LIMIT
          ? items.value.map(([type, startedAt, completedAt, updatedAt]) => ({
              type,
              providerTurnId,
              startedAt,
              completedAt,
              updatedAt,
            }))
          : [];
      const { id, providerThreadId, model, modelObservation, tokenUsage, turnTokenUsage } = turn;
      const speed = deriveTurnSpeed(turn, timings);
      return {
        id,
        providerThreadId,
        model,
        modelObservation,
        tokenUsage,
        turnTokenUsage,
        speed: speed && {
          firstTokenMs: speed.firstTokenMs,
          turnMs: speed.turnMs,
          tokensPerSecond: speed.tokensPerSecond,
        },
      };
    },
    Effect.mapError(
      (cause) =>
        new UsageReadError({
          reason: "scanFailed",
          detail: "Could not read reply metrics.",
          cause,
        }),
    ),
  );
  return ReplyMetrics.of({ read });
});

export const layer = Layer.effect(ReplyMetrics, make);
