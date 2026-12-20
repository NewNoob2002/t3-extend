import { expect, it } from "vite-plus/test";
import {
  EnvironmentId,
  FORK_PRIMARY_BOT_ID,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
  type ForkBoardTask,
} from "@t3tools/contracts";

import type { EnvironmentThreadShell } from "../../state/models.ts";
import {
  boardProjectMemberKey,
  countBoardNeedsYou,
  projectBoard,
  shortenEnvironmentLabel,
  type BoardEnvironmentInfo,
  type BoardProjectInfo,
} from "./boardProjection.ts";

const envMini = EnvironmentId.make("env-mini");
const envMbp = EnvironmentId.make("env-mbp");
const projA = ProjectId.make("proj-a");
const projBot = ProjectId.make("proj-bot");

const environments: ReadonlyArray<BoardEnvironmentInfo> = [
  { environmentId: envMini, label: "EveMacMini", shortLabel: "Mini", connected: true },
  { environmentId: envMbp, label: "MacBook Pro", shortLabel: "MBP", connected: true },
];

const projects: ReadonlyArray<BoardProjectInfo> = [
  {
    projectKey: "logical:t3-extend",
    label: "t3-extend",
    memberKeys: new Set([
      boardProjectMemberKey(envMini, projA),
      boardProjectMemberKey(envMbp, projA),
    ]),
  },
];

function makeThread(
  overrides: Partial<EnvironmentThreadShell> & {
    readonly id: ThreadId;
    readonly environmentId: EnvironmentId;
  },
): EnvironmentThreadShell {
  return {
    projectId: projA,
    title: "Thread",
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-6.3-astra",
    },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: "feat/demo",
    worktreePath: null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: overrides.id,
    },
    forkedFrom: null,
    linkOrigin: null,
    delegatedFrom: null,
    handoff: null,
    workflowRun: null,
    activeProviderThreadId: null,
    latestRun: null,
    runtime: {
      status: "idle",
      activeRunId: null,
      providerInstanceId: ProviderInstanceId.make("codex"),
      providerName: "Codex",
      lastError: null,
      updatedAt: "2026-12-19T10:00:00.000Z",
    },
    latestUserMessageAt: "2026-12-19T10:00:00.000Z",
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    providerInstanceHistory: [],
    goal: null,
    itemCount: 1,
    visibleItemCount: 1,
    createdAt: "2026-12-19T09:00:00.000Z",
    updatedAt: "2026-12-19T10:00:00.000Z",
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    unsettledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    pinnedAt: null,
    pinOrderKey: null,
    activeOrderKey: null,
    pullRequests: [],
    deletedAt: null,
    source: {} as never,
    ...overrides,
  };
}

function makeTask(
  overrides: Partial<ForkBoardTask> & { readonly id: string; readonly code: string },
): ForkBoardTask {
  return {
    title: "Task",
    description: "Description",
    stage: "doing",
    projectKey: "logical:t3-extend",
    projectLabel: "t3-extend",
    primaryBotId: FORK_PRIMARY_BOT_ID,
    preferredEnvironmentId: envMini,
    priority: "medium",
    rawInput: "",
    confirmedScope: "",
    constraints: "",
    acceptance: [],
    manualNeedsYou: false,
    manualNeedsYouReason: null,
    sortOrder: 100,
    links: [],
    createdAt: "2026-12-19T09:00:00.000Z",
    updatedAt: "2026-12-19T10:00:00.000Z",
    archivedAt: null,
    ...overrides,
  };
}

it("shortens common macOS environment host names cleanly", () => {
  expect(shortenEnvironmentLabel("EveMacMini")).toBe("Mini");
  expect(shortenEnvironmentLabel("MacBook-Pro")).toBe("MBP");
  expect(shortenEnvironmentLabel("MacBook Air")).toBe("MBA");
  expect(shortenEnvironmentLabel("prod-vps")).toBe("prod-vps");
});

it("floats only real human blockers to Needs You and keeps CI/background waits in Doing", () => {
  const tApproval = ThreadId.make("t-approval");
  const tBg = ThreadId.make("t-bg");
  const tOrdinary = ThreadId.make("t-ordinary");
  const tBot = ThreadId.make("t-bot");

  const tasks: ReadonlyArray<ForkBoardTask> = [
    makeTask({
      id: "task-1",
      code: "T3-1",
      title: "Waiting on approval",
      stage: "doing",
      links: [
        {
          taskId: "task-1",
          environmentId: envMbp,
          threadId: tApproval,
          role: "primary",
          createdAt: "2026-12-19T09:30:00.000Z",
        },
        {
          taskId: "task-1",
          environmentId: envMini,
          threadId: tBg,
          role: "subtask",
          createdAt: "2026-12-19T09:35:00.000Z",
        },
      ],
    }),
    makeTask({
      id: "task-2",
      code: "T3-2",
      title: "Background CI wait",
      stage: "doing",
      links: [
        {
          taskId: "task-2",
          environmentId: envMini,
          threadId: tBg,
          role: "primary",
          createdAt: "2026-12-19T09:35:00.000Z",
        },
      ],
    }),
    makeTask({
      id: "task-3",
      code: "T3-3",
      title: "Manual decision",
      stage: "todo",
      manualNeedsYou: true,
      manualNeedsYouReason: "Choose release channel",
    }),
    makeTask({
      id: "task-archived",
      code: "T3-4",
      title: "Already done",
      stage: "archived",
      archivedAt: "2026-12-19T09:50:00.000Z",
    }),
  ];

  const threads: ReadonlyArray<EnvironmentThreadShell> = [
    makeThread({
      id: tApproval,
      environmentId: envMbp,
      title: "Deploy PR",
      hasPendingApprovals: true,
    }),
    makeThread({
      id: tBg,
      environmentId: envMini,
      title: "Waiting CI",
      blockedOnThreadWait: true,
    }),
    makeThread({
      id: tOrdinary,
      environmentId: envMbp,
      title: "Ad-hoc chat",
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-12-19T10:05:00.000Z",
      },
    }),
    makeThread({
      id: tBot,
      environmentId: envMini,
      projectId: projBot,
      title: "Master Bot internal topic",
    }),
  ];

  const result = projectBoard({
    tasks,
    threads,
    environments,
    projects,
    excludedBotProjects: new Set([boardProjectMemberKey(envMini, projBot)]),
    nowMs: Date.parse("2026-12-19T12:00:00.000Z"),
    filters: {
      projectKey: null,
      environmentId: null,
      ordinaryThreadMode: "recent_24h",
    },
  });

  expect(result.needsYouCount).toBe(2);
  expect(result.lanes.needs.map((card) => card.code).toSorted()).toEqual(["T3-1", "T3-3"]);
  // T3-1 links two hosts (MBP + Mini)
  const t1Card = result.lanes.needs.find((card) => card.code === "T3-1")!;
  expect(t1Card.hostShortLabels).toEqual(["MBP", "Mini"]);
  expect(t1Card.runStatus).toBe("needs_approval");

  // Background CI wait stays in doing, ordinary active thread is included, bot project thread is excluded
  expect(result.lanes.doing.map((card) => card.kind)).toEqual(["task", "ordinary"]);
  expect(result.lanes.doing[0]!.code).toBe("T3-2");
  expect(result.lanes.doing[0]!.runStatus).toBe("waiting_bg");
  expect(result.lanes.doing[1]!.title).toBe("Ad-hoc chat");

  // Archived card lives only in archived drawer, never in active lanes
  expect(result.archived.map((card) => card.code)).toEqual(["T3-4"]);

  // Tasks-only mode hides virtual cards
  const withoutOrdinary = projectBoard({
    tasks,
    threads,
    environments,
    projects,
    excludedBotProjects: new Set([boardProjectMemberKey(envMini, projBot)]),
    nowMs: Date.parse("2026-12-19T12:00:00.000Z"),
    filters: {
      projectKey: null,
      environmentId: null,
      ordinaryThreadMode: "off",
    },
  });
  expect(withoutOrdinary.lanes.doing.map((card) => card.code)).toEqual(["T3-2"]);
});

it("filters idle ordinary threads by 24h activity window and supports running-only mode", () => {
  const nowMs = Date.parse("2026-12-20T12:00:00.000Z");
  const tRunningOld = ThreadId.make("t-running-old");
  const tRecentIdle = ThreadId.make("t-recent-idle");
  const tStaleIdle = ThreadId.make("t-stale-idle");
  const tStaleApproval = ThreadId.make("t-stale-approval");

  const threads: ReadonlyArray<EnvironmentThreadShell> = [
    makeThread({
      id: tStaleIdle,
      environmentId: envMini,
      title: "3-day-old idle chat",
      updatedAt: "2026-12-17T08:00:00.000Z",
    }),
    makeThread({
      id: tRecentIdle,
      environmentId: envMini,
      title: "Finished 2 hours ago",
      updatedAt: "2026-12-20T10:00:00.000Z",
    }),
    makeThread({
      id: tRunningOld,
      environmentId: envMbp,
      title: "Still running long build",
      updatedAt: "2026-12-18T12:00:00.000Z",
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: ProviderInstanceId.make("codex"),
        providerName: "Codex",
        lastError: null,
        updatedAt: "2026-12-20T11:59:00.000Z",
      },
    }),
    makeThread({
      id: tStaleApproval,
      environmentId: envMbp,
      title: "Old approval still waiting",
      updatedAt: "2026-12-16T08:00:00.000Z",
      hasPendingApprovals: true,
    }),
  ];

  // recent_24h keeps running threads, recent (<24h) idle threads, and all blocked threads, while excluding >24h idle chats.
  const recentView = projectBoard({
    tasks: [],
    threads,
    environments,
    projects,
    nowMs,
    filters: {
      projectKey: null,
      environmentId: null,
      ordinaryThreadMode: "recent_24h",
    },
  });
  expect(recentView.lanes.doing.map((card) => card.ordinaryThread?.id)).toEqual([
    tRunningOld,
    tRecentIdle,
  ]);
  expect(recentView.lanes.needs.map((card) => card.ordinaryThread?.id)).toEqual([tStaleApproval]);

  // running_only hides even recent idle threads, keeping only live running work and blockers.
  const runningView = projectBoard({
    tasks: [],
    threads,
    environments,
    projects,
    nowMs,
    filters: {
      projectKey: null,
      environmentId: null,
      ordinaryThreadMode: "running_only",
    },
  });
  expect(runningView.lanes.doing.map((card) => card.ordinaryThread?.id)).toEqual([tRunningOld]);
  expect(runningView.lanes.needs.map((card) => card.ordinaryThread?.id)).toEqual([tStaleApproval]);

  // off hides ordinary threads from both board and badge count.
  expect(countBoardNeedsYou({ tasks: [], threads, ordinaryThreadMode: "recent_24h" })).toBe(1);
  expect(countBoardNeedsYou({ tasks: [], threads, ordinaryThreadMode: "running_only" })).toBe(1);
  expect(countBoardNeedsYou({ tasks: [], threads, ordinaryThreadMode: "off" })).toBe(0);
});

it("handles subagent user_input, departed handoff copies, archived thread revival, MCP projectId matching, and unfiltered badge count", () => {
  const tSubInput = ThreadId.make("t-sub-input");
  const tDeparted = ThreadId.make("t-departed");
  const tContinued = ThreadId.make("t-continued");
  const tArchivedRevived = ThreadId.make("t-archived-revived");

  const projectsWithRawIds: ReadonlyArray<BoardProjectInfo> = [
    {
      projectKey: "logical:t3-extend",
      label: "t3-extend",
      memberKeys: new Set([
        boardProjectMemberKey(envMini, projA),
        boardProjectMemberKey(envMbp, projA),
      ]),
      projectIds: new Set([projA]),
    },
  ];

  const tasks: ReadonlyArray<ForkBoardTask> = [
    makeTask({
      id: "task-sub",
      code: "T3-10",
      title: "Subagent question",
      stage: "doing",
      // Raw Project.id passed by MCP should normalize to logical:t3-extend without creating a duplicate option.
      projectKey: projA,
      projectLabel: null,
      links: [
        {
          taskId: "task-sub",
          environmentId: envMini,
          threadId: tSubInput,
          role: "primary",
          createdAt: "2026-12-19T10:00:00.000Z",
        },
      ],
    }),
    makeTask({
      id: "task-arch",
      code: "T3-11",
      title: "Archived with active thread",
      stage: "archived",
      archivedAt: "2026-12-19T09:00:00.000Z",
      links: [
        {
          taskId: "task-arch",
          environmentId: envMbp,
          threadId: tArchivedRevived,
          role: "primary",
          createdAt: "2026-12-19T08:00:00.000Z",
        },
      ],
    }),
  ];

  const threads: ReadonlyArray<EnvironmentThreadShell> = [
    makeThread({
      id: tSubInput,
      environmentId: envMini,
      title: "Subagent asks user",
      pendingSubagentRequest: "user_input",
    }),
    makeThread({
      id: tDeparted,
      environmentId: envMini,
      title: "Moved chat",
      hasPendingApprovals: true,
      handoff: {
        state: "departed",
        handoffId: "ho-1",
        environmentId: envMbp,
        label: "MacBook Pro",
        threadId: tContinued,
      },
    }),
    makeThread({
      id: tContinued,
      environmentId: envMbp,
      title: "Moved chat",
      hasPendingApprovals: true,
    }),
    makeThread({
      id: tArchivedRevived,
      environmentId: envMbp,
      title: "Revived thread",
      hasPendingApprovals: true,
    }),
  ];

  const projected = projectBoard({
    tasks,
    threads,
    environments,
    projects: projectsWithRawIds,
    nowMs: Date.parse("2026-12-19T12:00:00.000Z"),
    filters: {
      projectKey: null,
      environmentId: null,
      ordinaryThreadMode: "recent_24h",
    },
  });

  // Subagent user_input is classified as needs_input, not needs_approval.
  const subCard = projected.lanes.needs.find((card) => card.code === "T3-10")!;
  expect(subCard.runStatus).toBe("needs_input");
  expect(subCard.projectKey).toBe("logical:t3-extend");
  expect(subCard.projectLabel).toBe("t3-extend");
  expect(projected.projectOptions).toHaveLength(1);

  // Departed handoff copy is deduplicated; revived thread from archived task stays visible in Needs You.
  expect(projected.lanes.needs).toHaveLength(3);
  expect(projected.lanes.needs.some((card) => card.ordinaryThread?.id === tDeparted)).toBe(false);
  expect(projected.lanes.needs.some((card) => card.ordinaryThread?.id === tContinued)).toBe(true);
  expect(projected.lanes.needs.some((card) => card.ordinaryThread?.id === tArchivedRevived)).toBe(
    true,
  );

  // Unfiltered global badge count matches even when UI search/project filters would hide everything.
  const globalCount = countBoardNeedsYou({
    tasks,
    threads,
    ordinaryThreadMode: "recent_24h",
  });
  expect(globalCount).toBe(3);
});
