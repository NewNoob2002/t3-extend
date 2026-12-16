// oxlint-disable effecttsgo/node-builtin-import -- a session file is streamed, with zstd, line by line.
// fork: finds the rollout file Codex keeps for a conversation and reads it without holding it.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeReadline from "node:readline";
import * as NodeStream from "node:stream";
import * as NodeZlib from "node:zlib";

import type { ThreadContextBreakdown } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import {
  classifyCodexRolloutLine,
  createCodexRolloutReducer,
  isCodexRolloutHeaderLine,
} from "./codexContextBreakdown.ts";

/**
 * What a read takes in since the last compaction, which is all of the file that is still context.
 * A longer stretch than this is not read: a conversation that long is better answered by the total.
 */
const MAX_CHARS_SINCE_COMPACTION = 32 * 1024 * 1024;
/** What a read goes through in all. Earlier history is only skimmed, but it is still read. */
const MAX_CHARS_IN_FILE = 256 * 1024 * 1024;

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

const isCodexRolloutError = Schema.is(CodexRolloutError);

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

// Rollouts end in their conversation's id; one that continues an earlier file adds `_<earlier id>`.
const rolloutName = (nativeId: string) =>
  new RegExp(`-${nativeId.replace(/[^\w-]/gu, "")}(_[0-9a-f-]{36})?\\.jsonl(?:\\.zst)?$`, "iu");

/** Codex ids are UUIDv7, which begin with the time the conversation started. */
function startedAtMs(nativeId: string): number | undefined {
  const compact = nativeId.replace(/-/gu, "");
  if (!/^[0-9a-f]{12}7[0-9a-f]{19}$/iu.test(compact)) return undefined;
  const ms = Number.parseInt(compact.slice(0, 12), 16);
  return Number.isFinite(ms) ? ms : undefined;
}

const pad = (value: number) => String(value).padStart(2, "0");

interface RolloutFile {
  readonly path: string;
  readonly mtimeMs: number;
  readonly continuesEarlierFile: boolean;
}

/** Where files were found before. A path that has gone is looked for again. */
const FOUND_LIMIT = 64;
const found = new Map<string, string>();

/**
 * The newest rollout for the conversation. It is looked for in the day folders around the day the
 * id says it started on (local and UTC days differ by at most one), and only if it is not there,
 * through the whole of the live and the archived sessions.
 */
const findCodexRollout = Effect.fn("CodexRollout.find")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly home: string;
  readonly nativeId: string;
}) {
  const matcher = rolloutName(input.nativeId);
  const cacheKey = `${input.home}\u0000${input.nativeId}`;
  const inspect = Effect.fn("CodexRollout.inspect")(function* (path: string) {
    const info = yield* input.fileSystem.stat(path).pipe(Effect.option);
    if (Option.isNone(info) || info.value.type !== "File") return undefined;
    return {
      path,
      mtimeMs: Option.match(info.value.mtime, {
        onNone: () => 0,
        onSome: (date) => date.getTime(),
      }),
      continuesEarlierFile: matcher.exec(path)?.[1] !== undefined,
    } satisfies RolloutFile;
  });
  const search = Effect.fn("CodexRollout.search")(function* (
    root: string,
    options: { readonly recursive: boolean },
  ) {
    const names = yield* input.fileSystem
      .readDirectory(root, options)
      .pipe(Effect.orElseSucceed((): ReadonlyArray<string> => []));
    const matches: Array<RolloutFile> = [];
    for (const name of names) {
      if (!matcher.test(name)) continue;
      const file = yield* inspect(NodePath.join(root, name));
      if (file !== undefined) matches.push(file);
    }
    return matches;
  });
  const newest = (files: ReadonlyArray<RolloutFile>) =>
    files.toSorted((a, b) => b.mtimeMs - a.mtimeMs)[0];

  const remembered = found.get(cacheKey);
  if (remembered !== undefined) {
    const file = yield* inspect(remembered);
    if (file !== undefined) return file;
    found.delete(cacheKey);
  }

  let result: RolloutFile | undefined;
  const startedMs = startedAtMs(input.nativeId);
  if (startedMs !== undefined) {
    const dayMs = 24 * 60 * 60 * 1000;
    const nearby: Array<RolloutFile> = [];
    for (const offset of [0, -1, 1]) {
      const day = DateTime.toPartsUtc(DateTime.makeUnsafe(startedMs + offset * dayMs));
      nearby.push(
        ...(yield* search(
          NodePath.join(input.home, "sessions", String(day.year), pad(day.month), pad(day.day)),
          { recursive: false },
        )),
      );
    }
    result = newest(nearby);
  }
  if (result === undefined) {
    result = newest([
      ...(yield* search(NodePath.join(input.home, "sessions"), { recursive: true })),
      ...(yield* search(NodePath.join(input.home, "archived_sessions"), { recursive: true })),
    ]);
  }
  if (result === undefined) return yield* new CodexRolloutError({ reason: "not_found" });
  found.set(cacheKey, result.path);
  if (found.size > FOUND_LIMIT) {
    const oldest = found.keys().next();
    if (oldest.done !== true) found.delete(oldest.value);
  }
  return result;
});

/** A file's lines, with zstd undone on the way; stop reading by leaving the loop. */
async function* fileLines(path: string, signal: AbortSignal): AsyncGenerator<string> {
  const source = NodeFS.createReadStream(path, { signal });
  // A plain pipe would leave a failing file read unheard by the stream that undoes zstd.
  const input = path.endsWith(".zst")
    ? NodeStream.pipeline(source, NodeZlib.createZstdDecompress(), () => undefined)
    : source;
  const lines = NodeReadline.createInterface({ input, crlfDelay: Infinity });
  try {
    yield* lines;
  } finally {
    lines.close();
    input.destroy();
    source.destroy();
  }
}

/**
 * The first pass looks at nothing but how long each line is and which one rebuilt the context
 * last, so a long conversation's earlier history is never parsed. Only the lines from that
 * compaction on are, in the second.
 */
async function findLastCompaction(
  path: string,
  signal: AbortSignal,
  limits: { readonly sinceCompaction: number; readonly inFile: number },
): Promise<number> {
  let index = 0;
  let tailStart = 0;
  let sinceCompaction = 0;
  let inFile = 0;
  for await (const line of fileLines(path, signal)) {
    inFile += line.length + 1;
    if (inFile > limits.inFile) throw new CodexRolloutError({ reason: "too_large" });
    if (classifyCodexRolloutLine(line) === "compacted") {
      tailStart = index;
      sinceCompaction = 0;
    }
    sinceCompaction += line.length + 1;
    index += 1;
  }
  if (sinceCompaction > limits.sinceCompaction)
    throw new CodexRolloutError({ reason: "too_large" });
  return tailStart;
}

/**
 * What a Codex conversation's context is made of, from its rollout file. The file is read in
 * pieces, so a long one costs time and a few small objects, not a copy of itself in memory.
 */
export const readCodexRolloutBreakdown = Effect.fn("CodexRollout.read")(function* (input: {
  readonly fileSystem: FileSystem.FileSystem;
  readonly home: string;
  readonly nativeId: string;
  readonly maxTokens: number | undefined;
  readonly generatedAt: string;
  /** For a test: how much a read goes through, in characters. */
  readonly limits?: { readonly sinceCompaction: number; readonly inFile: number };
}) {
  const file = yield* findCodexRollout(input);
  const reducer = createCodexRolloutReducer({
    maxTokens: input.maxTokens,
    continuesEarlierFile: file.continuesEarlierFile,
  });
  yield* Effect.tryPromise({
    try: async (signal) => {
      const tailStart = await findLastCompaction(
        file.path,
        signal,
        input.limits ?? { sinceCompaction: MAX_CHARS_SINCE_COMPACTION, inFile: MAX_CHARS_IN_FILE },
      );
      let index = 0;
      for await (const line of fileLines(file.path, signal)) {
        // What came before the compaction is not context any more, but who the conversation
        // is with and on which model still is.
        if (index >= tailStart || isCodexRolloutHeaderLine(line)) reducer.push(line);
        index += 1;
      }
    },
    catch: (cause) =>
      isCodexRolloutError(cause) ? cause : new CodexRolloutError({ reason: "unreadable", cause }),
  });
  if (reducer.skipped.size > 0) {
    yield* Effect.logDebug("codex-context-breakdown.skipped-lines", {
      kinds: Object.fromEntries(reducer.skipped),
    });
  }
  const breakdown: ThreadContextBreakdown | undefined = reducer.finish(input.generatedAt);
  return breakdown;
});

// fork: a resumed Codex thread may omit rawResponse/completed. Join only its own ledger entries.
const ledger = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      type: Schema.Literal("token_usage_record"),
      payload: Schema.Struct({
        turn_id: Schema.String,
        response_id: Schema.String,
        thread_id: Schema.optional(Schema.String),
      }),
    }),
  ),
);

export const readCodexTurnResponseIds = Effect.fn("CodexRollout.readTurnResponseIds")(
  function* (input: {
    readonly fileSystem: FileSystem.FileSystem;
    readonly home: string;
    readonly nativeId: string;
    readonly turnId: string;
  }) {
    if (startedAtMs(input.nativeId) === undefined) return [];
    const file = yield* findCodexRollout(input);
    if (!file.path.endsWith(".jsonl")) return [];
    return yield* Effect.tryPromise({
      try: async () => {
        const handle = await NodeFS.promises.open(
          file.path,
          NodeFS.constants.O_RDONLY | (NodeFS.constants.O_NOFOLLOW ?? 0),
        );
        try {
          const { size } = await handle.stat();
          const buffer = Buffer.alloc(Math.min(size, 512 * 1024));
          const { bytesRead } = await handle.read(buffer, 0, buffer.length, size - buffer.length);
          const ids: string[] = [];
          for (const line of buffer.toString("utf8", 0, bytesRead).split("\n")) {
            if (!line.includes('"token_usage_record"') || !line.includes(input.turnId)) continue;
            const entry = Option.getOrUndefined(ledger(line))?.payload;
            if (
              entry?.turn_id === input.turnId &&
              (!entry.thread_id || entry.thread_id === input.nativeId)
            )
              ids.push(entry.response_id);
          }
          return ids;
        } finally {
          await handle.close();
        }
      },
      catch: (cause) => new CodexRolloutError({ reason: "unreadable", cause }),
    });
  },
);
