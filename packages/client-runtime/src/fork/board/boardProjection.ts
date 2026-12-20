import type {
  EnvironmentId,
  ForkBoardActiveStage,
  ForkBoardTask,
  ForkBoardTaskLink,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";

import { threadKey } from "../../state/entities.ts";
import { threadRuntimeIsActive, type EnvironmentThreadShell } from "../../state/models.ts";
import { movedThreadCopyKeys } from "../../state/threadShell.ts";

export type BoardLaneId = "idea" | "todo" | "doing" | "needs";

export type BoardBlockerKind = "approval" | "user_input" | "subagent" | "manual";

export type BoardCardRunStatus =
  | "needs_approval"
  | "needs_input"
  | "needs_decision"
  | "working"
  | "waiting_bg"
  | "failed"
  | "idle"
  | "unstarted";

export interface BoardEnvironmentInfo {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly shortLabel: string;
  readonly connected: boolean;
}

export interface BoardProjectInfo {
  readonly projectKey: string;
  readonly label: string;
  readonly memberKeys: ReadonlySet<string>;
  readonly projectIds?: ReadonlySet<string> | undefined;
}

export interface BoardLinkedThreadView {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly environmentShortLabel: string;
  readonly threadId: ThreadId;
  readonly role: ForkBoardTaskLink["role"];
  readonly thread: EnvironmentThreadShell | null;
  readonly title: string;
  readonly providerInstanceId: string | null;
  readonly model: string | null;
  readonly isWorking: boolean;
  readonly hasPendingApprovals: boolean;
  readonly hasPendingUserInput: boolean;
  readonly hasPendingSubagentRequest: boolean;
  readonly hasBackgroundWait: boolean;
  readonly isFailed: boolean;
  readonly updatedAt: string | null;
}

export interface BoardBlocker {
  readonly kind: BoardBlockerKind;
  readonly environmentId: EnvironmentId | null;
  readonly threadId: ThreadId | null;
  readonly reason: string | null;
}

export interface BoardCard {
  readonly key: string;
  readonly kind: "task" | "ordinary";
  readonly lane: BoardLaneId;
  readonly underlyingStage: ForkBoardActiveStage;
  readonly code: string;
  readonly title: string;
  readonly description: string;
  readonly projectKey: string | null;
  readonly projectLabel: string | null;
  readonly task: ForkBoardTask | null;
  readonly ordinaryThread: EnvironmentThreadShell | null;
  readonly linkedThreads: ReadonlyArray<BoardLinkedThreadView>;
  readonly blockers: ReadonlyArray<BoardBlocker>;
  readonly runStatus: BoardCardRunStatus;
  readonly providerInstanceId: string | null;
  readonly modelLabel: string | null;
  readonly hostShortLabels: ReadonlyArray<string>;
  readonly hostEnvironmentIds: ReadonlyArray<EnvironmentId>;
  readonly primaryThreadRef: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
  } | null;
  readonly updatedAt: string;
}

export interface BoardProjectOption {
  readonly projectKey: string;
  readonly label: string;
  readonly count: number;
}

export interface BoardProjectGroup {
  readonly projectKey: string | null;
  readonly label: string;
  readonly count: number;
  readonly lanes: Readonly<Record<BoardLaneId, ReadonlyArray<BoardCard>>>;
}

export interface BoardProjectionResult {
  readonly lanes: Readonly<Record<BoardLaneId, ReadonlyArray<BoardCard>>>;
  readonly archived: ReadonlyArray<BoardCard>;
  readonly needsYouCount: number;
  readonly totalActiveCount: number;
  readonly projectOptions: ReadonlyArray<BoardProjectOption>;
  readonly projectGroups: ReadonlyArray<BoardProjectGroup>;
}

export type BoardOrdinaryThreadMode = "recent_24h" | "running_only" | "off";

const BOARD_RECENT_ORDINARY_WINDOW_MS = 24 * 60 * 60 * 1000;

export interface BoardFilterOptions {
  readonly projectKey: string | null;
  readonly environmentId: EnvironmentId | null;
  readonly ordinaryThreadMode: BoardOrdinaryThreadMode;
  readonly query?: string | undefined;
}

export interface ProjectBoardInput {
  readonly tasks: ReadonlyArray<ForkBoardTask>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly environments: ReadonlyArray<BoardEnvironmentInfo>;
  readonly projects: ReadonlyArray<BoardProjectInfo>;
  readonly excludedBotProjects?: ReadonlySet<string> | undefined;
  readonly nowMs?: number | undefined;
  readonly filters: BoardFilterOptions;
}

function boardThreadKey(environmentId: EnvironmentId, threadId: ThreadId): string {
  return `${environmentId}:${threadId}`;
}

export function boardProjectMemberKey(environmentId: EnvironmentId, projectId: ProjectId): string {
  return `${environmentId}:${projectId}`;
}

export function shortenEnvironmentLabel(label: string): string {
  const trimmed = label.trim();
  if (!trimmed) return "";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- hardware model abbreviations
  if (/mac[\s_-]*mini/iu.test(trimmed)) return "Mini";
  if (/macbook[\s_-]*pro/iu.test(trimmed)) return "MBP";
  if (/macbook[\s_-]*air/iu.test(trimmed)) return "MBA";
  // oxlint-disable-next-line t3code/no-untranslated-copy -- hardware model abbreviations
  if (/mac[\s_-]*studio/iu.test(trimmed)) return "Studio";
  if (trimmed.length <= 10) return trimmed;
  return trimmed.slice(0, 10);
}

function formatShortModelName(model: string | null | undefined): string | null {
  if (!model) return null;
  const trimmed = model.trim();
  if (!trimmed) return null;
  const tail = trimmed.split("/").at(-1) ?? trimmed;
  return tail.length > 26 ? `${tail.slice(0, 25)}…` : tail;
}

function compareIsoDesc(left: string, right: string): number {
  if (left === right) return 0;
  return left > right ? -1 : 1;
}

function isOrdinaryThreadEligible(
  thread: EnvironmentThreadShell,
  excludedBotProjects: ReadonlySet<string> | undefined,
): boolean {
  if (thread.deletedAt !== null) return false;
  if (thread.archivedAt !== null) return false;
  if (thread.settledAt !== null && thread.settledOverride !== "active") return false;
  if (thread.snoozedUntil !== null) return false;
  if (
    thread.lineage.relationshipToParent === "subagent" ||
    thread.lineage.sideChat === true ||
    thread.lineage.workflowStep === true
  ) {
    return false;
  }
  if (thread.delegatedFrom !== null) return false;
  if (thread.workflowRun !== null) return false;
  if (
    excludedBotProjects !== undefined &&
    excludedBotProjects.has(boardProjectMemberKey(thread.environmentId, thread.projectId))
  ) {
    return false;
  }
  return true;
}

function buildLinkedThreadView(
  link: ForkBoardTaskLink,
  thread: EnvironmentThreadShell | null,
  envById: ReadonlyMap<EnvironmentId, BoardEnvironmentInfo>,
): BoardLinkedThreadView {
  const env = envById.get(link.environmentId);
  const envLabel = env?.label ?? link.environmentId;
  const envShort = env?.shortLabel ?? shortenEnvironmentLabel(envLabel);
  const hasPendingApprovals = thread?.hasPendingApprovals === true;
  const hasPendingUserInput = thread?.hasPendingUserInput === true;
  const hasPendingSubagentRequest = thread?.pendingSubagentRequest != null;
  const hasBackgroundWait =
    thread !== null &&
    ((thread.pendingBackgroundTasks?.length ?? 0) > 0 || thread.blockedOnThreadWait === true);
  const isWorking =
    thread !== null && (threadRuntimeIsActive(thread.runtime) || thread.remoteWorking === true);
  const isFailed = thread?.runtime?.status === "failed";

  return {
    environmentId: link.environmentId,
    environmentLabel: envLabel,
    environmentShortLabel: envShort,
    threadId: link.threadId,
    role: link.role,
    thread,
    title: thread?.title ?? link.threadId,
    providerInstanceId: thread?.modelSelection?.instanceId ?? thread?.providerInstanceId ?? null,
    model: thread?.modelSelection?.model ?? null,
    isWorking,
    hasPendingApprovals,
    hasPendingUserInput,
    hasPendingSubagentRequest,
    hasBackgroundWait,
    isFailed,
    updatedAt: thread?.updatedAt ?? null,
  };
}

function collectBlockers(
  linkedThreads: ReadonlyArray<BoardLinkedThreadView>,
  manualNeedsYou: boolean,
  manualNeedsYouReason: string | null,
): ReadonlyArray<BoardBlocker> {
  const blockers: Array<BoardBlocker> = [];
  for (const linked of linkedThreads) {
    if (linked.hasPendingApprovals) {
      blockers.push({
        kind: "approval",
        environmentId: linked.environmentId,
        threadId: linked.threadId,
        reason: null,
      });
    }
    if (linked.hasPendingUserInput) {
      blockers.push({
        kind: "user_input",
        environmentId: linked.environmentId,
        threadId: linked.threadId,
        reason: null,
      });
    }
    if (linked.hasPendingSubagentRequest) {
      blockers.push({
        kind: "subagent",
        environmentId: linked.environmentId,
        threadId: linked.threadId,
        reason: linked.thread?.pendingSubagentRequest ?? null,
      });
    }
  }
  if (manualNeedsYou) {
    blockers.push({
      kind: "manual",
      environmentId: null,
      threadId: null,
      reason: manualNeedsYouReason,
    });
  }
  return blockers;
}

function deriveRunStatus(
  linkedThreads: ReadonlyArray<BoardLinkedThreadView>,
  blockers: ReadonlyArray<BoardBlocker>,
): BoardCardRunStatus {
  if (
    blockers.some(
      (blocker) =>
        blocker.kind === "approval" ||
        (blocker.kind === "subagent" && blocker.reason !== "user_input"),
    )
  ) {
    return "needs_approval";
  }
  if (
    blockers.some(
      (blocker) =>
        blocker.kind === "user_input" ||
        (blocker.kind === "subagent" && blocker.reason === "user_input"),
    )
  ) {
    return "needs_input";
  }
  if (blockers.some((blocker) => blocker.kind === "manual")) {
    return "needs_decision";
  }
  if (linkedThreads.length === 0) return "unstarted";
  if (linkedThreads.some((linked) => linked.isWorking)) return "working";
  if (linkedThreads.some((linked) => linked.hasBackgroundWait)) return "waiting_bg";
  if (linkedThreads.some((linked) => linked.isFailed)) return "failed";
  return "idle";
}

function matchesFilters(card: BoardCard, filters: BoardFilterOptions): boolean {
  if (filters.projectKey !== null && card.projectKey !== filters.projectKey) {
    return false;
  }
  if (filters.environmentId !== null) {
    const matchesEnv =
      card.hostEnvironmentIds.includes(filters.environmentId) ||
      card.task?.preferredEnvironmentId === filters.environmentId;
    if (!matchesEnv) return false;
  }
  const query = filters.query?.trim().toLowerCase();
  if (query && query.length > 0) {
    const haystack = [
      card.code,
      card.title,
      card.description,
      card.projectLabel ?? "",
      ...card.hostShortLabels,
      card.modelLabel ?? "",
    ]
      .join(" ")
      .toLowerCase();
    if (!haystack.includes(query)) return false;
  }
  return true;
}

function emptyLanes(): Record<BoardLaneId, Array<BoardCard>> {
  return {
    idea: [],
    todo: [],
    doing: [],
    needs: [],
  };
}

export interface CountBoardNeedsYouInput {
  readonly tasks: ReadonlyArray<ForkBoardTask>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly excludedBotProjects?: ReadonlySet<string> | undefined;
  readonly ordinaryThreadMode: BoardOrdinaryThreadMode;
}

/** Lightweight unfiltered Needs You count for persistent navigation badges. */
export function countBoardNeedsYou(input: CountBoardNeedsYouInput): number {
  const threadByKey = new Map<string, EnvironmentThreadShell>();
  for (const thread of input.threads) {
    if (thread.deletedAt === null) {
      threadByKey.set(boardThreadKey(thread.environmentId, thread.id), thread);
    }
  }

  const activeLinkedThreadKeys = new Set<string>();
  let count = 0;

  for (const task of input.tasks) {
    if (task.stage === "archived") continue;
    let taskNeedsYou = task.manualNeedsYou;
    for (const link of task.links) {
      const key = boardThreadKey(link.environmentId, link.threadId);
      activeLinkedThreadKeys.add(key);
      if (taskNeedsYou) continue;
      const thread = threadByKey.get(key);
      if (
        thread !== undefined &&
        (thread.hasPendingApprovals ||
          thread.hasPendingUserInput ||
          thread.pendingSubagentRequest != null)
      ) {
        taskNeedsYou = true;
      }
    }
    if (taskNeedsYou) count += 1;
  }

  if (input.ordinaryThreadMode !== "off") {
    const movedCopies = movedThreadCopyKeys(input.threads);
    for (const thread of input.threads) {
      if (
        !thread.hasPendingApprovals &&
        !thread.hasPendingUserInput &&
        thread.pendingSubagentRequest == null
      ) {
        continue;
      }
      const key = boardThreadKey(thread.environmentId, thread.id);
      if (activeLinkedThreadKeys.has(key)) continue;
      if (
        movedCopies.has(threadKey({ environmentId: thread.environmentId, threadId: thread.id }))
      ) {
        continue;
      }
      if (!isOrdinaryThreadEligible(thread, input.excludedBotProjects)) continue;
      count += 1;
    }
  }

  return count;
}

export function projectBoard(input: ProjectBoardInput): BoardProjectionResult {
  const envById = new Map<EnvironmentId, BoardEnvironmentInfo>();
  for (const env of input.environments) {
    envById.set(env.environmentId, env);
  }

  const projectByMemberKey = new Map<string, BoardProjectInfo>();
  const projectByKey = new Map<string, BoardProjectInfo>();
  const projectByRawId = new Map<string, BoardProjectInfo>();
  for (const project of input.projects) {
    projectByKey.set(project.projectKey, project);
    for (const memberKey of project.memberKeys) {
      projectByMemberKey.set(memberKey, project);
    }
    if (project.projectIds !== undefined) {
      for (const rawId of project.projectIds) {
        if (!projectByRawId.has(rawId)) {
          projectByRawId.set(rawId, project);
        }
      }
    }
  }

  const threadByKey = new Map<string, EnvironmentThreadShell>();
  for (const thread of input.threads) {
    if (thread.deletedAt === null) {
      threadByKey.set(boardThreadKey(thread.environmentId, thread.id), thread);
    }
  }

  const linkedThreadKeys = new Set<string>();
  const allActiveCards: Array<BoardCard> = [];
  const archivedCards: Array<BoardCard> = [];

  for (const task of input.tasks) {
    const isArchived = task.stage === "archived";
    const linkedThreads = task.links.map((link) => {
      const key = boardThreadKey(link.environmentId, link.threadId);
      if (!isArchived) {
        linkedThreadKeys.add(key);
      }
      return buildLinkedThreadView(link, threadByKey.get(key) ?? null, envById);
    });

    const primaryLinked =
      linkedThreads.find(
        (entry) =>
          entry.hasPendingApprovals || entry.hasPendingUserInput || entry.hasPendingSubagentRequest,
      ) ??
      linkedThreads.find((entry) => entry.isWorking) ??
      linkedThreads[0] ??
      null;

    const hostEnvIds: Array<EnvironmentId> = [];
    for (const linked of linkedThreads) {
      if (!hostEnvIds.includes(linked.environmentId)) hostEnvIds.push(linked.environmentId);
    }
    if (hostEnvIds.length === 0 && task.preferredEnvironmentId !== null) {
      hostEnvIds.push(task.preferredEnvironmentId);
    }
    const hostShortLabels = hostEnvIds.map((envId) => {
      const env = envById.get(envId);
      return env?.shortLabel ?? shortenEnvironmentLabel(envId);
    });

    const matchedProject =
      (task.projectKey !== null
        ? (projectByKey.get(task.projectKey) ?? projectByRawId.get(task.projectKey))
        : undefined) ??
      (primaryLinked?.thread
        ? projectByMemberKey.get(
            boardProjectMemberKey(primaryLinked.environmentId, primaryLinked.thread.projectId),
          )
        : undefined);

    const projectKey = matchedProject?.projectKey ?? task.projectKey ?? null;
    const projectLabel = task.projectLabel ?? matchedProject?.label ?? null;

    if (isArchived) {
      archivedCards.push({
        key: task.id,
        kind: "task",
        lane: "todo",
        underlyingStage: "todo",
        code: task.code,
        title: task.title,
        description: task.description,
        projectKey,
        projectLabel,
        task,
        ordinaryThread: null,
        linkedThreads,
        blockers: [],
        runStatus: "idle",
        providerInstanceId: primaryLinked?.providerInstanceId ?? null,
        modelLabel: formatShortModelName(primaryLinked?.model),
        hostShortLabels,
        hostEnvironmentIds: hostEnvIds,
        primaryThreadRef: primaryLinked
          ? { environmentId: primaryLinked.environmentId, threadId: primaryLinked.threadId }
          : null,
        updatedAt: task.updatedAt,
      });
      continue;
    }

    const blockers = collectBlockers(linkedThreads, task.manualNeedsYou, task.manualNeedsYouReason);
    const underlyingStage: ForkBoardActiveStage = task.stage;
    const lane: BoardLaneId = blockers.length > 0 ? "needs" : underlyingStage;
    const runStatus = deriveRunStatus(linkedThreads, blockers);
    let latestUpdate = task.updatedAt;
    for (const entry of linkedThreads) {
      if (entry.updatedAt !== null && entry.updatedAt > latestUpdate) {
        latestUpdate = entry.updatedAt;
      }
    }

    allActiveCards.push({
      key: task.id,
      kind: "task",
      lane,
      underlyingStage,
      code: task.code,
      title: task.title,
      description: task.description,
      projectKey,
      projectLabel,
      task,
      ordinaryThread: null,
      linkedThreads,
      blockers,
      runStatus,
      providerInstanceId: primaryLinked?.providerInstanceId ?? null,
      modelLabel: formatShortModelName(primaryLinked?.model),
      hostShortLabels,
      hostEnvironmentIds: hostEnvIds,
      primaryThreadRef: primaryLinked
        ? { environmentId: primaryLinked.environmentId, threadId: primaryLinked.threadId }
        : null,
      updatedAt: latestUpdate,
    });
  }

  if (input.filters.ordinaryThreadMode !== "off") {
    const mode = input.filters.ordinaryThreadMode;
    const recentCutoffMs =
      input.nowMs !== undefined ? input.nowMs - BOARD_RECENT_ORDINARY_WINDOW_MS : null;
    const movedCopies = movedThreadCopyKeys(input.threads);
    const ordinaryCards: Array<BoardCard> = [];

    for (const thread of input.threads) {
      const key = boardThreadKey(thread.environmentId, thread.id);
      if (linkedThreadKeys.has(key)) continue;
      if (
        movedCopies.has(threadKey({ environmentId: thread.environmentId, threadId: thread.id }))
      ) {
        continue;
      }
      if (!isOrdinaryThreadEligible(thread, input.excludedBotProjects)) continue;

      const syntheticLink: ForkBoardTaskLink = {
        taskId: `ordinary:${key}`,
        environmentId: thread.environmentId,
        threadId: thread.id,
        role: "primary",
        createdAt: thread.createdAt,
      };
      const linked = buildLinkedThreadView(syntheticLink, thread, envById);
      const blockers = collectBlockers([linked], false, null);
      const isActivelyRunning = linked.isWorking || linked.hasBackgroundWait;

      if (blockers.length === 0 && !isActivelyRunning) {
        if (mode === "running_only") continue;
        if (recentCutoffMs !== null) {
          const updatedMs = Date.parse(thread.updatedAt);
          if (!Number.isFinite(updatedMs) || updatedMs < recentCutoffMs) continue;
        }
      }

      const lane: BoardLaneId = blockers.length > 0 ? "needs" : "doing";
      const runStatus = deriveRunStatus([linked], blockers);
      const matchedProject = projectByMemberKey.get(
        boardProjectMemberKey(thread.environmentId, thread.projectId),
      );

      ordinaryCards.push({
        key: `ordinary:${key}`,
        kind: "ordinary",
        lane,
        underlyingStage: "doing",
        code: "",
        title: thread.title,
        description: thread.branch ?? "",
        projectKey: matchedProject?.projectKey ?? null,
        projectLabel: matchedProject?.label ?? null,
        task: null,
        ordinaryThread: thread,
        linkedThreads: [linked],
        blockers,
        runStatus,
        providerInstanceId: linked.providerInstanceId,
        modelLabel: formatShortModelName(linked.model),
        hostShortLabels: [linked.environmentShortLabel],
        hostEnvironmentIds: [thread.environmentId],
        primaryThreadRef: { environmentId: thread.environmentId, threadId: thread.id },
        updatedAt: thread.updatedAt,
      });
    }

    const ordinaryDoingRank = (status: BoardCardRunStatus): number => {
      if (status === "working" || status === "waiting_bg") return 0;
      if (status === "failed") return 1;
      return 2;
    };
    ordinaryCards.sort(
      (left, right) =>
        ordinaryDoingRank(left.runStatus) - ordinaryDoingRank(right.runStatus) ||
        compareIsoDesc(left.updatedAt, right.updatedAt),
    );
    allActiveCards.push(...ordinaryCards);
  }

  // Compute project filter options before applying project filter so the picker never hides siblings.
  const projectCounts = new Map<string, { label: string; count: number }>();
  for (const project of input.projects) {
    projectCounts.set(project.projectKey, { label: project.label, count: 0 });
  }
  for (const card of allActiveCards) {
    if (card.projectKey === null) continue;
    const entry = projectCounts.get(card.projectKey);
    if (entry) {
      entry.count += 1;
    } else {
      projectCounts.set(card.projectKey, {
        label: card.projectLabel ?? card.projectKey,
        count: 1,
      });
    }
  }
  const projectOptions: Array<BoardProjectOption> = [...projectCounts.entries()]
    .map(([projectKey, info]) => ({ projectKey, label: info.label, count: info.count }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));

  const filteredActive = allActiveCards.filter((card) => matchesFilters(card, input.filters));
  const filteredArchived = archivedCards
    .filter((card) => matchesFilters(card, input.filters))
    .sort((left, right) => compareIsoDesc(left.updatedAt, right.updatedAt));

  const lanes = emptyLanes();
  for (const card of filteredActive) {
    lanes[card.lane].push(card);
  }
  lanes.needs.sort((left, right) => compareIsoDesc(left.updatedAt, right.updatedAt));

  const groupsMap = new Map<
    string,
    {
      projectKey: string | null;
      label: string;
      lanes: Record<BoardLaneId, Array<BoardCard>>;
      count: number;
    }
  >();
  for (const card of filteredActive) {
    const groupKey = card.projectKey ?? "__unassigned__";
    let group = groupsMap.get(groupKey);
    if (!group) {
      group = {
        projectKey: card.projectKey,
        label: card.projectLabel ?? "",
        lanes: emptyLanes(),
        count: 0,
      };
      groupsMap.set(groupKey, group);
    }
    group.lanes[card.lane].push(card);
    group.count += 1;
  }

  const projectGroups: Array<BoardProjectGroup> = [...groupsMap.values()].sort((left, right) => {
    if (left.projectKey === null && right.projectKey !== null) return 1;
    if (left.projectKey !== null && right.projectKey === null) return -1;
    return right.lanes.needs.length - left.lanes.needs.length || right.count - left.count;
  });

  return {
    lanes,
    archived: filteredArchived,
    needsYouCount: lanes.needs.length,
    totalActiveCount: filteredActive.length,
    projectOptions,
    projectGroups,
  };
}
