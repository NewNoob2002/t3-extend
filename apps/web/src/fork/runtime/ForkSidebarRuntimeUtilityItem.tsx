// fork: bottom-left sidebar footer icon button for Workspaces & Runtime Manager (placed beside Board).
import { useLocation, useNavigate } from "@tanstack/react-router";
import { LayersIcon } from "lucide-react";

import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { SidebarMenuButton, SidebarMenuItem, useSidebarMobile } from "../../components/ui/sidebar";
import { useT } from "../../hooks/useT";
import { useFooterStatusToggle } from "../footerStatusStore";
import { useRuntimeAttentionCounts } from "./runtimeStore";

export function ForkSidebarRuntimeUtilityItem() {
  const t = useT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const visible = useFooterStatusToggle("runtimeUtility");
  const { orphanBrowsers, totalAttention } = useRuntimeAttentionCounts();

  if (!visible) return null;

  const active = pathname === "/runtime" || pathname === "/runtime/";
  const label =
    totalAttention > 0
      ? t("Workspaces & Runtime ({count})", { count: totalAttention })
      : t("Workspaces & Runtime");

  const handleClick = () => {
    if (isMobile) setOpenMobile(false);
    void navigate({ to: "/runtime" });
  };

  return (
    <SidebarMenuItem className="shrink-0">
      <SharedTooltipTrigger
        render={
          <SidebarMenuButton
            aria-label={label}
            data-fork-runtime-utility=""
            isActive={active}
            onClick={handleClick}
            size="icon"
          >
            <LayersIcon />
          </SidebarMenuButton>
        }
        label={label}
      />
      {orphanBrowsers > 0 ? (
        <span
          aria-hidden
          className="pointer-events-none absolute right-1 top-1 size-2 rounded-full bg-warning ring-2 ring-sidebar"
        />
      ) : null}
    </SidebarMenuItem>
  );
}
