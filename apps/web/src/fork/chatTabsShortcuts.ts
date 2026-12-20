import type { AnyRouter } from "@tanstack/react-router";

import { createKeybindingShortcutMatcher } from "@t3tools/shared/keybindings";
import { getKeyboardLayoutMap } from "@t3tools/shared/keyboardLayout";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import { OPEN_LAYER } from "../components/chat/useChatShortcuts";
import { useComposerDraftStore } from "../composerDraftStore";
import { isContextMenuOpen } from "../contextMenuFallback";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { isRightPanelOpen } from "../rightPanelStore";
import { primaryServerKeybindingsAtom } from "../state/server";
import { registerCommands, type CommandHandlers } from "../shortcuts/dispatcher";
import { resolveThreadRouteTarget } from "../threadRoutes";
import {
  closeCurrentChatTab,
  cycleChatTab,
  jumpToChatTab,
  toggleChatTabsTiled,
} from "./chatTabsActions";
import { useChatTabsStore } from "./chatTabsStore";

const routeParams = (router: AnyRouter) => router.state.matches.at(-1)?.params ?? {};

/** The conversation the route shows, with a draft read through the thread it will become. */
function routeThreadRef(router: AnyRouter): ScopedThreadRef | null {
  const target = resolveThreadRouteTarget(routeParams(router));
  if (target === null) return null;
  if (target.kind === "server") return target.threadRef;
  const draft = useComposerDraftStore.getState().getDraftSession(target.draftId);
  return draft ? scopeThreadRef(draft.environmentId, draft.threadId) : null;
}

function isRoutePanelOpen(router: AnyRouter): boolean {
  const threadRef = routeThreadRef(router);
  return threadRef !== null && isRightPanelOpen(threadRef);
}

/** A menu, dialog or popover is open: the key belongs to it, as it does for the right panel's close. */
const isLayerOpen = () => document.querySelector(OPEN_LAYER) !== null || isContextMenuOpen();

/**
 * Whether the chord is one of the user's chat tab close shortcuts. Another rule for the same chord
 * can sit after it and win the lookup, so this reads the rules of the command itself.
 */
function isCloseTabChord(event: KeyboardEvent): boolean {
  const matcher = createKeybindingShortcutMatcher(
    event,
    navigator.platform,
    getKeyboardLayoutMap(),
  );
  return appAtomRegistry
    .get(primaryServerKeybindingsAtom)
    .some((binding) => binding.command === "chatTab.close" && matcher.matches(binding.shortcut));
}

/** The chat tab commands, live while a conversation is on screen. Returns the undo. */
export function registerChatTabCommands(router: AnyRouter): () => void {
  const run = (action: () => boolean) => (event: KeyboardEvent) => {
    if (event.repeat || event.isComposing || !action()) return false;
    event.preventDefault();
    event.stopPropagation();
  };
  const closeCurrent = () => !isLayerOpen() && closeCurrentChatTab(router);
  const commands: CommandHandlers = {
    "chatTab.close": run(closeCurrent),
    // The chord is the right panel's first. A saved keybindings file can order the two rules either
    // way, so Cmd+W is answered here too: the panel keeps it while it is open, the chat tab gets it
    // after, unless the user moved the chat tab shortcut elsewhere.
    "rightPanel.close": (event) =>
      isRoutePanelOpen(router) || !isCloseTabChord(event) ? false : run(closeCurrent)(event),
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
