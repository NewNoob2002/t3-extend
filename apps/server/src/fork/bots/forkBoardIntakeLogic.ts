// fork: pure deterministic Gate-1 signal filter and JSON prompt/response helpers for board quick-capture, auto-extract, and task splitting.
import type {
  EnvironmentId,
  ForkBoardAcceptanceItem,
  ForkBoardExtractedCandidate,
  ForkBoardExtractFromThreadMode,
  ForkBoardKnownProjectOption,
  ForkBoardPriority,
  ThreadId,
} from "@t3tools/contracts";

const FOLLOW_UP_SIGNAL_PATTERNS: ReadonlyArray<RegExp> = [
  // Chinese deferral / follow-up / todo phrases
  /以后(?:再)?(?:做|加|改|修|优化|补|支持|处理|完善|重构)/u,
  /下次(?:再)?(?:做|加|改|修|优化|补|支持|处理)/u,
  /先记(?:一下|下来|着|到|进)/u,
  /记(?:到|进)(?:看板|待办|下个|后续|M\d)/iu,
  /放(?:到|进)(?:下个版本|后续|以后|待办|M\d)/iu,
  /回头(?:再)?(?:做|加|改|修|优化|补|处理|看)/u,
  /顺手(?:做|加|改|修|优化|补)/u,
  /遗留(?:问题|事项|项|待办)?/u,
  /待办(?:事项|清单|卡片)?/u,
  /后续(?:可以|需要|计划|再|优化|补齐|支持|处理)/u,
  /(?:暂不|先不|暂时不)(?:处理|做|改|支持|实现)/u,
  /下(?:一)?个(?:版本|阶段|里程碑)/u,
  // English deferral / follow-up / todo phrases
  /\b(?:todo|follow[- ]?up|backlog|next\s+(?:version|iteration|milestone|phase|sprint)|defer(?:red)?\s+to|revisit\s+later|nice\s+to\s+have|remember\s+to|out\s+of\s+scope\s+for\s+now|leave\s+for\s+later|track\s+(?:this|as)\s+(?:a\s+)?(?:task|todo))\b/iu,
];

/**
 * Gate 1 (0 tokens): checks whether a short turn snippet contains genuine deferral / follow-up
 * intent worth passing to the lightweight helper model.
 */
export function hasFollowUpTodoSignal(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 6) return false;
  return FOLLOW_UP_SIGNAL_PATTERNS.some((pattern) => pattern.test(trimmed));
}

export function normalizeSuggestionTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .slice(0, 80);
}

export function buildSuggestionFingerprint(
  sourceEnvironmentId: EnvironmentId,
  sourceThreadId: ThreadId,
  title: string,
): string {
  return `${sourceEnvironmentId}:${sourceThreadId}:${normalizeSuggestionTitleKey(title) || "item"}`;
}

export function deriveImmediateCaptureTitle(rawText: string): string {
  const firstLine =
    rawText
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? rawText.trim();
  if (firstLine.length <= 80) return firstLine;
  return `${firstLine.slice(0, 79)}…`;
}

export function buildQuickCapturePrompt(
  rawText: string,
  knownProjects: ReadonlyArray<ForkBoardKnownProjectOption>,
): string {
  const projectsBlock =
    knownProjects.length === 0
      ? "(none)"
      : knownProjects
          .slice(0, 80)
          .map(
            (project) =>
              `- projectKey: ${JSON.stringify(project.projectKey)}, label: ${JSON.stringify(project.label)}`,
          )
          .join("\n");

  return [
    "You organize a user's quick-captured task note into a structured Kanban task card.",
    "Preserve the user's language (Chinese if input is Chinese, English if English).",
    "Return ONLY valid JSON with no extra prose:",
    '{"title":"short clear title <= 60 chars","description":"concise 1-2 sentence summary","projectKey":null,"priority":"low|medium|high","confirmedScope":"","constraints":"","acceptance":["optional checkable item"]}',
    "",
    "Rules:",
    "- Pick a projectKey ONLY from the Known Projects list below if the note clearly refers to that project; otherwise set projectKey to null.",
    "- Keep title short, actionable, and natural.",
    "- Keep acceptance concise (0 to 3 items); do not invent fake technical details.",
    "",
    "Known Projects:",
    projectsBlock,
    "",
    "User Quick Note:",
    rawText.slice(0, 3_000),
  ].join("\n");
}

export function buildThreadExtractPrompt(input: {
  readonly mode: ForkBoardExtractFromThreadMode;
  readonly threadTitle: string;
  readonly projectLabel: string | null;
  readonly transcript: string;
  readonly maxItems: number;
}): string {
  const baseHeader = [
    `Thread title: ${input.threadTitle}`,
    input.projectLabel ? `Project: ${input.projectLabel}` : "",
    "Preserve the user's primary language (Chinese if the chat is in Chinese, English if English).",
    "Return ONLY valid JSON with no extra prose:",
    '{"items":[{"title":"short actionable title","description":"clear Markdown summary with key context from the chat","priority":"low|medium|high","rawInput":"brief quote or origin context","confirmedScope":"agreed scope or details discussed","constraints":"constraints, risks, or open questions","acceptance":["checkable acceptance item"]}]}',
  ]
    .filter(Boolean)
    .join("\n");

  const modeRules =
    input.mode === "todos"
      ? [
          "Goal: Extract ONLY genuine UNIMPLEMENTED follow-up tasks, deferred ideas, or remaining TODOs mentioned in this conversation.",
          "Rules:",
          `- Return at most ${input.maxItems} items.`,
          '- If everything discussed was already completed and there are no real future follow-up items, return {"items":[]}.',
          "- Never create a task for work that was already finished in this conversation.",
          "- Preserve important context from the chat in description/confirmedScope/constraints so the card is self-contained when opened later.",
        ].join("\n")
      : [
          "Goal: Split the requirement, feature, or plan discussed in this project conversation into clear, independently executable Kanban subtasks.",
          "Rules:",
          `- Produce 2 to ${input.maxItems} well-scoped subtasks ordered logically (or fewer if the requirement is genuinely tiny).`,
          "- Ground each subtask in the actual architecture, files, or decisions discussed in the chat.",
          "- Include clear description, confirmedScope, constraints (if any), and 1-3 checkable acceptance criteria for each subtask.",
        ].join("\n");

  return `${baseHeader}\n\n${modeRules}\n\nConversation excerpt:\n${input.transcript}`;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fencedMatch = /```(?:json)?\s*([\s\S]*?)```/iu.exec(trimmed);
  const candidate = fencedMatch ? fencedMatch[1]!.trim() : trimmed;
  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace < 0 || lastBrace <= firstBrace) return null;
  try {
    const parsed: unknown = JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
    if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function readTrimmedString(value: unknown, maxLength: number): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, Math.max(0, maxLength - 1))}…`;
}

function readPriority(value: unknown): ForkBoardPriority {
  if (value === "high" || value === "low" || value === "medium") return value;
  return "medium";
}

function readAcceptanceItems(
  value: unknown,
  idPrefix: string,
): ReadonlyArray<ForkBoardAcceptanceItem> {
  if (!Array.isArray(value)) return [];
  const items: Array<ForkBoardAcceptanceItem> = [];
  for (let index = 0; index < value.length && items.length < 10; index += 1) {
    const entry = value[index];
    const text =
      typeof entry === "string"
        ? readTrimmedString(entry, 500)
        : typeof entry === "object" && entry !== null && "text" in entry
          ? readTrimmedString((entry as { readonly text?: unknown }).text, 500)
          : "";
    if (!text) continue;
    items.push({
      id: `${idPrefix}-${index + 1}`,
      text,
      done: false,
    });
  }
  return items;
}

export interface ParsedQuickCaptureEnrichment {
  readonly title: string;
  readonly description: string;
  readonly projectKey: string | null;
  readonly projectLabel: string | null;
  readonly priority: ForkBoardPriority;
  readonly confirmedScope: string;
  readonly constraints: string;
  readonly acceptance: ReadonlyArray<ForkBoardAcceptanceItem>;
}

export function parseQuickCaptureJson(
  rawResponse: string,
  knownProjects: ReadonlyArray<ForkBoardKnownProjectOption>,
  idPrefix: string,
): ParsedQuickCaptureEnrichment | null {
  const obj = extractJsonObject(rawResponse);
  if (!obj) return null;
  const title = readTrimmedString(obj.title, 240);
  if (!title) return null;

  const rawProjectKey = typeof obj.projectKey === "string" ? obj.projectKey.trim() : "";
  const matchedProject =
    rawProjectKey.length > 0
      ? (knownProjects.find(
          (project) =>
            project.projectKey === rawProjectKey ||
            project.label.toLowerCase() === rawProjectKey.toLowerCase(),
        ) ?? null)
      : null;

  return {
    title,
    description: readTrimmedString(obj.description, 2_000),
    projectKey: matchedProject?.projectKey ?? null,
    projectLabel: matchedProject?.label ?? null,
    priority: readPriority(obj.priority),
    confirmedScope: readTrimmedString(obj.confirmedScope, 12_000),
    constraints: readTrimmedString(obj.constraints, 12_000),
    acceptance: readAcceptanceItems(obj.acceptance, idPrefix),
  };
}

export function parseExtractedCandidatesJson(
  rawResponse: string,
  maxItems: number,
  idPrefix: string,
): ReadonlyArray<ForkBoardExtractedCandidate> {
  const obj = extractJsonObject(rawResponse);
  if (!obj || !Array.isArray(obj.items)) return [];
  const results: Array<ForkBoardExtractedCandidate> = [];
  const seenKeys = new Set<string>();

  for (let index = 0; index < obj.items.length && results.length < maxItems; index += 1) {
    const raw = obj.items[index];
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const title = readTrimmedString(record.title, 240);
    if (!title) continue;
    const dedupKey = normalizeSuggestionTitleKey(title);
    if (dedupKey && seenKeys.has(dedupKey)) continue;
    if (dedupKey) seenKeys.add(dedupKey);

    results.push({
      title,
      description: readTrimmedString(record.description, 2_000),
      priority: readPriority(record.priority),
      rawInput: readTrimmedString(record.rawInput, 12_000),
      confirmedScope: readTrimmedString(record.confirmedScope, 12_000),
      constraints: readTrimmedString(record.constraints, 12_000),
      acceptance: readAcceptanceItems(record.acceptance, `${idPrefix}-${index + 1}`),
    });
  }
  return results;
}
