// fork: local Markdown export of the complete visible timeline.
import {
  EnvironmentRequestInvalidError,
  type OrchestrationV2ThreadTranscript,
  type OrchestrationV2TurnItem,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";

import type { Translator } from "../i18n/index.ts";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "../state/runtime.ts";

const isInvalidRequest = Schema.is(EnvironmentRequestInvalidError);

function redact(text: string): string {
  return text
    .replace(/(https?:\/\/)[^\s/@]+@/gi, "$1[redacted]@")
    .replace(/\/api\/assets\/[\w.-]+\//g, "/api/assets/[redacted]/")
    .replace(/^([ \t]*(?:set-cookie|cookie|authorization):)[^\r\n]*/gim, "$1 [redacted]")
    .replace(
      /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g,
      "[redacted]",
    )
    .replace(/\b(Bearer|Authorization:[ \t]*Basic)[ \t]+[a-z0-9._~+/=-]+/gi, "$1 [redacted]")
    .replace(
      /(\b(?:[\w-]{1,48}[_-])?(?:api[_-]?key|token|password|passwd|secret|wsTicket|dpop|signature)["']?[ \t]*[:=][ \t]*|--(?:api[_-]?key|token|password|secret)[ \t]+)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^\s&#,;)"']+)/gi,
      "$1[redacted]",
    )
    .replace(/\b(?:sk-[\w-]{16,}|gh[pousr]_[\w-]{16,}|github_pat_[\w-]{16,})/g, "[redacted]");
}

function singleLine(text: string): string {
  return text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[\\*_~#`<>[\]!]/g, "\\$&");
}

function fileName(title: string): string {
  // A fixed prefix also avoids Windows device names. 56 code points fit within 224 UTF-8 bytes.
  const stem = title.slice(0, 112).replace(/[^\p{L}\p{M}\p{N}_-]+/gu, "-");
  const slug = Array.from(stem)
    .slice(0, 56)
    .join("")
    .replace(/^-+|-+$/g, "");
  return slug ? `thread-${slug}.md` : "thread.md";
}

// A stopped reply can end mid-fence. Keep later messages outside its code block.
function messageMarkdown(text: string): string {
  const body = redact(text).replace(/\r\n?/g, "\n").trimEnd();
  let open = "";
  for (const match of body.matchAll(/^ {0,3}(`{3,}|~{3,})([^\n]*)/gm)) {
    const marker = match[1]!;
    const info = match[2]!;
    if (!open) {
      if (marker[0] !== "`" || !info.includes("`")) open = marker;
    } else if (marker[0] === open[0] && marker.length >= open.length && !info.trim()) {
      open = "";
    }
  }
  return open ? `${body}\n${open}` : body;
}

// Never serialize arbitrary tool payloads, results, reasoning, diffs or attachment sources.
function workSummary(
  item: OrchestrationV2TurnItem,
  t: Translator,
  statuses: Record<OrchestrationV2TurnItem["status"], string>,
) {
  switch (item.type) {
    case "assistant_message":
      return { label: t("Progress update"), detail: item.text };
    case "command_execution":
      return { label: t("Command"), detail: item.input };
    case "file_change":
      return { label: t("File change"), detail: item.fileName };
    case "file_search":
      return { label: t("File search"), detail: item.pattern };
    case "web_search":
      return { label: t("Web search"), detail: item.patterns?.join("\n") };
    case "dynamic_tool":
      return { label: t("Tool call"), detail: item.toolName };
    case "todo_list":
      return {
        label: t("Task list"),
        detail: item.steps.map((step) => `[${statuses[step.status]}] ${step.text}`).join("\n"),
      };
    case "subagent":
      return { label: t("Subagent") };
    case "approval_request":
      return { label: t("Approval request") };
    case "error":
      return { label: t("Error") };
    default:
      return null;
  }
}

function workBlock(detail: string) {
  const text = redact(detail).replace(/\r\n?/g, "\n").trimEnd();
  let width = 3;
  for (const match of text.matchAll(/^ {0,3}(`{3,})/gm)) {
    width = Math.max(width, match[1]!.length + 1);
  }
  const fence = "`".repeat(width);
  return `${fence}\n${text}\n${fence}`;
}

export function threadMarkdown(
  transcript: OrchestrationV2ThreadTranscript,
  includeWork: boolean,
  t: Translator,
) {
  const title = redact(transcript.title);
  const blocks = [`# ${singleLine(title) || t("Thread")}`];
  const statuses = {
    idle: t("Idle"),
    pending: t("Pending"),
    running: t("Running"),
    waiting: t("Waiting"),
    completed: t("Completed"),
    failed: t("Failed"),
    cancelled: t("Cancelled"),
    interrupted: t("Interrupted"),
  };
  let inWork = false;
  for (const { item } of transcript.items) {
    if (
      item.type === "user_message" &&
      (item.idleCompaction || item.workflowScript || item.createdBy === "system")
    ) {
      continue;
    }
    if (
      item.type === "user_message" ||
      (item.type === "assistant_message" && item.phase !== "commentary") ||
      item.type === "proposed_plan"
    ) {
      const plan = item.type === "proposed_plan";
      const body = messageMarkdown(plan ? item.markdown : item.text);
      const attachments = plan ? [] : (item.attachments ?? []);
      if (!body && !attachments.length) continue;
      const author =
        item.type === "user_message" && item.createdBy === "user" ? t("You") : t("Agent");
      blocks.push(
        `## ${plan ? t("Plan") : author} · ${DateTime.formatIso(item.startedAt ?? item.updatedAt)}`,
      );
      if (body) blocks.push(body);
      for (const attachment of attachments) {
        const name = redact(attachment.name).split(/[\\/]/).at(-1) ?? "";
        blocks.push(`- ${t("Attachment")} · ${singleLine(name)}`);
      }
      inWork = false;
      continue;
    }
    if (!includeWork) continue;
    const work = workSummary(item, t, statuses);
    if (!work) continue;
    if (!inWork) blocks.push(`### ${t("Work log")}`);
    inWork = true;
    blocks.push(
      `**${work.label}** · ${statuses[item.status]} · ${DateTime.formatIso(item.startedAt ?? item.updatedAt)}`,
    );
    if (work.detail) blocks.push(workBlock(work.detail));
  }
  return blocks.length === 1
    ? null
    : { name: fileName(title), contents: `${blocks.join("\n\n")}\n` };
}

export async function exportThreadMarkdown(options: {
  thread: ScopedThreadRef;
  includeWork: boolean;
  t: Translator;
  signal: AbortSignal;
  load: (
    request: {
      environmentId: ScopedThreadRef["environmentId"];
      input: { threadId: ScopedThreadRef["threadId"] };
    },
    call: { signal: AbortSignal },
  ) => Promise<AtomCommandResult<OrchestrationV2ThreadTranscript, unknown>>;
  save: (name: string, contents: string) => Promise<boolean>;
}): Promise<string | null> {
  const { thread, includeWork, signal, load, save, t } = options;
  if (signal.aborted) return null;
  const result = await load(
    { environmentId: thread.environmentId, input: { threadId: thread.threadId } },
    { signal },
  );
  if (signal.aborted || isAtomCommandInterrupted(result)) return null;
  if (result._tag === "Failure") {
    const error = squashAtomCommandFailure(result);
    return isInvalidRequest(error) && error.reason === "thread_transcript_too_large"
      ? t("The full thread exceeds the server’s export size limit.")
      : t("Could not read this thread. Check your connection and read access.");
  }
  try {
    const file = threadMarkdown(result.value, includeWork, t);
    if (!file) return t("This thread has no messages to export.");
    if (await save(file.name, file.contents)) return null;
  } catch {
    // Platform errors may contain local paths or signed URLs.
  }
  return t("Could not save or share the Markdown file. Try again.");
}
