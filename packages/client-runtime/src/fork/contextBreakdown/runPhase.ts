// fork: live chat status, shared by the web and native headers.
import {
  isCompactionCommandMessage,
  isOrchestrationV2WorkActive,
  latestProviderTurnForAttempt,
  type OrchestrationV2ThreadProjection,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  backgroundWorkHoldsCompletion,
  backgroundWorkNeedsUserAction,
} from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as DateTime from "effect/DateTime";
import { Atom } from "effect/reactivity";
import { deadlineStore, toServerClock } from "../../clock.ts";
import type { Translator } from "../../i18n/store.ts";
import { parseThreadKey, threadKey } from "../../state/entities.ts";
import { resolveThreadConnectionStatus, type EnvironmentThreadShell } from "../../state/models.ts";
import type { createEnvironmentThreadDetailAtoms } from "../../state/threadDetail.ts";
import type { createEnvironmentThreadShellAtoms } from "../../state/threadShell.ts";
import { deriveRunlessWorkStartedAt } from "../../state/threadExecution.ts";
import { resolveActiveThreadRun, runStopRequested } from "../../state/threadWorkflows.ts";

const SILENCE_MS = 2 * 60_000;
type RunPhase = "waiting" | "output" | "tool" | "background" | "user";
type RunProgress = { readonly phase: RunPhase; readonly lastProgressMs?: number };
type DisplayPhase = RunPhase | "quiet-waiting" | "quiet-output";

export function runPhaseLabel(phase: DisplayPhase, t: Translator) {
  switch (phase) {
    case "waiting":
      return t("Waiting for model");
    case "output":
      return t("Model responding");
    case "tool":
      return t("Running tools");
    case "background":
      return t("Background work");
    case "user":
      return t("Waiting for you");
    case "quiet-waiting":
      return t("No model response for 2+ min");
    case "quiet-output":
      return t("Output paused for 2+ min");
  }
}

function deriveRunProgress(
  projection: OrchestrationV2ThreadProjection,
  shell: EnvironmentThreadShell | null,
): RunProgress | null {
  if (shell && resolveThreadConnectionStatus(shell) !== null) return null;
  const run = resolveActiveThreadRun(projection);
  if (runStopRequested(projection, run?.id)) return null;
  if (
    shell?.hasPendingApprovals ||
    shell?.hasPendingUserInput ||
    shell?.pendingSubagentRequest ||
    projection.runtimeRequests.some(
      (request) =>
        request.status === "pending" &&
        request.kind !== "auth_refresh" &&
        request.kind !== "dynamic_tool_call",
    )
  ) {
    return { phase: "user" };
  }

  const tasks =
    projection.providerThreads.find(
      (thread) => thread.id === (run?.providerThreadId ?? projection.thread.activeProviderThreadId),
    )?.pendingBackgroundTasks ?? [];
  if (backgroundWorkNeedsUserAction(tasks)) return { phase: "user" };
  let background =
    (shell?.runningSubagentCount ?? 0) > 0 ||
    backgroundWorkHoldsCompletion(shell?.pendingBackgroundTasks ?? []) ||
    backgroundWorkHoldsCompletion(tasks);
  const nativeStart = run === null ? deriveRunlessWorkStartedAt(projection) : null;
  if (!nativeStart && run?.status !== "running") return background ? { phase: "background" } : null;
  const prompt = run && projection.messages.findLast((message) => message.id === run.userMessageId);
  if (prompt && isCompactionCommandMessage(prompt)) return null;

  const turn = run
    ? latestProviderTurnForAttempt(projection.providerTurns, run.activeAttemptId)
    : undefined;
  const startedAt = turn?.startedAt ?? run?.startedAt ?? run?.requestedAt;
  let lastProgressMs = startedAt ? DateTime.toEpochMillis(startedAt) : 0;
  let streaming = false;
  let tool = false;
  for (const item of projection.turnItems) {
    if (item.runId !== (run?.id ?? null)) continue;
    const active = isOrchestrationV2WorkActive(item.status);
    if (item.type === "subagent" && active) background = true;
    if (turn && item.providerTurnId !== null && item.providerTurnId !== turn.id) continue;
    lastProgressMs = Math.max(lastProgressMs, DateTime.toEpochMillis(item.updatedAt));
    if (!active) continue;
    switch (item.type) {
      case "approval_request":
      case "user_input_request":
      case "secret_request":
      case "link_request":
      case "handoff_request":
      case "feedback_request":
        return { phase: "user" };
      case "compaction":
      case "handoff":
        return null;
      case "command_execution":
      case "dynamic_tool":
      case "file_search":
      case "web_search":
      case "file_change":
        tool = true;
        break;
      case "assistant_message":
      case "reasoning":
      case "proposed_plan":
        if (item.streaming) streaming = true;
        break;
    }
  }
  if (shell?.blockedOnThreadWait) return { phase: "background" };
  if (tool) return { phase: "tool" };
  if (background || nativeStart) return { phase: streaming ? "output" : "background" };
  // A completed provider turn can still be checkpointing, and startup may be loading plugins.
  const phase = streaming ? "output" : "waiting";
  if (!turn || turn.status === "pending") return { phase };
  if (turn.status !== "running") return null;
  for (const request of projection.runtimeRequests) {
    if (request.status === "pending") return null;
    if (request.providerTurnId === turn.id && request.resolvedAt) {
      lastProgressMs = Math.max(lastProgressMs, DateTime.toEpochMillis(request.resolvedAt));
    }
  }
  return { phase, lastProgressMs };
}

export function createRunPhaseAtom(
  details: ReturnType<typeof createEnvironmentThreadDetailAtoms>,
  shells: ReturnType<typeof createEnvironmentThreadShellAtoms>,
) {
  const empty = Atom.make<DisplayPhase | null>(null);
  const family = Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    const thread = details.threadAtom(ref);
    return Atom.make((get): DisplayPhase | null => {
      if (get(details.statusAtom(ref)) !== "live" || get(details.errorAtom(ref))) return null;
      // Structural changes wake the label. Sample streamed timestamps only at the deadline,
      // then listen for the first new token while a silence notice is showing.
      if (!get(details.quietThreadAtom(ref))) return null;
      const projection = get.once(thread)?.projection;
      if (!projection) return null;
      const progress = deriveRunProgress(projection, get(shells.quietThreadShellAtom(ref)));
      if (progress?.lastProgressMs === undefined) return progress?.phase ?? null;
      const deadline = deadlineStore(
        progress.lastProgressMs + SILENCE_MS - toServerClock(ref.environmentId, 0),
      );
      get.addFinalizer(deadline.subscribe(() => get.refreshSelf()));
      if (!deadline.getSnapshot()) return progress.phase;
      get(thread);
      return progress.phase === "output" ? "quiet-output" : "quiet-waiting";
    }).pipe(Atom.setIdleTTL(0), Atom.withLabel(`fork-run-phase:${key}`));
  });
  return (ref: ScopedThreadRef | null) => (ref === null ? empty : family(threadKey(ref)));
}
