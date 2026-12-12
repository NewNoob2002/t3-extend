import {
  resolveThreadListRowStatus,
  type ThreadListStatus,
} from "@t3tools/client-runtime/state/thread-status";

import { composerDraftHasUserContent, useComposerDraftStore } from "../composerDraftStore";
import { readThreadShell } from "../state/entities";
import type { ThreadRouteTarget } from "../threadRoutes";

const BUSY_STATUSES: ReadonlySet<ThreadListStatus> = new Set<ThreadListStatus>([
  "preparing",
  "working",
  "waiting",
  "approval",
  "input",
  "request",
]);

/**
 * A tab that closing would cost something: its conversation is running or waits for the user
 * (approval, input, a guest request), or its draft holds text that was not sent.
 */
export function isChatTabBusy(target: ThreadRouteTarget): boolean {
  if (target.kind === "draft") {
    return composerDraftHasUserContent(
      useComposerDraftStore.getState().getComposerDraft(target.draftId),
    );
  }
  const shell = readThreadShell(target.threadRef);
  return shell !== null && BUSY_STATUSES.has(resolveThreadListRowStatus(shell));
}
