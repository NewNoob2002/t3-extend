import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { ThreadRouteTarget } from "../threadRoutes";
import {
  EMPTY_TABS,
  fitTileCount,
  followRoute,
  planTiles,
  removeTabs,
  sanitizeChatTabs,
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

describe("tiling", () => {
  it("lays out 2 and 3 in one row, 4 as a grid and 5-6 as 3 by 2", () => {
    expect(planTiles(3).columns).toBe(3);
    expect(planTiles(4)).toMatchObject({ columns: 2, rows: 2 });
    expect(planTiles(5).cells.at(-1)).toMatchObject({ row: 1, column: 1, span: 2 });
    expect(planTiles(9).count).toBe(6);
  });

  it("reduces the pane count to what the window can hold", () => {
    expect(fitTileCount(6, { width: 1400, height: 800 })).toBe(6);
    expect(fitTileCount(6, { width: 700, height: 800 })).toBe(4);
    expect(fitTileCount(3, { width: 500, height: 800 })).toBe(1);
  });

  it("always shows the current tab, even past the visible count", () => {
    const tabs = open("a", "b", "c", "d").tabs;
    expect(visibleTileIds(tabs, tabs[3]!.id, 2)).toEqual([tabs[0]!.id, tabs[3]!.id]);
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
    expect(data.edges.two).toBeLessThanOrEqual(0.9);
    expect(data.seq).toBeGreaterThanOrEqual(4);
  });
});
