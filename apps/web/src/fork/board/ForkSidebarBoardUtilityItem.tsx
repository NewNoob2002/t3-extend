// fork: bottom-left sidebar footer icon button for Project Board (placed right beside Usage).
import { useLocation, useNavigate } from "@tanstack/react-router";
import { LayoutDashboardIcon } from "lucide-react";

import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../../components/ui/sidebar";
import { useT } from "../../hooks/useT";
import { useBoardNeedsYouCount } from "./boardStore";

export function ForkSidebarBoardUtilityItem() {
  const t = useT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const needsYouCount = useBoardNeedsYouCount();

  const boardActive = pathname === "/board" || pathname === "/board/";
  const boardLabel = needsYouCount > 0 ? `${t("Board")} (${needsYouCount})` : t("Board");

  const handleClick = () => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to: "/board" });
  };

  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            aria-label={boardLabel}
            data-fork-board-utility=""
            isActive={boardActive}
            onClick={handleClick}
            size="icon"
          >
            <LayoutDashboardIcon />
          </SidebarMenuButton>
        }
        label={boardLabel}
      />
      {needsYouCount > 0 ? (
        <span
          aria-hidden
          className="pointer-events-none absolute right-1 top-1 size-2 rounded-full bg-warning ring-2 ring-sidebar"
        />
      ) : null}
    </SidebarMenuItem>
  );
}
