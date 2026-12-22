// fork: pure selectors and state helpers for Master Bot topic history, archiving, and draft flow.
import {
  threadRuntimeCanArchive,
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import {
  FORK_BOT_PROJECT_ID_PREFIX,
  type EnvironmentId,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";

export interface BotTopicItem {
  readonly threadId: ThreadId;
  readonly title: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly archivedAt: string | null;
  readonly needsAttention: boolean;
  readonly isWorking: boolean;
  readonly canArchive: boolean;
  readonly isEmpty: boolean;
}

export type BotTopicRenameResolution =
  | { readonly kind: "empty" }
  | { readonly kind: "unchanged" }
  | { readonly kind: "rename"; readonly title: string };

function isBotWorkspaceProject(projectId: ProjectId, botProjectId: ProjectId | null): boolean {
  return (
    (botProjectId !== null && projectId === botProjectId) ||
    projectId.startsWith(FORK_BOT_PROJECT_ID_PREFIX)
  );
}

function isTopLevelBotTopicShell(
  thread: EnvironmentThreadShell,
  masterEnvironmentId: EnvironmentId,
  botProjectId: ProjectId | null,
): boolean {
  if (thread.environmentId !== masterEnvironmentId) return false;
  if (thread.deletedAt !== null) return false;
  if (!isBotWorkspaceProject(thread.projectId, botProjectId)) return false;
  if (
    thread.lineage.relationshipToParent === "subagent" ||
    thread.lineage.sideChat === true ||
    thread.lineage.workflowStep === true
  ) {
    return false;
  }
  return true;
}

function toBotTopicItem(
  thread: EnvironmentThreadShell,
  attentionThreadIds: ReadonlySet<ThreadId>,
): BotTopicItem {
  const isWorking =
    threadRuntimeIsActive(thread.runtime) ||
    thread.remoteWorking === true ||
    (thread.pendingBackgroundTasks?.length ?? 0) > 0 ||
    thread.blockedOnThreadWait === true;
  return {
    threadId: thread.id,
    title: thread.title,
    createdAt: thread.createdAt,
    updatedAt: thread.updatedAt,
    archivedAt: thread.archivedAt,
    needsAttention: thread.archivedAt === null && attentionThreadIds.has(thread.id),
    isWorking: thread.archivedAt === null && isWorking,
    canArchive: thread.archivedAt === null && threadRuntimeCanArchive(thread.runtime),
    isEmpty:
      thread.visibleItemCount === 0 &&
      thread.latestRun === null &&
      thread.latestUserMessageAt === null,
  };
}

export function selectBotTopicLists(input: {
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly botProjectId: ProjectId | null;
  readonly liveThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly archivedThreads: ReadonlyArray<EnvironmentThreadShell>;
  readonly attentionThreadIds: ReadonlySet<ThreadId>;
}): {
  readonly activeTopics: ReadonlyArray<BotTopicItem>;
  readonly archivedTopics: ReadonlyArray<BotTopicItem>;
} {
  if (input.masterEnvironmentId === null) {
    return { activeTopics: [], archivedTopics: [] };
  }

  const activeById = new Map<ThreadId, BotTopicItem>();
  for (const thread of input.liveThreads) {
    if (thread.archivedAt !== null) continue;
    if (!isTopLevelBotTopicShell(thread, input.masterEnvironmentId, input.botProjectId)) continue;
    activeById.set(thread.id, toBotTopicItem(thread, input.attentionThreadIds));
  }

  const activeTopics = [...activeById.values()].toSorted(
    (left, right) =>
      right.updatedAt.localeCompare(left.updatedAt) || right.threadId.localeCompare(left.threadId),
  );

  const archivedById = new Map<ThreadId, BotTopicItem>();
  for (const thread of input.archivedThreads) {
    if (activeById.has(thread.id)) continue;
    if (!isTopLevelBotTopicShell(thread, input.masterEnvironmentId, input.botProjectId)) continue;
    archivedById.set(thread.id, toBotTopicItem(thread, input.attentionThreadIds));
  }

  const archivedTopics = [...archivedById.values()].toSorted((left, right) => {
    const leftKey = left.archivedAt ?? left.updatedAt;
    const rightKey = right.archivedAt ?? right.updatedAt;
    return rightKey.localeCompare(leftKey) || right.threadId.localeCompare(left.threadId);
  });

  return { activeTopics, archivedTopics };
}

export function resolveActiveBotTopicId(input: {
  readonly draftMode: boolean;
  readonly selectedTopicId: ThreadId | null;
  readonly pendingTopicId?: ThreadId | null;
  readonly botActiveThreadId: ThreadId | null;
  readonly activeTopics: ReadonlyArray<Pick<BotTopicItem, "threadId">>;
}): ThreadId | null {
  if (input.draftMode) return null;
  if (input.pendingTopicId != null && input.selectedTopicId === input.pendingTopicId) {
    return input.pendingTopicId;
  }
  if (
    input.selectedTopicId !== null &&
    input.activeTopics.some((topic) => topic.threadId === input.selectedTopicId)
  ) {
    return input.selectedTopicId;
  }
  if (
    input.botActiveThreadId !== null &&
    input.activeTopics.some((topic) => topic.threadId === input.botActiveThreadId)
  ) {
    return input.botActiveThreadId;
  }
  return input.activeTopics[0]?.threadId ?? null;
}

export function pickNextBotTopicAfterRemoval(
  activeTopics: ReadonlyArray<Pick<BotTopicItem, "threadId">>,
  removedThreadId: ThreadId,
): ThreadId | null {
  const index = activeTopics.findIndex((topic) => topic.threadId === removedThreadId);
  if (index === -1) {
    return activeTopics[0]?.threadId ?? null;
  }
  return activeTopics[index + 1]?.threadId ?? activeTopics[index - 1]?.threadId ?? null;
}

export function countHiddenAttentionTopics(
  activeTopics: ReadonlyArray<Pick<BotTopicItem, "threadId" | "needsAttention">>,
  activeThreadId: ThreadId | null,
): number {
  let count = 0;
  for (const topic of activeTopics) {
    if (topic.needsAttention && topic.threadId !== activeThreadId) {
      count += 1;
    }
  }
  return count;
}

export function normalizeBotTopicRename(
  rawTitle: string,
  currentTitle: string,
): BotTopicRenameResolution {
  const trimmed = rawTitle.trim();
  if (trimmed.length === 0) return { kind: "empty" };
  if (trimmed === currentTitle.trim()) return { kind: "unchanged" };
  return { kind: "rename", title: trimmed };
}
