// fork: command palette entries for Workspaces & Runtime manager.
import { useNavigate } from "@tanstack/react-router";
import { GhostIcon, LayersIcon } from "lucide-react";

import {
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
} from "../../components/CommandPalette.logic";
import { useT } from "../../hooks/useT";

export function useForkRuntimePaletteItems(): CommandPaletteActionItem[] {
  const t = useT();
  const navigate = useNavigate();

  return [
    {
      kind: "action",
      value: "action:fork:open-runtime-manager",
      title: t("Manage Worktrees & Runtime"),
      searchTerms: [
        "worktree",
        "branch",
        "cleanup",
        "ports",
        "runtime",
        "headless",
        "browser",
        "清理",
        "工作树",
        "端口",
        "无头浏览器",
        "运行环境",
      ],
      icon: <LayersIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/runtime" });
      },
    },
    {
      kind: "action",
      value: "action:fork:open-headless-browsers",
      title: t("Inspect Headless Test Browsers"),
      searchTerms: [
        "headless",
        "chromium",
        "playwright",
        "vitest",
        "browser",
        "orphan",
        "无头浏览器",
        "僵尸进程",
        "内存",
      ],
      icon: <GhostIcon className={ITEM_ICON_CLASS} />,
      run: async () => {
        await navigate({ to: "/runtime", search: { tab: "browsers" } });
      },
    },
  ];
}
