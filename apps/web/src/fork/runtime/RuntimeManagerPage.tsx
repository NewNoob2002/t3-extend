// fork: compact centered Worktrees, Ports & Headless Browsers manager page.
import { useAtomValue } from "@effect/atom-react";
import {
  HEADLESS_ENGINE_BRANDS,
  RUNTIME_AGENT_SOURCE_LABEL,
  formatCompactAge,
  formatCompactDuration,
  groupWorktreesByProject,
  type ScopedRuntimeBranch,
  type ScopedRuntimeBrowser,
  type ScopedRuntimePort,
  type ScopedRuntimeWorktree,
} from "@t3tools/client-runtime/fork/runtime/summary";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthPreviewOperateScope,
  AuthTerminalOperateScope,
  type EnvironmentId,
  type ForkRuntimeHeadlessEngine,
  type ForkRuntimeWorktreeLockReason,
  type ForkRuntimeWorktreeMergeKind,
  OFFICIAL_APP_NAME,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import {
  ArrowUpRightIcon,
  CableIcon,
  CheckCircle2Icon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  EyeIcon,
  FolderIcon,
  GhostIcon,
  GitBranchIcon,
  GlobeIcon,
  LockIcon,
  MoreHorizontalIcon,
  PlugIcon,
  ServerIcon,
  ShieldCheckIcon,
  SquareIcon,
  Trash2Icon,
  ZapIcon,
} from "lucide-react";
import { useState } from "react";

import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { openDiscoveredPort } from "../../components/preview/openDiscoveredPort";
import { PullRequestGlyph } from "../../components/pullRequest/pullRequestIcons";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { RefreshIcon } from "../../components/ui/refresh-icon";
import { ScrollArea } from "../../components/ui/scroll-area";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { SidebarInset } from "../../components/ui/sidebar";
import { Spinner } from "../../components/ui/spinner";
import { Switch } from "../../components/ui/switch";
import { toastManager } from "../../components/ui/toast";
import { isElectron } from "../../env";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useT } from "../../hooks/useT";
import { formatBytes } from "../../lib/formatBytes";
import { cn } from "../../lib/utils";
import { useEnvironments } from "../../state/environments";
import {
  canForwardPorts,
  findPortForward,
  forwardPort,
  stopPortForward,
  usePortForwards,
} from "../../state/portForwards";
import { previewEnvironment } from "../../state/preview";
import { shellEnvironment } from "../../state/shell";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import {
  forkRuntimeCommands,
  refreshForkRuntimeEnvironment,
  refreshForkRuntimeEnvironments,
  useMultiEnvironmentRuntime,
} from "./runtimeStore";

export type RuntimeManagerTab = "worktrees" | "ports" | "browsers";
type WorktreeFilter = "all" | "safe" | "locked";

function mergeLabel(
  kind: ForkRuntimeWorktreeMergeKind,
  prNumber: number | null,
  t: ReturnType<typeof useT>,
): string | null {
  switch (kind) {
    case "pr-merged":
      return prNumber !== null ? `PR #${prNumber}` : t("Merged");
    case "merged":
      return t("Merged");
    case "squash-merged":
      return t("Squash");
    case "gone":
      return t("Remote gone");
    case "unmerged":
      return null;
  }
}

function engineLabel(engine: ForkRuntimeHeadlessEngine, t: ReturnType<typeof useT>): string {
  return engine === "t3-preview" ? t("T3 Preview") : HEADLESS_ENGINE_BRANDS[engine];
}

function lockReasonTooltip(wt: ScopedRuntimeWorktree, t: ReturnType<typeof useT>): string {
  const parts: string[] = [];
  for (const reason of wt.lockReasons) {
    parts.push(lockReasonLabel(reason, wt, t));
  }
  if (parts.length === 0 && wt.mergeKind === "unmerged") {
    parts.push(t("Branch has not been merged yet"));
  }
  return parts.join(" · ");
}

function lockReasonLabel(
  reason: ForkRuntimeWorktreeLockReason,
  wt: ScopedRuntimeWorktree,
  t: ReturnType<typeof useT>,
): string {
  switch (reason) {
    case "active-thread":
      return t("Active thread running");
    case "active-terminal":
      return t("Open terminal session");
    case "uncommitted-changes":
      return t("{count} uncommitted changes", { count: wt.dirtyFileCount });
    case "unpushed-commits":
      return t("{count} unpushed commits", { count: wt.unpushedCommitCount });
    case "shared-official":
      return t("Shared with {app}", { app: OFFICIAL_APP_NAME });
    case "main-checkout":
      return t("Main checkout");
  }
}

function RuntimePortRow(props: {
  readonly entry: ScopedRuntimePort;
  readonly forwardLocalPort: number | null;
  readonly canForward: boolean;
  readonly busyKey: string | null;
  readonly onOpenPreview: (entry: ScopedRuntimePort) => void;
  readonly onToggleForward: (entry: ScopedRuntimePort, forwarded: boolean) => void;
  readonly onOpenThread: (environmentId: EnvironmentId, threadId: string) => void;
  readonly onStopPort: (entry: ScopedRuntimePort) => void;
}) {
  const t = useT();
  const { entry } = props;
  const canOperatePreview = useEnvironmentScope(entry.environmentId, AuthPreviewOperateScope);
  const canStopServer = useAtomValue(
    previewEnvironment.stopLocalServer.permissionAtom(entry.environmentId),
  );
  const isRowBusy = props.busyKey === entry.key || props.busyKey === `fwd:${entry.key}`;

  return (
    <div className="flex min-h-10 items-center gap-2.5 px-3.5 py-2 transition-colors hover:bg-muted/35">
      <div className="flex size-4 shrink-0 items-center justify-center">
        <span
          className={cn("size-1.5 rounded-full", entry.orphan ? "bg-warning" : "bg-success")}
          aria-hidden
        />
      </div>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
          :{entry.port}
        </span>
        <span className="inline-flex flex-wrap items-center gap-1.5 text-2xs">
          {entry.processName ? (
            <span className="font-mono text-muted-foreground">{entry.processName}</span>
          ) : null}
          {entry.processName ? (
            <span className="text-muted-foreground/40" aria-hidden>
              ·
            </span>
          ) : null}
          {entry.orphan ? (
            <span className="inline-flex items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-3xs font-medium text-warning-foreground">
              <GhostIcon className="size-2.5" aria-hidden />
              <span>{t("Orphan")}</span>
            </span>
          ) : (
            <span className="text-info-foreground">
              {entry.source === "terminal" ? t("Terminal") : RUNTIME_AGENT_SOURCE_LABEL}
            </span>
          )}
          {(entry.branch ?? entry.worktreeName) ? (
            <>
              <span className="text-muted-foreground/40" aria-hidden>
                ·
              </span>
              <span className="truncate text-muted-foreground max-w-36">
                {entry.branch ?? entry.worktreeName}
              </span>
            </>
          ) : null}
          {!entry.isLocalEnvironment ? (
            <>
              <span className="text-muted-foreground/40" aria-hidden>
                ·
              </span>
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <ServerIcon className="size-2.5" aria-hidden />
                <span>{entry.environmentLabel}</span>
              </span>
            </>
          ) : null}
          {props.forwardLocalPort !== null ? (
            <>
              <span className="text-muted-foreground/40" aria-hidden>
                ·
              </span>
              <span className="text-success">
                {t("Forwarded :{port}", { port: props.forwardLocalPort })}
              </span>
            </>
          ) : null}
        </span>
      </div>
      <div className="flex min-w-18 shrink-0 items-center justify-end gap-0.5">
        {canOperatePreview ? (
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={t("Open in preview")}
                onClick={() => props.onOpenPreview(entry)}
              >
                <EyeIcon className="size-3.5" />
              </Button>
            }
            label={t("Open in preview")}
          />
        ) : null}
        {props.canForward ? (
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={
                  props.forwardLocalPort !== null
                    ? t("Stop forwarding")
                    : t("Forward to this machine")
                }
                disabled={props.busyKey !== null}
                onClick={() => props.onToggleForward(entry, props.forwardLocalPort !== null)}
              >
                <CableIcon
                  className={cn("size-3.5", props.forwardLocalPort !== null && "text-primary")}
                />
              </Button>
            }
            label={
              props.forwardLocalPort !== null ? t("Stop forwarding") : t("Forward to this machine")
            }
          />
        ) : null}
        <SharedTooltipTrigger
          render={
            <Button
              size="icon-xs"
              variant="ghost-muted"
              aria-label={t("Open thread")}
              onClick={() => props.onOpenThread(entry.environmentId, entry.threadRef.threadId)}
            >
              <ArrowUpRightIcon className="size-3.5" />
            </Button>
          }
          label={entry.threadTitle || t("Open thread")}
        />
        {canStopServer && entry.pid !== null ? (
          <SharedTooltipTrigger
            render={
              <Button
                size="icon-xs"
                variant="ghost-destructive"
                aria-label={t("Stop server")}
                disabled={props.busyKey !== null}
                onClick={() => props.onStopPort(entry)}
              >
                {isRowBusy ? <Spinner size="xs" /> : <SquareIcon className="size-3 fill-current" />}
              </Button>
            }
            label={t("Stop server")}
          />
        ) : null}
      </div>
    </div>
  );
}

export function RuntimeManagerPage(props: {
  readonly initialTab?: RuntimeManagerTab | undefined;
  readonly initialEnvironmentId?: EnvironmentId | null | undefined;
}) {
  const t = useT();
  const messages = useMessages();
  const navigate = useNavigate();
  const nowMs = Date.parse(`${useNowMinute()}Z`);
  const { environments: allEnvironments } = useEnvironments();

  const [tab, setTab] = useState<RuntimeManagerTab>(props.initialTab ?? "worktrees");
  const [filterEnvId, setFilterEnvId] = useState<EnvironmentId | null>(
    props.initialEnvironmentId ?? null,
  );
  const [wtFilter, setWtFilter] = useState<WorktreeFilter>("all");
  const [deleteBranchWithWt, setDeleteBranchWithWt] = useState(true);
  const [branchesExpanded, setBranchesExpanded] = useState(true);
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(() => new Set());
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [forceTarget, setForceTarget] = useState<ScopedRuntimeWorktree | null>(null);

  const view = useMultiEnvironmentRuntime(filterEnvId);
  const forwards = usePortForwards();

  const removeWorktreeCmd = useAtomCommand(forkRuntimeCommands.removeWorktree, {
    reportFailure: false,
  });
  const deleteBranchCmd = useAtomCommand(forkRuntimeCommands.deleteBranch, {
    reportFailure: false,
  });
  const killBrowserCmd = useAtomCommand(forkRuntimeCommands.killHeadlessBrowser, {
    reportFailure: false,
  });
  const cleanOrphanBrowsersCmd = useAtomCommand(forkRuntimeCommands.cleanOrphanBrowsers, {
    reportFailure: false,
  });
  const cleanSafeCmd = useAtomCommand(forkRuntimeCommands.cleanSafe, { reportFailure: false });
  const setIdleReclaimCmd = useAtomCommand(forkRuntimeCommands.setIdleBrowserReclaim, {
    reportFailure: false,
  });
  const stopServerCmd = useAtomCommand(previewEnvironment.stopLocalServer, {
    reportFailure: false,
  });
  const openPreviewCmd = useAtomCommand(previewEnvironment.open, { reportFailure: false });
  const openInEditorCmd = useAtomCommand(shellEnvironment.openInEditor, { reportFailure: false });

  const primaryEnvId = filterEnvId ?? view.environments[0]?.environmentId ?? null;
  const canForwardOnPrimary = useEnvironmentScope(primaryEnvId, AuthTerminalOperateScope);

  const safeWorktrees = view.worktrees.filter((wt) => wt.status === "safe");
  const groups = groupWorktreesByProject(view.worktrees, wtFilter);

  const selectedSafeWorktrees = safeWorktrees.filter((wt) => selectedKeys.has(wt.selectionKey));
  const selectedOrphanBranches = view.orphanBranches.filter((br) =>
    selectedKeys.has(br.selectionKey),
  );
  const selectedCount = selectedSafeWorktrees.length + selectedOrphanBranches.length;
  const selectedDiskBytes = selectedSafeWorktrees.reduce((sum, wt) => sum + (wt.bytes ?? 0), 0);

  const reportError = (title: string, error: unknown) => {
    toastManager.add({
      type: "error",
      title,
      description: error instanceof Error ? error.message : String(error),
    });
  };

  const toggleSelection = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectAllOrphanBranches = () => {
    setBranchesExpanded(true);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      for (const br of view.orphanBranches) next.add(br.selectionKey);
      return next;
    });
  };

  const openThread = (environmentId: EnvironmentId, threadId: string) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId as never)),
    });
  };

  const openFolder = async (environmentId: EnvironmentId, worktreePath: string) => {
    const result = await openInEditorCmd({
      environmentId,
      input: { cwd: worktreePath, editor: "file-manager" },
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportError(t("Could not open folder"), squashAtomCommandFailure(result));
    }
  };

  const handleDeleteWorktree = async (wt: ScopedRuntimeWorktree, force: boolean) => {
    if (busyKey !== null) return;
    setBusyKey(wt.selectionKey);
    const result = await removeWorktreeCmd({
      environmentId: wt.environmentId,
      input: {
        repositoryPath: wt.repositoryPath,
        worktreePath: wt.worktreePath,
        deleteBranch: deleteBranchWithWt,
        force,
      },
    });
    setBusyKey(null);
    setForceTarget(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        reportError(t("Could not remove worktree"), squashAtomCommandFailure(result));
      }
      return;
    }
    if (!result.value.removed) {
      toastManager.add({
        type: "error",
        title: t("Could not remove worktree"),
        description: result.value.reason ?? undefined,
      });
      return;
    }
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      next.delete(wt.selectionKey);
      return next;
    });
    toastManager.add({
      type: "success",
      title: t("Removed {name}", { name: wt.branch ?? wt.worktreePath }),
      description:
        result.value.bytesFreed > 0
          ? t("Freed {size}", { size: formatBytes(result.value.bytesFreed) })
          : undefined,
    });
    refreshForkRuntimeEnvironment(wt.environmentId);
  };

  const handleDeleteBranch = async (br: ScopedRuntimeBranch) => {
    if (busyKey !== null) return;
    setBusyKey(br.selectionKey);
    const result = await deleteBranchCmd({
      environmentId: br.environmentId,
      input: {
        repositoryPath: br.repositoryPath,
        branch: br.branch,
        force: false,
      },
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        reportError(t("Could not delete branch"), squashAtomCommandFailure(result));
      }
      return;
    }
    if (!result.value.deleted) {
      toastManager.add({
        type: "error",
        title: t("Could not delete branch"),
        description: result.value.reason ?? undefined,
      });
      return;
    }
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      next.delete(br.selectionKey);
      return next;
    });
    toastManager.add({
      type: "success",
      title: t("Deleted branch {name}", { name: br.branch }),
    });
    refreshForkRuntimeEnvironment(br.environmentId);
  };

  const handleCleanSelected = async () => {
    if (busyKey !== null || selectedCount === 0) return;
    setBusyKey("clean-selected");

    const byEnv = new Map<
      EnvironmentId,
      {
        worktreePaths: string[];
        branches: Array<{ readonly repositoryPath: string; readonly branch: string }>;
      }
    >();
    const ensureEnv = (envId: EnvironmentId) => {
      let bucket = byEnv.get(envId);
      if (!bucket) {
        bucket = { worktreePaths: [], branches: [] };
        byEnv.set(envId, bucket);
      }
      return bucket;
    };
    for (const wt of selectedSafeWorktrees) {
      ensureEnv(wt.environmentId).worktreePaths.push(wt.worktreePath);
    }
    for (const br of selectedOrphanBranches) {
      ensureEnv(br.environmentId).branches.push({
        repositoryPath: br.repositoryPath,
        branch: br.branch,
      });
    }

    let removedWorktrees = 0;
    let deletedBranches = 0;
    let diskBytesFreed = 0;
    const failures: string[] = [];

    for (const [envId, payload] of byEnv.entries()) {
      const result = await cleanSafeCmd({
        environmentId: envId,
        input: {
          worktreePaths: payload.worktreePaths,
          branches: payload.branches,
          deleteBranchesWithWorktrees: deleteBranchWithWt,
          includeOrphanBrowsers: false,
        },
      });
      if (result._tag === "Success") {
        removedWorktrees += result.value.removedWorktrees;
        deletedBranches += result.value.deletedBranches;
        diskBytesFreed += result.value.diskBytesFreed;
        failures.push(...result.value.failures);
      } else if (!isAtomCommandInterrupted(result)) {
        const failure = squashAtomCommandFailure(result);
        failures.push(failure instanceof Error ? failure.message : String(failure));
      }
    }

    setBusyKey(null);
    setSelectedKeys(new Set());
    refreshForkRuntimeEnvironments([...byEnv.keys()]);

    if (failures.length > 0 && removedWorktrees === 0 && deletedBranches === 0) {
      toastManager.add({
        type: "error",
        title: t("Cleanup failed"),
        description: failures[0],
      });
    } else {
      toastManager.add({
        type: "success",
        title: t("Cleaned {worktrees} worktrees and {branches} branches", {
          worktrees: removedWorktrees,
          branches: deletedBranches,
        }),
        description:
          diskBytesFreed > 0 ? t("Freed {size}", { size: formatBytes(diskBytesFreed) }) : undefined,
      });
    }
  };

  const handleCleanAllSafe = async () => {
    if (busyKey !== null || !view.overview.hasAnySafeCleanup) return;
    setBusyKey("clean-all");

    const targetEnvIds =
      filterEnvId !== null ? [filterEnvId] : view.environments.map((e) => e.environmentId);

    let removedWorktrees = 0;
    let deletedBranches = 0;
    let killedBrowsers = 0;
    let stoppedPorts = 0;
    let diskBytesFreed = 0;
    let memoryBytesFreed = 0;
    const failures: string[] = [];

    for (const envId of targetEnvIds) {
      const result = await cleanSafeCmd({
        environmentId: envId,
        input: {
          deleteBranchesWithWorktrees: deleteBranchWithWt,
          includeOrphanBrowsers: true,
        },
      });
      if (result._tag === "Success") {
        removedWorktrees += result.value.removedWorktrees;
        deletedBranches += result.value.deletedBranches;
        killedBrowsers += result.value.killedBrowsers;
        stoppedPorts += result.value.stoppedPorts;
        diskBytesFreed += result.value.diskBytesFreed;
        memoryBytesFreed += result.value.memoryBytesFreed;
        failures.push(...result.value.failures);
      } else if (!isAtomCommandInterrupted(result)) {
        const failure = squashAtomCommandFailure(result);
        failures.push(failure instanceof Error ? failure.message : String(failure));
      }
    }

    setBusyKey(null);
    setSelectedKeys(new Set());
    refreshForkRuntimeEnvironments(targetEnvIds);

    const summaryParts = [
      diskBytesFreed > 0 ? t("Disk +{size}", { size: formatBytes(diskBytesFreed) }) : null,
      memoryBytesFreed > 0 ? t("Memory +{size}", { size: formatBytes(memoryBytesFreed) }) : null,
      removedWorktrees > 0 ? t("{count} worktrees", { count: removedWorktrees }) : null,
      deletedBranches > 0 ? t("{count} branches", { count: deletedBranches }) : null,
      killedBrowsers > 0 ? t("{count} browsers", { count: killedBrowsers }) : null,
      stoppedPorts > 0 ? t("{count} ports", { count: stoppedPorts }) : null,
    ].filter(Boolean);

    toastManager.add({
      type: failures.length > 0 && summaryParts.length === 0 ? "error" : "success",
      title:
        failures.length > 0 && summaryParts.length === 0
          ? t("Cleanup failed")
          : t("Safe cleanup finished"),
      description: summaryParts.length > 0 ? summaryParts.join(" · ") : (failures[0] ?? undefined),
    });
  };

  const handleStopPort = async (portEntry: ScopedRuntimePort) => {
    if (busyKey !== null || portEntry.pid === null) return;
    setBusyKey(portEntry.key);
    const result = await stopServerCmd({
      environmentId: portEntry.environmentId,
      input: { pid: portEntry.pid, port: portEntry.port },
    });
    setBusyKey(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportError(t("Could not stop server"), squashAtomCommandFailure(result));
      return;
    }
    toastManager.add({
      type: "success",
      title: t("Stopped :{port}", { port: portEntry.port }),
    });
    refreshForkRuntimeEnvironment(portEntry.environmentId);
  };

  const handleStopWorktreePort = async (wt: ScopedRuntimeWorktree, portNumber: number) => {
    const match = view.ports.find(
      (entry) => entry.environmentId === wt.environmentId && entry.port === portNumber,
    );
    if (!match) return;
    await handleStopPort(match);
  };

  const handleOpenPortPreview = async (portEntry: ScopedRuntimePort) => {
    const result = await openDiscoveredPort({
      threadRef: portEntry.threadRef,
      port: portEntry.server,
      openPreview: openPreviewCmd,
    });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      reportError(t("Unable to open preview"), squashAtomCommandFailure(result));
    }
  };

  const handleToggleForward = async (portEntry: ScopedRuntimePort, forwarded: boolean) => {
    if (busyKey !== null) return;
    setBusyKey(`fwd:${portEntry.key}`);
    const op = forwarded
      ? stopPortForward(portEntry.environmentId, portEntry.port)
      : forwardPort(portEntry.environmentId, portEntry.port, messages);
    await op.catch((error: unknown) => reportError(t("Could not forward port"), error));
    setBusyKey(null);
  };

  const handleKillBrowser = async (browser: ScopedRuntimeBrowser) => {
    if (busyKey !== null) return;
    setBusyKey(browser.key);
    const result = await killBrowserCmd({
      environmentId: browser.environmentId,
      input: { pid: browser.pid, force: false },
    });
    setBusyKey(null);
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) {
        reportError(t("Could not stop headless browser"), squashAtomCommandFailure(result));
      }
      return;
    }
    if (!result.value.killed) {
      toastManager.add({
        type: "error",
        title: t("Could not stop headless browser"),
        description: result.value.reason ?? undefined,
      });
      return;
    }
    toastManager.add({
      type: "success",
      title: t("Stopped {name}", { name: browser.name }),
      description:
        result.value.bytesFreed > 0
          ? t("Freed {size}", { size: formatBytes(result.value.bytesFreed) })
          : undefined,
    });
    refreshForkRuntimeEnvironment(browser.environmentId);
  };

  const handleCleanOrphanBrowsers = async () => {
    if (busyKey !== null || view.overview.orphanBrowserCount === 0) return;
    setBusyKey("clean-orphans");
    const targetEnvIds =
      filterEnvId !== null ? [filterEnvId] : view.environments.map((e) => e.environmentId);

    let killedCount = 0;
    let bytesFreed = 0;
    for (const envId of targetEnvIds) {
      const result = await cleanOrphanBrowsersCmd({ environmentId: envId, input: {} });
      if (result._tag === "Success") {
        killedCount += result.value.killedCount;
        bytesFreed += result.value.bytesFreed;
      }
    }
    setBusyKey(null);
    refreshForkRuntimeEnvironments(targetEnvIds);
    toastManager.add({
      type: "success",
      title: t("Cleaned {count} orphan headless browsers", { count: killedCount }),
      description:
        bytesFreed > 0 ? t("Freed {size}", { size: formatBytes(bytesFreed) }) : undefined,
    });
  };

  const handleToggleIdleReclaim = async (enabled: boolean) => {
    const targetEnvIds =
      filterEnvId !== null ? [filterEnvId] : view.environments.map((e) => e.environmentId);
    for (const envId of targetEnvIds) {
      await setIdleReclaimCmd({
        environmentId: envId,
        input: { enabled, timeoutMinutes: view.idleBrowserTimeoutMinutes },
      });
    }
    refreshForkRuntimeEnvironments(targetEnvIds);
  };

  const diskTotal = Math.max(1, view.overview.totalDiskBytes);
  const reclaimPct = (view.overview.reclaimableDiskBytes / diskTotal) * 100;
  const activePct = (view.overview.activeDiskBytes / diskTotal) * 100;
  const lockedPct = (view.overview.lockedDiskBytes / diskTotal) * 100;

  return (
    <SidebarInset className="min-h-0 flex-1 overflow-hidden">
      <WorkspacePageHeader electron={isElectron}>
        <div className="mx-auto flex w-full max-w-xl items-center justify-between gap-2">
          <h1 className="truncate text-sm font-semibold text-foreground">
            {t("Workspaces & Runtime")}
          </h1>
          <div className="flex items-center gap-1.5">
            {view.environments.length > 1 ? (
              <div className="inline-flex items-center rounded-lg border border-border/70 bg-muted/60 p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setFilterEnvId(null)}
                  className={cn(
                    "cursor-pointer rounded-md px-2 py-0.5 font-medium transition-colors",
                    filterEnvId === null
                      ? "bg-card text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t("All")}
                </button>
                {view.environments.map((env) => (
                  <button
                    key={env.environmentId}
                    type="button"
                    onClick={() => setFilterEnvId(env.environmentId)}
                    className={cn(
                      "cursor-pointer truncate rounded-md px-2 py-0.5 font-medium transition-colors max-w-28",
                      filterEnvId === env.environmentId
                        ? "bg-card text-foreground shadow-xs"
                        : "text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {env.label}
                  </button>
                ))}
              </div>
            ) : null}
            <SharedTooltipTrigger
              render={
                <Button
                  size="icon-xs"
                  variant="ghost-muted"
                  aria-label={t("Refresh")}
                  disabled={view.isLoading}
                  onClick={view.refreshAll}
                >
                  <RefreshIcon size="xs" refreshing={view.isLoading} />
                </Button>
              }
              label={t("Refresh")}
            />
          </div>
        </div>
      </WorkspacePageHeader>

      <ScrollArea className="min-h-0 flex-1">
        <div className="mx-auto flex w-full max-w-xl flex-col gap-3 px-4 pt-2 pb-12">
          {/* Compact overview & proportion strip */}
          <div className="flex flex-col gap-2.5 rounded-xl border border-border/80 bg-card px-4 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-3.5 text-xs">
                <span className="inline-flex items-baseline gap-1.5">
                  <span className="font-mono text-sm font-semibold tabular-nums text-success">
                    {formatBytes(view.overview.reclaimableDiskBytes)}
                  </span>
                  <span className="text-muted-foreground">
                    {t("Disk · {count} WT", { count: view.overview.safeWorktreeCount })}
                  </span>
                </span>
                <span className="h-3.5 w-px bg-border/75" aria-hidden />
                <span className="inline-flex items-baseline gap-1.5">
                  <span
                    className={cn(
                      "font-mono text-sm font-semibold tabular-nums",
                      view.overview.orphanBrowserBytes > 0
                        ? "text-warning-foreground"
                        : "text-foreground",
                    )}
                  >
                    {formatBytes(view.overview.orphanBrowserBytes)}
                  </span>
                  <span className="text-muted-foreground">
                    {t("Orphan RAM · {count}", { count: view.overview.orphanBrowserCount })}
                  </span>
                </span>
                <span className="h-3.5 w-px bg-border/75" aria-hidden />
                <span className="inline-flex items-baseline gap-1.5">
                  <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                    {view.overview.activePortCount}
                  </span>
                  <span className="text-muted-foreground">{t("Ports")}</span>
                </span>
              </div>

              <Button
                size="compact"
                variant="default"
                disabled={!view.overview.hasAnySafeCleanup || busyKey !== null}
                onClick={() => void handleCleanAllSafe()}
              >
                {busyKey === "clean-all" ? (
                  <Spinner size="xs" />
                ) : (
                  <Trash2Icon className="size-3.5" aria-hidden />
                )}
                <span>{t("Clean safe")}</span>
              </Button>
            </div>

            {view.overview.totalDiskBytes > 0 ? (
              <div className="flex flex-col gap-1.5">
                <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted">
                  {reclaimPct > 0 ? (
                    <div
                      className="h-full rounded-full bg-success"
                      style={{ width: `${reclaimPct}%` }}
                    />
                  ) : null}
                  {activePct > 0 ? (
                    <div
                      className="h-full rounded-full bg-info"
                      style={{ width: `${activePct}%` }}
                    />
                  ) : null}
                  {lockedPct > 0 ? (
                    <div
                      className="h-full rounded-full bg-muted-foreground/45"
                      style={{ width: `${lockedPct}%` }}
                    />
                  ) : null}
                </div>
                <div className="flex flex-wrap items-center gap-3.5 text-2xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-1.5 rounded-full bg-success" aria-hidden />
                    <span>{t("Reclaimable")}</span>
                    <span className="font-mono tabular-nums">
                      {formatBytes(view.overview.reclaimableDiskBytes)}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-1.5 rounded-full bg-info" aria-hidden />
                    <span>{t("Active")}</span>
                    <span className="font-mono tabular-nums">
                      {formatBytes(view.overview.activeDiskBytes)}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="size-1.5 rounded-full bg-muted-foreground/55" aria-hidden />
                    <span>{t("Protected")}</span>
                    <span className="font-mono tabular-nums">
                      {formatBytes(view.overview.lockedDiskBytes)}
                    </span>
                  </span>
                </div>
              </div>
            ) : null}
          </div>

          {/* Main tabbed panel */}
          <div className="overflow-hidden rounded-xl border border-border/80 bg-card">
            <div className="flex items-center justify-between gap-2 border-b border-border/70 px-3 py-2">
              <div className="inline-flex items-center gap-1" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "worktrees"}
                  onClick={() => setTab("worktrees")}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    tab === "worktrees"
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                  )}
                >
                  <GitBranchIcon className="size-3.5" aria-hidden />
                  <span>{t("Worktrees & branches")}</span>
                  <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                    {view.worktrees.length + view.orphanBranches.length}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "ports"}
                  onClick={() => setTab("ports")}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    tab === "ports"
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                  )}
                >
                  <PlugIcon className="size-3.5" aria-hidden />
                  <span>{t("Ports")}</span>
                  <span
                    className={cn(
                      "font-mono text-2xs tabular-nums",
                      view.overview.orphanPortCount > 0
                        ? "font-semibold text-warning-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    {view.ports.length}
                  </span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "browsers"}
                  onClick={() => setTab("browsers")}
                  className={cn(
                    "inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    tab === "browsers"
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                  )}
                >
                  <GlobeIcon className="size-3.5" aria-hidden />
                  <span>{t("Headless browsers")}</span>
                  <span
                    className={cn(
                      "font-mono text-2xs tabular-nums",
                      view.overview.orphanBrowserCount > 0
                        ? "font-semibold text-warning-foreground"
                        : "text-muted-foreground",
                    )}
                  >
                    {view.headlessBrowsers.length}
                  </span>
                </button>
              </div>
            </div>

            {tab === "worktrees" ? (
              <div>
                {/* Sub-toolbar */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/55 bg-muted/25 px-3.5 py-1.5">
                  <div className="inline-flex items-center gap-3 text-2xs">
                    <button
                      type="button"
                      aria-pressed={wtFilter === "all"}
                      onClick={() => setWtFilter("all")}
                      className={cn(
                        "cursor-pointer border-b-2 py-0.5 font-medium transition-colors",
                        wtFilter === "all"
                          ? "border-foreground text-foreground"
                          : "border-transparent text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {t("All")}{" "}
                      <span className="font-mono tabular-nums text-muted-foreground">
                        {view.worktrees.length}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={wtFilter === "safe"}
                      onClick={() => setWtFilter("safe")}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1 border-b-2 py-0.5 font-medium transition-colors",
                        wtFilter === "safe"
                          ? "border-foreground text-foreground"
                          : "border-transparent text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <span className="size-1.5 rounded-full bg-success" aria-hidden />
                      <span>{t("Reclaimable")}</span>
                      <span className="font-mono tabular-nums text-muted-foreground">
                        {view.overview.safeWorktreeCount}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={wtFilter === "locked"}
                      onClick={() => setWtFilter("locked")}
                      className={cn(
                        "inline-flex cursor-pointer items-center gap-1 border-b-2 py-0.5 font-medium transition-colors",
                        wtFilter === "locked"
                          ? "border-foreground text-foreground"
                          : "border-transparent text-muted-foreground hover:text-foreground",
                      )}
                    >
                      <span className="size-1.5 rounded-full bg-muted-foreground/60" aria-hidden />
                      <span>{t("Protected")}</span>
                      <span className="font-mono tabular-nums text-muted-foreground">
                        {view.overview.activeWorktreeCount + view.overview.lockedWorktreeCount}
                      </span>
                    </button>
                  </div>

                  <label className="inline-flex cursor-pointer items-center gap-2 text-2xs text-muted-foreground">
                    <Switch
                      checked={deleteBranchWithWt}
                      onCheckedChange={(checked) => setDeleteBranchWithWt(Boolean(checked))}
                      aria-label={t("Also delete merged local branch")}
                    />
                    <span>{t("Also delete local branch")}</span>
                  </label>
                </div>

                {/* Project worktree groups */}
                {groups.map((group) => (
                  <div key={group.key}>
                    <div className="flex items-center justify-between gap-2 border-b border-border/50 bg-muted/15 px-3.5 py-1.5 text-2xs">
                      <span className="inline-flex min-w-0 items-center gap-1.5 font-semibold text-foreground">
                        <FolderIcon className="size-3 shrink-0 text-muted-foreground" aria-hidden />
                        <span className="truncate">{group.projectName}</span>
                        <span className="font-mono font-normal tabular-nums text-muted-foreground">
                          {group.items.length}
                        </span>
                        {!group.isLocalEnvironment ? (
                          <span className="inline-flex items-center gap-1 font-normal text-muted-foreground">
                            <span aria-hidden>·</span>
                            <ServerIcon className="size-2.5" aria-hidden />
                            <span>{group.environmentLabel}</span>
                          </span>
                        ) : null}
                      </span>
                      <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                        {formatBytes(group.totalBytes)}
                      </span>
                    </div>

                    <div className="divide-y divide-border/45">
                      {group.items.map((wt) => {
                        const isSafe = wt.status === "safe";
                        const isSelected = selectedKeys.has(wt.selectionKey);
                        const mergedText = mergeLabel(wt.mergeKind, wt.prNumber, t);
                        const lockTip = lockReasonTooltip(wt, t);
                        const age = formatCompactAge(wt.lastActivityAt, nowMs);
                        const isRowBusy = busyKey === wt.selectionKey;
                        const isSharedOfficial = wt.lockReasons.includes("shared-official");

                        const metas: Array<{
                          readonly key: string;
                          readonly node: React.ReactNode;
                        }> = [];
                        if (mergedText !== null) {
                          metas.push({
                            key: "merge",
                            node: (
                              <span className="inline-flex items-center gap-1 text-success">
                                <PullRequestGlyph.merged className="size-3" aria-hidden />
                                <span>{mergedText}</span>
                              </span>
                            ),
                          });
                        }
                        if (wt.lockReasons.includes("active-thread")) {
                          metas.push({
                            key: "active",
                            node: (
                              <span className="inline-flex items-center gap-1 text-info-foreground">
                                <span className="size-1.5 rounded-full bg-info" aria-hidden />
                                <span>{t("Active")}</span>
                              </span>
                            ),
                          });
                        } else if (wt.lockReasons.includes("active-terminal")) {
                          metas.push({
                            key: "terminal",
                            node: (
                              <span className="inline-flex items-center gap-1 text-info-foreground">
                                <span className="size-1.5 rounded-full bg-info" aria-hidden />
                                <span>{t("Terminal")}</span>
                              </span>
                            ),
                          });
                        }
                        if (wt.dirtyFileCount > 0) {
                          metas.push({
                            key: "dirty",
                            node: (
                              <span className="text-warning-foreground">
                                {t("±{count} dirty", { count: wt.dirtyFileCount })}
                              </span>
                            ),
                          });
                        }
                        if (wt.unpushedCommitCount > 0) {
                          metas.push({
                            key: "unpushed",
                            node: (
                              <span className="text-warning-foreground">
                                {t("↑{count} unpushed", { count: wt.unpushedCommitCount })}
                              </span>
                            ),
                          });
                        }
                        if (wt.isExternal) {
                          metas.push({
                            key: "external",
                            node: <span className="text-muted-foreground">{t("External")}</span>,
                          });
                        }

                        return (
                          <div
                            key={wt.selectionKey}
                            className={cn(
                              "flex min-h-10 items-center gap-2.5 px-3.5 py-2 transition-colors hover:bg-muted/35",
                              isSelected && "bg-foreground/[0.035]",
                            )}
                          >
                            <div className="flex size-4 shrink-0 items-center justify-center">
                              {isSafe ? (
                                <button
                                  type="button"
                                  role="checkbox"
                                  aria-checked={isSelected}
                                  aria-label={t("Select {name}", {
                                    name: wt.branch ?? wt.worktreePath,
                                  })}
                                  onClick={() => toggleSelection(wt.selectionKey)}
                                  className={cn(
                                    "flex size-3.5 cursor-pointer items-center justify-center rounded-xs border transition-colors",
                                    isSelected
                                      ? "border-foreground bg-foreground text-background"
                                      : "border-muted-foreground/50 bg-transparent hover:border-foreground",
                                  )}
                                >
                                  {isSelected ? <CheckIcon className="size-2.5" /> : null}
                                </button>
                              ) : (
                                <SharedTooltipTrigger
                                  render={
                                    <span className="inline-flex cursor-help text-muted-foreground">
                                      <LockIcon className="size-3.5" aria-hidden />
                                    </span>
                                  }
                                  label={lockTip}
                                />
                              )}
                            </div>

                            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                              <SharedTooltipTrigger
                                render={
                                  <span className="inline-flex max-w-44 min-w-0 items-center gap-1.5 font-mono text-xs font-medium text-foreground">
                                    <GitBranchIcon
                                      className="size-3 shrink-0 text-muted-foreground"
                                      aria-hidden
                                    />
                                    <span className="truncate">
                                      {wt.branch ??
                                        wt.worktreePath.split(/[\\/]/).findLast(Boolean) ??
                                        wt.worktreePath}
                                    </span>
                                  </span>
                                }
                                label={wt.worktreePath}
                                variant="code"
                              />

                              <span className="inline-flex flex-wrap items-center gap-1.5 text-2xs">
                                {metas.map((item, idx) => (
                                  <span key={item.key} className="inline-flex items-center gap-1.5">
                                    {idx > 0 ? (
                                      <span className="text-muted-foreground/40" aria-hidden>
                                        ·
                                      </span>
                                    ) : null}
                                    {item.node}
                                  </span>
                                ))}
                                {isSharedOfficial ? (
                                  <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-3xs font-medium text-muted-foreground">
                                    <LockIcon className="size-2.5" aria-hidden />
                                    <span>{t("Official T3")}</span>
                                  </span>
                                ) : null}
                                {wt.listeningPorts.slice(0, 2).map((port) => (
                                  <SharedTooltipTrigger
                                    key={port}
                                    render={
                                      <button
                                        type="button"
                                        onClick={() => void handleStopWorktreePort(wt, port)}
                                        className="inline-flex cursor-pointer items-center gap-0.5 rounded bg-info/12 px-1.5 py-0.5 font-mono text-3xs font-medium tabular-nums text-info-foreground transition-colors hover:bg-info/20"
                                      >
                                        <ZapIcon className="size-2.5" aria-hidden />:{port}
                                      </button>
                                    }
                                    label={t("Click to stop :{port}", { port })}
                                  />
                                ))}
                              </span>
                            </div>

                            <div className="flex shrink-0 items-center gap-2">
                              <span className="min-w-13 text-right font-mono text-2xs tabular-nums text-foreground">
                                {wt.bytes !== null ? formatBytes(wt.bytes) : "-"}
                              </span>
                              <span className="min-w-7 text-right font-mono text-2xs tabular-nums text-muted-foreground">
                                {age}
                              </span>
                              <div className="flex min-w-18 items-center justify-end gap-0.5">
                                {wt.threadId !== null ? (
                                  <SharedTooltipTrigger
                                    render={
                                      <Button
                                        size="icon-xs"
                                        variant="ghost-muted"
                                        aria-label={t("Open thread")}
                                        onClick={() => openThread(wt.environmentId, wt.threadId!)}
                                      >
                                        <ArrowUpRightIcon className="size-3.5" />
                                      </Button>
                                    }
                                    label={wt.threadTitle ?? t("Open thread")}
                                  />
                                ) : null}
                                <SharedTooltipTrigger
                                  render={
                                    <Button
                                      size="icon-xs"
                                      variant="ghost-muted"
                                      aria-label={t("Open folder")}
                                      onClick={() =>
                                        void openFolder(wt.environmentId, wt.worktreePath)
                                      }
                                    >
                                      <FolderIcon className="size-3.5" />
                                    </Button>
                                  }
                                  label={wt.worktreePath}
                                />
                                {isSafe ? (
                                  <SharedTooltipTrigger
                                    render={
                                      <Button
                                        size="icon-xs"
                                        variant="ghost-destructive"
                                        aria-label={t("Remove worktree")}
                                        disabled={busyKey !== null}
                                        onClick={() => void handleDeleteWorktree(wt, false)}
                                      >
                                        {isRowBusy ? (
                                          <Spinner size="xs" />
                                        ) : (
                                          <Trash2Icon className="size-3.5" />
                                        )}
                                      </Button>
                                    }
                                    label={t("Remove worktree")}
                                  />
                                ) : wt.canForceDelete ? (
                                  <SharedTooltipTrigger
                                    render={
                                      <Button
                                        size="icon-xs"
                                        variant="ghost-muted"
                                        aria-label={t("Force remove worktree")}
                                        disabled={busyKey !== null}
                                        onClick={() => setForceTarget(wt)}
                                      >
                                        <MoreHorizontalIcon className="size-3.5" />
                                      </Button>
                                    }
                                    label={t("Force remove (requires confirmation)")}
                                  />
                                ) : (
                                  <SharedTooltipTrigger
                                    render={
                                      <Button
                                        size="icon-xs"
                                        variant="ghost-muted"
                                        disabled
                                        aria-label={lockTip}
                                      >
                                        <LockIcon className="size-3.5" />
                                      </Button>
                                    }
                                    label={lockTip}
                                  />
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}

                {/* Orphan merged local branches */}
                {view.orphanBranches.length > 0 && wtFilter !== "locked" ? (
                  <div>
                    <div className="flex items-center justify-between gap-2 border-y border-border/50 bg-muted/15 px-3.5 py-1.5 text-2xs">
                      <button
                        type="button"
                        onClick={() => setBranchesExpanded((open) => !open)}
                        className="inline-flex cursor-pointer items-center gap-1.5 font-semibold text-foreground"
                      >
                        {branchesExpanded ? (
                          <ChevronDownIcon className="size-3 text-muted-foreground" aria-hidden />
                        ) : (
                          <ChevronRightIcon className="size-3 text-muted-foreground" aria-hidden />
                        )}
                        <span>{t("Orphan local branches")}</span>
                        <span className="font-mono font-normal tabular-nums text-muted-foreground">
                          {view.orphanBranches.length}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={selectAllOrphanBranches}
                        className="cursor-pointer font-medium text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {t("Select all merged")}
                      </button>
                    </div>
                    {branchesExpanded ? (
                      <div className="divide-y divide-border/45">
                        {view.orphanBranches.map((br) => {
                          const isSelected = selectedKeys.has(br.selectionKey);
                          const mergedText = mergeLabel(br.mergeKind, br.prNumber, t);
                          const age = formatCompactAge(br.lastCommitAt, nowMs);
                          const isRowBusy = busyKey === br.selectionKey;
                          return (
                            <div
                              key={br.selectionKey}
                              className={cn(
                                "flex min-h-10 items-center gap-2.5 px-3.5 py-2 transition-colors hover:bg-muted/35",
                                isSelected && "bg-foreground/[0.035]",
                              )}
                            >
                              <div className="flex size-4 shrink-0 items-center justify-center">
                                <button
                                  type="button"
                                  role="checkbox"
                                  aria-checked={isSelected}
                                  aria-label={t("Select {name}", { name: br.branch })}
                                  onClick={() => toggleSelection(br.selectionKey)}
                                  className={cn(
                                    "flex size-3.5 cursor-pointer items-center justify-center rounded-xs border transition-colors",
                                    isSelected
                                      ? "border-foreground bg-foreground text-background"
                                      : "border-muted-foreground/50 bg-transparent hover:border-foreground",
                                  )}
                                >
                                  {isSelected ? <CheckIcon className="size-2.5" /> : null}
                                </button>
                              </div>
                              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                                <span className="inline-flex max-w-48 min-w-0 items-center gap-1.5 font-mono text-xs font-medium text-foreground">
                                  <GitBranchIcon
                                    className="size-3 shrink-0 text-muted-foreground"
                                    aria-hidden
                                  />
                                  <span className="truncate">{br.branch}</span>
                                </span>
                                <span className="inline-flex items-center gap-1.5 text-2xs">
                                  {mergedText ? (
                                    <span className="inline-flex items-center gap-1 text-success">
                                      <PullRequestGlyph.merged className="size-3" aria-hidden />
                                      <span>{mergedText}</span>
                                    </span>
                                  ) : null}
                                  <span className="text-muted-foreground/40" aria-hidden>
                                    ·
                                  </span>
                                  <span className="text-muted-foreground">{br.projectName}</span>
                                </span>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                <span className="min-w-7 text-right font-mono text-2xs tabular-nums text-muted-foreground">
                                  {age}
                                </span>
                                <div className="flex min-w-18 items-center justify-end gap-0.5">
                                  <SharedTooltipTrigger
                                    render={
                                      <Button
                                        size="icon-xs"
                                        variant="ghost-destructive"
                                        aria-label={t("Delete local branch")}
                                        disabled={busyKey !== null}
                                        onClick={() => void handleDeleteBranch(br)}
                                      >
                                        {isRowBusy ? (
                                          <Spinner size="xs" />
                                        ) : (
                                          <Trash2Icon className="size-3.5" />
                                        )}
                                      </Button>
                                    }
                                    label={t("Delete local branch")}
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {groups.length === 0 &&
                (view.orphanBranches.length === 0 || wtFilter === "locked") ? (
                  view.isLoading && !view.hasLoaded ? (
                    <div className="flex flex-col items-center justify-center gap-2 py-9 text-xs text-muted-foreground">
                      <Spinner size="sm" />
                      <span>{t("Scanning workspaces…")}</span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-1.5 py-9 text-xs text-muted-foreground">
                      <CheckCircle2Icon className="size-4" aria-hidden />
                      <span>{t("No worktrees to clean up")}</span>
                    </div>
                  )
                ) : null}

                {selectedCount > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/75 bg-muted/40 px-3.5 py-2">
                    <span className="inline-flex items-center gap-1.5 text-xs">
                      <CheckIcon className="size-3.5 text-success" aria-hidden />
                      <span>{t("{count} selected", { count: selectedCount })}</span>
                      {selectedDiskBytes > 0 ? (
                        <>
                          <span className="text-muted-foreground/45" aria-hidden>
                            ·
                          </span>
                          <span className="font-mono tabular-nums text-muted-foreground">
                            {t("Free {size}", { size: formatBytes(selectedDiskBytes) })}
                          </span>
                        </>
                      ) : null}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <Button
                        size="compact"
                        variant="ghost-muted"
                        onClick={() => setSelectedKeys(new Set())}
                      >
                        {t("Cancel")}
                      </Button>
                      <Button
                        size="compact"
                        variant="default"
                        disabled={busyKey !== null}
                        onClick={() => void handleCleanSelected()}
                      >
                        {busyKey === "clean-selected" ? (
                          <Spinner size="xs" />
                        ) : (
                          <Trash2Icon className="size-3.5" aria-hidden />
                        )}
                        <span>{t("Clean selected")}</span>
                      </Button>
                    </div>
                  </div>
                ) : null}
              </div>
            ) : null}

            {tab === "ports" ? (
              view.ports.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-1.5 py-9 text-xs text-muted-foreground">
                  <PlugIcon className="size-4" aria-hidden />
                  <span>{t("No active local servers")}</span>
                </div>
              ) : (
                <div className="divide-y divide-border/45">
                  {view.ports.map((entry) => {
                    const forward = findPortForward(forwards, entry.environmentId, entry.port);
                    const envRecord = allEnvironments.find(
                      (candidate) => candidate.environmentId === entry.environmentId,
                    );
                    const canForwardThis =
                      !entry.isLocalEnvironment &&
                      canForwardOnPrimary &&
                      envRecord !== undefined &&
                      canForwardPorts(envRecord);

                    return (
                      <RuntimePortRow
                        key={entry.key}
                        entry={entry}
                        forwardLocalPort={forward?.localPort ?? null}
                        canForward={canForwardThis}
                        busyKey={busyKey}
                        onOpenPreview={(portEntry) => void handleOpenPortPreview(portEntry)}
                        onToggleForward={(portEntry, forwarded) =>
                          void handleToggleForward(portEntry, forwarded)
                        }
                        onOpenThread={openThread}
                        onStopPort={(portEntry) => void handleStopPort(portEntry)}
                      />
                    );
                  })}
                </div>
              )
            ) : null}

            {tab === "browsers" ? (
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/55 bg-muted/25 px-3.5 py-1.5">
                  <div className="inline-flex flex-wrap items-center gap-2 text-2xs">
                    <SharedTooltipTrigger
                      render={
                        <span className="inline-flex items-center gap-1 text-success">
                          <ShieldCheckIcon className="size-3" aria-hidden />
                          <span>{t("User browsers excluded")}</span>
                        </span>
                      }
                      label={t(
                        "Only detects headless and automated test browsers; never touches your personal browser.",
                      )}
                    />
                    <span className="text-muted-foreground/40" aria-hidden>
                      ·
                    </span>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                      <Switch
                        checked={view.idleBrowserReclaimEnabled}
                        onCheckedChange={(checked) =>
                          void handleToggleIdleReclaim(Boolean(checked))
                        }
                        aria-label={t("Auto-reclaim idle orphan browsers")}
                      />
                      <span>
                        {t("Auto-reclaim after {minutes}m", {
                          minutes: view.idleBrowserTimeoutMinutes,
                        })}
                      </span>
                    </label>
                  </div>

                  <Button
                    size="compact"
                    variant="destructive-outline"
                    disabled={view.overview.orphanBrowserCount === 0 || busyKey !== null}
                    onClick={() => void handleCleanOrphanBrowsers()}
                  >
                    {busyKey === "clean-orphans" ? (
                      <Spinner size="xs" />
                    ) : (
                      <GhostIcon className="size-3.5" aria-hidden />
                    )}
                    <span>
                      {view.overview.orphanBrowserBytes > 0
                        ? t("Clean orphans · {size}", {
                            size: formatBytes(view.overview.orphanBrowserBytes),
                          })
                        : t("Clean orphans")}
                    </span>
                  </Button>
                </div>

                {view.headlessBrowsers.length === 0 ? (
                  view.isLoading && !view.hasLoaded ? (
                    <div className="flex flex-col items-center justify-center gap-2 py-9 text-xs text-muted-foreground">
                      <Spinner size="sm" />
                      <span>{t("Scanning processes…")}</span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center gap-1.5 py-9 text-xs text-muted-foreground">
                      <CheckCircle2Icon className="size-4" aria-hidden />
                      <span>{t("No lingering headless browser processes")}</span>
                    </div>
                  )
                ) : (
                  <div className="divide-y divide-border/45">
                    {view.headlessBrowsers.map((browser) => {
                      const isTest = browser.status === "active-test";
                      const isOrphan = browser.status === "orphan";
                      const memPct = Math.min(
                        100,
                        Math.max(4, Math.round((browser.rssBytes / (900 * 1024 * 1024)) * 100)),
                      );
                      const isRowBusy = busyKey === browser.key;

                      return (
                        <div
                          key={browser.key}
                          className="flex min-h-10 items-center gap-2.5 px-3.5 py-2 transition-colors hover:bg-muted/35"
                        >
                          <div className="flex size-4 shrink-0 items-center justify-center">
                            {isTest ? (
                              <SharedTooltipTrigger
                                render={
                                  <span className="inline-flex cursor-help text-muted-foreground">
                                    <LockIcon className="size-3.5" aria-hidden />
                                  </span>
                                }
                                label={t("Active test running, protected from cleanup")}
                              />
                            ) : (
                              <span
                                className={cn(
                                  "size-1.5 rounded-full",
                                  isOrphan ? "bg-warning" : "bg-muted-foreground/55",
                                )}
                                aria-hidden
                              />
                            )}
                          </div>

                          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-0.5">
                            <SharedTooltipTrigger
                              render={
                                <span className="inline-flex max-w-44 min-w-0 items-center gap-1.5 font-mono text-xs font-medium text-foreground">
                                  <GlobeIcon
                                    className="size-3 shrink-0 text-muted-foreground"
                                    aria-hidden
                                  />
                                  <span className="truncate">{browser.name}</span>
                                </span>
                              }
                              label={t("PID {pid} · {command}", {
                                pid: browser.pid,
                                command: browser.command,
                              })}
                              variant="code"
                            />
                            <span className="inline-flex flex-wrap items-center gap-1.5 text-2xs">
                              {isOrphan ? (
                                <span className="inline-flex items-center gap-1 rounded bg-warning/15 px-1.5 py-0.5 text-3xs font-medium text-warning-foreground">
                                  <GhostIcon className="size-2.5" aria-hidden />
                                  <span>{t("Orphan")}</span>
                                </span>
                              ) : isTest ? (
                                <span className="inline-flex items-center gap-1 text-info-foreground">
                                  <span className="size-1.5 rounded-full bg-info" aria-hidden />
                                  <span>{t("Testing")}</span>
                                </span>
                              ) : (
                                <span className="text-muted-foreground">{t("Idle")}</span>
                              )}
                              <span className="text-muted-foreground/40" aria-hidden>
                                ·
                              </span>
                              <span className="text-muted-foreground">
                                {engineLabel(browser.engine, t)}
                              </span>
                              {browser.processCount > 1 ? (
                                <>
                                  <span className="text-muted-foreground/40" aria-hidden>
                                    ·
                                  </span>
                                  <span className="font-mono tabular-nums text-muted-foreground">
                                    {t("{count} proc", { count: browser.processCount })}
                                  </span>
                                </>
                              ) : null}
                              {!browser.isLocalEnvironment ? (
                                <>
                                  <span className="text-muted-foreground/40" aria-hidden>
                                    ·
                                  </span>
                                  <span className="inline-flex items-center gap-1 text-muted-foreground">
                                    <ServerIcon className="size-2.5" aria-hidden />
                                    <span>{browser.environmentLabel}</span>
                                  </span>
                                </>
                              ) : null}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-2">
                            <div
                              className="h-1 w-9 overflow-hidden rounded-full bg-muted"
                              aria-hidden
                            >
                              <div
                                className={cn(
                                  "h-full rounded-full",
                                  isOrphan
                                    ? "bg-warning"
                                    : isTest
                                      ? "bg-info"
                                      : "bg-muted-foreground/55",
                                )}
                                style={{ width: `${memPct}%` }}
                              />
                            </div>
                            <span className="min-w-13 text-right font-mono text-2xs tabular-nums text-foreground">
                              {formatBytes(browser.rssBytes)}
                            </span>
                            <span className="min-w-7 text-right font-mono text-2xs tabular-nums text-muted-foreground">
                              {formatCompactDuration(browser.uptimeSeconds)}
                            </span>
                            <div className="flex min-w-12 items-center justify-end gap-0.5">
                              {browser.threadId !== null ? (
                                <SharedTooltipTrigger
                                  render={
                                    <Button
                                      size="icon-xs"
                                      variant="ghost-muted"
                                      aria-label={t("Open thread")}
                                      onClick={() =>
                                        openThread(browser.environmentId, browser.threadId!)
                                      }
                                    >
                                      <ArrowUpRightIcon className="size-3.5" />
                                    </Button>
                                  }
                                  label={browser.threadTitle ?? t("Open thread")}
                                />
                              ) : null}
                              {isTest ? (
                                <SharedTooltipTrigger
                                  render={
                                    <Button
                                      size="icon-xs"
                                      variant="ghost-muted"
                                      disabled
                                      aria-label={t("Active test running")}
                                    >
                                      <LockIcon className="size-3.5" />
                                    </Button>
                                  }
                                  label={t("Active test running, protected from cleanup")}
                                />
                              ) : (
                                <SharedTooltipTrigger
                                  render={
                                    <Button
                                      size="icon-xs"
                                      variant="ghost-destructive"
                                      aria-label={t("Stop headless browser")}
                                      disabled={busyKey !== null}
                                      onClick={() => void handleKillBrowser(browser)}
                                    >
                                      {isRowBusy ? (
                                        <Spinner size="xs" />
                                      ) : (
                                        <SquareIcon className="size-3 fill-current" />
                                      )}
                                    </Button>
                                  }
                                  label={t("Stop headless browser")}
                                />
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : null}
          </div>
        </div>
      </ScrollArea>

      {/* Secondary confirmation dialog ONLY for explicit force-removal of dirty/unpushed worktrees */}
      <Dialog
        open={forceTarget !== null}
        onOpenChange={(open) => {
          if (!open) setForceTarget(null);
        }}
      >
        <DialogPopup className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("Force remove worktree?")}</DialogTitle>
            <DialogDescription>
              {forceTarget
                ? t(
                    "{branch} is protected ({reason}). Force removing permanently discards uncommitted local changes in this folder.",
                    {
                      branch: forceTarget.branch ?? forceTarget.worktreePath,
                      reason: lockReasonTooltip(forceTarget, t),
                    },
                  )
                : ""}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost-muted" size="sm" onClick={() => setForceTarget(null)}>
              {t("Cancel")}
            </Button>
            <Button
              variant="destructive"
              size="sm"
              disabled={busyKey !== null}
              onClick={() => {
                if (forceTarget) void handleDeleteWorktree(forceTarget, true);
              }}
            >
              {t("Force remove")}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </SidebarInset>
  );
}
