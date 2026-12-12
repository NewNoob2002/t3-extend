import type { HistoryState } from "@tanstack/react-router";

import { getClientSettings } from "../hooks/useSettings";
import { pickOpensNewTab } from "./chatTabs.logic";

/**
 * Route state for opening a conversation the user picked, as the "open in" setting says. Read when
 * the pick happens, so a change in settings applies to the next one without re-rendering callers.
 */
export function chatTabPickState(): HistoryState | undefined {
  return pickOpensNewTab(getClientSettings().chatTabOpenMode) ? { chatTabNew: true } : undefined;
}

/** `chatTabPickState` as the `state` option of `navigate`, or nothing when the pick replaces. */
export function chatTabPickNav(): { readonly state?: HistoryState } {
  const state = chatTabPickState();
  return state ? { state } : {};
}

/**
 * `chatTabPickState` for a `<Link state>`: a function, so the setting is read when the link is
 * followed and not when it was drawn. It starts from nothing, so a new-tab flag on the current
 * location does not carry over.
 */
export const chatTabPickLinkState = (): HistoryState => chatTabPickState() ?? {};
