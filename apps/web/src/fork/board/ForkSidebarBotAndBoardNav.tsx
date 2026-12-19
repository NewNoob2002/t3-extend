// fork: compact top sidebar entries for Master Bot and the four-swimlane Project Board.
import { useLocation, useNavigate } from "@tanstack/react-router";
import { BotIcon, KanbanIcon } from "lucide-react";

import { useSidebarMobile } from "../../components/ui/sidebar";
import { useT } from "../../hooks/useT";
import { cn } from "../../lib/utils";
import { useProjectedBoard } from "./boardStore";

export function ForkSidebarBotAndBoardNav() {
  const t = useT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const { projection } = useProjectedBoard();

  const botActive = pathname === "/bot" || pathname === "/bot/";
  const boardActive = pathname === "/board" || pathname === "/board/";

  const go = (to: "/bot" | "/board") => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to });
  };

  return (
    <div
      data-fork-bot-board-nav=""
      className="mb-1.5 flex flex-col gap-0.5 border-b border-sidebar-border/60 pb-2"
    >
      <button
        type="button"
        data-active={botActive ? "true" : undefined}
        onClick={() => go("/bot")}
        className={cn(
          "flex h-7 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          botActive
            ? "bg-accent font-medium text-accent-foreground"
            : "text-sidebar-foreground/80 hover:bg-accent/60 hover:text-sidebar-foreground",
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <BotIcon className="size-3.5 shrink-0 opacity-80" />
          <span className="truncate">{t("Master Bot")}</span>
        </span>
      </button>

      <button
        type="button"
        data-active={boardActive ? "true" : undefined}
        onClick={() => go("/board")}
        className={cn(
          "flex h-7 w-full items-center justify-between gap-2 rounded-md px-2 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          boardActive
            ? "bg-accent font-medium text-accent-foreground"
            : "text-sidebar-foreground/80 hover:bg-accent/60 hover:text-sidebar-foreground",
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <KanbanIcon className="size-3.5 shrink-0 opacity-80" />
          <span className="truncate">{t("Board")}</span>
        </span>
        {projection.needsYouCount > 0 ? (
          <span
            aria-label={t("Needs you", undefined, "board")}
            className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-warning/15 px-1 font-mono text-3xs font-medium text-warning"
          >
            {projection.needsYouCount}
          </span>
        ) : null}
      </button>
    </div>
  );
}
