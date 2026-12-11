import type { AnyRouter } from "@tanstack/react-router";

import type { ThreadRouteTarget } from "../threadRoutes";
import { targetKey } from "./chatTabs.logic";
import { navigateToTabTarget } from "./chatTabsNavigation";
import { useChatTabsStore } from "./chatTabsStore";

const go = (
  router: AnyRouter,
  target: ThreadRouteTarget | null,
  newTab = false,
  replace = false,
) => {
  if (target !== null) void navigateToTabTarget(router, target, { newTab, replace });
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

/**
 * Takes the tabs showing `targets` out of the list because their conversations no longer exist.
 * When the current tab goes, the route moves to its neighbor, so a caller that would send the
 * route elsewhere (a fallback after a delete) must leave that to this. True when it did.
 */
export function retireChatTabs(router: AnyRouter, targets: readonly ThreadRouteTarget[]): boolean {
  const keys = new Set(targets.map(targetKey));
  const { tabs, close } = useChatTabsStore.getState();
  const ids = tabs.filter((tab) => keys.has(targetKey(tab.target))).map((tab) => tab.id);
  if (ids.length === 0) return false;
  // A conversation that is gone is not worth reopening, so it is not remembered.
  return go(router, close(ids, false), false, true);
}
