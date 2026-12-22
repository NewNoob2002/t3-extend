import { describe, expect, it } from "vite-plus/test";

import {
  buildChatTabContextMenuItems,
  buildChatTabStripContextMenuItems,
  type ChatTabContextMenuState,
} from "./chatTabContextMenu.logic";

function baseState(overrides: Partial<ChatTabContextMenuState> = {}): ChatTabContextMenuState {
  return {
    isServerThread: true,
    canOperate: true,
    supportsTitleRegeneration: true,
    isRegeneratingTitle: false,
    isPinned: false,
    canReopenClosed: true,
    canClose: true,
    canCloseOthers: true,
    canCloseToLeft: true,
    canCloseToRight: true,
    canCloseAll: true,
    ...overrides,
  };
}

describe("buildChatTabContextMenuItems", () => {
  it("groups title, pin/reopen, and close actions with separators for a server thread", () => {
    const items = buildChatTabContextMenuItems(
      baseState({ shortcutLabel: { reopenClosed: "⌘⇧T", close: "⌘W" } }),
    );
    expect(items.map((item) => item.id)).toEqual([
      "rename",
      "regenerate-title",
      "pin",
      "reopen-closed",
      "close",
      "close-others",
      "close-to-left",
      "close-to-right",
      "close-all",
    ]);
    expect(items.find((item) => item.id === "pin")?.separatorBefore).toBe(true);
    expect(items.find((item) => item.id === "close")?.separatorBefore).toBe(true);
    expect(items.find((item) => item.id === "reopen-closed")?.detail).toBe("⌘⇧T");
    expect(items.find((item) => item.id === "close")?.detail).toBe("⌘W");
    expect(items.every((item) => !item.disabled)).toBe(true);
  });

  it("omits title actions for drafts and shows unpin for pinned tabs", () => {
    const items = buildChatTabContextMenuItems(
      baseState({
        isServerThread: false,
        isPinned: true,
        canReopenClosed: false,
        canCloseToLeft: false,
        canCloseAll: false,
      }),
    );
    expect(items.map((item) => item.id)).toEqual([
      "unpin",
      "reopen-closed",
      "close",
      "close-others",
      "close-to-left",
      "close-to-right",
      "close-all",
    ]);
    expect(items[0]?.separatorBefore).toBeUndefined();
    expect(items.find((item) => item.id === "reopen-closed")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "close-to-left")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "close-all")?.disabled).toBe(true);
  });

  it("disables rename and title regeneration when read-only or regenerating", () => {
    const readOnly = buildChatTabContextMenuItems(baseState({ canOperate: false }));
    expect(readOnly.find((item) => item.id === "rename")?.disabled).toBe(true);
    expect(readOnly.find((item) => item.id === "regenerate-title")?.disabled).toBe(true);
    expect(readOnly.find((item) => item.id === "pin")?.disabled).toBeFalsy();

    const regenerating = buildChatTabContextMenuItems(baseState({ isRegeneratingTitle: true }));
    const regen = regenerating.find((item) => item.id === "regenerate-title");
    expect(regen?.disabled).toBe(true);
    expect(regen?.label).toBe("Regenerating…");
  });
});

describe("buildChatTabStripContextMenuItems", () => {
  it("reflects whether tab project icons are shown", () => {
    expect(buildChatTabStripContextMenuItems({ showProjectIcons: true })).toEqual([
      { id: "toggle-project-icons", label: "Show project icons", checked: true },
    ]);
    expect(buildChatTabStripContextMenuItems({ showProjectIcons: false })).toEqual([
      { id: "toggle-project-icons", label: "Show project icons", checked: false },
    ]);
  });
});
