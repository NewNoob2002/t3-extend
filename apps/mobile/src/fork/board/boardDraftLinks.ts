// fork: a chat started from a board card is linked to it, and the card moves to Doing, once it is sent.
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ForkBoardTask, ThreadId } from "@t3tools/contracts";

import { appAtomRegistry } from "../../state/atom-registry";
import { boardCommands } from "./boardState";

interface BoardDraftLink {
  readonly environmentId: EnvironmentId;
  readonly task: Pick<ForkBoardTask, "id" | "stage" | "links">;
}

// Kept for this run of the app only: a draft sent after a restart still goes out, just unlinked.
const linksByDraftKey = new Map<string, BoardDraftLink>();

export function rememberBoardDraft(draftKey: string, link: BoardDraftLink): void {
  linksByDraftKey.set(draftKey, link);
}

/** `onFailure` runs when the chat was sent but its card could not be updated. */
export async function linkBoardTaskOnSend(
  draftKey: string,
  thread: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
  onFailure: () => void,
): Promise<void> {
  const link = linksByDraftKey.get(draftKey);
  if (link === undefined) return;
  linksByDraftKey.delete(draftKey);
  const { environmentId, task } = link;
  const linked = await runAtomCommand(
    appAtomRegistry,
    boardCommands.linkThread,
    {
      environmentId,
      input: {
        taskId: task.id,
        environmentId: thread.environmentId,
        threadId: thread.threadId,
        role: task.links.length === 0 ? "primary" : "subtask",
      },
    },
    { reportFailure: false },
  );
  if (linked._tag !== "Success") return onFailure();
  if (task.stage !== "todo" && task.stage !== "idea") return;
  const moved = await runAtomCommand(
    appAtomRegistry,
    boardCommands.moveStage,
    { environmentId, input: { taskId: task.id, stage: "doing" } },
    { reportFailure: false },
  );
  if (moved._tag !== "Success") onFailure();
}
