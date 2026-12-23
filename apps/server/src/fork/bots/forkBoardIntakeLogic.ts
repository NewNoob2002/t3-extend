// fork: JSON prompt/response and deduplication helpers for board quick-capture and manual thread extract/split.
import {
  FORK_BOARD_TASK_KINDS,
  inferForkBoardTaskKind,
  type EnvironmentId,
  type ForkBoardAcceptanceItem,
  type ForkBoardExtractedCandidate,
  type ForkBoardExtractFromThreadMode,
  type ForkBoardKnownProjectOption,
  type ForkBoardPriority,
  type ForkBoardTaskKind,
  type ThreadId,
} from "@t3tools/contracts";

const VALID_TASK_KINDS = new Set<string>(FORK_BOARD_TASK_KINDS);

function normalizeTaskTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, "")
    .slice(0, 80);
}

export function deriveImmediateCaptureTitle(
  rawText: string,
  attachmentNames?: ReadonlyArray<string>,
): string {
  const firstLine =
    rawText
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? rawText.trim();
  if (firstLine.length > 0) {
    if (firstLine.length <= 80) return firstLine;
    return `${firstLine.slice(0, 79)}…`;
  }
  const firstAttachment = attachmentNames?.find((name) => name.trim().length > 0)?.trim();
  if (firstAttachment) {
    return firstAttachment.length <= 80 ? firstAttachment : `${firstAttachment.slice(0, 79)}…`;
  }
  return "Attachment note";
}

const PLACEHOLDER_PROJECT_LABELS = new Set(["no project"]);
const REPO_CANONICAL_KEY_PATTERN = /^[a-z0-9.-]+\/[^/\s]+(?:\/[^/\s]+)+$/iu;
const ASCII_ALNUM_START = /^[a-z0-9]/iu;
const ASCII_ALNUM_END = /[a-z0-9]$/iu;
const HAS_HAN = /\p{Script=Han}/u;
const HAS_ASCII_ALNUM = /[a-z0-9]/iu;
const PROJECT_SEPARATOR_PATTERN = /[-_\s]+/gu;

function isPlaceholderProject(option: ForkBoardKnownProjectOption): boolean {
  const key = option.projectKey.trim();
  const label = option.label.trim();
  if (!key || key.startsWith("\0") || !label) return true;
  return PLACEHOLDER_PROJECT_LABELS.has(label.toLowerCase());
}

function deriveRepoTailName(projectKey: string): string | null {
  const trimmed = projectKey.trim();
  if (!trimmed || trimmed.includes(":") || !REPO_CANONICAL_KEY_PATTERN.test(trimmed)) {
    return null;
  }
  const tail =
    trimmed
      .split("/")
      .at(-1)
      ?.replace(/\.git$/iu, "")
      .trim() ?? "";
  if (!tail || PLACEHOLDER_PROJECT_LABELS.has(tail.toLowerCase())) return null;
  return tail;
}

function collectProjectAliases(option: ForkBoardKnownProjectOption): ReadonlyArray<string> {
  const baseAliases = new Set<string>();
  const label = option.label.trim();
  if (label) baseAliases.add(label);
  const repoTail = deriveRepoTailName(option.projectKey);
  if (repoTail) baseAliases.add(repoTail);

  const aliases = new Set<string>();
  for (const alias of baseAliases) {
    aliases.add(alias);
    if (/[-_\s]/u.test(alias)) {
      const folded = alias.replace(PROJECT_SEPARATOR_PATTERN, "");
      if (folded.length >= 4 && folded.toLowerCase() !== alias.toLowerCase()) {
        aliases.add(folded);
      }
    }
  }
  return [...aliases];
}

function buildProjectAliasMatcher(alias: string): RegExp | null {
  const trimmed = alias.trim();
  if (!trimmed) return null;
  const hasAscii = HAS_ASCII_ALNUM.test(trimmed);
  const hasHan = HAS_HAN.test(trimmed);
  if (hasHan && !hasAscii) {
    if ([...trimmed].length < 2) return null;
  } else if (trimmed.length < 2) {
    return null;
  }
  const leftBoundary = ASCII_ALNUM_START.test(trimmed) ? "(?<![a-z0-9])(?<![a-z0-9][-_])" : "";
  const rightBoundary = ASCII_ALNUM_END.test(trimmed) ? "(?![a-z0-9])(?![-_][a-z0-9])" : "";
  return new RegExp(`${leftBoundary}${escapeRegExp(trimmed)}${rightBoundary}`, "iu");
}

export function matchKnownProjectFromText(
  rawText: string,
  knownProjects: ReadonlyArray<ForkBoardKnownProjectOption>,
): ForkBoardKnownProjectOption | null {
  const text = rawText.trim();
  if (!text || knownProjects.length === 0) return null;

  const uniqueByKey = new Map<string, ForkBoardKnownProjectOption>();
  for (const option of knownProjects) {
    if (isPlaceholderProject(option)) continue;
    const key = option.projectKey.trim();
    if (!uniqueByKey.has(key)) {
      uniqueByKey.set(key, { projectKey: key, label: option.label.trim() });
    }
  }
  if (uniqueByKey.size === 0) return null;

  const matches: Array<{
    readonly option: ForkBoardKnownProjectOption;
    readonly matchedTerm: string;
    readonly foldedTerm: string;
  }> = [];

  for (const option of uniqueByKey.values()) {
    let bestTerm = "";
    for (const alias of collectProjectAliases(option)) {
      const matcher = buildProjectAliasMatcher(alias);
      if (matcher === null || !matcher.test(text)) continue;
      const lower = alias.toLowerCase();
      if (lower.length > bestTerm.length) {
        bestTerm = lower;
      }
    }
    if (bestTerm.length > 0) {
      matches.push({
        option,
        matchedTerm: bestTerm,
        foldedTerm: bestTerm.replace(PROJECT_SEPARATOR_PATTERN, ""),
      });
    }
  }

  if (matches.length === 0) return null;
  if (matches.length === 1) return matches[0]!.option;

  matches.sort((left, right) => right.matchedTerm.length - left.matchedTerm.length);
  const candidate = matches[0]!;
  for (let index = 1; index < matches.length; index += 1) {
    const other = matches[index]!;
    const strictlyLonger = candidate.matchedTerm.length > other.matchedTerm.length;
    const containsOther =
      candidate.matchedTerm.includes(other.matchedTerm) ||
      candidate.foldedTerm.includes(other.foldedTerm);
    if (!strictlyLonger || !containsOther) {
      return null;
    }
  }
  return candidate.option;
}

export function buildQuickCapturePrompt(
  rawText: string,
  knownProjects: ReadonlyArray<ForkBoardKnownProjectOption>,
  attachmentNames?: ReadonlyArray<string>,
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
  const attachmentsBlock =
    attachmentNames && attachmentNames.length > 0
      ? `\n\nAttached Files (${attachmentNames.length}):\n${attachmentNames
          .slice(0, 12)
          .map((name) => `- ${name}`)
          .join("\n")}`
      : "";

  return [
    "You organize a user's quick-captured task note into a structured Kanban task card.",
    "Preserve the user's language (Chinese if input is Chinese, English if English).",
    "Return ONLY valid JSON with no extra prose:",
    '{"title":"short clear title <= 60 chars","description":"concise 1-2 sentence summary","projectKey":null,"priority":"low|medium|high","taskKind":"feature|bug|improvement|chore|research","confirmedScope":"","constraints":"","acceptance":["optional checkable item"]}',
    "",
    "Rules:",
    "- Pick a projectKey ONLY from the Known Projects list below if the note clearly refers to that project; otherwise set projectKey to null.",
    "- Classify taskKind accurately: feature (new capability), bug (defect/fix/error/broken behavior), improvement (UX/performance enhancement or refactor of existing feature), chore (build/release/deps/docs/tooling), research (investigation/spike/evaluation).",
    "- Keep title short, actionable, and natural.",
    "- Keep acceptance concise (0 to 3 items); do not invent fake technical details.",
    "",
    "Known Projects:",
    projectsBlock,
    "",
    "User Quick Note:",
    `${rawText.slice(0, 4_000)}${attachmentsBlock}`,
  ].join("\n");
}

export interface ForkBoardExistingTaskContext {
  readonly code: string;
  readonly title: string;
  readonly status: string;
  readonly sameThread: boolean;
}

interface ForkBoardDuplicateCandidate {
  readonly title: string;
  readonly description?: string | undefined;
  readonly confirmedScope?: string | undefined;
  readonly rawInput?: string | undefined;
  readonly projectKey?: string | null | undefined;
  readonly projectLabel?: string | null | undefined;
  readonly projectAliasKeys?: ReadonlyArray<string> | undefined;
  readonly sourceEnvironmentId?: EnvironmentId | null | undefined;
  readonly sourceThreadId?: ThreadId | null | undefined;
}

interface ForkBoardDuplicateTaskTarget {
  readonly code: string;
  readonly title: string;
  readonly stage: string;
  readonly projectKey: string | null;
  readonly projectLabel: string | null;
  readonly sourceEnvironmentId?: EnvironmentId | null | undefined;
  readonly sourceThreadId?: ThreadId | null | undefined;
}

const CJK_SPLIT_STOP_CHARS = /[的了和与及或为在对把将给并]+/gu;
const ALREADY_TRACKED_CARD_PATTERN =
  /(?:已有看板卡|已列入|已创建|已建(?:好|立)?[^\n。；;]{0,12}(?:卡|待办)|看板待办|原卡|already\s+(?:tracked|created|listed|on\s+the\s+board)|existing\s+(?:card|task|todo))/iu;

function normalizeProjectLabel(label: string | null | undefined): string | null {
  const trimmed = label?.trim().toLowerCase() ?? "";
  return trimmed.length > 0 ? trimmed : null;
}

function collectProjectKeys(
  projectKey: string | null | undefined,
  aliasKeys?: ReadonlyArray<string> | undefined,
): ReadonlySet<string> {
  const keys = new Set<string>();
  const primary = projectKey?.trim();
  if (primary) keys.add(primary);
  for (const alias of aliasKeys ?? []) {
    const trimmed = alias.trim();
    if (trimmed) keys.add(trimmed);
  }
  return keys;
}

type ProjectScopeRelation = "same" | "different" | "unknown";

function compareProjectScope(
  left: {
    readonly projectKey?: string | null | undefined;
    readonly projectLabel?: string | null | undefined;
    readonly projectAliasKeys?: ReadonlyArray<string> | undefined;
  },
  right: {
    readonly projectKey?: string | null | undefined;
    readonly projectLabel?: string | null | undefined;
    readonly projectAliasKeys?: ReadonlyArray<string> | undefined;
  },
): ProjectScopeRelation {
  const leftKeys = collectProjectKeys(left.projectKey, left.projectAliasKeys);
  const rightKeys = collectProjectKeys(right.projectKey, right.projectAliasKeys);
  for (const key of leftKeys) {
    if (rightKeys.has(key)) return "same";
  }

  const leftLabel = normalizeProjectLabel(left.projectLabel);
  const rightLabel = normalizeProjectLabel(right.projectLabel);
  if (leftLabel !== null && rightLabel !== null) {
    return leftLabel === rightLabel ? "same" : "different";
  }

  if (leftKeys.size > 0 && rightKeys.size > 0) {
    return "different";
  }

  return "unknown";
}

function extractTitleTokens(title: string): ReadonlySet<string> {
  const tokens = new Set<string>();
  const lower = title.toLowerCase();

  for (const match of lower.matchAll(/[a-z0-9]+/gu)) {
    const token = match[0];
    if (token.length >= 2) {
      tokens.add(token);
    }
  }

  for (const match of lower.matchAll(/\p{Script=Han}+/gu)) {
    const segments = match[0].split(CJK_SPLIT_STOP_CHARS).filter(Boolean);
    for (const segment of segments) {
      if (segment.length === 1) {
        tokens.add(segment);
        continue;
      }
      for (let index = 0; index < segment.length - 1; index += 1) {
        tokens.add(segment.slice(index, index + 2));
      }
    }
  }

  return tokens;
}

function computeTitleSimilarity(
  leftTitle: string,
  rightTitle: string,
): { readonly shared: number; readonly overlap: number; readonly jaccard: number } {
  const left = extractTitleTokens(leftTitle);
  const right = extractTitleTokens(rightTitle);
  const minSize = Math.min(left.size, right.size);
  if (minSize === 0) {
    return { shared: 0, overlap: 0, jaccard: 0 };
  }
  let shared = 0;
  for (const token of left) {
    if (right.has(token)) shared += 1;
  }
  const unionSize = left.size + right.size - shared;
  return {
    shared,
    overlap: shared / minSize,
    jaccard: unionSize > 0 ? shared / unionSize : 0,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function mentionsTaskCode(text: string, code: string): boolean {
  const trimmedCode = code.trim();
  if (!trimmedCode) return false;
  const pattern = new RegExp(`(?<![A-Za-z0-9-])${escapeRegExp(trimmedCode)}(?![A-Za-z0-9-])`, "iu");
  return pattern.test(text);
}

function isSameSourceThread(
  leftEnvId: EnvironmentId | null | undefined,
  leftThreadId: ThreadId | null | undefined,
  rightEnvId: EnvironmentId | null | undefined,
  rightThreadId: ThreadId | null | undefined,
): boolean {
  if (!leftThreadId || !rightThreadId || leftThreadId !== rightThreadId) return false;
  if (leftEnvId && rightEnvId && leftEnvId !== rightEnvId) return false;
  return true;
}

export function isCandidateDuplicateOfTask(
  candidate: ForkBoardDuplicateCandidate,
  task: ForkBoardDuplicateTaskTarget,
): boolean {
  if (task.stage === "archived") return false;

  const projectRelation = compareProjectScope(candidate, task);
  if (projectRelation === "different") return false;

  const candidateKey = normalizeTaskTitleKey(candidate.title);
  const taskKey = normalizeTaskTitleKey(task.title);
  if (candidateKey && taskKey && candidateKey === taskKey) {
    return true;
  }

  const sameThread = isSameSourceThread(
    candidate.sourceEnvironmentId,
    candidate.sourceThreadId,
    task.sourceEnvironmentId,
    task.sourceThreadId,
  );
  const similarity = computeTitleSimilarity(candidate.title, task.title);

  if (sameThread || projectRelation === "same") {
    const contextText = [
      candidate.title,
      candidate.description ?? "",
      candidate.confirmedScope ?? "",
      candidate.rawInput ?? "",
    ].join("\n");
    if (
      mentionsTaskCode(contextText, task.code) &&
      (ALREADY_TRACKED_CARD_PATTERN.test(contextText) ||
        (similarity.shared >= 3 && similarity.overlap >= 0.5))
    ) {
      return true;
    }
  }

  if (sameThread) {
    return similarity.shared >= 3 && (similarity.overlap >= 0.75 || similarity.jaccard >= 0.6);
  }

  if (projectRelation === "same") {
    return similarity.shared >= 4 && (similarity.overlap >= 0.85 || similarity.jaccard >= 0.7);
  }

  return false;
}

export function buildThreadExtractPrompt(input: {
  readonly mode: ForkBoardExtractFromThreadMode;
  readonly threadTitle: string;
  readonly projectLabel: string | null;
  readonly transcript: string;
  readonly maxItems: number;
  readonly existingTasks?: ReadonlyArray<ForkBoardExistingTaskContext> | undefined;
}): string {
  const baseHeader = [
    `Thread title: ${input.threadTitle}`,
    input.projectLabel ? `Project: ${input.projectLabel}` : "",
    "Preserve the user's primary language (Chinese if the chat is in Chinese, English if English).",
    "Return ONLY valid JSON with no extra prose:",
    '{"items":[{"title":"short actionable title","description":"clear Markdown summary with key context from the chat","priority":"low|medium|high","taskKind":"feature|bug|improvement|chore|research","rawInput":"brief quote or origin context","confirmedScope":"agreed scope or details discussed","constraints":"constraints, risks, or open questions","acceptance":["checkable acceptance item"]}]}',
  ]
    .filter(Boolean)
    .join("\n");

  const modeRules =
    input.mode === "todos"
      ? [
          "Goal: Extract ONLY genuine, UNTRACKED future follow-up tasks or deferred ideas mentioned in this conversation.",
          "Rules:",
          `- Return at most ${input.maxItems} items.`,
          '- If everything discussed was already completed or is already tracked on the board, return {"items":[]}.',
          "- Never create an item for work that was already finished in this conversation.",
          "- Never create an item for work that ALREADY has a Kanban/board task card or was already created via board tools (e.g. a reply confirming a card like TE-1 was created), even if the feature itself is not implemented yet.",
          "- Never duplicate or rephrase anything listed under Already Tracked below.",
          "- Never turn in-progress validation, background checks, or immediate wrap-up steps of the current run (e.g. waiting for tests/checks to finish) into a backlog todo.",
          "- Preserve important context from the chat in description/confirmedScope/constraints so the card is self-contained when opened later.",
        ].join("\n")
      : [
          "Goal: Split the requirement, feature, or plan discussed in this project conversation into clear, independently executable Kanban subtasks.",
          "Rules:",
          `- Produce 2 to ${input.maxItems} well-scoped subtasks ordered logically (or fewer if the requirement is genuinely tiny).`,
          "- Ground each subtask in the actual architecture, files, or decisions discussed in the chat.",
          "- Include clear description, confirmedScope, constraints (if any), and 1-3 checkable acceptance criteria for each subtask.",
        ].join("\n");

  const existingBlock =
    input.mode === "todos" && input.existingTasks && input.existingTasks.length > 0
      ? [
          "Already Tracked (DO NOT duplicate or rephrase any of these):",
          ...input.existingTasks.slice(0, 40).map((item) => {
            const tags = [
              `task ${item.code}`,
              item.status,
              item.sameThread ? "this thread" : undefined,
            ]
              .filter(Boolean)
              .join(" | ");
            return `- [${tags}] ${item.title}`;
          }),
        ].join("\n")
      : "";

  return [baseHeader, modeRules, existingBlock, `Conversation excerpt:\n${input.transcript}`]
    .filter(Boolean)
    .join("\n\n");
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

function readTaskKind(value: unknown): ForkBoardTaskKind | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  if (VALID_TASK_KINDS.has(normalized)) {
    return normalized as ForkBoardTaskKind;
  }
  if (normalized === "feat") return "feature";
  if (normalized === "fix" || normalized === "defect") return "bug";
  if (normalized === "refactor" || normalized === "perf" || normalized === "enhancement") {
    return "improvement";
  }
  if (normalized === "docs" || normalized === "doc" || normalized === "maintenance") {
    return "chore";
  }
  if (normalized === "spike" || normalized === "investigation") return "research";
  return null;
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
  readonly taskKind: ForkBoardTaskKind | null;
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
    taskKind: readTaskKind(obj.taskKind),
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
    const dedupKey = normalizeTaskTitleKey(title);
    if (dedupKey && seenKeys.has(dedupKey)) continue;
    if (dedupKey) seenKeys.add(dedupKey);

    const description = readTrimmedString(record.description, 2_000);
    const rawInput = readTrimmedString(record.rawInput, 12_000);
    results.push({
      title,
      description,
      priority: readPriority(record.priority),
      taskKind:
        readTaskKind(record.taskKind) ??
        inferForkBoardTaskKind([title, description, rawInput].join("\n")),
      rawInput,
      confirmedScope: readTrimmedString(record.confirmedScope, 12_000),
      constraints: readTrimmedString(record.constraints, 12_000),
      acceptance: readAcceptanceItems(record.acceptance, `${idPrefix}-${index + 1}`),
    });
  }
  return results;
}
