// fork: subtle chat-header board actions menu (extract todos, split into tasks, jump to board) — hidden on Master Bot threads.
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  FORK_BOT_PROJECT_ID_PREFIX,
  type ForkBoardExtractFromThreadMode,
  type ForkBoardExtractFromThreadResult,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { LayoutDashboardIcon, ListTodoIcon, SplitIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { useT } from "../../hooks/useT";
import { useQuietThreadShell } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { ForkBoardExtractDialog } from "./ForkBoardExtractDialog";
import {
  forkBoardCommands,
  useCanOperateBoard,
  useThreadPendingSuggestionsCount,
} from "./boardStore";

interface ForkBoardChatActionsButtonProps {
  readonly threadRef: ScopedThreadRef;
}

export function ForkBoardChatActionsButton({ threadRef }: ForkBoardChatActionsButtonProps) {
  const t = useT();
  const navigate = useNavigate();
  const thread = useQuietThreadShell(threadRef);
  const canOperate = useCanOperateBoard();
  const pendingSuggestionsCount = useThreadPendingSuggestionsCount(
    threadRef.environmentId,
    threadRef.threadId,
  );
  const extractFromThread = useAtomCommand(forkBoardCommands.extractFromThread, {
    reportFailure: false,
  });

  const [dialogOpen, setDialogOpen] = useState(false);
  const [mode, setMode] = useState<ForkBoardExtractFromThreadMode>("todos");
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<ForkBoardExtractFromThreadResult | null>(null);

  if (!canOperate) return null;
  if (thread?.projectId.startsWith(FORK_BOT_PROJECT_ID_PREFIX)) return null;

  const runExtract = async (nextMode: ForkBoardExtractFromThreadMode) => {
    setMode(nextMode);
    setResult(null);
    setErrorMessage(null);
    setLoading(true);
    setDialogOpen(true);

    const response = await extractFromThread({
      environmentId: threadRef.environmentId,
      input: {
        threadId: threadRef.threadId,
        mode: nextMode,
      },
    });
    setLoading(false);
    if (response._tag === "Success") {
      setResult(response.value);
      return;
    }
    if (!isAtomCommandInterrupted(response)) {
      const failure = squashAtomCommandFailure(response);
      setErrorMessage(failure instanceof Error ? failure.message : String(failure));
    }
  };

  return (
    <>
      <Menu>
        <SharedTooltipTrigger
          render={
            <MenuTrigger
              render={
                <Button
                  aria-label={t("Board actions")}
                  size="icon-xs"
                  variant="ghost"
                  className="relative shrink-0"
                />
              }
            />
          }
          label={t("Board actions")}
        >
          <LayoutDashboardIcon className="size-3.5 text-muted-foreground" />
          {pendingSuggestionsCount > 0 ? (
            <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-warning" />
          ) : null}
        </SharedTooltipTrigger>

        <MenuPopup align="end">
          <MenuItem onClick={() => void runExtract("todos")}>
            <ListTodoIcon className="size-3.5" />
            {t("Extract todos from chat")}
          </MenuItem>
          <MenuItem onClick={() => void runExtract("split")}>
            <SplitIcon className="size-3.5" />
            {t("Split into tasks")}
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={() => void navigate({ to: "/board" })}>
            <LayoutDashboardIcon className="size-3.5" />
            {pendingSuggestionsCount > 0
              ? t("Open Project Board ({count} suggestions)", { count: pendingSuggestionsCount })
              : t("Open Project Board")}
          </MenuItem>
        </MenuPopup>
      </Menu>

      <ForkBoardExtractDialog
        open={dialogOpen}
        mode={mode}
        loading={loading}
        errorMessage={errorMessage}
        result={result}
        onOpenChange={setDialogOpen}
      />
    </>
  );
}
