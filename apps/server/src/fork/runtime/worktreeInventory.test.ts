// oxlint-disable effecttsgo/node-builtin-import -- temp git fixture setup in unit test
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { afterEach, describe, expect } from "vite-plus/test";

import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import {
  deriveWorktreeSafety,
  isSquashMergedLocally,
  parseLocalBranches,
  parseWorktreeListPorcelain,
} from "./worktreeInventory.ts";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await NodeFSP.rm(dir, { recursive: true, force: true });
  }
});

function gitExec(cwd: string, args: string[]): string {
  return NodeChildProcess.execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
}

describe("worktreeInventory", () => {
  it("parses git worktree list --porcelain output", () => {
    const parsed = parseWorktreeListPorcelain(
      [
        "worktree /repo/main",
        "HEAD 1111111111111111111111111111111111111111",
        "branch refs/heads/main",
        "",
        "worktree /repo/wt-feat",
        "HEAD 2222222222222222222222222222222222222222",
        "branch refs/heads/feat/demo",
        "",
        "worktree /repo/wt-detached",
        "HEAD 3333333333333333333333333333333333333333",
        "detached",
      ].join("\n"),
    );

    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({ path: "/repo/main", branch: "main", detached: false });
    expect(parsed[1]).toMatchObject({ path: "/repo/wt-feat", branch: "feat/demo" });
    expect(parsed[2]).toMatchObject({ path: "/repo/wt-detached", branch: null, detached: true });
  });

  it("parses local branches and upstream tracking state", () => {
    const branches = parseLocalBranches(
      "feat/gone\tabc123\t[gone]\t2026-12-20T10:00:00Z\nmain\tdef456\t\t2026-12-24T10:00:00Z\n",
    );
    expect(branches).toHaveLength(2);
    expect(branches[0]).toMatchObject({
      branch: "feat/gone",
      upstreamTrack: "[gone]",
    });
  });

  it("derives safety status and hard locks accurately", () => {
    expect(
      deriveWorktreeSafety({
        isMainCheckout: false,
        isSharedOfficial: false,
        hasActiveThread: false,
        hasActiveTerminal: false,
        dirtyFileCount: 0,
        unpushedCommitCount: 0,
        mergeKind: "squash-merged",
      }),
    ).toEqual({ status: "safe", lockReasons: [], canForceDelete: false });

    expect(
      deriveWorktreeSafety({
        isMainCheckout: false,
        isSharedOfficial: false,
        hasActiveThread: true,
        hasActiveTerminal: false,
        dirtyFileCount: 3,
        unpushedCommitCount: 0,
        mergeKind: "unmerged",
      }),
    ).toEqual({
      status: "active",
      lockReasons: ["active-thread", "uncommitted-changes"],
      canForceDelete: false,
    });

    expect(
      deriveWorktreeSafety({
        isMainCheckout: false,
        isSharedOfficial: true,
        hasActiveThread: false,
        hasActiveTerminal: false,
        dirtyFileCount: 0,
        unpushedCommitCount: 0,
        mergeKind: "pr-merged",
      }),
    ).toEqual({
      status: "locked",
      lockReasons: ["shared-official"],
      canForceDelete: false,
    });

    expect(
      deriveWorktreeSafety({
        isMainCheckout: false,
        isSharedOfficial: false,
        hasActiveThread: false,
        hasActiveTerminal: false,
        dirtyFileCount: 0,
        unpushedCommitCount: 2,
        mergeKind: "unmerged",
      }),
    ).toEqual({
      status: "locked",
      lockReasons: ["unpushed-commits"],
      canForceDelete: true,
    });

    const goneRemote = deriveWorktreeSafety({
      isMainCheckout: false,
      isSharedOfficial: false,
      hasActiveThread: false,
      hasActiveTerminal: false,
      dirtyFileCount: 0,
      unpushedCommitCount: 0,
      mergeKind: "gone",
    });
    expect(goneRemote.status).toBe("locked");
    expect(goneRemote.canForceDelete).toBe(true);
  });

  it.effect("detects locally squash-merged branches without modifying refs or working tree", () =>
    Effect.gen(function* () {
      const repo = yield* Effect.promise(() =>
        NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3x-squash-test-")),
      );
      tempDirs.push(repo);

      gitExec(repo, ["init", "-b", "main"]);
      yield* Effect.promise(() => NodeFSP.writeFile(NodePath.join(repo, "file.txt"), "base\n"));
      gitExec(repo, ["add", "file.txt"]);
      gitExec(repo, ["commit", "-m", "init"]);

      gitExec(repo, ["checkout", "-b", "feat/squash-me"]);
      yield* Effect.promise(() =>
        NodeFSP.writeFile(NodePath.join(repo, "file.txt"), "base\nline1\n"),
      );
      gitExec(repo, ["commit", "-am", "step 1"]);
      yield* Effect.promise(() =>
        NodeFSP.writeFile(NodePath.join(repo, "file.txt"), "base\nline1\nline2\n"),
      );
      gitExec(repo, ["commit", "-am", "step 2"]);

      gitExec(repo, ["checkout", "main"]);
      gitExec(repo, ["checkout", "-b", "feat/still-open"]);
      yield* Effect.promise(() => NodeFSP.writeFile(NodePath.join(repo, "open.txt"), "wip\n"));
      gitExec(repo, ["add", "open.txt"]);
      gitExec(repo, ["commit", "-m", "wip"]);

      gitExec(repo, ["checkout", "main"]);
      gitExec(repo, ["merge", "--squash", "feat/squash-me"]);
      gitExec(repo, ["commit", "-m", "feat: squash me"]);

      const mockGit = {
        execute: (opts: { readonly cwd: string; readonly args: ReadonlyArray<string> }) =>
          Effect.sync(() => {
            try {
              const stdout = gitExec(opts.cwd, [...opts.args]);
              return {
                stdout,
                stderr: "",
                exitCode: 0,
                stdoutTruncated: false,
                stderrTruncated: false,
              };
            } catch (error) {
              const err = error as { status?: number; stdout?: string; stderr?: string };
              return {
                stdout: err.stdout ?? "",
                stderr: err.stderr ?? "",
                exitCode: err.status ?? 1,
                stdoutTruncated: false,
                stderrTruncated: false,
              };
            }
          }),
      } as unknown as GitVcsDriver.GitVcsDriver["Service"];

      const squashed = yield* isSquashMergedLocally(
        mockGit,
        repo,
        "refs/heads/main",
        "refs/heads/feat/squash-me",
      );
      const open = yield* isSquashMergedLocally(
        mockGit,
        repo,
        "refs/heads/main",
        "refs/heads/feat/still-open",
      );

      expect(squashed).toBe(true);
      expect(open).toBe(false);
    }),
  );
});
