import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { resolveThreadLastVisitedAt, resolveThreadStatusPill } from "../components/Sidebar.logic";
import { ThreadStatusLabel } from "../components/ThreadStatusIndicators";
import { useQuietThreadShell } from "../state/entities";
import { useUiStateStore } from "../uiStateStore";

/**
 * The sidebar's status dot for a conversation, in a pane's header: the same decision
 * (`resolveThreadStatusPill`) and the same dot, with the words in its tooltip. Nothing when idle.
 */
export function ChatTileStatus(props: { readonly threadRef: ScopedThreadRef }) {
  const { threadRef } = props;
  const shell = useQuietThreadShell(threadRef);
  const localLastVisitedAt = useUiStateStore(
    (state) => state.threadLastVisitedAtById[scopedThreadKey(threadRef)],
  );
  if (shell === null) return null;
  const status = resolveThreadStatusPill({
    thread: {
      ...shell,
      lastVisitedAt: resolveThreadLastVisitedAt(shell.lastVisitedAt, localLastVisitedAt),
    },
  });
  return status === null ? null : <ThreadStatusLabel status={status} compact />;
}
