// fork: shared non-rendering logic for worktree, port, and headless browser runtime views.
import type {
  DiscoveredLocalServer,
  EnvironmentId,
  ForkRuntimeHeadlessBrowserEntry,
  ForkRuntimeOrphanBranchEntry,
  ForkRuntimeSnapshot,
  ForkRuntimeWorktreeEntry,
  ScopedProjectRef,
  ScopedThreadRef,
} from "@t3tools/contracts";

export interface RuntimeEnvironmentMeta {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly isLocal: boolean;
}

export interface ScopedRuntimeWorktree extends ForkRuntimeWorktreeEntry {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly isLocalEnvironment: boolean;
  readonly selectionKey: string;
}

export interface ScopedRuntimeBranch extends ForkRuntimeOrphanBranchEntry {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly isLocalEnvironment: boolean;
  readonly selectionKey: string;
}

export interface ScopedRuntimeBrowser extends ForkRuntimeHeadlessBrowserEntry {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly isLocalEnvironment: boolean;
  readonly key: string;
}

export interface RuntimePortThreadInfo {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly archivedAt?: unknown | null | undefined;
}

export interface ScopedRuntimePort {
  readonly key: string;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly isLocalEnvironment: boolean;
  readonly port: number;
  readonly pid: number | null;
  readonly processName: string | null;
  readonly server: DiscoveredLocalServer;
  readonly source: "agent" | "terminal";
  readonly orphan: boolean;
  readonly threadRef: ScopedThreadRef;
  readonly threadTitle: string;
  readonly branch: string | null;
  readonly worktreeName: string | null;
}

export interface RuntimeProjectWorktreeGroup {
  readonly key: string;
  readonly projectName: string;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly isLocalEnvironment: boolean;
  readonly totalBytes: number;
  readonly items: readonly ScopedRuntimeWorktree[];
}

export interface RuntimeOverviewStats {
  readonly safeWorktreeCount: number;
  readonly activeWorktreeCount: number;
  readonly lockedWorktreeCount: number;
  readonly orphanBranchCount: number;
  readonly reclaimableDiskBytes: number;
  readonly activeDiskBytes: number;
  readonly lockedDiskBytes: number;
  readonly totalDiskBytes: number;
  readonly orphanBrowserCount: number;
  readonly totalBrowserCount: number;
  readonly orphanBrowserBytes: number;
  readonly activePortCount: number;
  readonly orphanPortCount: number;
  readonly hasAnySafeCleanup: boolean;
}

export const HEADLESS_ENGINE_BRANDS = {
  playwright: "Playwright",
  vitest: "Vitest",
  puppeteer: "Puppeteer",
  "headless-chromium": "Chromium",
} as const;

export const RUNTIME_AGENT_SOURCE_LABEL = "Agent" as const;

const folderName = (path: string): string =>
  path.split(/[\\/]/).findLast((segment) => segment.length > 0) ?? path;

function makeWorktreeSelectionKey(environmentId: EnvironmentId, worktreePath: string): string {
  return `wt:${environmentId}:${worktreePath}`;
}

function makeBranchSelectionKey(
  environmentId: EnvironmentId,
  repositoryPath: string,
  branch: string,
): string {
  return `br:${environmentId}:${repositoryPath}\0${branch}`;
}

export function collectRuntimeItems(input: {
  readonly environments: readonly RuntimeEnvironmentMeta[];
  readonly snapshotsByEnvironment: ReadonlyMap<EnvironmentId, ForkRuntimeSnapshot>;
  readonly filterEnvironmentId: EnvironmentId | null;
}): {
  readonly worktrees: readonly ScopedRuntimeWorktree[];
  readonly orphanBranches: readonly ScopedRuntimeBranch[];
  readonly headlessBrowsers: readonly ScopedRuntimeBrowser[];
} {
  const worktrees: ScopedRuntimeWorktree[] = [];
  const orphanBranches: ScopedRuntimeBranch[] = [];
  const headlessBrowsers: ScopedRuntimeBrowser[] = [];

  for (const env of input.environments) {
    if (input.filterEnvironmentId !== null && env.environmentId !== input.filterEnvironmentId) {
      continue;
    }
    const snapshot = input.snapshotsByEnvironment.get(env.environmentId);
    if (!snapshot) continue;

    for (const wt of snapshot.worktrees) {
      worktrees.push({
        ...wt,
        environmentId: env.environmentId,
        environmentLabel: env.label,
        isLocalEnvironment: env.isLocal,
        selectionKey: makeWorktreeSelectionKey(env.environmentId, wt.worktreePath),
      });
    }
    for (const br of snapshot.orphanBranches) {
      orphanBranches.push({
        ...br,
        environmentId: env.environmentId,
        environmentLabel: env.label,
        isLocalEnvironment: env.isLocal,
        selectionKey: makeBranchSelectionKey(env.environmentId, br.repositoryPath, br.branch),
      });
    }
    for (const browser of snapshot.headlessBrowsers) {
      headlessBrowsers.push({
        ...browser,
        environmentId: env.environmentId,
        environmentLabel: env.label,
        isLocalEnvironment: env.isLocal,
        key: `${env.environmentId}:${browser.pid}`,
      });
    }
  }

  worktrees.sort((a, b) => {
    const rank = (status: ForkRuntimeWorktreeEntry["status"]) =>
      status === "safe" ? 0 : status === "active" ? 1 : 2;
    const diff = rank(a.status) - rank(b.status);
    if (diff !== 0) return diff;
    return (b.bytes ?? 0) - (a.bytes ?? 0);
  });

  headlessBrowsers.sort((a, b) => {
    const rank = (status: ForkRuntimeHeadlessBrowserEntry["status"]) =>
      status === "orphan" ? 0 : status === "idle" ? 1 : 2;
    const diff = rank(a.status) - rank(b.status);
    if (diff !== 0) return diff;
    return b.rssBytes - a.rssBytes;
  });

  return { worktrees, orphanBranches, headlessBrowsers };
}

export function selectScopedRuntimePorts(input: {
  readonly environments: readonly RuntimeEnvironmentMeta[];
  readonly serversByEnvironment: ReadonlyMap<EnvironmentId, readonly DiscoveredLocalServer[]>;
  readonly threads: readonly RuntimePortThreadInfo[];
  readonly filterEnvironmentId: EnvironmentId | null;
  readonly projectRefs?: readonly ScopedProjectRef[];
}): readonly ScopedRuntimePort[] {
  const projectRefs = input.projectRefs ?? [];
  const results: ScopedRuntimePort[] = [];

  for (const env of input.environments) {
    if (input.filterEnvironmentId !== null && env.environmentId !== input.filterEnvironmentId) {
      continue;
    }
    const servers = input.serversByEnvironment.get(env.environmentId);
    if (!servers || servers.length === 0) continue;

    const allowedProjectIds = new Set<string>(
      projectRefs
        .filter((ref) => ref.environmentId === env.environmentId)
        .map((ref) => ref.projectId),
    );
    const allEnvThreads = new Map<string, RuntimePortThreadInfo>();
    for (const thread of input.threads) {
      if (thread.environmentId === env.environmentId) {
        allEnvThreads.set(thread.id, thread);
      }
    }

    const seenPorts = new Set<number>();
    for (const server of servers) {
      const ownerThreadId = server.terminal?.threadId ?? server.agent?.threadId ?? null;
      if (ownerThreadId === null) continue;
      if (seenPorts.has(server.port)) continue;

      // Only list servers owned by threads known to this environment; foreign T3CODE_THREAD_ID
      // values (official T3 Code running side-by-side, another dev server, or inherited desktop
      // apps) do not belong to this environment and must never appear as stoppable orphans.
      const thread = allEnvThreads.get(ownerThreadId) ?? null;
      if (thread === null) continue;
      if (projectRefs.length > 0 && !allowedProjectIds.has(thread.projectId)) {
        continue;
      }

      seenPorts.add(server.port);
      const orphan = thread.archivedAt !== null && thread.archivedAt !== undefined;
      const source: ScopedRuntimePort["source"] = server.terminal !== null ? "terminal" : "agent";

      results.push({
        key: `${env.environmentId}:${server.pid ?? "nopid"}:${server.port}`,
        environmentId: env.environmentId,
        environmentLabel: env.label,
        isLocalEnvironment: env.isLocal,
        port: server.port,
        pid: server.pid,
        processName: server.processName,
        server,
        source,
        orphan,
        threadRef: {
          environmentId: env.environmentId,
          threadId: thread.id as ScopedThreadRef["threadId"],
        },
        threadTitle: thread.title,
        branch: thread.branch,
        worktreeName: thread.worktreePath !== null ? folderName(thread.worktreePath) : null,
      });
    }
  }

  return [...results].sort((a, b) => {
    if (a.orphan !== b.orphan) return a.orphan ? -1 : 1;
    return a.port - b.port;
  });
}

export function groupWorktreesByProject(
  worktrees: readonly ScopedRuntimeWorktree[],
  filter: "all" | "safe" | "locked",
): readonly RuntimeProjectWorktreeGroup[] {
  const filtered = worktrees.filter((wt) => {
    if (filter === "safe") return wt.status === "safe";
    if (filter === "locked") return wt.status !== "safe";
    return true;
  });

  const groups = new Map<
    string,
    {
      readonly key: string;
      readonly projectName: string;
      readonly environmentId: EnvironmentId;
      readonly environmentLabel: string;
      readonly isLocalEnvironment: boolean;
      totalBytes: number;
      items: ScopedRuntimeWorktree[];
    }
  >();

  for (const wt of filtered) {
    const key = `${wt.environmentId}:${wt.projectId ?? wt.repositoryPath}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        projectName: wt.projectName,
        environmentId: wt.environmentId,
        environmentLabel: wt.environmentLabel,
        isLocalEnvironment: wt.isLocalEnvironment,
        totalBytes: 0,
        items: [],
      };
      groups.set(key, group);
    }
    group.totalBytes += wt.bytes ?? 0;
    group.items.push(wt);
  }

  return [...groups.values()].sort((a, b) => b.totalBytes - a.totalBytes);
}

export function summarizeRuntimeOverview(input: {
  readonly worktrees: readonly ScopedRuntimeWorktree[];
  readonly orphanBranches: readonly ScopedRuntimeBranch[];
  readonly headlessBrowsers: readonly ScopedRuntimeBrowser[];
  readonly ports: readonly ScopedRuntimePort[];
}): RuntimeOverviewStats {
  let safeWorktreeCount = 0;
  let activeWorktreeCount = 0;
  let lockedWorktreeCount = 0;
  let reclaimableDiskBytes = 0;
  let activeDiskBytes = 0;
  let lockedDiskBytes = 0;

  for (const wt of input.worktrees) {
    const bytes = wt.bytes ?? 0;
    if (wt.status === "safe") {
      safeWorktreeCount++;
      reclaimableDiskBytes += bytes;
    } else if (wt.status === "active") {
      activeWorktreeCount++;
      activeDiskBytes += bytes;
    } else {
      lockedWorktreeCount++;
      lockedDiskBytes += bytes;
    }
  }

  let orphanBrowserCount = 0;
  let orphanBrowserBytes = 0;
  for (const browser of input.headlessBrowsers) {
    if (browser.status === "orphan") {
      orphanBrowserCount++;
      orphanBrowserBytes += browser.rssBytes;
    }
  }

  let orphanPortCount = 0;
  for (const port of input.ports) {
    if (port.orphan) orphanPortCount++;
  }

  const totalDiskBytes = reclaimableDiskBytes + activeDiskBytes + lockedDiskBytes;
  const hasAnySafeCleanup =
    safeWorktreeCount > 0 || input.orphanBranches.length > 0 || orphanBrowserCount > 0;

  return {
    safeWorktreeCount,
    activeWorktreeCount,
    lockedWorktreeCount,
    orphanBranchCount: input.orphanBranches.length,
    reclaimableDiskBytes,
    activeDiskBytes,
    lockedDiskBytes,
    totalDiskBytes,
    orphanBrowserCount,
    totalBrowserCount: input.headlessBrowsers.length,
    orphanBrowserBytes,
    activePortCount: input.ports.length,
    orphanPortCount,
    hasAnySafeCleanup,
  };
}

export function formatCompactDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  if (safe < 60) return "<1m";
  const minutes = Math.floor(safe / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export function formatCompactAge(isoDate: string | null, nowMs: number): string {
  if (!isoDate) return "";
  const ts = Date.parse(isoDate);
  if (!Number.isFinite(ts)) return "";
  const deltaSeconds = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (deltaSeconds < 60) return "<1m";
  return formatCompactDuration(deltaSeconds);
}
