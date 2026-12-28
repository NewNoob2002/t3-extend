// fork: the message that hands a board task to the Bot.
import type { ForkBoardTask } from "@t3tools/contracts";

const MAX_BOT_TOPIC_TITLE_LEN = 200;
const MAX_BOT_INITIAL_MESSAGE_LEN = 20_000;

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 1))}…`;
}

export function buildSendToBotTaskPrompt(
  task: Pick<
    ForkBoardTask,
    | "id"
    | "code"
    | "title"
    | "description"
    | "rawInput"
    | "confirmedScope"
    | "constraints"
    | "acceptance"
  >,
): { readonly title: string; readonly initialMessage: string } {
  const specLines = [
    `请帮我协调看板任务 ${task.code}「${task.title}」。`,
    task.description ? `摘要：${task.description}` : "",
    task.rawInput ? `原话：${task.rawInput}` : "",
    task.confirmedScope ? `已确认：${task.confirmedScope}` : "",
    task.constraints ? `约束与未决：${task.constraints}` : "",
    task.acceptance.length > 0
      ? `验收标准：\n${task.acceptance.map((item) => `- [${item.done ? "x" : " "}] ${item.text}`).join("\n")}`
      : "",
    `任务 ID：${task.id}。`,
  ].filter(Boolean);

  return {
    title: truncateText(`${task.code} ${task.title}`, MAX_BOT_TOPIC_TITLE_LEN),
    initialMessage: truncateText(specLines.join("\n\n"), MAX_BOT_INITIAL_MESSAGE_LEN),
  };
}
