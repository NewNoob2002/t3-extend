// fork: the one line a pending request shows in thread rows and on board cards.
import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

const MAX_ASK_LENGTH = 160;

/** The first line with text in it, without Markdown markers. Code fences are skipped, not their code. */
export function requestAskLine(text: string | null | undefined): string | undefined {
  for (const line of (text ?? "").split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) continue;
    const plain = line
      .replace(/^[\s#>*+|`-]+/, "")
      .replaceAll("**", "")
      .replaceAll("`", "")
      .trim();
    if (plain.length === 0) continue;
    const characters = Array.from(plain);
    return characters.length > MAX_ASK_LENGTH
      ? `${characters
          .slice(0, MAX_ASK_LENGTH - 1)
          .join("")
          .trimEnd()}…`
      : plain;
  }
  return undefined;
}

/** Keep in step with the `pending_request_ask` column of the shell SQL, which reads the same fields. */
export function turnItemAskText(item: OrchestrationV2TurnItem | undefined): string | undefined {
  switch (item?.type) {
    case "user_input_request":
      return item.questions[0]?.question;
    case "approval_request":
      return item.prompt ?? item.reason;
    case "secret_request":
      return item.label;
    case "link_request":
      return item.reason;
    default:
      return undefined;
  }
}
