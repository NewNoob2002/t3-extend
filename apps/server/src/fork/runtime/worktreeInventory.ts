// fork: git worktree and local branch inventory with squash-merge detection and safety locks.
// oxlint-disable effecttsgo/node-builtin-import -- readdir withFileTypes returns Dirents for fast bounded disk sizing.
import * as NodeFSP from "node:fs/promises";
import {
  type ForkRuntimeBranchMergeKind,
  type ForkRuntimeOrphanBranchEntry,
  type ForkRuntimeWorktreeEntry,
  type ForkRuntimeWorktreeLockReason,
  type ForkRuntimeWorktreeMergeKind,
  type ForkRuntimeWorktreeStatus,
  IsoDateTime,
  type ProjectId,
  type ThreadId,
  trimAsciiWhitespace,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../config.ts";
import * as GitManager from "../../git/GitManager.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import * as SharedWorktrees from "../SharedWorktrees.ts";
import { managedWorktreesDirectories } from "../../worktreesDirectory.ts";
import * as Settings from "../../serverSettings.ts";

export interface ParsedWorktreeRecord {
  readonly path: string;
  readonly headSha: string | null;
  readonly branch: string | null;
  readonly bare: boolean;
  readonly detached: boolean;
  readonly prunable: boolean;
}

export interface ParsedLocalBranchRecord {
  readonly branch: string;
  readonly headSha: string;
  readonly upstreamTrack: string;
  readonly committerDateIso: string | null;
}

export interface WorktreeThreadAssociation {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly active: boolean;
  readonly lastActivityIso: string | null;
}

const SIZE_ENTRY_LIMIT = 500_000;
const SIZE_DIR_CONCURRENCY = 16;
const SIZE_STAT_BATCH = 32;
const SIZE_CACHE_TTL_MS = 300_000;
const WORKTREE_SCAN_CONCURRENCY = 4;
const GIT_TIMEOUT_MS = 10_000;

export function parseWorktreeListPorcelain(stdout: string): ReadonlyArray<ParsedWorktreeRecord> {
  const records: ParsedWorktreeRecord[] = [];
  const blocks = stdout.trim().split(/\r?\n\r?\n+/);
  for (const block of blocks) {
    if (!block.trim()) continue;
    let worktreePath: string | null = null;
    let headSha: string | null = null;
    let branch: string | null = null;
    let bare = false;
    let detached = false;
    let prunable = false;
    for (const rawLine of block.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (line.startsWith("worktree ")) {
        worktreePath = line.slice("worktree ".length).trim();
      } else if (line.startsWith("HEAD ")) {
        headSha = line.slice("HEAD ".length).trim();
      } else if (line.startsWith("branch ")) {
        const ref = line.slice("branch ".length).trim();
        branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : ref;
      } else if (line === "bare") {
        bare = true;
      } else if (line === "detached") {
        detached = true;
      } else if (line.startsWith("prunable")) {
        prunable = true;
      }
    }
    if (worktreePath) {
      records.push({ path: worktreePath, headSha, branch, bare, detached, prunable });
    }
  }
  return records;
}

export function parseLocalBranches(stdout: string): ReadonlyArray<ParsedLocalBranchRecord> {
  const result: ParsedLocalBranchRecord[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const [branch, headSha, upstreamTrack = "", committerDate = ""] = line.split("\t");
    if (!branch || !headSha) continue;
    result.push({
      branch: branch.trim(),
      headSha: headSha.trim(),
      upstreamTrack: upstreamTrack.trim(),
      committerDateIso: committerDate.trim() || null,
    });
  }
  return result;
}

export function deriveWorktreeSafety(input: {
  readonly isMainCheckout: boolean;
  readonly isSharedOfficial: boolean;
  readonly hasActiveThread: boolean;
  readonly hasActiveTerminal: boolean;
  readonly dirtyFileCount: number;
  readonly unpushedCommitCount: number;
  readonly mergeKind: ForkRuntimeWorktreeMergeKind;
}): {
  readonly status: ForkRuntimeWorktreeStatus;
  readonly lockReasons: ReadonlyArray<ForkRuntimeWorktreeLockReason>;
  readonly canForceDelete: boolean;
} {
  const lockReasons: ForkRuntimeWorktreeLockReason[] = [];
  if (input.isMainCheckout) lockReasons.push("main-checkout");
  if (input.isSharedOfficial) lockReasons.push("shared-official");
  if (input.hasActiveThread) lockReasons.push("active-thread");
  if (input.hasActiveTerminal) lockReasons.push("active-terminal");
  if (input.dirtyFileCount > 0) lockReasons.push("uncommitted-changes");
  if (input.unpushedCommitCount > 0) lockReasons.push("unpushed-commits");

  const isHardProtected =
    input.isMainCheckout ||
    input.isSharedOfficial ||
    input.hasActiveThread ||
    input.hasActiveTerminal;

  if (input.hasActiveThread || input.hasActiveTerminal) {
    return { status: "active", lockReasons, canForceDelete: false };
  }
  if (input.isMainCheckout || input.isSharedOfficial) {
    return { status: "locked", lockReasons, canForceDelete: false };
  }
  // A deleted remote branch does not prove its commits were merged.
  if (
    input.dirtyFileCount > 0 ||
    input.unpushedCommitCount > 0 ||
    input.mergeKind === "unmerged" ||
    input.mergeKind === "gone"
  ) {
    return { status: "locked", lockReasons, canForceDelete: !isHardProtected };
  }
  return { status: "safe", lockReasons: [], canForceDelete: false };
}

/**
 * Pure local squash-merge detection using `git merge-base` + `git commit-tree` + `git cherry`.
 * Creates at most a dangling commit object without touching any ref, index, or working tree.
 */
export const isSquashMergedLocally = Effect.fn("ForkRuntime.isSquashMergedLocally")(function* (
  git: GitVcsDriver.GitVcsDriver["Service"],
  cwd: string,
  baseRef: string,
  branchRef: string,
) {
  const mergeBaseRes = yield* git
    .execute({
      operation: "ForkRuntime.squashMergeBase",
      cwd,
      args: ["merge-base", baseRef, branchRef],
      allowNonZeroExit: true,
      timeoutMs: GIT_TIMEOUT_MS,
    })
    .pipe(Effect.orElseSucceed(() => null));
  const mergeBase = mergeBaseRes !== null ? trimAsciiWhitespace(mergeBaseRes.stdout) : "";
  if (mergeBaseRes === null || mergeBaseRes.exitCode !== 0 || !mergeBase) return false;

  const commitTreeRes = yield* git
    .execute({
      operation: "ForkRuntime.squashCommitTree",
      cwd,
      args: ["commit-tree", `${branchRef}^{tree}`, "-p", mergeBase, "-m", "_"],
      allowNonZeroExit: true,
      timeoutMs: GIT_TIMEOUT_MS,
    })
    .pipe(Effect.orElseSucceed(() => null));
  const syntheticCommit = commitTreeRes !== null ? trimAsciiWhitespace(commitTreeRes.stdout) : "";
  if (commitTreeRes === null || commitTreeRes.exitCode !== 0 || !syntheticCommit) return false;

  const cherryRes = yield* git
    .execute({
      operation: "ForkRuntime.squashCherry",
      cwd,
      args: ["cherry", baseRef, syntheticCommit],
      allowNonZeroExit: true,
      timeoutMs: GIT_TIMEOUT_MS,
    })
    .pipe(Effect.orElseSucceed(() => null));
  if (cherryRes === null || cherryRes.exitCode !== 0) return false;
  const cherryOut = trimAsciiWhitespace(cherryRes.stdout);
  // Empty output (same tree as merge-base) or `- <sha>` means all changes are already in baseRef.
  return cherryOut === "" || cherryOut.startsWith("- ");
});

export const resolveMergeStatus = Effect.fn("ForkRuntime.resolveMergeStatus")(function* (input: {
  readonly git: GitVcsDriver.GitVcsDriver["Service"];
  readonly gitManager: GitManager.GitManager["Service"];
  readonly repositoryPath: string;
  readonly checkCwd: string;
  readonly baseRef: string | null;
  readonly defaultBranch: string | null;
  readonly branch: string | null;
  readonly headSha: string | null;
  readonly upstreamTrack: string;
  readonly lookupPullRequest: boolean;
}) {
  let prNumber: number | null = null;
  let prMergedAtHead = false;

  if (input.lookupPullRequest && input.branch !== null && input.headSha !== null) {
    const pr = yield* input.gitManager
      .branchPullRequest(
        { cwd: input.checkCwd, branch: input.branch },
        { refresh: false, retryFailure: false, includeHeadRepository: true },
      )
      .pipe(Effect.orElseSucceed(() => null));
    if (pr?.state === "merged") {
      prNumber = pr.number;
      if (
        pr.headSha === input.headSha &&
        (input.defaultBranch === null || pr.baseRef === input.defaultBranch)
      ) {
        prMergedAtHead = true;
      }
    }
  }

  if (prMergedAtHead) {
    return { mergeKind: "pr-merged" as const, prNumber };
  }

  if (input.baseRef !== null && input.headSha !== null) {
    const ancestor = yield* input.git
      .execute({
        operation: "ForkRuntime.isAncestor",
        cwd: input.repositoryPath,
        args: ["merge-base", "--is-ancestor", input.headSha, input.baseRef],
        allowNonZeroExit: true,
        timeoutMs: GIT_TIMEOUT_MS,
      })
      .pipe(Effect.orElseSucceed(() => null));
    if (ancestor !== null && ancestor.exitCode === 0) {
      return {
        mergeKind: (prNumber !== null ? "pr-merged" : "merged") as ForkRuntimeWorktreeMergeKind,
        prNumber,
      };
    }

    const cherryPick = yield* input.git
      .execute({
        operation: "ForkRuntime.cherryPick",
        cwd: input.repositoryPath,
        args: ["rev-list", "--cherry-pick", "--right-only", `${input.baseRef}...${input.headSha}`],
        allowNonZeroExit: true,
        appendTruncationMarker: true,
        timeoutMs: GIT_TIMEOUT_MS,
      })
      .pipe(Effect.orElseSucceed(() => null));
    if (
      cherryPick !== null &&
      cherryPick.exitCode === 0 &&
      !cherryPick.stdoutTruncated &&
      trimAsciiWhitespace(cherryPick.stdout) === ""
    ) {
      return {
        mergeKind: (prNumber !== null ? "pr-merged" : "merged") as ForkRuntimeWorktreeMergeKind,
        prNumber,
      };
    }

    const squashed = yield* isSquashMergedLocally(
      input.git,
      input.repositoryPath,
      input.baseRef,
      input.headSha,
    );
    if (squashed) {
      return {
        mergeKind: (prNumber !== null
          ? "pr-merged"
          : "squash-merged") as ForkRuntimeWorktreeMergeKind,
        prNumber,
      };
    }
  }

  if (input.upstreamTrack.includes("[gone]")) {
    return { mergeKind: "gone" as const, prNumber };
  }

  return { mergeKind: "unmerged" as const, prNumber };
});

interface SizeCacheEntry {
  readonly headSha: string | null;
  readonly bytes: number;
  readonly measuredAt: number;
}

const sizeCache = new Map<string, SizeCacheEntry>();

export function invalidateWorktreeSizeCache(worktreePath?: string) {
  if (worktreePath === undefined) {
    sizeCache.clear();
  } else {
    sizeCache.delete(worktreePath);
  }
}

async function measureDirectoryBytesAsync(rootPath: string): Promise<number | null> {
  let total = 0;
  let visited = 0;
  const dirs: string[] = [rootPath];
  while (dirs.length > 0 && visited < SIZE_ENTRY_LIMIT) {
    const batch = dirs.splice(0, SIZE_DIR_CONCURRENCY);
    await Promise.all(
      batch.map(async (current) => {
        let entries;
        try {
          entries = await NodeFSP.readdir(current, { withFileTypes: true });
        } catch {
          return;
        }
        const files: string[] = [];
        for (const entry of entries) {
          if (++visited > SIZE_ENTRY_LIMIT) break;
          if (entry.isSymbolicLink()) continue;
          const full = `${current}/${entry.name}`;
          if (entry.isDirectory()) {
            dirs.push(full);
          } else if (entry.isFile()) {
            files.push(full);
          }
        }
        for (let i = 0; i < files.length; i += SIZE_STAT_BATCH) {
          const stats = await Promise.all(
            files
              .slice(i, i + SIZE_STAT_BATCH)
              .map((file) => NodeFSP.lstat(file).catch(() => null)),
          );
          for (const stat of stats) {
            // Shared hardlinks (pnpm store) do not free blocks when removed.
            if (stat !== null && stat.nlink === 1) {
              total += stat.blocks > 0 ? stat.blocks * 512 : stat.size;
            }
          }
        }
      }),
    );
  }
  return total;
}

class WorktreeMeasureError extends Schema.TaggedError<WorktreeMeasureError>()(
  "WorktreeMeasureError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Failed to measure worktree size.";
  }
}

const measureWorktreeBytes = Effect.fn("ForkRuntime.measureWorktreeBytes")(function* (
  worktreePath: string,
  headSha: string | null,
  forceRefresh: boolean,
) {
  const now = yield* Clock.currentTimeMillis;
  const cached = sizeCache.get(worktreePath);
  if (
    !forceRefresh &&
    cached !== undefined &&
    cached.headSha === headSha &&
    now - cached.measuredAt < SIZE_CACHE_TTL_MS
  ) {
    return cached.bytes;
  }
  const bytes = yield* Effect.tryPromise({
    try: () => measureDirectoryBytesAsync(worktreePath),
    catch: (cause) => new WorktreeMeasureError({ cause }),
  }).pipe(Effect.orElseSucceed(() => null));
  if (bytes !== null) {
    sizeCache.set(worktreePath, { headSha, bytes, measuredAt: now });
  }
  return bytes;
});

export const resolveRepositoryBaseRef = Effect.fn("ForkRuntime.resolveRepositoryBaseRef")(
  function* (git: GitVcsDriver.GitVcsDriver["Service"], repositoryPath: string) {
    const primaryRemote = yield* git
      .resolvePrimaryRemoteName(repositoryPath)
      .pipe(Effect.orElseSucceed(() => null));
    const defaultBranch =
      primaryRemote !== null
        ? yield* git
            .resolveDefaultBranchName(repositoryPath, primaryRemote)
            .pipe(Effect.orElseSucceed(() => null))
        : null;

    if (primaryRemote !== null && defaultBranch !== null) {
      const remoteRef = `refs/remotes/${primaryRemote}/${defaultBranch}`;
      const checkRemote = yield* git
        .execute({
          operation: "ForkRuntime.verifyBaseRemoteRef",
          cwd: repositoryPath,
          args: ["rev-parse", "--verify", "--quiet", remoteRef],
          allowNonZeroExit: true,
          timeoutMs: GIT_TIMEOUT_MS,
        })
        .pipe(Effect.orElseSucceed(() => null));
      if (checkRemote !== null && checkRemote.exitCode === 0) {
        return { baseRef: remoteRef, defaultBranch };
      }
    }

    const candidates = [defaultBranch, "main", "master"].filter(
      (name): name is string => typeof name === "string" && name.length > 0,
    );
    for (const candidate of candidates) {
      const localRef = `refs/heads/${candidate}`;
      const checkLocal = yield* git
        .execute({
          operation: "ForkRuntime.verifyBaseLocalRef",
          cwd: repositoryPath,
          args: ["rev-parse", "--verify", "--quiet", localRef],
          allowNonZeroExit: true,
          timeoutMs: GIT_TIMEOUT_MS,
        })
        .pipe(Effect.orElseSucceed(() => null));
      if (checkLocal !== null && checkLocal.exitCode === 0) {
        return { baseRef: localRef, defaultBranch: candidate };
      }
    }

    return { baseRef: null, defaultBranch };
  },
);

export const scanProjectWorktreesAndBranches = Effect.fn(
  "ForkRuntime.scanProjectWorktreesAndBranches",
)(function* (input: {
  readonly projectId: ProjectId | null;
  readonly projectName: string;
  readonly workspaceRoot: string;
  readonly threadsByWorktreeKey: ReadonlyMap<string, ReadonlyArray<WorktreeThreadAssociation>>;
  readonly activeTerminalPaths: ReadonlyArray<string>;
  readonly portsByWorktreeKey: ReadonlyMap<string, ReadonlyArray<number>>;
  readonly forceRefresh: boolean;
}) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const gitManager = yield* GitManager.GitManager;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const config = yield* ServerConfig.ServerConfig;
  const settingsService = yield* Settings.ServerSettingsService;
  const sharedWorktrees = yield* SharedWorktrees.SharedWorktreePolicy;
  const platform = yield* HostProcess.Platform;
  const home = yield* HostProcess.HomeDirectory;

  const caseInsensitive = platform === "darwin" || platform === "win32";
  const pathKey = (target: string) => {
    const resolved = path.resolve(target);
    return caseInsensitive ? resolved.normalize("NFC").toLowerCase() : resolved;
  };
  const realKey = (target: string) =>
    fs.realPath(target).pipe(
      Effect.map(pathKey),
      Effect.orElseSucceed(() => pathKey(target)),
    );
  const insideDir = (rootKey: string, targetKey: string) =>
    targetKey === rootKey ||
    targetKey.startsWith(`${rootKey}${path.sep}`) ||
    targetKey.startsWith(`${rootKey}/`);

  const exists = yield* fs.exists(input.workspaceRoot).pipe(Effect.orElseSucceed(() => false));
  if (!exists) {
    return {
      worktrees: [] as ReadonlyArray<ForkRuntimeWorktreeEntry>,
      orphanBranches: [] as ReadonlyArray<ForkRuntimeOrphanBranchEntry>,
    };
  }

  const wtListRes = yield* git
    .execute({
      operation: "ForkRuntime.worktreeList",
      cwd: input.workspaceRoot,
      args: ["worktree", "list", "--porcelain"],
      allowNonZeroExit: true,
      timeoutMs: GIT_TIMEOUT_MS,
    })
    .pipe(Effect.orElseSucceed(() => null));

  if (wtListRes === null || wtListRes.exitCode !== 0) {
    return {
      worktrees: [] as ReadonlyArray<ForkRuntimeWorktreeEntry>,
      orphanBranches: [] as ReadonlyArray<ForkRuntimeOrphanBranchEntry>,
    };
  }

  const parsedWorktrees = parseWorktreeListPorcelain(wtListRes.stdout);
  if (parsedWorktrees.length === 0) {
    return {
      worktrees: [] as ReadonlyArray<ForkRuntimeWorktreeEntry>,
      orphanBranches: [] as ReadonlyArray<ForkRuntimeOrphanBranchEntry>,
    };
  }

  // First entry from `git worktree list --porcelain` is always the main repository checkout.
  const mainCheckoutKey = yield* realKey(parsedWorktrees[0]!.path);
  const repositoryPath = parsedWorktrees[0]!.path;
  const { baseRef, defaultBranch } = yield* resolveRepositoryBaseRef(git, repositoryPath);

  const serverSettings = yield* settingsService.getSettings.pipe(Effect.orElseSucceed(() => null));
  const managedDirs = serverSettings
    ? managedWorktreesDirectories(serverSettings, config.worktreesDir, path, home)
    : [config.worktreesDir];
  const managedDirKeys = yield* Effect.forEach(managedDirs, realKey);

  const branchesRes = yield* git
    .execute({
      operation: "ForkRuntime.forEachRef",
      cwd: repositoryPath,
      args: [
        "for-each-ref",
        "--format=%(refname:short)\t%(objectname)\t%(upstream:track)\t%(committerdate:iso-strict)",
        "refs/heads",
      ],
      allowNonZeroExit: true,
      timeoutMs: GIT_TIMEOUT_MS,
    })
    .pipe(Effect.orElseSucceed(() => null));

  const localBranches =
    branchesRes !== null && branchesRes.exitCode === 0
      ? parseLocalBranches(branchesRes.stdout)
      : [];
  const branchInfoByName = new Map(localBranches.map((entry) => [entry.branch, entry]));

  const checkedOutBranches = new Set<string>();
  for (const record of parsedWorktrees) {
    if (record.branch) checkedOutBranches.add(record.branch);
  }

  const activeTerminalKeys = yield* Effect.forEach(input.activeTerminalPaths, realKey);
  const scannedWorktrees = yield* Effect.forEach(
    parsedWorktrees.slice(1),
    Effect.fnUntraced(function* (record) {
      if (record.bare) return null;
      const wtExists = yield* fs.exists(record.path).pipe(Effect.orElseSucceed(() => false));
      if (!wtExists) return null;

      const wtKey = yield* realKey(record.path);
      const isMainCheckout = wtKey === mainCheckoutKey;
      if (isMainCheckout) return null;

      const isExternal = !managedDirKeys.some((rootKey) => insideDir(rootKey, wtKey));

      const sharedRefusal = yield* sharedWorktrees
        .refusal({ cwd: repositoryPath, path: record.path })
        .pipe(
          Effect.provideService(ServerConfig.ServerConfig, config),
          Effect.provideService(FileSystem.FileSystem, fs),
          Effect.provideService(Path.Path, path),
        );
      const isSharedOfficial = sharedRefusal !== null;

      const linkedThreads = input.threadsByWorktreeKey.get(wtKey) ?? [];
      const hasActiveThread = linkedThreads.some((t) => t.active);
      const primaryThread = linkedThreads[0] ?? null;
      const hasActiveTerminal = activeTerminalKeys.some((termKey) => insideDir(wtKey, termKey));
      const listeningPorts = [...(input.portsByWorktreeKey.get(wtKey) ?? [])];

      const statusRes = yield* git
        .execute({
          operation: "ForkRuntime.worktreeStatus",
          cwd: record.path,
          args: ["status", "--porcelain"],
          allowNonZeroExit: true,
          timeoutMs: GIT_TIMEOUT_MS,
        })
        .pipe(Effect.orElseSucceed(() => null));
      const dirtyFileCount =
        statusRes !== null && statusRes.exitCode === 0
          ? statusRes.stdout.split(/\r?\n/).filter((line) => line.length > 0).length
          : 0;

      const branchRecord = record.branch ? branchInfoByName.get(record.branch) : undefined;
      const { mergeKind, prNumber } = yield* resolveMergeStatus({
        git,
        gitManager,
        repositoryPath,
        checkCwd: record.path,
        baseRef,
        defaultBranch,
        branch: record.branch,
        headSha: record.headSha,
        upstreamTrack: branchRecord?.upstreamTrack ?? "",
        lookupPullRequest: true,
      });

      // Unpushed commits check: compare against @{upstream} when present, or against baseRef if unmerged.
      let unpushedCommitCount = 0;
      if (record.branch !== null && (mergeKind === "unmerged" || mergeKind === "gone")) {
        const upstreamAhead = yield* git
          .execute({
            operation: "ForkRuntime.unpushedUpstream",
            cwd: record.path,
            args: ["rev-list", "--count", "@{upstream}..HEAD"],
            allowNonZeroExit: true,
            timeoutMs: GIT_TIMEOUT_MS,
          })
          .pipe(Effect.orElseSucceed(() => null));
        if (upstreamAhead !== null && upstreamAhead.exitCode === 0) {
          const parsed = Number.parseInt(trimAsciiWhitespace(upstreamAhead.stdout), 10);
          if (Number.isFinite(parsed) && parsed > 0) unpushedCommitCount = parsed;
        } else if (baseRef !== null) {
          const baseAhead = yield* git
            .execute({
              operation: "ForkRuntime.unpushedBase",
              cwd: record.path,
              args: ["rev-list", "--count", `${baseRef}..HEAD`],
              allowNonZeroExit: true,
              timeoutMs: GIT_TIMEOUT_MS,
            })
            .pipe(Effect.orElseSucceed(() => null));
          if (baseAhead !== null && baseAhead.exitCode === 0) {
            const parsed = Number.parseInt(trimAsciiWhitespace(baseAhead.stdout), 10);
            if (Number.isFinite(parsed) && parsed > 0) unpushedCommitCount = parsed;
          }
        }
      }

      const { status, lockReasons, canForceDelete } = deriveWorktreeSafety({
        isMainCheckout: false,
        isSharedOfficial,
        hasActiveThread,
        hasActiveTerminal,
        dirtyFileCount,
        unpushedCommitCount,
        mergeKind,
      });

      const bytes = yield* measureWorktreeBytes(record.path, record.headSha, input.forceRefresh);
      const rawActivity = primaryThread?.lastActivityIso ?? branchRecord?.committerDateIso ?? null;
      const lastActivityAt = rawActivity
        ? Option.getOrNull(Option.fromNullishOr(tryParseIsoDateTime(rawActivity)))
        : null;

      return {
        id: wtKey,
        projectId: input.projectId,
        projectName: input.projectName,
        repositoryPath,
        worktreePath: record.path,
        branch: record.branch,
        defaultBranch,
        isExternal,
        mergeKind,
        prNumber,
        dirtyFileCount,
        unpushedCommitCount,
        bytes,
        lastActivityAt,
        status,
        lockReasons: [...lockReasons],
        canForceDelete,
        threadId: primaryThread?.threadId ?? null,
        threadTitle: primaryThread?.title ?? null,
        listeningPorts,
      } satisfies ForkRuntimeWorktreeEntry;
    }),
    { concurrency: WORKTREE_SCAN_CONCURRENCY },
  );
  const worktrees: ForkRuntimeWorktreeEntry[] = scannedWorktrees.filter((entry) => entry !== null);

  // Scan orphan merged local branches (not checked out in any worktree and not the default branch).
  const orphanBranches: ForkRuntimeOrphanBranchEntry[] = [];
  for (const branchRecord of localBranches) {
    if (branchRecord.branch === defaultBranch) continue;
    if (branchRecord.branch === "main" || branchRecord.branch === "master") continue;
    if (checkedOutBranches.has(branchRecord.branch)) continue;

    const { mergeKind, prNumber } = yield* resolveMergeStatus({
      git,
      gitManager,
      repositoryPath,
      checkCwd: repositoryPath,
      baseRef,
      defaultBranch,
      branch: branchRecord.branch,
      headSha: branchRecord.headSha,
      upstreamTrack: branchRecord.upstreamTrack,
      lookupPullRequest: false,
    });

    if (mergeKind === "unmerged") continue;

    orphanBranches.push({
      id: `${repositoryPath}\0${branchRecord.branch}`,
      projectId: input.projectId,
      projectName: input.projectName,
      repositoryPath,
      branch: branchRecord.branch,
      mergeKind: mergeKind as ForkRuntimeBranchMergeKind,
      prNumber,
      lastCommitAt: branchRecord.committerDateIso
        ? tryParseIsoDateTime(branchRecord.committerDateIso)
        : null,
    });
  }

  return { worktrees, orphanBranches };
});

function tryParseIsoDateTime(raw: string): IsoDateTime | null {
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return null;
  return IsoDateTime.make(DateTime.formatIso(DateTime.makeUnsafe(ts)));
}
