// fork: command palette entries for Master Bot and the four-swimlane Project Board.
import { useNavigate } from "@tanstack/react-router";
import { BotIcon, KanbanIcon, PlusIcon } from "lucide-react";

import {
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
} from "../../components/CommandPalette.logic";
import { useT } from "../../hooks/useT";
import { useBoardUiStore, useCanOperateBoard } from "./boardStore";

export function useForkBoardPaletteItems(): CommandPaletteActionItem[] {
  const t = useT();
  const navigate = useNavigate();
  const canOperate = useCanOperateBoard();

  return [
    {
      kind: "action",
      value: "action:fork:open-master-bot",
      title: t("Open Master Bot"),
      searchTerms: ["bot", "master", "coordinator", "主 bot", "助手"],
      icon: <BotIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/bot" });
      },
    },
    {
      kind: "action",
      value: "action:fork:open-board",
      title: t("Open Project Board"),
      searchTerms: ["board", "kanban", "tasks", "swimlane", "看板", "项目看板"],
      icon: <KanbanIcon className={ITEM_ICON_CLASS} />,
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
