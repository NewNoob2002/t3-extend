import { getClientSettings } from "../hooks/useSettings";
import { pickOpensNewTab, targetKey } from "./chatTabs.logic";
import { useChatTabsStore } from "./chatTabsStore";

/**
 * Runs `open`, which starts a new conversation, so that the conversation takes a tab of its own
 * instead of the current tab's place. The request only lapses by itself after a few seconds, and
 * the new conversation can open without the router changing anything for a moment, so it is
 * dropped a couple of frames after `open` ends.
 */
export async function openInNewChatTab<T>(open: () => Promise<T>): Promise<T> {
  const store = useChatTabsStore.getState();
  const current = store.tabs.find((tab) => tab.id === store.activeId);
  store.requestNewTab(current ? targetKey(current.target) : null);
  try {
    return await open();
  } finally {
    requestAnimationFrame(() => requestAnimationFrame(store.cancelNewTabRequest));
  }
}

/** A new conversation the user asked for: in a tab of its own when the setting says so. */
export function openNewThreadAsPicked<T>(open: () => Promise<T>): Promise<T> {
  return pickOpensNewTab(getClientSettings().chatTabOpenMode) ? openInNewChatTab(open) : open();
}
