import { EnvironmentId, FORK_BOT_PROJECT_ID_PREFIX, ProjectId, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { describe, expect, it } from "vite-plus/test";

import {
  countHiddenAttentionTopics,
  normalizeBotTopicRename,
  pickNextBotTopicAfterRemoval,
  resolveActiveBotTopicId,
  selectBotTopicLists,
} from "./botTopics.logic";

const ENV_MASTER = EnvironmentId.make("env-master");
const ENV_OTHER = EnvironmentId.make("env-other");
const BOT_PROJECT = ProjectId.make(`${FORK_BOT_PROJECT_ID_PREFIX}primary`);
const OTHER_PROJECT = ProjectId.make("project-app");

function makeShell(overrides: {
  readonly id: string;
  readonly environmentId?: EnvironmentId;
  readonly projectId?: ProjectId;
  readonly title?: string;
  readonly updatedAt?: string;
  readonly archivedAt?: string | null;
  readonly deletedAt?: string | null;
  readonly visibleItemCount?: number;
  readonly latestRun?: EnvironmentThreadShell["latestRun"];
  readonly latestUserMessageAt?: string | null;
  readonly runtime?: EnvironmentThreadShell["runtime"];
  readonly lineage?: Partial<EnvironmentThreadShell["lineage"]>;
}): EnvironmentThreadShell {
  const id = ThreadId.make(overrides.id);
  return {
    environmentId: overrides.environmentId ?? ENV_MASTER,
    id,
    projectId: overrides.projectId ?? BOT_PROJECT,
    title: overrides.title ?? overrides.id,
    createdAt: "2026-12-20T09:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2026-12-20T10:00:00.000Z",
    archivedAt: overrides.archivedAt ?? null,
    deletedAt: overrides.deletedAt ?? null,
    visibleItemCount: overrides.visibleItemCount ?? 2,
    itemCount: overrides.visibleItemCount ?? 2,
    latestRun: overrides.latestRun ?? null,
    latestUserMessageAt:
      overrides.latestUserMessageAt === undefined
        ? "2026-12-20T09:30:00.000Z"
        : overrides.latestUserMessageAt,
    runtime: overrides.runtime ?? null,
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: id,
      sideChat: false,
      workflowStep: false,
      ...overrides.lineage,
    },
  } as unknown as EnvironmentThreadShell;
}

describe("botTopics.logic", () => {
  it("filters, deduplicates, and sorts active and archived Bot topics", () => {
    const tNew = makeShell({
      id: "thread:bot:new",
      title: "排查线上延迟",
      updatedAt: "2026-12-22T12:00:00.000Z",
    });
    const tEmpty = makeShell({
      id: "thread:bot:empty",
      title: "Bot #2",
      updatedAt: "2026-12-22T10:00:00.000Z",
      visibleItemCount: 0,
      latestRun: null,
      latestUserMessageAt: null,
    });
    const tRunning = makeShell({
      id: "thread:bot:running",
      title: "巡检看板",
      updatedAt: "2026-12-22T11:00:00.000Z",
      runtime: { status: "running" } as EnvironmentThreadShell["runtime"],
    });
    const tSubagent = makeShell({
      id: "thread:bot:sub",
      lineage: { relationshipToParent: "subagent" },
    });
    const tOtherProject = makeShell({
      id: "thread:app:1",
      projectId: OTHER_PROJECT,
    });
    const tOtherEnv = makeShell({
      id: "thread:bot:remote",
      environmentId: ENV_OTHER,
    });
    const tArchivedOld = makeShell({
      id: "thread:bot:arch-1",
      title: "上周发版总结",
      archivedAt: "2026-12-19T08:00:00.000Z",
    });
    const tArchivedNew = makeShell({
      id: "thread:bot:arch-2",
      title: "看板重构讨论",
      archivedAt: "2026-12-21T08:00:00.000Z",
    });
    // Transient overlap when a topic was just restored to liveThreads before archive snapshot refreshed.
    const tRestoringOverlap = makeShell({
      id: "thread:bot:new",
      title: "排查线上延迟",
      archivedAt: "2026-12-22T11:30:00.000Z",
    });

    const { activeTopics, archivedTopics } = selectBotTopicLists({
      masterEnvironmentId: ENV_MASTER,
      botProjectId: BOT_PROJECT,
      liveThreads: [tEmpty, tNew, tRunning, tSubagent, tOtherProject, tOtherEnv],
      archivedThreads: [tArchivedOld, tArchivedNew, tRestoringOverlap, tOtherProject],
      attentionThreadIds: new Set([tNew.id]),
    });

    expect(activeTopics.map((topic) => topic.threadId)).toEqual([tNew.id, tRunning.id, tEmpty.id]);
    expect(activeTopics[0]).toMatchObject({
      needsAttention: true,
      isWorking: false,
      canArchive: true,
      isEmpty: false,
    });
    expect(activeTopics[1]).toMatchObject({
      isWorking: true,
      canArchive: false,
    });
    expect(activeTopics[2]).toMatchObject({
      isEmpty: true,
      canArchive: true,
    });
    expect(archivedTopics.map((topic) => topic.threadId)).toEqual([
      tArchivedNew.id,
      tArchivedOld.id,
    ]);
  });

  it("keeps pending newly created or restored topics selected without flashing old topics", () => {
    const existing = [{ threadId: ThreadId.make("t-1") }, { threadId: ThreadId.make("t-2") }];
    const newlyLaunched = ThreadId.make("t-new");

    expect(
      resolveActiveBotTopicId({
        draftMode: true,
        selectedTopicId: ThreadId.make("t-1"),
        pendingTopicId: null,
        botActiveThreadId: ThreadId.make("t-1"),
        activeTopics: existing,
      }),
    ).toBeNull();

    expect(
      resolveActiveBotTopicId({
        draftMode: false,
        selectedTopicId: newlyLaunched,
        pendingTopicId: newlyLaunched,
        botActiveThreadId: ThreadId.make("t-1"),
        activeTopics: existing,
      }),
    ).toBe(newlyLaunched);

    expect(
      resolveActiveBotTopicId({
        draftMode: false,
        selectedTopicId: ThreadId.make("t-removed"),
        pendingTopicId: null,
        botActiveThreadId: ThreadId.make("t-2"),
        activeTopics: existing,
      }),
    ).toBe(ThreadId.make("t-2"));
  });

  it("picks neighbor topic after archive/delete and returns null when last topic is removed", () => {
    const t1 = ThreadId.make("t-1");
    const t2 = ThreadId.make("t-2");
    const t3 = ThreadId.make("t-3");
    const list = [{ threadId: t1 }, { threadId: t2 }, { threadId: t3 }];

    expect(pickNextBotTopicAfterRemoval(list, t1)).toBe(t2);
    expect(pickNextBotTopicAfterRemoval(list, t2)).toBe(t3);
    expect(pickNextBotTopicAfterRemoval(list, t3)).toBe(t2);
    expect(pickNextBotTopicAfterRemoval([{ threadId: t1 }], t1)).toBeNull();
  });

  it("counts hidden attention topics and normalizes topic renames", () => {
    const t1 = ThreadId.make("t-1");
    const t2 = ThreadId.make("t-2");
    expect(
      countHiddenAttentionTopics(
        [
          { threadId: t1, needsAttention: true },
          { threadId: t2, needsAttention: true },
        ],
        t1,
      ),
    ).toBe(1);

    expect(normalizeBotTopicRename("   ", "Old")).toEqual({ kind: "empty" });
    expect(normalizeBotTopicRename(" Old ", "Old")).toEqual({ kind: "unchanged" });
    expect(normalizeBotTopicRename("  New title  ", "Old")).toEqual({
      kind: "rename",
      title: "New title",
    });
  });
});
