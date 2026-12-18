// fork: search only the requested persisted text, never tool arguments or binary blocks.
import type { OrchestrationV2SearchThreadResult } from "@t3tools/contracts";
import * as Predicate from "effect/Predicate";

export type ToolMatch = NonNullable<
  NonNullable<OrchestrationV2SearchThreadResult["match"]>["tool"]
>;

export function* toolFindSegments(value: unknown, depth = 0): Generator<string> {
  if (depth > 32 || value == null) return;
  if (typeof value === "string") {
    if (!/^data:[^,]{0,128};base64,/i.test(value)) yield value;
    return;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    yield String(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const child of value) yield* toolFindSegments(child, depth + 1);
    return;
  }
  if (!Predicate.isObject(value)) return;
  if (value.type === "image" || value.type === "audio" || value.type === "base64") return;
  for (const [key, child] of Object.entries(value)) {
    if (/^(?:_meta|blob|base64|bytes|imageData|mimeType|type)$/i.test(key)) continue;
    if (key === "data" && (value.mimeType || value.media_type)) continue;
    yield* toolFindSegments(child, depth + 1);
  }
}
