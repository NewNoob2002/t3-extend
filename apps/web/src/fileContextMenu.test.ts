import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import { useFileContextMenu } from "./fileContextMenu";
import type { RemoteOpenResolution } from "./remoteOpen";

const state = vi.hoisted(() => ({
  config: {
    availableEditors: ["cursor", "file-manager"],
    shellRevealInFileManager: true,
    shellRevealInFileManagerKind: "files",
    environment: { platform: { os: "linux" } },
  },
  remoteOpen: { state: { mode: "local-exec" }, isResolved: true } as RemoteOpenResolution,
  remoteCapableEditors: ["vscode"] as ReadonlyArray<"vscode" | "cursor">,
  openInEditor: vi.fn(async () => ({ _tag: "Success" })),
  openRemoteEditorUrl: vi.fn(async (_url: string) => true),
  openInRemoteCursorTunnel: vi.fn(async () => true),
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: (_atom: unknown, select: (config: typeof state.config) => unknown) =>
    select(state.config),
}));
vi.mock("gt-react", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react")>();
  return { ...gt, useMessages: () => gt.mSource };
});
vi.mock(import("./state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock("./editorMenuIcons", () => ({ useEditorMenuIcons: () => new Map() }));
vi.mock("./state/use-atom-command", () => ({ useAtomCommand: () => state.openInEditor }));
vi.mock(import("./remoteOpen"), async (original) => ({
  ...(await original()),
  useRemoteOpenResolution: () => state.remoteOpen,
  useRemoteCapableEditors: () => state.remoteCapableEditors,
  openRemoteEditorUrl: state.openRemoteEditorUrl,
}));
vi.mock("./fork/remoteCursorSsh", () => ({
  openInRemoteCursorTunnel: state.openInRemoteCursorTunnel,
}));

const BASE_TARGET = {
  environmentId: EnvironmentId.make("environment-local"),
  filePath: "src/index.ts",
  workspaceRoot: "/workspace/project",
};

describe("useFileContextMenu", () => {
  it.each<[string, RemoteOpenResolution]>([
    ["remote-unavailable", { state: { mode: "remote-unavailable" }, isResolved: true }],
    ["unresolved", { state: { mode: "local-exec" }, isResolved: false }],
  ])("offers no open actions when remote open is %s", async (_mode, resolution) => {
    state.remoteOpen = resolution;
    state.openInEditor.mockClear();
    const menu = useFileContextMenu(BASE_TARGET.environmentId);

    expect(menu.buildItems(BASE_TARGET)).toEqual([]);
    await menu.activate("open", BASE_TARGET);
    await menu.activate("editor:vscode", BASE_TARGET);
    expect(state.openInEditor).not.toHaveBeenCalled();
  });

  it("opens files over SSH remote links instead of on the server host", async () => {
    state.remoteOpen = {
      state: { mode: "remote-links", host: { kind: "ssh-alias", host: "box", username: "me" } },
      isResolved: true,
    };
    state.openInEditor.mockClear();
    state.openRemoteEditorUrl.mockClear();
    const menu = useFileContextMenu(BASE_TARGET.environmentId);

    expect(menu.buildItems(BASE_TARGET)).toEqual([
      {
        id: "open-with",
        label: "Open with",
        children: [{ id: "editor:vscode", label: "VS Code" }],
      },
    ]);
    await menu.activate("open", BASE_TARGET);
    await menu.activate("editor:vscode", BASE_TARGET);
    await menu.activate("editor:vscode", { ...BASE_TARGET, filePath: "src", isDirectory: true });
    expect(state.openInEditor).not.toHaveBeenCalled();
    expect(state.openRemoteEditorUrl.mock.calls).toEqual([
      ["vscode://vscode-remote/ssh-remote+me%40box/workspace/project/src/index.ts:1:1"],
      ["vscode://vscode-remote/ssh-remote+me%40box/workspace/project/src?windowId=_blank"],
    ]);
  });

  it("opens files on the server host when remote open is local-exec", async () => {
    state.remoteOpen = { state: { mode: "local-exec" }, isResolved: true };
    state.remoteCapableEditors = ["vscode"];
    state.openInEditor.mockClear();
    const menu = useFileContextMenu(BASE_TARGET.environmentId);

    expect(menu.buildItems(BASE_TARGET).map((item) => item.id)).toEqual([
      "open",
      "reveal-in-folder",
      "open-with",
    ]);
    await menu.activate("open", BASE_TARGET);
    await menu.activate("editor:cursor", { ...BASE_TARGET, filePath: "report.txt:12" });
    expect(state.openInEditor.mock.calls).toEqual([
      [
        {
          environmentId: BASE_TARGET.environmentId,
          input: { cwd: "/workspace/project/src/index.ts", editor: "file-manager", position: {} },
        },
      ],
      [
        {
          environmentId: BASE_TARGET.environmentId,
          input: { cwd: "/workspace/project/report.txt:12", editor: "cursor", position: {} },
        },
      ],
    ]);
  });

  // fork: remote cursor SSH tunnel
  it("exposes only Cursor and routes through T3 tunnel in remote-cursor-tunnel mode", async () => {
    state.remoteCapableEditors = ["vscode", "cursor"];
    state.remoteOpen = {
      state: {
        mode: "remote-cursor-tunnel",
        environmentId: BASE_TARGET.environmentId,
        alias: "t3x-box-12345678",
        username: "alice",
      },
      isResolved: true,
    };
    state.openInRemoteCursorTunnel.mockClear();
    state.openInEditor.mockClear();
    const menu = useFileContextMenu(BASE_TARGET.environmentId);

    expect(menu.buildItems(BASE_TARGET)).toEqual([
      {
        id: "open-with",
        label: "Open with",
        children: [{ id: "editor:cursor", label: "Cursor" }],
      },
    ]);
    await menu.activate("editor:cursor", BASE_TARGET);
    expect(state.openInEditor).not.toHaveBeenCalled();
    expect(state.openInRemoteCursorTunnel).toHaveBeenCalledWith({
      environmentId: BASE_TARGET.environmentId,
      alias: "t3x-box-12345678",
      username: "alice",
      absolutePath: "/workspace/project/src/index.ts",
      isFile: true,
    });
    state.remoteCapableEditors = ["vscode"];
  });
});
