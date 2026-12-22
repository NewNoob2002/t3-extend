import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId, type ChatTabOpenMode } from "@t3tools/contracts";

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
  /** When the tab was last the current one (ms); 0 when it never was or is not known. */
  readonly seenAt: number;
  /** Pinned tabs sit on the left as compact project-logo tabs and are spared by bulk closes. */
  readonly pinned: boolean;
}

/**
 * More tabs than this and opening another closes the one that was looked at longest ago, unless
 * every other tab is busy. The closed one is remembered, so Cmd+Shift+T brings it back.
 */
export const MAX_CHAT_TABS = 20;

/** What the pure tab functions cannot read themselves: the time, and whether a tab is busy. */
export interface TabContext {
  readonly now: number;
  /** A tab that must not be closed to make room: running, waiting for the user, or holding a draft. */
  readonly isBusy: (target: ThreadRouteTarget) => boolean;
}

const NO_CONTEXT: TabContext = { now: 0, isBusy: () => false };

/**
 * Divider positions as fractions of the tiled area, one set per number of columns or rows, so a
 * pane count that changes the grid keeps the lines the user already placed for that grid.
 */
export interface TileEdges {
  /** Where the lines between 2, 3 and 4 columns sit, from the left. */
  readonly columns: {
    readonly 2: readonly number[];
    readonly 3: readonly number[];
    readonly 4: readonly number[];
  };
  /** Where the lines between 2 and 3 rows sit, from the top. */
  readonly rows: { readonly 2: readonly number[]; readonly 3: readonly number[] };
}

export interface ChatTabsData {
  readonly tabs: readonly ChatTab[];
  readonly activeId: string | null;
  readonly tiled: boolean;
  readonly edges: TileEdges;
  readonly closed: readonly ThreadRouteTarget[];
  /** Last number used in a tab id, so ids are never reused. */
  readonly seq: number;
  /** Whether unpinned tabs show their project icon on the left. */
  readonly showProjectIcons: boolean;
}

const MAX_TILES = 12;
const MAX_CLOSED = 10;
/** A pane narrower or shorter than this cannot hold a usable chat. */
export const TILE_MIN_WIDTH = 240;
export const TILE_MIN_HEIGHT = 240;
const TILE_MAX_COLUMNS = 4;
/** More rows than this, or rows too short to share the height, scroll instead of being dragged. */
const TILE_MAX_ADJUSTABLE_ROWS = 3;

export const DEFAULT_EDGES: TileEdges = {
  columns: { 2: [0.5], 3: [1 / 3, 2 / 3], 4: [0.25, 0.5, 0.75] },
  rows: { 2: [0.5], 3: [1 / 3, 2 / 3] },
};

export const EMPTY_TABS: ChatTabsData = {
  tabs: [],
  activeId: null,
  tiled: false,
  edges: DEFAULT_EDGES,
  closed: [],
  seq: 0,
  showProjectIcons: true,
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

/**
 * How long a tab may look gone (its environment missing from the catalog, its conversation missing
 * from a live shell list) before it is taken out. The client drops and re-adds this machine's own
 * environment when the local backend does not answer for a moment, and every tab on it looks gone
 * meanwhile; they come back within seconds, and a tab taken out for that is not remembered.
 */
export const RETIRE_GRACE_MS = 5000;

export type TabVerdict = "gone" | "doubtful";

export interface RetirementPlan {
  /** When each still-doubtful tab (by target key) first looked gone. */
  readonly since: ReadonlyMap<string, number>;
  /** Tabs to take out now. */
  readonly retire: readonly string[];
  /** Milliseconds until a doubtful tab is due, or null when none is waiting. */
  readonly recheckIn: number | null;
}

/**
 * Decides which tabs to retire. `gone` is certain (deleted, archived) and goes at once; `doubtful`
 * goes once it has looked gone for `RETIRE_GRACE_MS` without a break. A tab that looks fine again
 * starts over.
 */
export function planRetirement(
  previous: ReadonlyMap<string, number>,
  verdicts: ReadonlyMap<string, TabVerdict>,
  now: number,
): RetirementPlan {
  const since = new Map<string, number>();
  const retire: string[] = [];
  let recheckIn: number | null = null;
  for (const [key, verdict] of verdicts) {
    if (verdict === "gone") {
      retire.push(key);
      continue;
    }
    const first = previous.get(key) ?? now;
    const left = first + RETIRE_GRACE_MS - now;
    if (left <= 0) {
      retire.push(key);
      continue;
    }
    since.set(key, first);
    recheckIn = recheckIn === null ? left : Math.min(recheckIn, left);
  }
  return { since, retire, recheckIn };
}

/** Makes a tab current; the tab that was current counts as seen up to now. */
function activate(data: ChatTabsData, id: string, now: number): ChatTabsData {
  if (data.activeId === id) return data;
  return {
    ...data,
    activeId: id,
    tabs: data.tabs.map((tab) =>
      tab.id === id || tab.id === data.activeId ? { ...tab, seenAt: now } : tab,
    ),
  };
}

/** `activate` for callers that hold the tab list without a context of their own. */
export const selectTab = (data: ChatTabsData, id: string, now: number): ChatTabsData =>
  activate(data, id, now);

export function pinnedTabCount(tabs: readonly ChatTab[]): number {
  let count = 0;
  for (const tab of tabs) {
    if (tab.pinned) count += 1;
  }
  return count;
}

/** A lone unpinned tab hides the strip; a lone pinned tab keeps it visible so it can be unpinned. */
export function tabStripShouldShow(tabs: readonly ChatTab[]): boolean {
  return tabs.length >= 2 || tabs.some((tab) => tab.pinned);
}

/** Whether there is at least one recently closed tab that is not already open. */
export function hasReopenableClosedTab(data: Pick<ChatTabsData, "tabs" | "closed">): boolean {
  const open = new Set(data.tabs.map((tab) => targetKey(tab.target)));
  return data.closed.some((target) => !open.has(targetKey(target)));
}

/**
 * The tab to close so that the list stays within `MAX_CHAT_TABS`: the one seen longest ago that
 * is not current, not pinned and not busy. Null when there is nothing to close, or every candidate
 * is protected, in which case the list is let run over for now.
 */
function evictionCandidate(data: ChatTabsData, ctx: TabContext): ChatTab | null {
  if (data.tabs.length <= MAX_CHAT_TABS) return null;
  let oldest: ChatTab | null = null;
  for (const tab of data.tabs) {
    if (tab.id === data.activeId || tab.pinned || ctx.isBusy(tab.target)) continue;
    if (oldest === null || tab.seenAt < oldest.seenAt) oldest = tab;
  }
  return oldest;
}

function addTab(data: ChatTabsData, target: ThreadRouteTarget, ctx: TabContext): ChatTabsData {
  const seq = data.seq + 1;
  const tab: ChatTab = { id: tabId(seq), target, seenAt: ctx.now, pinned: false };
  const previous = data.tabs.map((other) =>
    other.id === data.activeId ? { ...other, seenAt: ctx.now } : other,
  );
  const added: ChatTabsData = { ...data, tabs: [...previous, tab], activeId: tab.id, seq };
  const victim = evictionCandidate(added, ctx);
  return victim === null ? added : removeTabs(added, [victim.id], true).data;
}

/**
 * Whether a conversation the user picked (sidebar, palette, search, links) opens as a new tab. The
 * gestures that always mean a new tab (middle click, Alt click, the menu entry) skip this.
 */
export const pickOpensNewTab = (mode: ChatTabOpenMode): boolean => mode === "newTab";

/**
 * The route moved to `target`. A conversation that is open is selected; a new one opens in a new
 * tab when the user asked for that (`newTab`) or the current tab is pinned, and otherwise takes
 * the place of the current tab.
 */
export function followRoute(
  data: ChatTabsData,
  target: ThreadRouteTarget,
  newTab: boolean,
  ctx: TabContext = NO_CONTEXT,
): ChatTabsData {
  const existing = tabByTarget(data, target);
  if (existing) return activate(data, existing.id, ctx.now);
  const current = activeTab(data);
  if (newTab || current === null || current.pinned) return addTab(data, target, ctx);
  return {
    ...data,
    tabs: data.tabs.map((tab) =>
      tab.id === current.id ? { ...tab, target, seenAt: ctx.now } : tab,
    ),
  };
}

/** Points a tab at another conversation; if that one is already open, the tab folds into it. */
export function retarget(data: ChatTabsData, id: string, target: ThreadRouteTarget): ChatTabsData {
  const tab = data.tabs.find((candidate) => candidate.id === id);
  if (!tab || sameTarget(tab.target, target)) return data;
  const other = tabByTarget(data, target);
  if (other) {
    const folded = removeTabs(data, [id], false, other.id).data;
    return tab.pinned && !other.pinned ? setTabPinned(folded, other.id, true) : folded;
  }
  return {
    ...data,
    tabs: data.tabs.map((candidate) =>
      candidate.id === id ? { ...candidate, target } : candidate,
    ),
  };
}

/**
 * Pins or unpins a tab. Pinned tabs sit before unpinned tabs: pinning places the tab at the end of
 * the pinned group, and unpinning places it at the start of the unpinned group.
 */
export function setTabPinned(data: ChatTabsData, id: string, pinned: boolean): ChatTabsData {
  const index = data.tabs.findIndex((tab) => tab.id === id);
  const target = data.tabs[index];
  if (index === -1 || target === undefined || target.pinned === pinned) return data;
  const rest = data.tabs.filter((tab) => tab.id !== id);
  const insertAt = pinnedTabCount(rest);
  const updated: ChatTab = { ...target, pinned };
  return { ...data, tabs: [...rest.slice(0, insertAt), updated, ...rest.slice(insertAt)] };
}

export type CloseTabScope = "one" | "others" | "left" | "right" | "all";

/**
 * Tab ids closed by a context-menu action anchored on `anchorId`. Closing one tab closes it even
 * when pinned; bulk closes spare every pinned tab.
 */
export function closableTabIds(
  tabs: readonly ChatTab[],
  anchorId: string,
  scope: CloseTabScope,
): readonly string[] {
  const index = tabs.findIndex((tab) => tab.id === anchorId);
  if (index === -1) return [];
  switch (scope) {
    case "one":
      return [anchorId];
    case "others":
      return tabs.filter((tab) => tab.id !== anchorId && !tab.pinned).map((tab) => tab.id);
    case "left":
      return tabs
        .slice(0, index)
        .filter((tab) => !tab.pinned)
        .map((tab) => tab.id);
    case "right":
      return tabs
        .slice(index + 1)
        .filter((tab) => !tab.pinned)
        .map((tab) => tab.id);
    case "all":
      return tabs.filter((tab) => !tab.pinned).map((tab) => tab.id);
  }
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

/**
 * Takes the tab out and puts it back so that it ends at `toIndex` within its pinned/unpinned
 * section; the tabs between shift by one, as a browser's tab strip does. Which tab is current does
 * not change.
 */
export function moveTab(data: ChatTabsData, id: string, toIndex: number): ChatTabsData {
  const from = data.tabs.findIndex((tab) => tab.id === id);
  const tab = data.tabs[from];
  if (from === -1 || tab === undefined) return data;
  const pinnedCount = pinnedTabCount(data.tabs);
  const min = tab.pinned ? 0 : pinnedCount;
  const max = tab.pinned ? pinnedCount - 1 : data.tabs.length - 1;
  const to = Math.max(min, Math.min(max, Math.trunc(toIndex)));
  if (to === from) return data;
  const tabs = data.tabs.slice();
  const [moved] = tabs.splice(from, 1);
  if (moved === undefined) return data;
  tabs.splice(to, 0, moved);
  return { ...data, tabs };
}

/** Two tabs in the same pinned/unpinned section trade places; the tabs between stay put. */
export function swapTabs(data: ChatTabsData, aId: string, bId: string): ChatTabsData {
  const a = data.tabs.findIndex((tab) => tab.id === aId);
  const b = data.tabs.findIndex((tab) => tab.id === bId);
  const first = data.tabs[a];
  const second = data.tabs[b];
  if (
    a === -1 ||
    b === -1 ||
    a === b ||
    first === undefined ||
    second === undefined ||
    first.pinned !== second.pinned
  ) {
    return data;
  }
  const tabs = data.tabs.slice();
  tabs[a] = second;
  tabs[b] = first;
  return { ...data, tabs };
}

/**
 * Two panes trade places. With more tabs than panes, the current tab is shown in the last pane
 * wherever it sits in the list, so it is first moved to that place in the list (the panes shown
 * stay the same); only then do the two tabs swap, and the pane the user dragged is the one that moves.
 */
export function swapTiles(
  data: ChatTabsData,
  aId: string,
  bId: string,
  count: number = MAX_TILES,
): ChatTabsData {
  const pinned =
    data.activeId !== null && data.tabs.findIndex((tab) => tab.id === data.activeId) >= count
      ? moveTab(data, data.activeId, count - 1)
      : data;
  return swapTabs(pinned, aId, bId);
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

/** Pane counts per row for each total: up to 3 side by side, then grids of at most 4 columns. */
const ROWS_FOR_COUNT: Record<number, readonly number[]> = {
  1: [1],
  2: [2],
  3: [3],
  4: [2, 2],
  5: [3, 2],
  6: [3, 3],
  7: [4, 3],
  8: [4, 4],
  9: [3, 3, 3],
  10: [4, 3, 3],
  11: [4, 4, 3],
  12: [4, 4, 4],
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

/** The layout for `count` panes in at most `maxColumns` columns; more rows take the place of columns. */
export function planTiles(count: number, maxColumns: number = TILE_MAX_COLUMNS): TilePlan {
  const total = Math.min(MAX_TILES, Math.max(1, count));
  const preferred = ROWS_FOR_COUNT[total] ?? [1];
  const limit = Math.max(1, Math.min(TILE_MAX_COLUMNS, Math.floor(maxColumns)));
  const rowCounts =
    Math.max(...preferred) <= limit
      ? preferred
      : Array.from({ length: Math.ceil(total / limit) }, (_, row) =>
          Math.min(limit, total - row * limit),
        );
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

/** The most columns, and the most rows, that keep every pane at least the minimum size. */
export function tileLimits(size: TileSize): { readonly columns: number; readonly rows: number } {
  return {
    columns: Math.max(1, Math.min(TILE_MAX_COLUMNS, Math.floor(size.width / TILE_MIN_WIDTH))),
    rows: Math.max(1, Math.floor(size.height / TILE_MIN_HEIGHT)),
  };
}

/** Rows share the area's height and can be dragged, unless they are too many or too short to. */
export function rowsAreAdjustable(rows: number, maxRows: number): boolean {
  return rows === 1 || (rows <= TILE_MAX_ADJUSTABLE_ROWS && rows <= maxRows);
}

/**
 * The tabs shown as panes: the first `count` in tab order, with the current tab always among
 * them (it takes the last pane when it would fall outside).
 */
export function visibleTileIds(
  tabs: readonly ChatTab[],
  activeId: string | null,
  count: number = MAX_TILES,
): readonly string[] {
  const ids = tabs.map((tab) => tab.id);
  if (ids.length <= count) return ids;
  const head = ids.slice(0, count);
  if (activeId === null || head.includes(activeId) || !ids.includes(activeId)) return head;
  return [...head.slice(0, count - 1), activeId];
}

/** The CSS variable that holds the `index`th (1-based) line between columns or rows. */
export const tileColumnVariable = (index: number) => `--tile-c${index}`;
export const tileRowVariable = (index: number) => `--tile-r${index}`;

/** The variables for the lines of a grid of `columns` by `rows`, from the stored edges. */
export function tileEdgeVariables(
  edges: TileEdges,
  columns: number,
  rows: number,
): Record<string, number> {
  const variables: Record<string, number> = {};
  const columnEdges = columns >= 2 ? edges.columns[Math.min(4, columns) as 2 | 3 | 4] : [];
  columnEdges.forEach((edge, i) => {
    variables[tileColumnVariable(i + 1)] = edge;
  });
  const rowEdges = rows >= 2 ? edges.rows[Math.min(3, rows) as 2 | 3] : [];
  rowEdges.forEach((edge, i) => {
    variables[tileRowVariable(i + 1)] = edge;
  });
  return variables;
}

/** A track list for `count` tracks split at the variable lines (`variable(1)` ... `variable(count - 1)`). */
function splitTracks(count: number, variable: (index: number) => string): string {
  if (count <= 1) return "minmax(0, 1fr)";
  const tracks: string[] = [];
  for (let i = 1; i < count; i += 1) {
    const before = i === 1 ? "0" : `var(${variable(i - 1)})`;
    tracks.push(`calc((var(${variable(i)}) - ${before}) * 100%)`);
  }
  tracks.push("minmax(0, 1fr)");
  return tracks.join(" ");
}

/** `grid-template-columns` for the pane grid; the edge variables hold the divider ratios. */
export const tileGridColumns = (columns: number) => splitTracks(columns, tileColumnVariable);

/** `grid-template-rows`: shared out by the row lines, or equal rows no shorter than the minimum. */
export function tileGridRows(rows: number, adjustable: boolean): string {
  return adjustable
    ? splitTracks(rows, tileRowVariable)
    : `repeat(${rows}, minmax(${TILE_MIN_HEIGHT}px, 1fr))`;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `count` lines in rising order at least 0.1 apart and from the sides; anything else falls back. */
function sanitizeLines(
  raw: unknown,
  count: number,
  fallback: readonly number[],
): readonly number[] {
  if (!Array.isArray(raw) || raw.length !== count) return fallback;
  let before = 0;
  for (const value of raw) {
    if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
    if (value - before < 0.1 || value > 0.9) return fallback;
    before = value;
  }
  return 1 - before >= 0.1 ? raw : fallback;
}

/**
 * Stored edges: the per-grid shape, or the one of earlier builds (`two`, `three`, `row`), which
 * only had grids up to 3 columns and 2 rows. Broken input falls back to even.
 */
function sanitizeEdges(raw: unknown): TileEdges {
  if (!isRecord(raw)) return DEFAULT_EDGES;
  const columns = isRecord(raw.columns) ? raw.columns : { 2: [raw.two], 3: raw.three };
  const rows = isRecord(raw.rows) ? raw.rows : { 2: [raw.row] };
  return {
    columns: {
      2: sanitizeLines(columns[2], 1, DEFAULT_EDGES.columns[2]),
      3: sanitizeLines(columns[3], 2, DEFAULT_EDGES.columns[3]),
      4: sanitizeLines(columns[4], 3, DEFAULT_EDGES.columns[4]),
    },
    rows: {
      2: sanitizeLines(rows[2], 1, DEFAULT_EDGES.rows[2]),
      3: sanitizeLines(rows[3], 2, DEFAULT_EDGES.rows[3]),
    },
  };
}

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
    tabs.push({
      id: entry.id,
      target,
      seenAt: typeof entry.seenAt === "number" && Number.isFinite(entry.seenAt) ? entry.seenAt : 0,
      pinned: entry.pinned === true,
    });
  }
  const ordered = [...tabs.filter((tab) => tab.pinned), ...tabs.filter((tab) => !tab.pinned)];
  const highest = Math.max(
    0,
    ...ordered.map((tab) => Number(/^t(\d+)$/.exec(tab.id)?.[1] ?? 0)),
    typeof raw.seq === "number" && Number.isSafeInteger(raw.seq) ? raw.seq : 0,
  );
  const closed = Array.isArray(raw.closed)
    ? raw.closed
        .map(sanitizeTarget)
        .filter((target): target is ThreadRouteTarget => target !== null)
        .slice(0, MAX_CLOSED)
    : [];
  return {
    tabs: ordered,
    activeId: ordered.some((tab) => tab.id === raw.activeId)
      ? (raw.activeId as string)
      : (ordered[0]?.id ?? null),
    tiled: raw.tiled === true && ordered.length >= 2,
    edges: sanitizeEdges(raw.edges),
    closed,
    seq: highest,
    showProjectIcons: raw.showProjectIcons !== false,
  };
}
