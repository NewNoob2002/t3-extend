// fork: command palette entries for Bot and the four-swimlane Project Board.
import { useLocation, useNavigate } from "@tanstack/react-router";
import { BotIcon, LayoutDashboardIcon, PlusIcon, UsersIcon } from "lucide-react";

import {
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
} from "../../components/CommandPalette.logic";
import { useT } from "../../hooks/useT";
import {
  useBoardCrews,
  useBoardUiStore,
  useBotAttentionStatus,
  useCanOperateBoard,
  useMasterBoardEnvironmentId,
} from "./boardStore";

export function useForkBoardPaletteItems(): CommandPaletteActionItem[] {
  const t = useT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const canOperate = useCanOperateBoard();
  const botAttention = useBotAttentionStatus();
  const crews = useBoardCrews(useMasterBoardEnvironmentId());

  return [
    {
      kind: "action",
      value: "action:fork:open-master-bot",
      title: t("Open Bot"),
      searchTerms: ["bot", "master", "coordinator", "主 bot", "助手"],
      icon: <BotIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        if (pathname === "/bot" || pathname === "/bot/") return;
        const store = useBoardUiStore.getState();
        if (botAttention.latestAttentionThreadId !== null) {
          store.setBotSelectedTopicId(botAttention.latestAttentionThreadId);
        }
        store.setBotDockOpen(true);
      },
    },
    {
      kind: "action",
      value: "action:fork:open-board",
      title: t("Open Project Board"),
      searchTerms: ["board", "kanban", "tasks", "swimlane", "看板", "项目看板"],
      icon: <LayoutDashboardIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/board" });
      },
    },
    ...(crews !== null
      ? [
          {
            kind: "action" as const,
            value: "action:fork:open-crews",
            title: t("Crews"),
            searchTerms: ["crew", "team", "roles", "团队"],
            icon: <UsersIcon className={ITEM_ICON_CLASS} />,
            run: async () => {
              useBoardUiStore.getState().setCrewsDialogOpen(true);
            },
          },
        ]
      : []),
    ...(canOperate
      ? [
          {
            kind: "action" as const,
            value: "action:fork:create-board-task",
            title: t("Create Board Task"),
            searchTerms: ["task", "board", "kanban", "new", "新建任务", "看板"],
            icon: <PlusIcon className={ITEM_ICON_CLASS} />,
            run: async () => {
              await navigate({ to: "/board" });
              useBoardUiStore.getState().openCreateDialog("todo");
            },
          },
        ]
      : []),
  ];
}
