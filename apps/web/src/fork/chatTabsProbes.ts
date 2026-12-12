import type { ChatTabOpenMode } from "@t3tools/contracts";

import type { ThreadRouteTarget } from "../threadRoutes";

// Registered by ChatTabsSync. The tab store reaches thread state and client settings through
// modules that import the callers of this file in turn, so importing them here, or the store from
// the entry points, would make a cycle and the page would fail to start.
interface ChatTabProbes {
  readonly isBusy: (target: ThreadRouteTarget) => boolean;
  readonly openMode: () => ChatTabOpenMode;
  /** Asks that the next navigation to another conversation opens a new tab. */
  readonly requestNewTab: () => void;
  readonly cancelNewTabRequest: () => void;
}

const NO_PROBES: ChatTabProbes = {
  isBusy: () => false,
  openMode: () => "newTab",
  requestNewTab: () => {},
  cancelNewTabRequest: () => {},
};
let probes = NO_PROBES;

export function registerChatTabProbes(next: ChatTabProbes): () => void {
  probes = next;
  return () => {
    probes = NO_PROBES;
  };
}

export const isChatTabBusyProbe = (target: ThreadRouteTarget): boolean => probes.isBusy(target);
/** The "open in" setting as the chat tabs see it. */
export const readChatTabOpenMode = (): ChatTabOpenMode => probes.openMode();
export const requestNewChatTab = (): void => probes.requestNewTab();
export const cancelNewChatTabRequest = (): void => probes.cancelNewTabRequest();
