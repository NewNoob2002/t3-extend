// @effect-diagnostics nodeBuiltinImport:off - Codex's home is read with its own path rules and zstd.
// fork: finds and reads the rollout file Codex keeps for a conversation.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** A rollout larger than this is not read: a context this long is better answered by Codex's total. */
const MAX_ROLLOUT_BYTES = 128 * 1024 * 1024;

export class CodexRolloutError extends Schema.TaggedError<CodexRolloutError>()(
  "CodexRolloutError",
  {
    reason: Schema.Literals(["not_found", "too_large", "unreadable"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not_found":
        return "Codex has no session file for this conversation.";
      case "too_large":
        return "Codex's session file for this conversation is too large to read.";
      case "unreadable":
        return "Could not read Codex's session file for this conversation.";
    }
  }
}

/** The Codex home a provider instance runs in: its own setting, then `CODEX_HOME`, then `~/.codex`. */
export function resolveCodexHome(input: {
  readonly homePath: string;
  readonly environment: NodeJS.ProcessEnv;
}): string {
  const configured = input.homePath.trim();
  if (configured.length > 0) return NodePath.resolve(configured);
  const fromEnvironment = input.environment.CODEX_HOME?.trim() ?? "";
  if (fromEnvironment.length > 0) return NodePath.resolve(fromEnvironment);
  return NodePath.join(NodeOS.homedir(), ".codex");
}

// Rollouts end in their conversation's id; a rewound one continues as `<id>_<earlier id>`.
const rolloutName = (nativeId: string) =>
  new RegExp(`-${nativeId.replace(/[^\w-]/gu, "")}(?:_[0-9a-f-]{36})?\\.jsonl(?:\\.zst)?$`, "iu");

/** The newest rollout for the conversation, in the live or the archived sessions. */
const findCodexRollout = Effect.fn("CodexRollout.find")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly home: string;
  readonly nativeId: string;
}) {
  const matcher = rolloutName(input.nativeId);
  const found: Array<{ readonly path: string; readonly mtimeMs: number; readonly size: number }> =
    [];
  for (const directory of ["sessions", "archived_sessions"]) {
    const root = NodePath.join(input.home, directory);
    const names = yield* input.fileSystem
      .readDirectory(root, { recursive: true })
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    for (const name of names) {
      if (!matcher.test(name)) continue;
      const path = NodePath.join(root, name);
      const info = yield* input.fileSystem.stat(path).pipe(Effect.option);
      if (Option.isNone(info) || info.value.type !== "File") continue;
      found.push({
        path,
        mtimeMs: Option.match(info.value.mtime, {
          onNone: () => 0,
          onSome: (date) => date.getTime(),
        }),
        size: Number(info.value.size),
      });
    }
  }
  const newest = found.toSorted((a, b) => b.mtimeMs - a.mtimeMs)[0];
  if (newest === undefined) return yield* new CodexRolloutError({ reason: "not_found" });
  return newest;
});

export const readCodexRollout = Effect.fn("CodexRollout.read")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly home: string;
  readonly nativeId: string;
}) {
  const file = yield* findCodexRollout(input);
  if (file.size > MAX_ROLLOUT_BYTES) return yield* new CodexRolloutError({ reason: "too_large" });
  const bytes = yield* input.fileSystem
    .readFile(file.path)
    .pipe(Effect.mapError((cause) => new CodexRolloutError({ reason: "unreadable", cause })));
  return yield* Effect.try({
    try: () =>
      file.path.endsWith(".zst")
        ? NodeZlib.zstdDecompressSync(bytes, { maxOutputLength: MAX_ROLLOUT_BYTES }).toString(
            "utf8",
          )
        : Buffer.from(bytes).toString("utf8"),
    catch: (cause) => new CodexRolloutError({ reason: "unreadable", cause }),
  });
});
