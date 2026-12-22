import { useRouter } from "@tanstack/react-router";
import { useGT } from "gt-react";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  EyeIcon,
  EyeOffIcon,
  LayoutGridIcon,
  RotateCcwIcon,
  XIcon,
} from "lucide-react";

import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "../components/CommandPalette.logic";
import { tabStripShouldShow } from "./chatTabs.logic";
import {
  closeCurrentChatTab,
  cycleChatTab,
  reopenChatTab,
  toggleChatTabsTiled,
} from "./chatTabsActions";
import { chatTabReopenPending, useChatTabsStore } from "./chatTabsStore";

/** Palette entries for chat tabs; they appear once there is more than one tab to act on. */
export function useChatTabsPaletteItems(): CommandPaletteActionItem[] {
  const gt = useGT();
  const router = useRouter();
  const tabs = useChatTabsStore((state) => state.tabs);
  const tabCount = tabs.length;
  const activePinned = useChatTabsStore(
    (state) => state.tabs.find((tab) => tab.id === state.activeId)?.pinned === true,
  );
  const tiled = useChatTabsStore((state) => state.tiled);
  const showProjectIcons = useChatTabsStore((state) => state.showProjectIcons);
  const canReopen = useChatTabsStore(() => chatTabReopenPending());
  const items: CommandPaletteActionItem[] = [];
  if (tabCount >= 2) {
    items.push(
      {
        kind: "action",
        value: "action:chat-tabs:tile",
        title: tiled ? gt`Restore chat tabs` : gt`Tile chat tabs`,
        searchTerms: ["tile", "tiles", "grid", "split", "panes", "tabs", "restore", "平铺"],
        icon: <LayoutGridIcon className={ITEM_ICON_CLASS} />,
        shortcutCommand: "chatTab.toggleTiled",
        run: async () => {
          toggleChatTabsTiled();
        },
      },
      ...(activePinned
        ? []
        : [
            {
              kind: "action" as const,
              value: "action:chat-tabs:close",
              title: gt`Close chat tab`,
              searchTerms: ["close", "tab", "chat"],
              icon: <XIcon className={ITEM_ICON_CLASS} />,
              shortcutCommand: "chatTab.close" as const,
              run: async () => {
                closeCurrentChatTab(router);
              },
            },
          ]),
      {
        kind: "action",
        value: "action:chat-tabs:next",
        title: gt`Next chat tab`,
        searchTerms: ["next", "tab", "chat", "switch"],
        icon: <ArrowRightIcon className={ITEM_ICON_CLASS} />,
        shortcutCommand: "chatTab.next",
        run: async () => {
          cycleChatTab(router, 1);
        },
      },
      {
        kind: "action",
        value: "action:chat-tabs:previous",
        title: gt`Previous chat tab`,
        searchTerms: ["previous", "tab", "chat", "switch"],
        icon: <ArrowLeftIcon className={ITEM_ICON_CLASS} />,
        shortcutCommand: "chatTab.previous",
        run: async () => {
          cycleChatTab(router, -1);
        },
      },
    );
  }
  if (tabStripShouldShow(tabs)) {
    items.push({
      kind: "action",
      value: "action:chat-tabs:toggle-project-icons",
      title: showProjectIcons ? gt`Hide tab project icons` : gt`Show tab project icons`,
      searchTerms: ["project", "icon", "icons", "tab", "tabs", "hide", "show", "项目", "图标"],
      icon: showProjectIcons ? (
        <EyeOffIcon className={ITEM_ICON_CLASS} />
      ) : (
        <EyeIcon className={ITEM_ICON_CLASS} />
      ),
      run: async () => {
        useChatTabsStore.getState().setShowProjectIcons(!showProjectIcons);
      },
    });
  }
  if (canReopen) {
    items.push({
      kind: "action",
      value: "action:chat-tabs:reopen",
      title: gt`Reopen closed chat tab`,
      searchTerms: ["reopen", "closed", "tab", "chat", "undo"],
      icon: <RotateCcwIcon className={ITEM_ICON_CLASS} />,
      shortcutCommand: "view.reopenClosed",
      run: async () => {
        reopenChatTab(router);
      },
    });
  }
  return items;
}
