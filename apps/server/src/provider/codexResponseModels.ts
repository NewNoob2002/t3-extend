// fork: Codex sends the response id over stdio and the model declaration over diagnostics.
import type { TurnModelObservation } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";

export const codexObservationEnvironment = {
  RUST_LOG:
    "warn,codex_api::sse::responses=trace,tungstenite::protocol=trace,tungstenite::protocol::frame=off",
  LOG_FORMAT: "json",
};

const label = Schema.String.check(Schema.isPattern(/^[a-zA-Z0-9._:/+-]{1,160}$/));
const parseTrace = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      target: Schema.String,
      fields: Schema.Struct({ message: Schema.String }),
    }),
  ),
);
const parseResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.Literals(["response.created", "response.completed", "response.done"]),
      response: Schema.Struct({
        id: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
        model: label,
        service_tier: Schema.optional(Schema.NullOr(label)),
        reasoning: Schema.optional(
          Schema.NullOr(Schema.Struct({ effort: Schema.optional(Schema.NullOr(label)) })),
        ),
      }),
    }),
  ),
);

type Declaration = Omit<TurnModelObservation["responses"][number], "ordinal">;
const MAX_LINE = 1024 * 1024;
function remember<T>(entries: Map<string, T>, key: string, value: T) {
  entries.set(key, value);
  if (entries.size > 512) {
    const oldest = entries.keys().next();
    if (!oldest.done) entries.delete(oldest.value);
  }
}

export function makeCodexResponseObserver() {
  const started = new Map<string, string>();
  const completed = new Map<string, Declaration>();
  const turns = new Map<string, Set<string>>();
  let partial = "";
  let skipping = false;

  function observeLine(line: string) {
    if (
      !line.includes("response.completed") &&
      !line.includes("response.created") &&
      !line.includes("response.done")
    )
      return;
    const trace = Option.getOrUndefined(parseTrace(line));
    if (!trace) return;
    const prefix =
      trace.target === "tungstenite::protocol"
        ? "Received message "
        : trace.target === "codex_api::sse::responses"
          ? "SSE event: "
          : undefined;
    const message = trace.fields.message;
    if (!prefix || !message.startsWith(prefix)) return;
    const event = Option.getOrUndefined(parseResponse(message.slice(prefix.length)));
    if (!event) return;
    const { id, model, service_tier, reasoning } = event.response;
    if (event.type === "response.created") {
      remember(started, id, model);
      return;
    }
    const initialModel = started.get(id);
    started.delete(id);
    remember(completed, id, {
      model,
      ...(initialModel && initialModel !== model ? { initialModel } : {}),
      ...(reasoning?.effort ? { effort: reasoning.effort } : {}),
      ...(service_tier ? { serviceTier: service_tier } : {}),
    });
  }
  const consumeDiagnostics = (chunk: string) => {
    let from = 0;
    while (from < chunk.length) {
      const newline = chunk.indexOf("\n", from);
      const end = newline === -1 ? chunk.length : newline;
      if (partial.length + end - from > MAX_LINE) {
        skipping = true;
        partial = "";
      }
      if (!skipping) partial += chunk.slice(from, end);
      if (newline === -1) return;
      if (!skipping) observeLine(partial);
      skipping = false;
      partial = "";
      from = newline + 1;
    }
  };
  function associate({
    threadId,
    turnId,
    responseId,
  }: {
    threadId: string;
    turnId: string;
    responseId: string;
  }) {
    const key = JSON.stringify([threadId, turnId]);
    const ids = turns.get(key) ?? new Set<string>();
    if (responseId.length <= 256 && ids.size < 512) ids.add(responseId);
    remember(turns, key, ids);
  }
  function take(
    threadId: string,
    turnId: string,
    requestedModel: string,
    reroutedModel?: string,
  ): TurnModelObservation {
    const key = JSON.stringify([threadId, turnId]);
    const ids = turns.get(key);
    turns.delete(key);
    const responses: Array<TurnModelObservation["responses"][number]> = [];
    let ordinal = 0;
    for (const id of ids ?? []) {
      ordinal++;
      const declaration = completed.get(id);
      completed.delete(id);
      if (declaration) responses.push({ ordinal, ...declaration });
    }
    return {
      requestedModel,
      ...(reroutedModel ? { reroutedModel } : {}),
      responseCount: ordinal,
      responses: responses.slice(-32),
    };
  }
  return {
    consumeDiagnostics,
    associate,
    take,
    needsLedger: (threadId: string, turnId: string) =>
      completed.size > 0 && !turns.has(JSON.stringify([threadId, turnId])),
  };
}
