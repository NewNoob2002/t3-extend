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
