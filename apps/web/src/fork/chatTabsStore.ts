import type { ChatTabOpenMode } from "@t3tools/contracts";
import { create } from "zustand";

import { useClosedViewStore } from "../closedViewStore";
import type { ThreadRouteTarget } from "../threadRoutes";
import {
  EMPTY_TABS,
  cycleTarget,
  followRoute,
  removeTabs,
  retarget,
  selectTab,
  sanitizeChatTabs,
  takeClosed,
  targetKey,
  type ChatTabsData,
  type TileEdges,
} from "./chatTabs.logic";

// fork: chat tabs are per device, so they live in localStorage and never sync.
const STORAGE_KEY = "t3extend:chat-tabs:v1";

function readPersisted(): ChatTabsData {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === null ? EMPTY_TABS : sanitizeChatTabs(JSON.parse(raw));
  } catch {
    return EMPTY_TABS;
  }
}

function persist(data: ChatTabsData) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {}
}

interface ChatTabsState extends ChatTabsData {
  /** The route moved to `target`; `newTab` asks for a new tab instead of replacing the current one. */
  readonly follow: (target: ThreadRouteTarget, newTab: boolean) => void;
  /**
   * The next route change to another conversation opens a new tab. The request lapses after a few
   * seconds, and `cancelNewTabRequest` ends it once the navigation that was asked for is over.
   */
  readonly requestNewTab: (fromKey: string | null) => void;
  readonly cancelNewTabRequest: () => void;
  readonly retargetTab: (id: string, target: ThreadRouteTarget) => void;
  /** Closes tabs and returns where the route should go, or null when it stays. */
  readonly close: (ids: readonly string[], remember?: boolean) => ThreadRouteTarget | null;
  readonly select: (id: string) => ThreadRouteTarget | null;
  readonly cycle: (step: 1 | -1) => ThreadRouteTarget | null;
  readonly reopen: () => ThreadRouteTarget | null;
  readonly setTiled: (tiled: boolean) => void;
  readonly setEdges: (edges: TileEdges) => void;
}

const dataOf = (state: ChatTabsState): ChatTabsData => ({
  tabs: state.tabs,
  activeId: state.activeId,
  tiled: state.tiled,
  edges: state.edges,
  closed: state.closed,
  seq: state.seq,
});

// Registered by ChatTabsSync. Reading thread shells or client settings here would import the whole
// client state into this store, which modules that state reaches import too, and that loops.
interface ChatTabProbes {
  readonly isBusy: (target: ThreadRouteTarget) => boolean;
  readonly openMode: () => ChatTabOpenMode;
}
const NO_PROBES: ChatTabProbes = { isBusy: () => false, openMode: () => "newTab" };
let probes = NO_PROBES;
export function registerChatTabProbes(next: ChatTabProbes): () => void {
  probes = next;
  return () => {
    probes = NO_PROBES;
  };
}
/** The "open in" setting as the chat tabs see it. */
export const readChatTabOpenMode = (): ChatTabOpenMode => probes.openMode();

const NEW_TAB_REQUEST_MS = 5000;
let newTabRequest: { readonly at: number; readonly fromKey: string | null } | null = null;
// Cmd+Shift+T reopens whichever was closed last, a chat tab or a panel view.
let chatTabClosedAt = 0;
let panelViewClosedAt = 0;

export const useChatTabsStore = create<ChatTabsState>((set, get) => {
  const commit = (data: ChatTabsData) => {
    const current = get();
    if (
      data.tabs === current.tabs &&
      data.activeId === current.activeId &&
      data.tiled === current.tiled &&
      data.edges === current.edges &&
      data.closed === current.closed
    ) {
      return;
    }
    set(data);
    persist(data);
  };
  return {
    ...(typeof window === "undefined" ? EMPTY_TABS : readPersisted()),
    follow: (target, newTab) => {
      // A route that did not move to another conversation is not the one the request waits for.
      const requested =
        newTabRequest !== null &&
        Date.now() - newTabRequest.at < NEW_TAB_REQUEST_MS &&
        targetKey(target) !== newTabRequest.fromKey;
      if (requested) newTabRequest = null;
      const before = dataOf(get());
      const after = followRoute(before, target, newTab || requested, {
        now: Date.now(),
        isBusy: (target) => probes.isBusy(target),
      });
      // A tab closed to make room is a closed tab like any other: Cmd+Shift+T brings it back.
      if (after.closed !== before.closed) chatTabClosedAt = Date.now();
      commit(after);
    },
    requestNewTab: (fromKey) => {
      newTabRequest = { at: Date.now(), fromKey };
    },
    cancelNewTabRequest: () => {
      newTabRequest = null;
    },
    retargetTab: (id, target) => commit(retarget(dataOf(get()), id, target)),
    close: (ids, remember = true) => {
      const result = removeTabs(dataOf(get()), ids, remember);
      if (remember && result.data.closed !== get().closed) chatTabClosedAt = Date.now();
      commit(result.data);
      return result.next;
    },
    select: (id) => {
      const data = dataOf(get());
      const tab = data.tabs.find((candidate) => candidate.id === id);
      if (!tab) return null;
      commit(selectTab(data, id, Date.now()));
      return tab.target;
    },
    cycle: (step) => cycleTarget(dataOf(get()), step),
    reopen: () => {
      const { data, target } = takeClosed(dataOf(get()));
      commit(data);
      return target;
    },
    setTiled: (tiled) => {
      const data = dataOf(get());
      if (data.tiled === tiled || (tiled && data.tabs.length < 2)) return;
      commit({ ...data, tiled });
    },
    setEdges: (edges) => commit({ ...dataOf(get()), edges }),
  };
});

// A closed view enters at the front. Comparing lengths would miss it once the list is full.
useClosedViewStore.subscribe((state, previous) => {
  const newest = state.entries[0];
  if (newest !== undefined && !previous.entries.some((entry) => entry.id === newest.id)) {
    panelViewClosedAt = Date.now();
  }
});

/** Whether a reopen should bring back a closed chat tab rather than a closed panel view. */
export function chatTabReopenPending(): boolean {
  const { closed, tabs } = useChatTabsStore.getState();
  const open = new Set(tabs.map((tab) => targetKey(tab.target)));
  if (!closed.some((target) => !open.has(targetKey(target)))) return false;
  return useClosedViewStore.getState().entries.length === 0 || chatTabClosedAt > panelViewClosedAt;
}
