import type { AnyRouter } from "@tanstack/react-router";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { isRightPanelOpen } from "../rightPanelStore";
import { registerCommands, type CommandHandlers } from "../shortcuts/dispatcher";
import { resolveThreadRouteRef, resolveThreadRouteTarget } from "../threadRoutes";
import {
  closeCurrentChatTab,
  cycleChatTab,
  jumpToChatTab,
  toggleChatTabsTiled,
} from "./chatTabsActions";
import { useChatTabsStore } from "./chatTabsStore";

const routeParams = (router: AnyRouter) => router.state.matches.at(-1)?.params ?? {};

function isRoutePanelOpen(router: AnyRouter): boolean {
  const threadRef = resolveThreadRouteRef(routeParams(router));
  return threadRef !== null && isRightPanelOpen(threadRef);
}

/** The chat tab commands, live while a conversation is on screen. Returns the undo. */
export function registerChatTabCommands(router: AnyRouter): () => void {
  const run = (action: () => boolean) => (event: KeyboardEvent) => {
    if (event.repeat || event.isComposing || !action()) return false;
    event.preventDefault();
    event.stopPropagation();
  };
  const commands: CommandHandlers = {
    "chatTab.close": run(() => closeCurrentChatTab(router)),
    // The chord is the right panel's first. A saved keybindings file can order the two rules either
    // way, so Cmd+W is answered here too: the panel keeps it while it is open, the chat tab gets it after.
    "rightPanel.close": run(() => !isRoutePanelOpen(router) && closeCurrentChatTab(router)),
    "chatTab.next": run(() => cycleChatTab(router, 1)),
    "chatTab.previous": run(() => cycleChatTab(router, -1)),
    "chatTab.toggleTiled": run(toggleChatTabsTiled),
    "chatTab.jump.1": run(() => jumpToChatTab(router, 0)),
    "chatTab.jump.2": run(() => jumpToChatTab(router, 1)),
    "chatTab.jump.3": run(() => jumpToChatTab(router, 2)),
    "chatTab.jump.4": run(() => jumpToChatTab(router, 3)),
    "chatTab.jump.5": run(() => jumpToChatTab(router, 4)),
    "chatTab.jump.6": run(() => jumpToChatTab(router, 5)),
  };
  return registerCommands(commands, {
    // Captured, so Ctrl+Tab and Cmd+W act before a focused editor or terminal takes the key.
    capture: true,
    when: (event) =>
      !isCommandPaletteOpen() &&
      resolveThreadRouteTarget(routeParams(router)) !== null &&
      !(event.target instanceof HTMLElement && event.target.closest("[data-keybinding-capture]")),
    context: () => ({
      chatTabsOpen: useChatTabsStore.getState().tabs.length >= 2,
      rightPanelOpen: isRoutePanelOpen(router),
    }),
  });
}
