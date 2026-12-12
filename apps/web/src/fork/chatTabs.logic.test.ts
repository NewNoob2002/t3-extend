import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ThreadRouteTarget } from "../threadRoutes";
import {
  DEFAULT_EDGES,
  EMPTY_TABS,
  followRoute,
  MAX_CHAT_TABS,
  moveTab,
  pickOpensNewTab,
  planRetirement,
  planTiles,
  RETIRE_GRACE_MS,
  rowsAreAdjustable,
  tileLimits,
  removeTabs,
  sanitizeChatTabs,
  swapTabs,
  swapTiles,
  takeClosed,
  visibleTileIds,
  type ChatTabsData,
} from "./chatTabs.logic";

const thread = (id: string): ThreadRouteTarget => ({
  kind: "server",
  threadRef: { environmentId: EnvironmentId.make("env"), threadId: ThreadId.make(id) },
});

const open = (...ids: string[]): ChatTabsData =>
  ids.reduce((data, id) => followRoute(data, thread(id), true), EMPTY_TABS);

const titles = (data: ChatTabsData) =>
  data.tabs.map((tab) => (tab.target.kind === "server" ? tab.target.threadRef.threadId : "draft"));

describe("chat tabs", () => {
  it("replaces the current tab on a plain open, adds on a new-tab open, and never duplicates", () => {
    let data = followRoute(EMPTY_TABS, thread("a"), false);
    data = followRoute(data, thread("b"), false);
    expect(titles(data)).toEqual(["b"]);
    data = followRoute(data, thread("c"), true);
    expect(titles(data)).toEqual(["b", "c"]);
    const before = data.tabs.find((tab) => tab.target === data.tabs[0]?.target)?.id;
    data = followRoute(data, thread("b"), true);
    expect(titles(data)).toEqual(["b", "c"]);
    expect(data.activeId).toBe(before);
  });

  it("opens a picked conversation by the setting", () => {
    expect(pickOpensNewTab("newTab")).toBe(true);
    expect(pickOpensNewTab("replace")).toBe(false);
  });

  it("switches to a conversation that is open in either setting, and keeps 13 tabs open", () => {
    for (const mode of ["newTab", "replace"] as const) {
      const ids = Array.from({ length: 13 }, (_, i) => `t${i}`);
      let data = open(...ids);
      data = followRoute(data, thread("t3"), pickOpensNewTab(mode));
      expect(titles(data)).toEqual(ids);
      expect(data.tabs.find((tab) => tab.id === data.activeId)?.target).toEqual(thread("t3"));
    }
  });

  it("puts a picked conversation in a tab of its own or in the current tab's place", () => {
    const base = followRoute(open("a", "b"), thread("a"), false);
    expect(titles(followRoute(base, thread("c"), pickOpensNewTab("newTab")))).toEqual([
      "a",
      "b",
      "c",
    ]);
    expect(titles(followRoute(base, thread("c"), pickOpensNewTab("replace")))).toEqual(["c", "b"]);
  });

  it("keeps a replaced tab's id so its view is not remounted", () => {
    const data = open("a", "b");
    const id = data.activeId;
    const next = followRoute(data, thread("z"), false);
    expect(next.activeId).toBe(id);
    expect(titles(next)).toEqual(["a", "z"]);
  });

  it("closing the current tab selects the next one and reopens from the closed list", () => {
    const data = open("a", "b", "c");
    const first = data.tabs[0]!.id;
    const selected = { ...data, activeId: first };
    const removal = removeTabs(selected, [first], true);
    expect(titles(removal.data)).toEqual(["b", "c"]);
    expect(removal.next).toEqual(thread("b"));
    // A tab that is not the current one leaves without moving the current tab or the route.
    const other = removeTabs(data, [data.tabs[0]!.id], false);
    expect(other.data.activeId).toBe(data.activeId);
    expect(other.next).toBeNull();
    const reopened = takeClosed(removal.data);
    expect(reopened.target).toEqual(thread("a"));
    expect(reopened.data.closed).toEqual([]);
  });

  it("leaves tiling when fewer than two tabs remain", () => {
    const data = { ...open("a", "b"), tiled: true };
    expect(removeTabs(data, [data.tabs[0]!.id], true).data.tiled).toBe(false);
  });
});

describe("reordering", () => {
  const idsOf = (data: ChatTabsData) => data.tabs.map((tab) => tab.id);

  it("moves a tab to an index and shifts the ones between", () => {
    const data = open("a", "b", "c", "d");
    const [a, b, c, d] = idsOf(data) as [string, string, string, string];
    expect(titles(moveTab(data, a, 2))).toEqual(["b", "c", "a", "d"]);
    expect(titles(moveTab(data, d, 0))).toEqual(["d", "a", "b", "c"]);
    expect(idsOf(moveTab(data, b, 3))).toEqual([a, c, d, b]);
  });

  it("clamps the index, and leaves the data alone when nothing moves", () => {
    const data = open("a", "b", "c");
    const [a, b] = idsOf(data) as [string, string];
    expect(titles(moveTab(data, a, 99))).toEqual(["b", "c", "a"]);
    expect(titles(moveTab(data, b, -4))).toEqual(["b", "a", "c"]);
    expect(moveTab(data, b, 1)).toBe(data);
    expect(moveTab(data, "gone", 0)).toBe(data);
  });

  it("keeps the current tab current while reordering", () => {
    const data = open("a", "b", "c");
    expect(data.activeId).toBe(idsOf(data)[2]);
    expect(moveTab(data, idsOf(data)[2]!, 0).activeId).toBe(data.activeId);
  });

  it("swaps two tabs and nothing else", () => {
    const data = open("a", "b", "c", "d");
    const [a, , , d] = idsOf(data) as [string, string, string, string];
    expect(titles(swapTabs(data, a, d))).toEqual(["d", "b", "c", "a"]);
    expect(titles(swapTabs(data, d, a))).toEqual(["d", "b", "c", "a"]);
    expect(swapTabs(data, a, a)).toBe(data);
    expect(swapTabs(data, a, "gone")).toBe(data);
  });

  it("swaps the panes shown when the current tab sits past the last pane", () => {
    const names = Array.from({ length: 14 }, (_, i) => `t${i + 1}`);
    const data = open(...names);
    const ids = idsOf(data);
    const current = { ...data, activeId: ids[12] ?? null };
    const shown = (d: ChatTabsData) =>
      visibleTileIds(d.tabs, d.activeId).map((id) => d.tabs.find((tab) => tab.id === id));
    const label = (d: ChatTabsData) =>
      visibleTileIds(d.tabs, d.activeId).map((id) =>
        titles({ ...d, tabs: d.tabs.filter((tab) => tab.id === id) }).join(),
      );
    const before = label(current);
    expect(before.at(-1)).toBe("t13");
    expect(before.at(1)).toBe("t2");
    expect(shown(current)).toHaveLength(12);
    // The last pane dragged onto the second, and the second onto the last: the two panes trade.
    const expected = [...before];
    expected[1] = "t13";
    expected[11] = "t2";
    expect(label(swapTiles(current, ids[12] as string, ids[1] as string))).toEqual(expected);
    expect(label(swapTiles(current, ids[1] as string, ids[12] as string))).toEqual(expected);
    // Tabs that no pane shows keep their places in the list.
    expect(titles(swapTiles(current, ids[12] as string, ids[1] as string)).slice(12)).toEqual([
      "t12",
      "t14",
    ]);
    // With the current tab inside the panes, it is the plain swap.
    const early = { ...data, activeId: ids[3] ?? null };
    expect(swapTiles(early, ids[0] as string, ids[5] as string)).toEqual(
      swapTabs(early, ids[0] as string, ids[5] as string),
    );
  });

  it("changes which tabs the tiles show only through the order", () => {
    const data = open("a", "b", "c");
    const [a, , c] = idsOf(data) as [string, string, string];
    expect(visibleTileIds(swapTabs(data, a, c).tabs, data.activeId)).toEqual([
      c,
      idsOf(data)[1],
      a,
    ]);
  });
});

describe("retirement", () => {
  it("keeps a tab whose environment is missing for a moment, and retires it only after the grace", () => {
    const missing = new Map<string, "gone" | "doubtful">([["a", "doubtful"]]);
    let plan = planRetirement(new Map(), missing, 1000);
    expect(plan.retire).toEqual([]);
    expect(plan.recheckIn).toBe(RETIRE_GRACE_MS);
    // The environment is back before the grace is over: nothing is remembered as doubtful.
    plan = planRetirement(plan.since, new Map(), 3000);
    expect(plan.retire).toEqual([]);
    expect(plan.since.size).toBe(0);
    // Missing again starts the wait over instead of counting the earlier time.
    plan = planRetirement(plan.since, missing, 4000);
    plan = planRetirement(plan.since, missing, 4000 + RETIRE_GRACE_MS - 1);
    expect(plan.retire).toEqual([]);
    plan = planRetirement(plan.since, missing, 4000 + RETIRE_GRACE_MS);
    expect(plan.retire).toEqual(["a"]);
  });

  it("retires a deleted or archived conversation at once", () => {
    const plan = planRetirement(new Map(), new Map([["a", "gone" as const]]), 1000);
    expect(plan.retire).toEqual(["a"]);
  });
});

describe("tab limit", () => {
  const key = (target: ThreadRouteTarget) =>
    target.kind === "server" ? target.threadRef.threadId : "";
  const at = (now: number, busy: readonly string[] = []) => ({
    now,
    isBusy: (target: ThreadRouteTarget) => busy.includes(key(target)),
  });
  const fill = (busy: readonly string[] = []) => {
    let data = EMPTY_TABS;
    for (let i = 0; i < MAX_CHAT_TABS; i += 1) {
      data = followRoute(data, thread(`c${i}`), true, at(1000 + i, busy));
    }
    return data;
  };

  it("closes the tab seen longest ago, keeps it for reopening, and spares the current one", () => {
    let data = fill();
    expect(data.tabs).toHaveLength(MAX_CHAT_TABS);
    // c0 is looked at again, so c1 has been unseen for the longest.
    data = followRoute(data, thread("c5"), false, at(5000));
    data = followRoute(data, thread("c0"), false, at(5001));
    data = followRoute(data, thread("new"), true, at(6000));
    expect(data.tabs).toHaveLength(MAX_CHAT_TABS);
    expect(titles(data)).not.toContain("c1");
    expect(titles(data)).toContain("new");
    expect(data.closed.map((target) => key(target))[0]).toBe("c1");
    expect(takeClosed(data).target).toEqual(thread("c1"));
  });

  it("does not close a busy tab, and lets the list run over when all of them are busy", () => {
    const busy = Array.from({ length: MAX_CHAT_TABS }, (_, i) => `c${i}`);
    let data = followRoute(fill(["c0"]), thread("a"), true, at(6000, ["c0"]));
    expect(titles(data)).toContain("c0");
    expect(titles(data)).not.toContain("c1");
    data = followRoute(fill(busy), thread("a"), true, at(6000, busy));
    expect(data.tabs).toHaveLength(MAX_CHAT_TABS + 1);
    expect(data.closed).toEqual([]);
  });

  it("keeps the seen time through storage, and reads older storage as never seen", () => {
    const data = sanitizeChatTabs(JSON.parse(JSON.stringify(fill())));
    expect(data.tabs.map((tab) => tab.seenAt)).toEqual(fill().tabs.map((tab) => tab.seenAt));
    const old = sanitizeChatTabs({ tabs: [{ id: "t1", target: thread("a") }] });
    expect(old.tabs[0]?.seenAt).toBe(0);
  });
});

describe("tiling", () => {
  it("lays out 1-3 in one row, then grids of at most 4 columns and 3 rows", () => {
    expect(planTiles(3).columns).toBe(3);
    expect(planTiles(4)).toMatchObject({ columns: 2, rows: 2 });
    expect(planTiles(5).cells.at(-1)).toMatchObject({ row: 1, column: 1, span: 2 });
    expect(planTiles(6)).toMatchObject({ columns: 3, rows: 2 });
    expect(planTiles(8)).toMatchObject({ columns: 4, rows: 2 });
    expect(planTiles(9)).toMatchObject({ columns: 3, rows: 3 });
    expect(planTiles(12)).toMatchObject({ columns: 4, rows: 3, count: 12 });
    expect(planTiles(20).count).toBe(12);
  });

  it("takes columns away as the window narrows, adding rows", () => {
    expect(planTiles(12, 3)).toMatchObject({ columns: 3, rows: 4 });
    expect(planTiles(5, 2)).toMatchObject({ columns: 2, rows: 3 });
    expect(planTiles(3, 1)).toMatchObject({ columns: 1, rows: 3 });
    expect(planTiles(4, 4)).toMatchObject({ columns: 2, rows: 2 });
  });

  it("limits columns and rows by the minimum pane size", () => {
    expect(tileLimits({ width: 1440, height: 900 })).toEqual({ columns: 4, rows: 3 });
    expect(tileLimits({ width: 700, height: 500 })).toEqual({ columns: 2, rows: 2 });
    expect(tileLimits({ width: 100, height: 100 })).toEqual({ columns: 1, rows: 1 });
    expect(rowsAreAdjustable(3, 3)).toBe(true);
    expect(rowsAreAdjustable(3, 2)).toBe(false);
    expect(rowsAreAdjustable(4, 9)).toBe(false);
    expect(rowsAreAdjustable(1, 0)).toBe(true);
  });

  it("always shows the current tab, even past the visible count", () => {
    const tabs = open("a", "b", "c", "d").tabs;
    expect(visibleTileIds(tabs, tabs[3]!.id, 2)).toEqual([tabs[0]!.id, tabs[3]!.id]);
  });

  it("shows the first 12 tabs and the current one", () => {
    const tabs = open(...Array.from({ length: 14 }, (_, i) => `t${i}`)).tabs;
    expect(visibleTileIds(tabs, tabs[0]!.id)).toHaveLength(12);
    expect(visibleTileIds(tabs, tabs[13]!.id).at(-1)).toBe(tabs[13]!.id);
  });
});

describe("persistence", () => {
  it("drops duplicates and broken entries instead of failing", () => {
    const data = sanitizeChatTabs({
      tabs: [
        { id: "t1", target: thread("a") },
        { id: "t2", target: thread("a") },
        { id: "t3", target: { kind: "server", threadRef: {} } },
        { id: "t4", target: thread("b") },
      ],
      activeId: "gone",
      tiled: true,
      edges: { two: 5 },
    });
    expect(data.tabs.map((tab) => tab.id)).toEqual(["t1", "t4"]);
    expect(data.activeId).toBe("t1");
    expect(data.edges.columns[2]).toEqual(DEFAULT_EDGES.columns[2]);
    expect(data.seq).toBeGreaterThanOrEqual(4);
  });

  it("reads the edges of earlier builds and rejects crossed lines", () => {
    const old = sanitizeChatTabs({
      tabs: [{ id: "t1", target: thread("a") }],
      edges: { two: 0.4, three: [0.2, 0.7], row: 0.6 },
    });
    expect(old.edges.columns[2]).toEqual([0.4]);
    expect(old.edges.columns[3]).toEqual([0.2, 0.7]);
    expect(old.edges.rows[2]).toEqual([0.6]);
    const broken = sanitizeChatTabs({
      tabs: [{ id: "t1", target: thread("a") }],
      edges: { columns: { 4: [0.5, 0.4, 0.8] }, rows: { 3: [0.3, 0.32] } },
    });
    expect(broken.edges.columns[4]).toEqual(DEFAULT_EDGES.columns[4]);
    expect(broken.edges.rows[3]).toEqual(DEFAULT_EDGES.rows[3]);
  });
});
