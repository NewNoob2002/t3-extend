// fork: embedded live mini chat view hosted inside the board slide-over drawer.
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { ArrowUpRightIcon } from "lucide-react";

import ChatView from "../../components/ChatView";
import { PoppedOutThreadState } from "../../components/ThreadPopoutHost";
import { BackgroundThreadContext } from "../../components/chat/backgroundThread";
import { Button } from "../../components/ui/button";
import { ComposerHandleContext } from "../../composerHandleContext";
import { useT } from "../../hooks/useT";
import type { SideChatParentPanel } from "../../lib/sideChatPane";
import { useQuietThreadShell } from "../../state/entities";
import { useEnvironmentShellHasSnapshot } from "../../state/shell";
import { useThreadPopout } from "../../threadPopoutStore";

interface ForkBoardMiniChatProps {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly onJumpToThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
}

export function ForkBoardMiniChat({
  environmentId,
  threadId,
  onJumpToThread,
}: ForkBoardMiniChatProps) {
  const t = useT();
  const threadRef = scopeThreadRef(environmentId, threadId);
  const shell = useQuietThreadShell(threadRef);
  const snapshotLoaded = useEnvironmentShellHasSnapshot(environmentId);
  const poppedOut = useThreadPopout(threadRef) !== undefined;
  const openFull = () => onJumpToThread(environmentId, threadId);
  // Diffs and shell commands belong to the full workspace page, so clicking them opens it.
  const panel: SideChatParentPanel = {
    hostRef: threadRef,
    openToolDiff: openFull,
    runShellCommand: openFull,
  };

  if (poppedOut) {
    return (
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <PoppedOutThreadState threadRef={threadRef} />
      </div>
    );
  }

  if (shell === null) {
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-xs text-muted-foreground">
        <p role="status">
          {snapshotLoaded ? t("This thread is unavailable or offline.") : t("Loading chat…")}
        </p>
        <Button size="xs" variant="outline" onClick={openFull}>
          <ArrowUpRightIcon className="size-3.5" />
          {t("Open full page")}
        </Button>
      </div>
    );
  }

  return (
    // data-side-chat-pane scopes composer keyboard events to this embedded drawer chat.
    <div data-side-chat-pane className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <BackgroundThreadContext value>
        <ComposerHandleContext value={null}>
          <ChatView
            key={`${environmentId}:${threadId}`}
            environmentId={environmentId}
            threadId={threadId}
            routeKind="server"
            reserveTitleBarControlInset={false}
            embedded={panel}
          />
        </ComposerHandleContext>
      </BackgroundThreadContext>
    </div>
  );
}
