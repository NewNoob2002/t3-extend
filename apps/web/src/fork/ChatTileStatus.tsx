import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  hasUnseenCompletion,
  resolveThreadListRowStatus,
} from "@t3tools/client-runtime/state/thread-status";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";

import { resolveThreadLastVisitedAt, resolveThreadStatusPill } from "../components/Sidebar.logic";
import { resolveThreadRowTopStatus, TopStatusIcon } from "../components/sidebar/threadRowStatus";
import { SharedTooltipTrigger } from "../components/ui/shared-tooltip";
import { ThreadStatusLabel } from "../components/ThreadStatusIndicators";
import { cn } from "../lib/utils";
import { useQuietThreadShell } from "../state/entities";
import { useUiStateStore } from "../uiStateStore";

/**
 * The sidebar's status for a conversation, in a pane's header: the same decision
 * (`resolveThreadStatusPill`) and the same dot and words. Nothing when idle.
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
  return status === null ? null : <ThreadStatusLabel status={status} />;
}

/**
 * A tab's version of the same status: the sidebar row's icon and color (`resolveThreadRowTopStatus`
 * over `resolveThreadListRowStatus`), without words, which are in its tooltip and label. Nothing
 * when idle, so a tab with no status takes no room.
 */
export function ChatTabStatus(props: { readonly threadRef: ScopedThreadRef }) {
  const { threadRef } = props;
  const gt = useGT();
  const shell = useQuietThreadShell(threadRef);
  const localLastVisitedAt = useUiStateStore(
    (state) => state.threadLastVisitedAtById[scopedThreadKey(threadRef)],
  );
  if (shell === null) return null;
  const thread = {
    ...shell,
    lastVisitedAt: resolveThreadLastVisitedAt(shell.lastVisitedAt, localLastVisitedAt),
  };
  const status = resolveThreadListRowStatus(thread);
  const top = resolveThreadRowTopStatus(gt, {
    status,
    isUnread: hasUnseenCompletion(thread),
    // A wake-up belongs to the sidebar's snooze list, which a tab has no part in.
    isWoke: false,
    goalActive: shell.goal?.status === "active",
  });
  if (top === null) return null;
  const pulse = status === "preparing" || status === "working";
  return (
    <span data-chat-tab-status="" className="flex shrink-0 items-center pl-2">
      <SharedTooltipTrigger
        render={
          <span role="img" aria-label={top.label} className={cn("inline-flex", top.className)} />
        }
        label={top.label}
        side="bottom"
      >
        <TopStatusIcon
          icon={top.icon}
          className={cn("size-3.5", pulse && "motion-safe:animate-status-pulse")}
        />
      </SharedTooltipTrigger>
    </span>
  );
}
