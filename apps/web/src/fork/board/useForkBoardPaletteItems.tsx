// fork: command palette entries for Bot and the four-swimlane Project Board.
import { useLocation, useNavigate } from "@tanstack/react-router";
import { BotIcon, LayoutDashboardIcon, PlusIcon } from "lucide-react";

import {
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
} from "../../components/CommandPalette.logic";
import { useT } from "../../hooks/useT";
import { useBoardUiStore, useBotAttentionStatus, useCanOperateBoard } from "./boardStore";

export function useForkBoardPaletteItems(): CommandPaletteActionItem[] {
  const t = useT();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const canOperate = useCanOperateBoard();
  const botAttention = useBotAttentionStatus();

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
