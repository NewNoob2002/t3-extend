import type { AnyRouter } from "@tanstack/react-router";

import type { ThreadRouteTarget } from "../threadRoutes";
import { navigateToTabTarget } from "./chatTabsNavigation";
import { useChatTabsStore } from "./chatTabsStore";

const go = (router: AnyRouter, target: ThreadRouteTarget | null, newTab = false) => {
  if (target !== null) void navigateToTabTarget(router, target, { newTab });
  return target !== null;
};

/** Closes the current tab and moves to its neighbor. False when it is the only one. */
export function closeCurrentChatTab(router: AnyRouter): boolean {
  const { activeId, tabs, close } = useChatTabsStore.getState();
  if (activeId === null || tabs.length < 2) return false;
  return go(router, close([activeId]));
}

export function cycleChatTab(router: AnyRouter, step: 1 | -1): boolean {
  return go(router, useChatTabsStore.getState().cycle(step));
}

/** `index` counts from zero in tab order, which is also pane order while tiled. */
export function jumpToChatTab(router: AnyRouter, index: number): boolean {
  const tab = useChatTabsStore.getState().tabs[index];
  return tab !== undefined && go(router, useChatTabsStore.getState().select(tab.id));
}

export function reopenChatTab(router: AnyRouter): boolean {
  return go(router, useChatTabsStore.getState().reopen(), true);
}

export function toggleChatTabsTiled(): boolean {
  const { tabs, tiled, setTiled } = useChatTabsStore.getState();
  if (tabs.length < 2) return false;
  setTiled(!tiled);
  return true;
}
