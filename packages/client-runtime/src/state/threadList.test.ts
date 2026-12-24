import { EnvironmentId, FORK_BOT_PROJECT_ID_PREFIX, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentThreadShell } from "./models.ts";
import { filterVisibleThreadListThreads, partitionThreadList } from "./threadList.ts";

function shell(id: string, snoozedUntil: string | null): EnvironmentThreadShell {
  const thread: Partial<EnvironmentThreadShell> = {
    id: ThreadId.make(id),
    environmentId: EnvironmentId.make("env-a"),
    projectId: ProjectId.make("project-a"),
    title: id,
    updatedAt: "2026-04-10T00:00:00.000Z",
    archivedAt: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: ThreadId.make(id) },
    snoozedUntil,
  };
  return thread as EnvironmentThreadShell;
}

describe("partitionThreadList", () => {
  it("orders snoozed threads by wake time, missing or invalid wakes first, ties in input order", () => {
    const partition = partitionThreadList({
      threads: [
        shell("late", "2026-04-12T09:00:00.000Z"),
        shell("tie-a", "2026-04-11T09:00:00.000Z"),
        shell("invalid", "not a date"),
        shell("early", "2026-04-10T13:00:00.000Z"),
        shell("tie-b", "2026-04-11T09:00:00.000Z"),
        shell("missing", null),
      ],
      now: "2026-04-10T12:00:00.000Z",
      overrideThread: (thread) => ({ section: "snoozed", thread }),
    });

    expect(partition.snoozedThreads.map((thread) => thread.id)).toEqual([
      "invalid",
      "missing",
      "early",
      "tie-a",
      "tie-b",
      "late",
    ]);
  });

  it("excludes bot workspace threads from all sections in status and project modes", () => {
    const botProjectId = ProjectId.make(`${FORK_BOT_PROJECT_ID_PREFIX}primary`);
    const normalActive = shell("normal-active", null);
    const botActive: EnvironmentThreadShell = {
      ...shell("bot-active", null),
      projectId: botProjectId,
    };
    const botPinned: EnvironmentThreadShell = {
      ...shell("bot-pinned", null),
      projectId: botProjectId,
      pinnedAt: "2026-04-10T00:00:00.000Z",
    };
    const botSnoozed: EnvironmentThreadShell = {
      ...shell("bot-snoozed", "2026-04-12T00:00:00.000Z"),
      projectId: botProjectId,
    };
    const botSettled: EnvironmentThreadShell = {
      ...shell("bot-settled", null),
      projectId: botProjectId,
      settledOverride: "settled",
      settledAt: "2026-04-09T00:00:00.000Z",
    };
    const threads = [normalActive, botActive, botPinned, botSnoozed, botSettled];

    expect(filterVisibleThreadListThreads(threads).map((thread) => thread.id)).toEqual([
      "normal-active",
    ]);

    for (const sortActiveBySend of [false, true]) {
      const partition = partitionThreadList({
        threads,
        now: "2026-04-10T12:00:00.000Z",
        workingShelfEnabled: !sortActiveBySend,
        sortActiveBySend,
      });
      expect(partition.visibleThreads.map((thread) => thread.id)).toEqual(["normal-active"]);
      expect(partition.activeThreads.map((thread) => thread.id)).toEqual(["normal-active"]);
      expect(partition.pinnedThreads).toEqual([]);
      expect(partition.workingThreads).toEqual([]);
      expect(partition.snoozedThreads).toEqual([]);
      expect(partition.settledThreads).toEqual([]);
      expect(partition.searchableThreads.map((thread) => thread.id)).toEqual(["normal-active"]);
    }
  });
});
