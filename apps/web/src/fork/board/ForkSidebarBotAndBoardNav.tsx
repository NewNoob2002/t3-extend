// fork: compact single-row side-by-side sidebar entry for Bot (with attention dot & floating dock) and Board.
import { useLocation, useNavigate } from "@tanstack/react-router";
import { BotIcon, KanbanIcon } from "lucide-react";

import { useSidebarMobile } from "../../components/ui/sidebar";
import { useT } from "../../hooks/useT";
import { cn } from "../../lib/utils";
import { useBoardNeedsYouCount, useBoardUiStore, useBotAttentionStatus } from "./boardStore";

export function ForkSidebarBotAndBoardNav() {
  const t = useT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const needsYouCount = useBoardNeedsYouCount();
  const botAttention = useBotAttentionStatus();
  const botDockOpen = useBoardUiStore((state) => state.botDockOpen);
  const toggleBotDock = useBoardUiStore((state) => state.toggleBotDock);
  const setBotSelectedTopicId = useBoardUiStore((state) => state.setBotSelectedTopicId);

  const botRouteActive = pathname === "/bot" || pathname === "/bot/";
  const botActive = botRouteActive || botDockOpen;
  const boardActive = pathname === "/board" || pathname === "/board/";

  const handleBotClick = () => {
    if (isMobile) setOpenMobile(false);
    if (botRouteActive) return;
    if (!botDockOpen && botAttention.latestAttentionThreadId !== null) {
      setBotSelectedTopicId(botAttention.latestAttentionThreadId);
    }
    toggleBotDock();
  };

  const handleBoardClick = () => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to: "/board" });
  };

  return (
    <div
      data-fork-bot-board-nav=""
      className="mb-1.5 grid grid-cols-2 gap-1 border-b border-sidebar-border/60 pb-2"
    >
      <button
        type="button"
        data-active={botActive ? "true" : undefined}
        onClick={handleBotClick}
        className={cn(
          "flex h-7 min-w-0 items-center justify-between gap-1.5 rounded-md px-2 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          botActive
            ? "bg-accent font-medium text-accent-foreground"
            : "text-sidebar-foreground/80 hover:bg-accent/60 hover:text-sidebar-foreground",
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <BotIcon className="size-3.5 shrink-0 opacity-80" />
          <span className="truncate">{t("Bot")}</span>
        </span>
        {botAttention.hasAttention ? (
          <span
            aria-label={t("Bot has new updates")}
            className="size-2 shrink-0 rounded-full bg-warning"
          />
        ) : botAttention.isWorking ? (
          <span
            aria-label={t("Bot is working")}
            className="size-1.5 shrink-0 rounded-full bg-info"
          />
        ) : null}
      </button>

      <button
        type="button"
        data-active={boardActive ? "true" : undefined}
        onClick={handleBoardClick}
        className={cn(
          "flex h-7 min-w-0 items-center justify-between gap-1.5 rounded-md px-2 text-left text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          boardActive
            ? "bg-accent font-medium text-accent-foreground"
            : "text-sidebar-foreground/80 hover:bg-accent/60 hover:text-sidebar-foreground",
        )}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <KanbanIcon className="size-3.5 shrink-0 opacity-80" />
          <span className="truncate">{t("Board")}</span>
        </span>
        {needsYouCount > 0 ? (
          <span
            aria-label={t("Needs review", undefined, "board")}
            className="inline-flex h-4 min-w-4 shrink-0 items-center justify-center rounded-full bg-warning/15 px-1 font-mono text-3xs font-medium text-warning"
          >
            {needsYouCount}
          </span>
        ) : null}
      </button>
    </div>
  );
}
