// fork: Codex reports one total for its context and nothing about what the total is made of. This
// sizes each part from the session's rollout file and scales the parts to Codex's own total.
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
const CJK = /[⺀-鿿가-힯豈-﫿぀-ヿ]/gu;
const CHARS_PER_TOKEN = 3.6;
const IMAGE_TOKENS = 765;

function estimateTextTokens(text: string): number {
  if (text.length === 0) return 0;
  const cjk = text.match(CJK)?.length ?? 0;
  return Math.ceil(cjk + (text.length - cjk) / CHARS_PER_TOKEN);
}

type Part = "system_prompt" | "memory_files" | "skills" | "messages" | "tool_calls" | "reasoning";

interface Piece {
  readonly part: Part;
  readonly tokens: number;
  /** A user turn that starts a new request, which a rollback removes. */
  readonly startsTurn?: true;
  readonly item?: ContextBreakdownItem;
}

const AGENTS_HEADING = /^#\s*AGENTS\.md instructions for\s+(.+)$/mu;
const SKILL_LINE = /^- ([^:\n]{1,120}): /gmu;

function contentText(content: unknown): { readonly text: string; readonly images: number } {
  if (typeof content === "string") return { text: content, images: 0 };
  if (!Array.isArray(content)) return { text: "", images: 0 };
  let text = "";
  let images = 0;
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (typeof block["text"] === "string") text += `${block["text"]}\n`;
    else if (block["type"] === "input_image") images += 1;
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

function responseItemPieces(payload: Json): ReadonlyArray<Piece> {
  switch (payload["type"]) {
    case "message": {
      const { text, images } = contentText(payload["content"]);
      return messagePieces(
        typeof payload["role"] === "string" ? payload["role"] : "",
        text,
        images,
      );
    }
    case "reasoning":
      // The reasoning is encrypted; Codex reports its size itself.
      return [];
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
      const { text, images } = isRecord(output)
        ? { text: asText(output["content"] ?? output), images: 0 }
        : Array.isArray(output)
          ? contentText(output)
          : { text: asText(output), images: 0 };
      return [{ part: "tool_calls", tokens: estimateTextTokens(text) + images * IMAGE_TOKENS }];
    }
    default:
      return [];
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

/**
 * Reads a Codex rollout. The result is an estimate: every part is sized from the text it holds and
 * scaled so the parts add up to the total Codex last reported, and `tools` is what is left of the
 * first request's input once the text before it is taken away.
 */
export function codexContextBreakdown(input: {
  readonly rollout: string;
  readonly maxTokens: number | undefined;
  readonly generatedAt: string;
}): ThreadContextBreakdown | undefined {
  let pieces: Array<Piece> = [];
  let model: string | null = null;
  let baseInstructionTokens = 0;
  let toolsTokens: number | undefined;
  let reported: ReturnType<typeof readTokenCount>;
  let window = input.maxTokens ?? 0;

  for (const line of input.rollout.split("\n")) {
    if (line.length === 0) continue;
    let record: unknown;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (!isRecord(record) || !isRecord(record["payload"])) continue;
    const payload = record["payload"];
    switch (record["type"]) {
      case "session_meta": {
        const base = payload["base_instructions"] ?? payload["instructions"];
        const text = isRecord(base) ? asText(base["text"]) : asText(base);
        baseInstructionTokens = estimateTextTokens(text);
        break;
      }
      case "turn_context":
        if (typeof payload["model"] === "string") model = payload["model"];
        break;
      case "response_item":
        pieces.push(...responseItemPieces(payload));
        break;
      case "compacted": {
        // A compaction replaces what came before it with its own history.
        const replacement = payload["replacement_history"];
        pieces = [];
        reported = undefined;
        if (Array.isArray(replacement)) {
          for (const entry of replacement) {
            if (isRecord(entry)) pieces.push(...responseItemPieces(entry));
          }
        } else if (typeof payload["message"] === "string") {
          pieces.push({ part: "messages", tokens: estimateTextTokens(payload["message"]) });
        }
        break;
      }
      case "event_msg": {
        if (payload["type"] === "thread_rolled_back") {
          const turns = typeof payload["num_turns"] === "number" ? payload["num_turns"] : 0;
          for (let removed = 0; removed < turns; removed += 1) {
            const start = pieces.findLastIndex((piece) => piece.startsTurn === true);
            if (start < 0) break;
            pieces = pieces.slice(0, start);
          }
          reported = undefined;
        } else if (payload["type"] === "token_count") {
          const usage = readTokenCount(payload);
          if (usage === undefined) break;
          if (usage.window > 0) window = usage.window;
          if (usage.input > 0 && toolsTokens === undefined) {
            // The first request's input is the prompt, the tool definitions, and the text so far.
            const before = pieces.reduce((acc, piece) => acc + piece.tokens, 0);
            toolsTokens = Math.max(0, usage.input - baseInstructionTokens - before);
          }
          if (usage.total > 0) reported = usage;
        }
        break;
      }
      default:
        break;
    }
  }
  if (pieces.length === 0 && reported === undefined) return undefined;

  const byPart = new Map<Part, number>();
  for (const piece of pieces) byPart.set(piece.part, (byPart.get(piece.part) ?? 0) + piece.tokens);
  byPart.set("system_prompt", (byPart.get("system_prompt") ?? 0) + baseInstructionTokens);

  // Codex counts reasoning itself; the rest is sized from text and scaled to what is left.
  const reasoning = Math.min(reported?.reasoning ?? 0, reported?.total ?? 0);
  const estimated: ReadonlyArray<readonly [ContextBreakdownCategoryId, number]> = [
    ["system_prompt", byPart.get("system_prompt") ?? 0],
    ["system_tools", toolsTokens ?? 0],
    ["memory_files", byPart.get("memory_files") ?? 0],
    ["skills", byPart.get("skills") ?? 0],
    ["messages", byPart.get("messages") ?? 0],
    ["tool_calls", byPart.get("tool_calls") ?? 0],
  ];
  const estimatedSum = estimated.reduce((acc, [, tokens]) => acc + tokens, 0);
  const totalTokens = reported === undefined ? estimatedSum : reported.total;
  const scaled =
    reported === undefined
      ? estimated.map(([, tokens]) => tokens)
      : distributeTokens(
          Math.max(0, totalTokens - reasoning),
          estimated.map(([, tokens]) => tokens),
        );

  const items = (part: Part): ReadonlyArray<ContextBreakdownItem> => {
    const own = pieces.flatMap((piece) =>
      piece.part === part && piece.item !== undefined ? [piece.item] : [],
    );
    const partTotal = byPart.get(part) ?? 0;
    const shown = scaled[estimated.findIndex(([id]) => id === part)] ?? 0;
    return own
      .map((entry) => ({
        ...entry,
        name: clip(entry.name, 512),
        tokens: partTotal === 0 ? 0 : Math.round(((entry.tokens ?? 0) / partTotal) * shown),
      }))
      .toSorted((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0))
      .slice(0, CONTEXT_BREAKDOWN_MAX_ITEMS);
  };
  const memoryFiles = items("memory_files");
  const skills = items("skills");
  const counts = new Map<string, number>([
    ["memory_files", memoryFiles.length],
    ["skills", skills.length],
  ]);

  const reasoningCategory: ContextBreakdownCategory = {
    id: "reasoning",
    kind: "used",
    tokens: reasoning,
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
    memoryFiles,
    skills,
    agents: [],
    mcpTools: [],
    generatedAt: input.generatedAt,
  };
}
