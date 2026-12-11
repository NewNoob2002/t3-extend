import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";

import type { DraftId } from "../composerDraftStore";
import type { ThreadRouteTarget } from "../threadRoutes";

/**
 * Chat tabs: a flat list of open conversations beside the route. The route stays the truth for
 * which conversation is current; tabs only remember what else is open. A tab keeps its `id` when
 * its target changes (a replaced thread, a draft that was promoted), so its view is not remounted.
 */

export interface ChatTab {
  readonly id: string;
  readonly target: ThreadRouteTarget;
}

/** Divider positions as fractions of the tiled area, so one set serves every pane count. */
export interface TileEdges {
  /** The vertical divider of two columns. */
  readonly two: number;
  /** The two vertical dividers of three columns. */
  readonly three: readonly [number, number];
  /** The horizontal divider of two rows. */
  readonly row: number;
}

export interface ChatTabsData {
  readonly tabs: readonly ChatTab[];
  readonly activeId: string | null;
  readonly tiled: boolean;
  readonly edges: TileEdges;
  readonly closed: readonly ThreadRouteTarget[];
  /** Last number used in a tab id, so ids are never reused. */
  readonly seq: number;
}

const MAX_TILES = 6;
const MAX_CLOSED = 10;
/** A pane narrower or shorter than this cannot hold a usable chat. */
export const TILE_MIN_WIDTH = 300;
export const TILE_MIN_HEIGHT = 280;

export const DEFAULT_EDGES: TileEdges = { two: 0.5, three: [1 / 3, 2 / 3], row: 0.5 };

export const EMPTY_TABS: ChatTabsData = {
  tabs: [],
  activeId: null,
  tiled: false,
  edges: DEFAULT_EDGES,
  closed: [],
  seq: 0,
};

export function targetKey(target: ThreadRouteTarget): string {
  return target.kind === "server" ? scopedThreadKey(target.threadRef) : `draft:${target.draftId}`;
}

const sameTarget = (a: ThreadRouteTarget, b: ThreadRouteTarget) => targetKey(a) === targetKey(b);

const tabId = (n: number) => `t${n}`;

const tabByTarget = (data: ChatTabsData, target: ThreadRouteTarget): ChatTab | null =>
  data.tabs.find((tab) => sameTarget(tab.target, target)) ?? null;

const activeTab = (data: ChatTabsData): ChatTab | null =>
  data.tabs.find((tab) => tab.id === data.activeId) ?? null;

function addTab(data: ChatTabsData, target: ThreadRouteTarget): ChatTabsData {
  const seq = data.seq + 1;
  const tab: ChatTab = { id: tabId(seq), target };
  return { ...data, tabs: [...data.tabs, tab], activeId: tab.id, seq };
}

/**
 * The route moved to `target`. A conversation that is open is selected; a new one opens in a new
 * tab when the user asked for that (`newTab`), and otherwise takes the place of the current tab.
 */
export function followRoute(
  data: ChatTabsData,
  target: ThreadRouteTarget,
  newTab: boolean,
): ChatTabsData {
  const existing = tabByTarget(data, target);
  if (existing) return existing.id === data.activeId ? data : { ...data, activeId: existing.id };
  const current = activeTab(data);
  if (newTab || current === null) return addTab(data, target);
  return {
    ...data,
    tabs: data.tabs.map((tab) => (tab.id === current.id ? { ...tab, target } : tab)),
  };
}

/** Points a tab at another conversation; if that one is already open, the tab folds into it. */
export function retarget(data: ChatTabsData, id: string, target: ThreadRouteTarget): ChatTabsData {
  const tab = data.tabs.find((candidate) => candidate.id === id);
  if (!tab || sameTarget(tab.target, target)) return data;
  const other = tabByTarget(data, target);
  if (other) {
    return removeTabs(data, [id], false, other.id).data;
  }
  return {
    ...data,
    tabs: data.tabs.map((candidate) =>
      candidate.id === id ? { ...candidate, target } : candidate,
    ),
  };
}

export interface TabRemoval {
  readonly data: ChatTabsData;
  /** Where the route should go: the tab that became current, or null when nothing changed it. */
  readonly next: ThreadRouteTarget | null;
  readonly activeChanged: boolean;
}

/** Removes tabs. `remember` keeps their targets for reopening; `preferActive` picks the new current tab. */
export function removeTabs(
  data: ChatTabsData,
  ids: readonly string[],
  remember: boolean,
  preferActive?: string,
): TabRemoval {
  const gone = new Set(ids);
  const removed = data.tabs.filter((tab) => gone.has(tab.id));
  if (removed.length === 0) return { data, next: null, activeChanged: false };
  const tabs = data.tabs.filter((tab) => !gone.has(tab.id));
  let activeId = data.activeId;
  if (activeId !== null && gone.has(activeId)) {
    const index = data.tabs.findIndex((tab) => tab.id === activeId);
    const preferred = tabs.find((tab) => tab.id === preferActive);
    const neighbor =
      preferred ?? data.tabs.slice(index + 1).find((tab) => !gone.has(tab.id)) ?? tabs.at(-1);
    activeId = neighbor?.id ?? null;
  }
  const closed = remember
    ? [...removed.map((tab) => tab.target).toReversed(), ...data.closed]
        .filter((target, i, all) => all.findIndex((other) => sameTarget(other, target)) === i)
        .slice(0, MAX_CLOSED)
    : data.closed;
  const next: ChatTabsData = {
    ...data,
    tabs,
    activeId,
    closed,
    tiled: tabs.length >= 2 ? data.tiled : false,
  };
  const activeChanged = activeId !== data.activeId;
  const nextTab = next.tabs.find((tab) => tab.id === activeId) ?? null;
  return { data: next, next: activeChanged ? (nextTab?.target ?? null) : null, activeChanged };
}

/** The most recently closed conversation that is not open now, taken off the list. */
export function takeClosed(data: ChatTabsData): {
  readonly data: ChatTabsData;
  readonly target: ThreadRouteTarget | null;
} {
  const target = data.closed.find((candidate) => tabByTarget(data, candidate) === null) ?? null;
  if (target === null) return { data, target: null };
  return {
    data: { ...data, closed: data.closed.filter((candidate) => !sameTarget(candidate, target)) },
    target,
  };
}

/** The tab `step` places from the current one, wrapping around; null with fewer than two tabs. */
export function cycleTarget(data: ChatTabsData, step: 1 | -1): ThreadRouteTarget | null {
  if (data.tabs.length < 2) return null;
  const index = Math.max(
    0,
    data.tabs.findIndex((tab) => tab.id === data.activeId),
  );
  return data.tabs[(index + step + data.tabs.length) % data.tabs.length]?.target ?? null;
}

/** Pane counts per row for each total: 1, 2, 3 side by side, a 2×2 grid, then 3 columns by 2 rows. */
const ROWS_FOR_COUNT: Record<number, readonly number[]> = {
  1: [1],
  2: [2],
  3: [3],
  4: [2, 2],
  5: [3, 2],
  6: [3, 3],
};

export interface TileSize {
  readonly width: number;
  readonly height: number;
}

export interface TileCell {
  /** Position in the visible list. */
  readonly index: number;
  readonly row: number;
  readonly column: number;
  /** Columns the cell covers; the last cell of a short row takes the rest of it. */
  readonly span: number;
}

export interface TilePlan {
  readonly count: number;
  readonly columns: number;
  readonly rows: number;
  readonly cells: readonly TileCell[];
}

export function planTiles(count: number): TilePlan {
  const rowCounts = ROWS_FOR_COUNT[Math.min(MAX_TILES, Math.max(1, count))] ?? [1];
  const columns = Math.max(...rowCounts);
  const cells: TileCell[] = [];
  let index = 0;
  rowCounts.forEach((inRow, row) => {
    for (let column = 0; column < inRow; column += 1) {
      const last = column === inRow - 1;
      cells.push({ index, row, column, span: last ? columns - column : 1 });
      index += 1;
    }
  });
  return { count: index, columns, rows: rowCounts.length, cells };
}

/** The most panes (up to `wanted`) whose layout leaves each one at least the minimum size. */
export function fitTileCount(wanted: number, size: TileSize): number {
  for (let count = Math.min(MAX_TILES, wanted); count > 1; count -= 1) {
    const plan = planTiles(count);
    if (size.width >= plan.columns * TILE_MIN_WIDTH && size.height >= plan.rows * TILE_MIN_HEIGHT) {
      return count;
    }
  }
  return 1;
}

/**
 * The tabs shown as panes: the first `count` in tab order, with the current tab always among
 * them (it takes the last pane when it would fall outside).
 */
export function visibleTileIds(
  tabs: readonly ChatTab[],
  activeId: string | null,
  count: number,
): readonly string[] {
  const ids = tabs.map((tab) => tab.id);
  if (ids.length <= count) return ids;
  const head = ids.slice(0, count);
  if (activeId === null || head.includes(activeId) || !ids.includes(activeId)) return head;
  return [...head.slice(0, count - 1), activeId];
}

export const TILE_EDGE_VARIABLES = {
  two: "--tile-two",
  a: "--tile-a",
  b: "--tile-b",
  row: "--tile-row",
};

/** `grid-template-columns` for the pane grid; the edge variables hold the divider ratios. */
export function tileGridColumns(columns: number): string {
  if (columns >= 3) {
    return "calc(var(--tile-a) * 100%) calc((var(--tile-b) - var(--tile-a)) * 100%) minmax(0, 1fr)";
  }
  if (columns === 2) return "calc(var(--tile-two) * 100%) minmax(0, 1fr)";
  return "minmax(0, 1fr)";
}

export function tileGridRows(rows: number): string {
  return rows >= 2 ? "calc(var(--tile-row) * 100%) minmax(0, 1fr)" : "minmax(0, 1fr)";
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/** Edges that keep every pane at least `minGap` of the area apart; broken input falls back to even. */
function sanitizeEdges(raw: unknown): TileEdges {
  if (typeof raw !== "object" || raw === null) return DEFAULT_EDGES;
  const { two, three, row } = raw as Record<string, unknown>;
  const num = (value: unknown, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? clamp(value, 0.1, 0.9) : fallback;
  const [firstDefault, secondDefault] = DEFAULT_EDGES.three;
  const first = num(Array.isArray(three) ? three[0] : undefined, firstDefault);
  const second = num(Array.isArray(three) ? three[1] : undefined, secondDefault);
  return {
    two: num(two, DEFAULT_EDGES.two),
    three: second - first >= 0.1 ? [first, second] : DEFAULT_EDGES.three,
    row: num(row, DEFAULT_EDGES.row),
  };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function sanitizeTarget(raw: unknown): ThreadRouteTarget | null {
  if (!isRecord(raw)) return null;
  if (raw.kind === "draft" && typeof raw.draftId === "string" && raw.draftId !== "") {
    return { kind: "draft", draftId: raw.draftId as DraftId };
  }
  if (raw.kind === "server" && isRecord(raw.threadRef)) {
    const { environmentId, threadId } = raw.threadRef;
    if (
      typeof environmentId === "string" &&
      environmentId !== "" &&
      typeof threadId === "string" &&
      threadId !== ""
    ) {
      return {
        kind: "server",
        threadRef: {
          environmentId: EnvironmentId.make(environmentId),
          threadId: ThreadId.make(threadId),
        },
      };
    }
  }
  return null;
}

/** Stored data, or the empty state when it is not something this build can read. */
export function sanitizeChatTabs(raw: unknown): ChatTabsData {
  if (!isRecord(raw) || !Array.isArray(raw.tabs)) return EMPTY_TABS;
  const seen = new Set<string>();
  const ids = new Set<string>();
  const tabs: ChatTab[] = [];
  for (const entry of raw.tabs) {
    if (!isRecord(entry) || typeof entry.id !== "string" || ids.has(entry.id)) continue;
    const target = sanitizeTarget(entry.target);
    if (target === null || seen.has(targetKey(target))) continue;
    seen.add(targetKey(target));
    ids.add(entry.id);
    tabs.push({ id: entry.id, target });
  }
  const highest = Math.max(
    0,
    ...tabs.map((tab) => Number(/^t(\d+)$/.exec(tab.id)?.[1] ?? 0)),
    typeof raw.seq === "number" && Number.isSafeInteger(raw.seq) ? raw.seq : 0,
  );
  const closed = Array.isArray(raw.closed)
    ? raw.closed
        .map(sanitizeTarget)
        .filter((target): target is ThreadRouteTarget => target !== null)
        .slice(0, MAX_CLOSED)
    : [];
  return {
    tabs,
    activeId: tabs.some((tab) => tab.id === raw.activeId)
      ? (raw.activeId as string)
      : (tabs[0]?.id ?? null),
    tiled: raw.tiled === true && tabs.length >= 2,
    edges: sanitizeEdges(raw.edges),
    closed,
    seq: highest,
  };
}
