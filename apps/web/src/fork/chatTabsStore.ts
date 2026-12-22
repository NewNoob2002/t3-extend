import { create } from "zustand";

import { useClosedViewStore } from "../closedViewStore";
import type { ThreadRouteTarget } from "../threadRoutes";
import { isChatTabBusyProbe } from "./chatTabsProbes";
import {
  EMPTY_TABS,
  cycleTarget,
  followRoute,
  hasReopenableClosedTab,
  moveTab,
  removeTabs,
  retarget,
  selectTab,
  sanitizeChatTabs,
  setTabPinned,
  swapTiles,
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
   * The next route change to another conversation opens a new tab. The returned callback cancels
   * only this request, even if another navigation started while the first was finishing.
   */
  readonly requestNewTab: (fromKey: string | null) => () => void;
  readonly retargetTab: (id: string, target: ThreadRouteTarget) => void;
  /** Closes tabs and returns where the route should go, or null when it stays. */
  readonly close: (
    ids: readonly string[],
    remember?: boolean,
    preferActive?: string,
  ) => ThreadRouteTarget | null;
  readonly select: (id: string) => ThreadRouteTarget | null;
  readonly cycle: (step: 1 | -1) => ThreadRouteTarget | null;
  /** Pins or unpins a tab, moving it into the pinned or unpinned section. */
  readonly setPinned: (id: string, pinned: boolean) => void;
  /** Drags a tab to `toIndex` in the list; the tabs between shift. The route does not change. */
  readonly moveTab: (id: string, toIndex: number) => void;
  /** Two panes trade places; tiles follow the tab order, so this swaps two tabs. */
  readonly swapTiles: (aId: string, bId: string) => void;
  readonly reopen: () => ThreadRouteTarget | null;
  readonly setTiled: (tiled: boolean) => void;
  readonly setEdges: (edges: TileEdges) => void;
  readonly setShowProjectIcons: (showProjectIcons: boolean) => void;
}

const dataOf = (state: ChatTabsState): ChatTabsData => ({
  tabs: state.tabs,
  activeId: state.activeId,
  tiled: state.tiled,
  edges: state.edges,
  closed: state.closed,
  seq: state.seq,
  showProjectIcons: state.showProjectIcons,
});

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
      data.closed === current.closed &&
      data.showProjectIcons === current.showProjectIcons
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
        isBusy: isChatTabBusyProbe,
      });
      // A tab closed to make room is a closed tab like any other: Cmd+Shift+T brings it back.
      if (after.closed !== before.closed) chatTabClosedAt = Date.now();
      commit(after);
    },
    requestNewTab: (fromKey) => {
      const request = { at: Date.now(), fromKey };
      newTabRequest = request;
      return () => {
        if (newTabRequest === request) newTabRequest = null;
      };
    },
    retargetTab: (id, target) => commit(retarget(dataOf(get()), id, target)),
    close: (ids, remember = true, preferActive) => {
      const result = removeTabs(dataOf(get()), ids, remember, preferActive);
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
    setPinned: (id, pinned) => commit(setTabPinned(dataOf(get()), id, pinned)),
    moveTab: (id, toIndex) => commit(moveTab(dataOf(get()), id, toIndex)),
    swapTiles: (aId, bId) => commit(swapTiles(dataOf(get()), aId, bId)),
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
    setShowProjectIcons: (showProjectIcons) => commit({ ...dataOf(get()), showProjectIcons }),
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
  if (!hasReopenableClosedTab(useChatTabsStore.getState())) return false;
  return useClosedViewStore.getState().entries.length === 0 || chatTabClosedAt > panelViewClosedAt;
}
