// fork: Codex reports one total for its context and nothing about what the total is made of. This
// sizes each part from the session's rollout file and scales the parts to Codex's own total.
// The file is fed in one line at a time and only the lines that size something are parsed, so a
// long session costs a few small objects, not a copy of the file.
import {
  CONTEXT_BREAKDOWN_MAX_ITEMS,
  type ContextBreakdownCategory,
  type ContextBreakdownCategoryId,
  type ContextBreakdownItem,
  type ThreadContextBreakdown,
} from "@t3tools/contracts";

/** What a rollout line decodes to; every field is checked before it is read. */
type Json = Record<string, unknown>;

const isRecord = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

// One token per CJK character, about one per 3.6 characters elsewhere, and a fixed price per image.
const CJK = /[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\u3040-\u30ff]/gu;
const CHARS_PER_TOKEN = 3.6;
const IMAGE_TOKENS = 765;
const IMAGE_BLOCKS: ReadonlySet<unknown> = new Set(["input_image", "output_image", "image"]);

/**
 * Tool definitions are tens of thousands of tokens. A larger remainder is history the file does not
 * hold, not tools, and showing it as tools would be wrong.
 */
const TOOLS_PLAUSIBLE_MAX = 120_000;

function estimateTextTokens(text: string): number {
  if (text.length === 0) return 0;
  const cjk = text.match(CJK)?.length ?? 0;
  return Math.ceil(cjk + (text.length - cjk) / CHARS_PER_TOKEN);
}

type Part =
  | "system_prompt"
  | "system_tools"
  | "memory_files"
  | "skills"
  | "messages"
  | "tool_calls";

interface Piece {
  readonly part: Part;
  readonly tokens: number;
  /** A user turn that starts a new request, which a rollback removes. */
  readonly startsTurn?: true;
  readonly item?: ContextBreakdownItem;
}

const AGENTS_HEADING = /^#\s*AGENTS\.md instructions for\s+(.+)$/mu;
const SKILL_LINE = /^- ([^:\n]{1,120}): /gmu;

/** Text and images in a list of content blocks; an image's bytes are never text. */
function contentText(content: unknown): { readonly text: string; readonly images: number } {
  if (typeof content === "string") return { text: content, images: 0 };
  if (!Array.isArray(content)) return { text: "", images: 0 };
  let text = "";
  let images = 0;
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (IMAGE_BLOCKS.has(block["type"])) images += 1;
    else if (typeof block["text"] === "string") text += `${block["text"]}\n`;
  }
  return { text, images };
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : value === undefined ? "" : JSON.stringify(value);
}

/** Splits one message into the parts of the context it fills. */
function messagePieces(role: string, text: string, images: number): ReadonlyArray<Piece> {
  const tokens = estimateTextTokens(text) + images * IMAGE_TOKENS;
  if (role === "developer" || role === "system") {
    if (text.includes("<skills_instructions>") || text.includes("## Skills")) {
      const names = [...text.matchAll(SKILL_LINE)];
      const perSkill = names.length === 0 ? 0 : Math.floor(tokens / names.length);
      const skillItems: ReadonlyArray<Piece> = names.map((match) => ({
        part: "skills",
        tokens: perSkill,
        item: { name: match[1]!.trim(), tokens: perSkill },
      }));
      return skillItems.length === 0
        ? [{ part: "skills", tokens }]
        : [...skillItems, { part: "skills", tokens: tokens - perSkill * names.length }];
    }
    return [{ part: "system_prompt", tokens }];
  }
  if (role === "user") {
    const heading = AGENTS_HEADING.exec(text);
    if (heading !== null) {
      const directory = heading[1]!.trim().replace(/\/+$/u, "");
      return [
        {
          part: "memory_files",
          tokens,
          item: { name: `${directory}/AGENTS.md`, tokens },
        },
      ];
    }
    // Setup text Codex puts ahead of the request is context, not something the person wrote.
    if (/^\s*<(environment_context|user_instructions|INSTRUCTIONS)>/u.test(text)) {
      return [{ part: "system_prompt", tokens }];
    }
    return [{ part: "messages", tokens, startsTurn: true }];
  }
  return [{ part: "messages", tokens }];
}

/** Items that fill no part of the context a person can act on. */
const IGNORED_RESPONSE_ITEMS: ReadonlySet<unknown> = new Set([
  // Encrypted; Codex reports the size of the reasoning itself.
  "reasoning",
  "configuration_update",
  "ghost_snapshot",
]);

function responseItemPieces(payload: Json, skipped: Map<string, number>): ReadonlyArray<Piece> {
  const kind = payload["type"];
  switch (kind) {
    case "message": {
      const { text, images } = contentText(payload["content"]);
      return messagePieces(
        typeof payload["role"] === "string" ? payload["role"] : "",
        text,
        images,
      );
    }
    case "agent_message": {
      const { text, images } = contentText(payload["content"]);
      return [{ part: "messages", tokens: estimateTextTokens(text) + images * IMAGE_TOKENS }];
    }
    case "additional_tools":
      return [{ part: "system_tools", tokens: estimateTextTokens(asText(payload["tools"])) }];
    case "function_call":
    case "custom_tool_call":
    case "local_shell_call":
    case "tool_search_call":
      return [
        {
          part: "tool_calls",
          tokens: estimateTextTokens(
            `${asText(payload["name"])}${asText(payload["arguments"] ?? payload["input"] ?? payload["action"])}`,
          ),
        },
      ];
    case "function_call_output":
    case "custom_tool_call_output":
    case "tool_search_output": {
      const output = payload["output"];
      const blocks = isRecord(output) ? output["content"] : output;
      const { text, images } = Array.isArray(blocks)
        ? contentText(blocks)
        : { text: asText(isRecord(output) ? (blocks ?? output) : output), images: 0 };
      return [{ part: "tool_calls", tokens: estimateTextTokens(text) + images * IMAGE_TOKENS }];
    }
    default: {
      if (!IGNORED_RESPONSE_ITEMS.has(kind)) {
        const name = `response_item.${typeof kind === "string" ? kind : "unknown"}`;
        skipped.set(name, (skipped.get(name) ?? 0) + 1);
      }
      return [];
    }
  }
}

function readTokenCount(payload: Json) {
  const info = payload["info"];
  if (!isRecord(info)) return undefined;
  const last = info["last_token_usage"];
  if (!isRecord(last)) return undefined;
  const num = (value: unknown) =>
    typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0;
  const window = info["model_context_window"];
  return {
    input: num(last["input_tokens"]),
    total: num(last["total_tokens"]) || num(last["input_tokens"]) + num(last["output_tokens"]),
    reasoning: num(last["reasoning_output_tokens"]),
    window: typeof window === "number" && window > 0 ? Math.round(window) : 0,
  };
}

/** Splits `total` over `weights`, in whole tokens that add up to `total` exactly. */
export function distributeTokens(total: number, weights: ReadonlyArray<number>): Array<number> {
  const sum = weights.reduce((acc, weight) => acc + weight, 0);
  if (sum <= 0) return weights.map(() => 0);
  const exact = weights.map((weight) => (weight / sum) * total);
  const floors = exact.map(Math.floor);
  let left = total - floors.reduce((acc, value) => acc + value, 0);
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .toSorted((a, b) => b.fraction - a.fraction);
  for (const { index } of order) {
    if (left <= 0) break;
    floors[index] = (floors[index] ?? 0) + 1;
    left -= 1;
  }
  return floors;
}

const clip = (value: string, max: number) => (value.length > max ? value.slice(0, max) : value);

/** `"type":"x","payload":` follows the timestamp and the ordinal, so it is near the start of a line. */
const LINE_TYPE = /"type":"([a-z_]+)","payload":/u;
const EVENT_TYPE = /"payload":\{"type":"([a-z_]+)"/u;
const TURN_MODEL = /"model":"([^"\\]{1,256})"/u;
const HEAD_CHARS = 400;

/** What a rollout line is, read from its start without parsing it. */
export function classifyCodexRolloutLine(line: string): string | undefined {
  return LINE_TYPE.exec(line.length > HEAD_CHARS ? line.slice(0, HEAD_CHARS) : line)?.[1];
}

/** A line that says which conversation this is and on which model, whatever came before it. */
export function isCodexRolloutHeaderLine(line: string): boolean {
  const kind = classifyCodexRolloutLine(line);
  return kind === "session_meta" || kind === "turn_context";
}

export interface CodexRolloutReducer {
  /** Feeds one line of the rollout. Answers `compacted` for the line that rebuilt the context. */
  readonly push: (line: string) => "compacted" | undefined;
  /** Lines of a kind that was not read, by kind. */
  readonly skipped: ReadonlyMap<string, number>;
  /** Null when the file holds nothing that fills the context. */
  readonly finish: (generatedAt: string) => ThreadContextBreakdown | undefined;
}

/**
 * Reads a Codex rollout into an estimate: each part is sized from its text, then scaled to the
 * total Codex last reported. Tool definitions are what a request's input has left once the text is
 * taken away, which holds only where the file has all the text. `continuesEarlierFile` marks a
 * file whose conversation started elsewhere.
 */
export function createCodexRolloutReducer(options: {
  readonly maxTokens: number | undefined;
  readonly continuesEarlierFile: boolean;
}): CodexRolloutReducer {
  let pieces: Array<Piece> = [];
  let model: string | null = null;
  let baseInstructionTokens = 0;
  let toolsTokens: number | undefined;
  let reported: ReturnType<typeof readTokenCount>;
  let window = options.maxTokens ?? 0;
  let historyComplete = !options.continuesEarlierFile;
  const skipped = new Map<string, number>();
  const skip = (kind: string) => skipped.set(kind, (skipped.get(kind) ?? 0) + 1);

  const parse = (line: string): Json | undefined => {
    try {
      const record: unknown = JSON.parse(line);
      return isRecord(record) && isRecord(record["payload"]) ? record["payload"] : undefined;
    } catch {
      return undefined;
    }
  };

  const push = (line: string): "compacted" | undefined => {
    if (line.length === 0) return undefined;
    const head = line.length > HEAD_CHARS ? line.slice(0, HEAD_CHARS) : line;
    const kind = LINE_TYPE.exec(head)?.[1];
    switch (kind) {
      case "session_meta": {
        const payload = parse(line);
        if (payload === undefined) return undefined;
        const base = payload["base_instructions"] ?? payload["instructions"];
        baseInstructionTokens = estimateTextTokens(
          isRecord(base) ? asText(base["text"]) : asText(base),
        );
        // The rollout of a conversation that was rewound or paged starts after a point its
        // `history_base` names; what came before is not in this file.
        const historyBase = payload["history_base"];
        if (
          isRecord(historyBase) &&
          typeof historyBase["end_ordinal_exclusive"] === "number" &&
          historyBase["end_ordinal_exclusive"] > 0
        ) {
          historyComplete = false;
        }
        return undefined;
      }
      case "turn_context": {
        const found = TURN_MODEL.exec(line)?.[1];
        if (found !== undefined) model = found;
        return undefined;
      }
      case "response_item": {
        const payload = parse(line);
        if (payload !== undefined) pieces.push(...responseItemPieces(payload, skipped));
        return undefined;
      }
      case "compacted": {
        // A compaction replaces what came before it with its own history, which is the whole
        // context again: from here on the file holds all of the text.
        const payload = parse(line);
        if (payload === undefined) return undefined;
        pieces = [];
        reported = undefined;
        const replacement = payload["replacement_history"];
        if (Array.isArray(replacement)) {
          for (const entry of replacement) {
            if (isRecord(entry)) pieces.push(...responseItemPieces(entry, skipped));
          }
          historyComplete = true;
        } else if (typeof payload["message"] === "string") {
          pieces.push({ part: "messages", tokens: estimateTextTokens(payload["message"]) });
        }
        return "compacted";
      }
      case "event_msg": {
        const eventType = EVENT_TYPE.exec(head)?.[1];
        if (eventType === "thread_rolled_back") {
          const payload = parse(line);
          const turns =
            payload !== undefined && typeof payload["num_turns"] === "number"
              ? payload["num_turns"]
              : 0;
          for (let removed = 0; removed < turns; removed += 1) {
            const start = pieces.findLastIndex((piece) => piece.startsTurn === true);
            if (start < 0) break;
            pieces = pieces.slice(0, start);
          }
          reported = undefined;
        } else if (eventType === "token_count") {
          const payload = parse(line);
          const usage = payload === undefined ? undefined : readTokenCount(payload);
          if (usage === undefined) return undefined;
          if (usage.window > 0) window = usage.window;
          if (usage.input > 0 && toolsTokens === undefined && historyComplete) {
            const before = pieces.reduce((acc, piece) => acc + piece.tokens, 0);
            const rest = usage.input - baseInstructionTokens - before;
            if (rest >= 0 && rest <= TOOLS_PLAUSIBLE_MAX) toolsTokens = rest;
          }
          if (usage.total > 0) reported = usage;
        }
        return undefined;
      }
      case undefined:
        skip("unclassified");
        return undefined;
      default:
        skip(kind);
        return undefined;
    }
  };

  const finish = (generatedAt: string): ThreadContextBreakdown | undefined => {
    if (pieces.length === 0 && reported === undefined) return undefined;

    const byPart = new Map<Part, number>();
    for (const piece of pieces) {
      byPart.set(piece.part, (byPart.get(piece.part) ?? 0) + piece.tokens);
    }
    byPart.set("system_prompt", (byPart.get("system_prompt") ?? 0) + baseInstructionTokens);
    if (toolsTokens !== undefined) {
      byPart.set("system_tools", (byPart.get("system_tools") ?? 0) + toolsTokens);
    }

    // Codex counts reasoning itself; the rest is sized from text and scaled to what is left.
    const reasoning = Math.min(reported?.reasoning ?? 0, reported?.total ?? 0);
    const estimated: ReadonlyArray<readonly [ContextBreakdownCategoryId, number]> = [
      ["system_prompt", byPart.get("system_prompt") ?? 0],
      ["system_tools", byPart.get("system_tools") ?? 0],
      ["memory_files", byPart.get("memory_files") ?? 0],
      ["skills", byPart.get("skills") ?? 0],
      ["messages", byPart.get("messages") ?? 0],
      ["tool_calls", byPart.get("tool_calls") ?? 0],
    ];
    const estimatedSum = estimated.reduce((acc, [, tokens]) => acc + tokens, 0);
    const totalTokens = reported === undefined ? estimatedSum : reported.total;
    // A file that lacks the start of its conversation holds only part of the text. Scaling that
    // part to the whole total would pin the missing history on whatever is biggest here, so the
    // parts stay as sized and what is left over is shown as its own row.
    const budget = Math.max(0, totalTokens - reasoning);
    const earlierHistory =
      historyComplete || reported === undefined ? 0 : Math.max(0, budget - estimatedSum);
    const scaled =
      reported === undefined
        ? estimated.map(([, tokens]) => tokens)
        : historyComplete
          ? distributeTokens(
              budget,
              estimated.map(([, tokens]) => tokens),
            )
          : distributeTokens(
              Math.min(budget, estimatedSum),
              estimated.map(([, tokens]) => tokens),
            );

    const items = (part: Part) => {
      const own = pieces.flatMap((piece) =>
        piece.part === part && piece.item !== undefined ? [piece.item] : [],
      );
      const partTotal = byPart.get(part) ?? 0;
      const shown = scaled[estimated.findIndex(([id]) => id === part)] ?? 0;
      const listed = own
        .map((entry) => ({
          ...entry,
          name: clip(entry.name, 512),
          tokens: partTotal === 0 ? 0 : Math.round((entry.tokens / partTotal) * shown),
        }))
        .toSorted((a, b) => b.tokens - a.tokens);
      return { count: listed.length, listed: listed.slice(0, CONTEXT_BREAKDOWN_MAX_ITEMS) };
    };
    const memoryFiles = items("memory_files");
    const skills = items("skills");
    const counts = new Map<string, number>([
      ["memory_files", memoryFiles.count],
      ["skills", skills.count],
    ]);

    const reasoningCategory: ContextBreakdownCategory = {
      id: "reasoning",
      kind: "used",
      tokens: reasoning,
    };
    const earlierCategory: ContextBreakdownCategory = {
      id: "earlier_history",
      kind: "used",
      tokens: earlierHistory,
    };
    const used: Array<ContextBreakdownCategory> = [
      ...estimated.map(([id], index): ContextBreakdownCategory => {
        const count = counts.get(id);
        return {
          id,
          kind: "used",
          tokens: scaled[index] ?? 0,
          ...(count === undefined || count === 0 ? {} : { count }),
        };
      }),
      reasoningCategory,
      earlierCategory,
    ].filter((category) => category.tokens > 0);

    const maxTokens = window > 0 ? window : 0;
    const free = maxTokens > totalTokens ? maxTokens - totalTokens : 0;
    return {
      basis: "estimated",
      source: "transcript",
      model: model === null ? null : clip(model, 256),
      totalTokens,
      maxTokens,
      categories: free > 0 ? [...used, { id: "free_space", kind: "free", tokens: free }] : used,
      memoryFiles: memoryFiles.listed,
      skills: skills.listed,
      agents: [],
      mcpTools: [],
      generatedAt,
    };
  };

  return { push, skipped, finish };
}

/** The same, from a whole rollout already in memory; a test or a small file. */
export function codexContextBreakdown(input: {
  readonly rollout: string;
  readonly maxTokens: number | undefined;
  readonly continuesEarlierFile?: boolean;
  readonly generatedAt: string;
}): ThreadContextBreakdown | undefined {
  const reducer = createCodexRolloutReducer({
    maxTokens: input.maxTokens,
    continuesEarlierFile: input.continuesEarlierFile ?? false,
  });
  for (const line of input.rollout.split("\n")) reducer.push(line);
  return reducer.finish(input.generatedAt);
}
