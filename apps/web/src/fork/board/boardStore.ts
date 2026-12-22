// fork: client state, RPC subscriptions, commands, multi-host suggestions, and board projection hook.
import { useAtomValue } from "@effect/atom-react";
import {
  boardProjectMemberKey,
  countBoardNeedsYou,
  deriveBotAttentionStatus,
  projectBoard,
  shortenEnvironmentLabel,
  type BoardDoneWindow,
  type BoardEnvironmentInfo,
  type BoardProjectInfo,
  type BoardProjectionResult,
  type BotAttentionStatus,
} from "@t3tools/client-runtime/fork/board/boardProjection";
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  EnvironmentId,
  FORK_BOARD_WS_METHODS,
  FORK_BOT_PROJECT_ID_PREFIX,
  ORCHESTRATION_V2_WS_METHODS,
  type ForkBoardActiveStage,
  type ForkBoardIntakeSettings,
  type ForkBoardSnapshot,
  type ForkBoardSuggestion,
  type ForkBotRecord,
  type ForkBotState,
  type ProjectId,
  type ScheduledTask,
  type ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { create } from "zustand";
import { persist } from "zustand/middleware";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useClientSettings } from "../../hooks/useSettings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useProjects, useQuietThreadShells } from "../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useUiStateStore } from "../../uiStateStore";

const forkBoardSnapshotAtom = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:fork-board:subscribe",
  tag: FORK_BOARD_WS_METHODS.boardSubscribe,
  idleTtlMs: 60_000,
});

const forkBotStateAtom = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:fork-bot:state",
  tag: FORK_BOARD_WS_METHODS.botGetState,
  staleTimeMs: 5_000,
  idleTtlMs: 60_000,
});

const serial = {
  mode: "serial" as const,
  key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
};

export const forkBoardCommands = {
  updateBotProfile: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-bot:update-profile",
    tag: FORK_BOARD_WS_METHODS.botUpdateProfile,
    concurrency: serial,
  }),
  newBotTopic: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-bot:new-topic",
    tag: FORK_BOARD_WS_METHODS.botNewTopic,
    concurrency: serial,
  }),
  createTask: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:create-task",
    tag: FORK_BOARD_WS_METHODS.boardCreateTask,
    concurrency: serial,
  }),
  batchCreateTasks: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:batch-create-tasks",
    tag: FORK_BOARD_WS_METHODS.boardBatchCreateTasks,
    concurrency: serial,
  }),
  quickCapture: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:quick-capture",
    tag: FORK_BOARD_WS_METHODS.boardQuickCapture,
    concurrency: serial,
  }),
  acceptSuggestion: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:accept-suggestion",
    tag: FORK_BOARD_WS_METHODS.boardAcceptSuggestion,
    concurrency: serial,
  }),
  dismissSuggestion: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:dismiss-suggestion",
    tag: FORK_BOARD_WS_METHODS.boardDismissSuggestion,
    concurrency: serial,
  }),
  dismissAllSuggestions: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:dismiss-all-suggestions",
    tag: FORK_BOARD_WS_METHODS.boardDismissAllSuggestions,
    concurrency: serial,
  }),
  extractFromThread: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:extract-from-thread",
    tag: FORK_BOARD_WS_METHODS.boardExtractFromThread,
    concurrency: serial,
  }),
  updateIntakeSettings: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:update-intake-settings",
    tag: FORK_BOARD_WS_METHODS.boardUpdateIntakeSettings,
    concurrency: serial,
  }),
  updateTask: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:update-task",
    tag: FORK_BOARD_WS_METHODS.boardUpdateTask,
    concurrency: serial,
  }),
  moveStage: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:move-stage",
    tag: FORK_BOARD_WS_METHODS.boardMoveStage,
    concurrency: serial,
  }),
  archiveTask: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:archive-task",
    tag: FORK_BOARD_WS_METHODS.boardArchiveTask,
    concurrency: serial,
  }),
  restoreTask: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:restore-task",
    tag: FORK_BOARD_WS_METHODS.boardRestoreTask,
    concurrency: serial,
  }),
  deleteTask: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:delete-task",
    tag: FORK_BOARD_WS_METHODS.boardDeleteTask,
    concurrency: serial,
  }),
  linkThread: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:link-thread",
    tag: FORK_BOARD_WS_METHODS.boardLinkThread,
    concurrency: serial,
  }),
  unlinkThread: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:unlink-thread",
    tag: FORK_BOARD_WS_METHODS.boardUnlinkThread,
    concurrency: serial,
  }),
  promoteThread: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:promote-thread",
    tag: FORK_BOARD_WS_METHODS.boardPromoteThread,
    concurrency: serial,
  }),
  setManualNeedsYou: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:set-manual-needs-you",
    tag: FORK_BOARD_WS_METHODS.boardSetManualNeedsYou,
    concurrency: serial,
  }),
  launchThread: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:launch-thread",
    tag: ORCHESTRATION_V2_WS_METHODS.launchThread,
    concurrency: serial,
  }),
};

export function refreshForkBotState(environmentId: EnvironmentId): void {
  appAtomRegistry.refresh(forkBotStateAtom({ environmentId, input: {} }));
}

const EMPTY_BOARD_SNAPSHOT_ATOM = Atom.make<AsyncResult.AsyncResult<ForkBoardSnapshot, unknown>>(
  AsyncResult.initial(false),
).pipe(Atom.withLabel("fork-board:snapshot:empty"));

const EMPTY_BOT_STATE_ATOM = Atom.make<AsyncResult.AsyncResult<ForkBotState, unknown>>(
  AsyncResult.initial(false),
).pipe(Atom.withLabel("fork-bot:state:empty"));

export interface ScopedBoardSuggestion {
  readonly hostEnvironmentId: EnvironmentId;
  readonly suggestion: ForkBoardSuggestion;
}

export interface HostBoardSuggestionSnapshot {
  readonly environmentId: EnvironmentId;
  readonly loaded: boolean;
  readonly pendingSuggestions: ReadonlyArray<ScopedBoardSuggestion>;
}

const allHostSuggestionSnapshotsAtomFamily = Atom.family((envIdsKey: string) =>
  Atom.make((get): ReadonlyArray<HostBoardSuggestionSnapshot> => {
    if (!envIdsKey) return [];
    const envIds = envIdsKey.split(",").map((id) => EnvironmentId.make(id));
    return envIds.map((envId) => {
      const result = get(forkBoardSnapshotAtom({ environmentId: envId, input: {} }));
      const snapshot = AsyncResult.value(result).pipe(Option.getOrNull);
      const pendingSuggestions: Array<ScopedBoardSuggestion> = [];
      for (const suggestion of snapshot?.suggestions ?? []) {
        if (suggestion.status === "pending") {
          pendingSuggestions.push({ hostEnvironmentId: envId, suggestion });
        }
      }
      pendingSuggestions.sort((left, right) =>
        left.suggestion.createdAt === right.suggestion.createdAt
          ? 0
          : left.suggestion.createdAt > right.suggestion.createdAt
            ? -1
            : 1,
      );
      return {
        environmentId: envId,
        loaded: snapshot !== null,
        pendingSuggestions,
      };
    });
  }).pipe(Atom.withLabel("fork-board:all-suggestion-snapshots")),
);

const allHostSuggestionsAtomFamily = Atom.family((envIdsKey: string) =>
  Atom.make((get): ReadonlyArray<ScopedBoardSuggestion> => {
    if (!envIdsKey) return [];
    const hostSnapshots = get(allHostSuggestionSnapshotsAtomFamily(envIdsKey));
    const collected: Array<ScopedBoardSuggestion> = [];
    for (const host of hostSnapshots) {
      collected.push(...host.pendingSuggestions);
    }
    collected.sort((left, right) =>
      left.suggestion.createdAt === right.suggestion.createdAt
        ? 0
        : left.suggestion.createdAt > right.suggestion.createdAt
          ? -1
          : 1,
    );
    return collected;
  }).pipe(Atom.withLabel("fork-board:all-suggestions")),
);

export type BoardLayoutMode = "flat" | "grouped";

interface BoardUiStoreState {
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly projectKey: string | null;
  readonly filterEnvironmentId: EnvironmentId | null;
  readonly layout: BoardLayoutMode;
  readonly includeOrdinaryThreads: boolean;
  readonly doneWindow: BoardDoneWindow;
  readonly searchQuery: string;
  readonly createDialogOpen: boolean;
  readonly createDialogStage: ForkBoardActiveStage;
  readonly archiveSheetOpen: boolean;
  readonly botDockOpen: boolean;
  readonly botSelectedTopicId: ThreadId | null;
  readonly botDraftMode: boolean;
  readonly botSidebarOpen: boolean;
  readonly setMasterEnvironmentId: (environmentId: EnvironmentId | null) => void;
  readonly setProjectKey: (projectKey: string | null) => void;
  readonly setFilterEnvironmentId: (environmentId: EnvironmentId | null) => void;
  readonly setLayout: (layout: BoardLayoutMode) => void;
  readonly setIncludeOrdinaryThreads: (include: boolean) => void;
  readonly setDoneWindow: (doneWindow: BoardDoneWindow) => void;
  readonly setSearchQuery: (query: string) => void;
  readonly openCreateDialog: (stage?: ForkBoardActiveStage) => void;
  readonly closeCreateDialog: () => void;
  readonly setArchiveSheetOpen: (open: boolean) => void;
  readonly setBotDockOpen: (open: boolean) => void;
  readonly setBotSelectedTopicId: (threadId: ThreadId | null) => void;
  readonly setBotDraftMode: (draftMode: boolean) => void;
  readonly setBotSidebarOpen: (open: boolean) => void;
}

function normalizePersistedIncludeOrdinary(persisted: unknown): boolean {
  if (typeof persisted !== "object" || persisted === null) return true;
  const record = persisted as {
    readonly includeOrdinaryThreads?: unknown;
    readonly ordinaryThreadMode?: unknown;
  };
  if (typeof record.includeOrdinaryThreads === "boolean") {
    return record.includeOrdinaryThreads;
  }
  if (record.ordinaryThreadMode === "off") return false;
  return true;
}

function normalizePersistedDoneWindow(persisted: unknown): BoardDoneWindow {
  if (typeof persisted !== "object" || persisted === null) return "24h";
  const record = persisted as { readonly doneWindow?: unknown };
  if (
    record.doneWindow === "6h" ||
    record.doneWindow === "24h" ||
    record.doneWindow === "3d" ||
    record.doneWindow === "7d"
  ) {
    return record.doneWindow;
  }
  return "24h";
}

export const useBoardUiStore = create<BoardUiStoreState>()(
  persist(
    (set) => ({
      masterEnvironmentId: null,
      projectKey: null,
      filterEnvironmentId: null,
      layout: "flat",
      includeOrdinaryThreads: true,
      doneWindow: "24h",
      searchQuery: "",
      createDialogOpen: false,
      createDialogStage: "todo",
      archiveSheetOpen: false,
      botDockOpen: false,
      botSelectedTopicId: null,
      botDraftMode: false,
      botSidebarOpen: true,
      setMasterEnvironmentId: (masterEnvironmentId) => set({ masterEnvironmentId }),
      setProjectKey: (projectKey) => set({ projectKey }),
      setFilterEnvironmentId: (filterEnvironmentId) => set({ filterEnvironmentId }),
      setLayout: (layout) => set({ layout }),
      setIncludeOrdinaryThreads: (includeOrdinaryThreads) => set({ includeOrdinaryThreads }),
      setDoneWindow: (doneWindow) => set({ doneWindow }),
      setSearchQuery: (searchQuery) => set({ searchQuery }),
      openCreateDialog: (stage = "todo") =>
        set({ createDialogOpen: true, createDialogStage: stage }),
      closeCreateDialog: () => set({ createDialogOpen: false }),
      setArchiveSheetOpen: (archiveSheetOpen) => set({ archiveSheetOpen }),
      setBotDockOpen: (botDockOpen) => set({ botDockOpen }),
      setBotSelectedTopicId: (botSelectedTopicId) =>
        set((state) => ({
          botSelectedTopicId,
          botDraftMode: botSelectedTopicId !== null ? false : state.botDraftMode,
        })),
      setBotDraftMode: (botDraftMode) => set({ botDraftMode }),
      setBotSidebarOpen: (botSidebarOpen) => set({ botSidebarOpen }),
    }),
    {
      name: "t3x:fork-board-ui-v1",
      partialize: (state) => ({
        masterEnvironmentId: state.masterEnvironmentId,
        layout: state.layout,
        includeOrdinaryThreads: state.includeOrdinaryThreads,
        doneWindow: state.doneWindow,
        botSidebarOpen: state.botSidebarOpen,
      }),
      merge: (persistedState, currentState) => {
        const persisted =
          typeof persistedState === "object" && persistedState !== null
            ? (persistedState as Partial<BoardUiStoreState>)
            : {};
        return {
          ...currentState,
          ...persisted,
          includeOrdinaryThreads: normalizePersistedIncludeOrdinary(persistedState),
          doneWindow: normalizePersistedDoneWindow(persistedState),
        };
      },
    },
  ),
);

function isForkBotProjectId(projectId: ProjectId): boolean {
  return projectId.startsWith(FORK_BOT_PROJECT_ID_PREFIX);
}

function collectExcludedBotProjects(input: {
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<ForkBotRecord>;
  readonly rawProjects: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly id: ProjectId;
  }>;
}): ReadonlySet<string> {
  const excluded = new Set<string>();
  if (input.masterEnvironmentId !== null) {
    for (const bot of input.bots) {
      if (bot.projectId !== null) {
        excluded.add(boardProjectMemberKey(input.masterEnvironmentId, bot.projectId));
      }
    }
  }
  for (const project of input.rawProjects) {
    if (isForkBotProjectId(project.id)) {
      excluded.add(boardProjectMemberKey(project.environmentId, project.id));
    }
  }
  return excluded;
}

export function useMasterBoardEnvironmentId(): EnvironmentId | null {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const { environments } = useEnvironments();
  const preferred = useBoardUiStore((state) => state.masterEnvironmentId);

  if (preferred !== null && environments.some((env) => env.environmentId === preferred)) {
    return preferred;
  }
  if (primaryEnvironmentId !== null) return primaryEnvironmentId;
  return environments[0]?.environmentId ?? null;
}

export function useBoardEnvironments(): ReadonlyArray<BoardEnvironmentInfo> {
  const { environments: rawEnvironments } = useEnvironments();
  return rawEnvironments.map((env) => ({
    environmentId: env.environmentId,
    label: env.label,
    shortLabel: shortenEnvironmentLabel(env.label) || env.label,
    connected: env.connection.phase === "connected",
  }));
}

export function useCanOperateBoard(): boolean {
  const masterEnvironmentId = useMasterBoardEnvironmentId();
  return useEnvironmentScope(masterEnvironmentId, AuthOrchestrationOperateScope);
}

function useForkBoardSnapshot(environmentId: EnvironmentId | null) {
  const result = useAtomValue(
    environmentId === null
      ? EMPTY_BOARD_SNAPSHOT_ATOM
      : forkBoardSnapshotAtom({ environmentId, input: {} }),
  );
  const snapshot = AsyncResult.value(result).pipe(Option.getOrNull);
  const loading = AsyncResult.isWaiting(result) && snapshot === null;
  return { snapshot, loading };
}

export function useConnectedBoardSuggestionSnapshots(): ReadonlyArray<HostBoardSuggestionSnapshot> {
  const { environments } = useEnvironments();
  const connectedKey = environments
    .filter((env) => env.connection.phase === "connected")
    .map((env) => env.environmentId)
    .toSorted()
    .join(",");
  return useAtomValue(allHostSuggestionSnapshotsAtomFamily(connectedKey));
}

function useAllBoardSuggestions(): ReadonlyArray<ScopedBoardSuggestion> {
  const { environments } = useEnvironments();
  const connectedKey = environments
    .filter((env) => env.connection.phase === "connected")
    .map((env) => env.environmentId)
    .toSorted()
    .join(",");
  return useAtomValue(allHostSuggestionsAtomFamily(connectedKey));
}

export function useThreadPendingSuggestions(
  environmentId: EnvironmentId | null,
  threadId: ThreadId | null,
): ReadonlyArray<ScopedBoardSuggestion> {
  const { snapshot } = useForkBoardSnapshot(environmentId);
  if (environmentId === null || threadId === null) return [];
  const items: Array<ScopedBoardSuggestion> = [];
  for (const suggestion of snapshot?.suggestions ?? []) {
    if (
      suggestion.status === "pending" &&
      suggestion.sourceEnvironmentId === environmentId &&
      suggestion.sourceThreadId === threadId
    ) {
      items.push({ hostEnvironmentId: environmentId, suggestion });
    }
  }
  items.sort((left, right) =>
    left.suggestion.createdAt === right.suggestion.createdAt
      ? 0
      : left.suggestion.createdAt > right.suggestion.createdAt
        ? -1
        : 1,
  );
  return items;
}

export function useThreadPendingSuggestionsCount(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): number {
  return useThreadPendingSuggestions(environmentId, threadId).length;
}

export function useBoardProjectLookup(): ReadonlyArray<BoardProjectInfo> {
  const masterEnvironmentId = useMasterBoardEnvironmentId();
  const { snapshot } = useForkBoardSnapshot(masterEnvironmentId);
  const rawProjects = useProjects();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const excludedBotProjects = collectExcludedBotProjects({
    masterEnvironmentId,
    bots: snapshot?.bots ?? [],
    rawProjects,
  });

  const projectsByKey = new Map<
    string,
    { label: string; memberKeys: Set<string>; projectIds: Set<string> }
  >();
  for (const project of rawProjects) {
    if (excludedBotProjects.has(boardProjectMemberKey(project.environmentId, project.id))) {
      continue;
    }
    const key = deriveLogicalProjectKeyFromSettings(project, groupingSettings);
    const existing = projectsByKey.get(key);
    if (existing) {
      existing.memberKeys.add(boardProjectMemberKey(project.environmentId, project.id));
      existing.projectIds.add(project.id);
    } else {
      projectsByKey.set(key, {
        label: project.title,
        memberKeys: new Set([boardProjectMemberKey(project.environmentId, project.id)]),
        projectIds: new Set([project.id]),
      });
    }
  }
  return [...projectsByKey.entries()].map(([key, value]) => ({
    projectKey: key,
    label: value.label,
    memberKeys: value.memberKeys,
    projectIds: value.projectIds,
  }));
}

/** Unfiltered, streaming-quiet Needs Review badge counter for global sidebar and BotPage. */
export function useBoardNeedsYouCount(): number {
  const masterEnvironmentId = useMasterBoardEnvironmentId();
  const { snapshot } = useForkBoardSnapshot(masterEnvironmentId);
  const rawProjects = useProjects();
  const threads = useQuietThreadShells();
  const includeOrdinaryThreads = useBoardUiStore((state) => state.includeOrdinaryThreads);
  const localLastVisitedAtByKey = useUiStateStore((state) => state.threadLastVisitedAtById);

  const excludedBotProjects = collectExcludedBotProjects({
    masterEnvironmentId,
    bots: snapshot?.bots ?? [],
    rawProjects,
  });

  return countBoardNeedsYou({
    tasks: snapshot?.tasks ?? [],
    threads,
    excludedBotProjects,
    localLastVisitedAtByKey,
    includeOrdinaryThreads,
  });
}

export function useForkBotState(environmentId: EnvironmentId | null) {
  const result = useAtomValue(
    environmentId === null ? EMPTY_BOT_STATE_ATOM : forkBotStateAtom({ environmentId, input: {} }),
  );
  const state = AsyncResult.value(result).pipe(Option.getOrNull);
  const loading = AsyncResult.isWaiting(result) && state === null;
  return { state, loading };
}

/** Streaming-quiet Bot attention & running indicator for sidebar and topic picker. */
export function useBotAttentionStatus(): BotAttentionStatus {
  const masterEnvironmentId = useMasterBoardEnvironmentId();
  const { state: botState } = useForkBotState(masterEnvironmentId);
  const threads = useQuietThreadShells();
  const localLastVisitedAtByKey = useUiStateStore((state) => state.threadLastVisitedAtById);

  return deriveBotAttentionStatus({
    masterEnvironmentId,
    botProjectId: botState?.bot.projectId ?? null,
    threads,
    localLastVisitedAtByKey,
  });
}

const EMPTY_FALSE_ATOM = Atom.make(false).pipe(Atom.withLabel("fork-bot:permission:empty"));

export function useBotScheduledTasks(
  environmentId: EnvironmentId | null,
  botProjectId: ProjectId | null,
): {
  readonly tasks: ReadonlyArray<ScheduledTask>;
  readonly enabledCount: number;
  readonly timeZone: string | undefined;
  readonly loading: boolean;
  readonly canOperate: boolean;
} {
  const query = useEnvironmentQuery(
    environmentId !== null
      ? serverEnvironment.scheduledTasksLive({ environmentId, input: {} })
      : null,
  );
  const canOperate = useAtomValue(
    environmentId !== null
      ? serverEnvironment.upsertScheduledTask.permissionAtom(environmentId)
      : EMPTY_FALSE_ATOM,
  );
  const tasks = (query.data?.tasks ?? []).filter(
    (task) =>
      (botProjectId !== null && task.projectId === botProjectId) ||
      task.projectId.startsWith(FORK_BOT_PROJECT_ID_PREFIX),
  );
  const enabledCount = tasks.filter((task) => task.enabled).length;
  return {
    tasks,
    enabledCount,
    timeZone: query.data?.timeZone,
    loading: query.isPending && query.data === null,
    canOperate,
  };
}

export interface ProjectedBoardContext {
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly snapshot: ForkBoardSnapshot | null;
  readonly loading: boolean;
  readonly bots: ReadonlyArray<ForkBotRecord>;
  readonly intakeSettings: ForkBoardIntakeSettings;
  readonly suggestions: ReadonlyArray<ScopedBoardSuggestion>;
  readonly environments: ReadonlyArray<BoardEnvironmentInfo>;
  readonly projects: ReadonlyArray<BoardProjectInfo>;
  readonly projection: BoardProjectionResult;
  readonly canOperate: boolean;
}

export function useProjectedBoard(): ProjectedBoardContext {
  const masterEnvironmentId = useMasterBoardEnvironmentId();
  const { snapshot, loading } = useForkBoardSnapshot(masterEnvironmentId);
  const suggestions = useAllBoardSuggestions();
  const environments = useBoardEnvironments();
  const rawProjects = useProjects();
  // Quiet thread shells avoid streaming-tick re-renders while still reacting immediately to phase,
  // approval, completion, and visit state transitions.
  const threads = useQuietThreadShells();
  const nowMinute = useNowMinute();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const canOperate = useEnvironmentScope(masterEnvironmentId, AuthOrchestrationOperateScope);
  const localLastVisitedAtByKey = useUiStateStore((state) => state.threadLastVisitedAtById);

  const projectKey = useBoardUiStore((state) => state.projectKey);
  const filterEnvironmentId = useBoardUiStore((state) => state.filterEnvironmentId);
  const includeOrdinaryThreads = useBoardUiStore((state) => state.includeOrdinaryThreads);
  const doneWindow = useBoardUiStore((state) => state.doneWindow);
  const searchQuery = useBoardUiStore((state) => state.searchQuery);

  const bots = snapshot?.bots ?? [];
  const intakeSettings: ForkBoardIntakeSettings = snapshot?.intakeSettings ?? {
    autoExtractEnabled: true,
    helperModelSelection: null,
  };
  const excludedBotProjects = collectExcludedBotProjects({
    masterEnvironmentId,
    bots,
    rawProjects,
  });

  const projectsByKey = new Map<
    string,
    { label: string; memberKeys: Set<string>; projectIds: Set<string> }
  >();
  for (const project of rawProjects) {
    if (excludedBotProjects.has(boardProjectMemberKey(project.environmentId, project.id))) {
      continue;
    }
    const key = deriveLogicalProjectKeyFromSettings(project, groupingSettings);
    const existing = projectsByKey.get(key);
    if (existing) {
      existing.memberKeys.add(boardProjectMemberKey(project.environmentId, project.id));
      existing.projectIds.add(project.id);
    } else {
      projectsByKey.set(key, {
        label: project.title,
        memberKeys: new Set([boardProjectMemberKey(project.environmentId, project.id)]),
        projectIds: new Set([project.id]),
      });
    }
  }
  const projects: Array<BoardProjectInfo> = [...projectsByKey.entries()].map(([key, value]) => ({
    projectKey: key,
    label: value.label,
    memberKeys: value.memberKeys,
    projectIds: value.projectIds,
  }));

  const parsedNowMs = Date.parse(`${nowMinute}:00Z`);
  const projection = projectBoard({
    tasks: snapshot?.tasks ?? [],
    threads,
    environments,
    projects,
    excludedBotProjects,
    localLastVisitedAtByKey,
    nowMs: Number.isFinite(parsedNowMs) ? parsedNowMs : undefined,
    filters: {
      projectKey,
      environmentId: filterEnvironmentId,
      includeOrdinaryThreads,
      doneWindow,
      query: searchQuery,
    },
  });

  return {
    masterEnvironmentId,
    snapshot,
    loading,
    bots,
    intakeSettings,
    suggestions,
    environments,
    projects,
    projection,
    canOperate,
  };
}
