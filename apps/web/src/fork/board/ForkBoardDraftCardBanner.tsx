// fork: compact draft-composer banner displaying the attached board task card (expandable preview + one-click detach).
import { buildBoardTaskBriefMarkdown } from "@t3tools/client-runtime/fork/board/boardTasks";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  LayoutDashboardIcon,
  PaperclipIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import ChatMarkdown from "../../components/ChatMarkdown";
import { Button } from "../../components/ui/button";
import { useT } from "../../hooks/useT";
import type { DraftId } from "../../composerDraftStore";
import { BoardTaskKindBadge } from "./BoardTaskKindBadge";
import { useBoardDraftLinkStore } from "./boardDraftLinkStore";

interface ForkBoardDraftCardBannerProps {
  readonly draftId: DraftId | null;
}

export function ForkBoardDraftCardBanner({ draftId }: ForkBoardDraftCardBannerProps) {
  const t = useT();
  const attached = useBoardDraftLinkStore((state) =>
    draftId !== null ? (state.attachedByDraftId[draftId] ?? null) : null,
  );
  const detachTask = useBoardDraftLinkStore((state) => state.detachTask);
  const [expanded, setExpanded] = useState(false);

  if (attached === null || draftId === null) return null;

  const briefMarkdown = buildBoardTaskBriefMarkdown(attached);

  return (
    <div
      data-fork-board-draft-banner=""
      className="mx-auto mb-2 w-full max-w-3xl rounded-xl border border-border/70 bg-card/85 px-3 py-2 text-xs shadow-2xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <LayoutDashboardIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-mono text-2xs text-muted-foreground">{attached.code}</span>
          {attached.taskKind !== null ? <BoardTaskKindBadge kind={attached.taskKind} /> : null}
          <span className="truncate font-medium text-foreground">{attached.title}</span>
          {attached.attachments.length > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-2xs text-muted-foreground">
              <PaperclipIcon className="size-3" aria-hidden />
              {attached.attachments.length}
            </span>
          ) : null}
          <span className="hidden shrink-0 text-2xs text-muted-foreground/80 sm:inline">
            · {t("Links to this task when sent")}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
          >
            {expanded ? (
              <>
                <ChevronUpIcon className="size-3" />
                {t("Hide details")}
              </>
            ) : (
              <>
                <ChevronDownIcon className="size-3" />
                {t("View details")}
              </>
            )}
          </Button>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t("Detach task")}
            onClick={() => detachTask(draftId)}
          >
            <XIcon className="size-3.5 text-muted-foreground" />
          </Button>
        </div>
      </div>

      {expanded ? (
        <div className="mt-2 max-h-56 overflow-y-auto border-t border-border/60 pt-2 text-xs text-muted-foreground">
          <ChatMarkdown text={briefMarkdown} cwd={undefined} lineBreaks />
        </div>
      ) : null}
    </div>
  );
}
