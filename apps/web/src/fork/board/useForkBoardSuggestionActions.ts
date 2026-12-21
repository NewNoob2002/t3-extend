// fork: shared accept/dismiss suggestion mutations synced across board, chat banner, and background toast notifications.
import type { BoardProjectInfo } from "@t3tools/client-runtime/fork/board/boardProjection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { useState } from "react";

import { toastManager } from "../../components/ui/toast";
import { useT } from "../../hooks/useT";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  forkBoardCommands,
  useBoardProjectLookup,
  useCanOperateBoard,
  useMasterBoardEnvironmentId,
  type ScopedBoardSuggestion,
} from "./boardStore";

function toastFailure(
  result: { readonly _tag: "Success" } | { readonly _tag: "Failure"; readonly cause: unknown },
): void {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result as never)) return;
  const failure = squashAtomCommandFailure(result as never);
  toastManager.add({
    type: "error",
    title: failure instanceof Error ? failure.message : String(failure),
  });
}

function resolveUnifiedProject(
  entry: ScopedBoardSuggestion,
  projects: ReadonlyArray<BoardProjectInfo>,
) {
  const rawKey = entry.suggestion.projectKey;
  if (rawKey) {
    const matched = projects.find(
      (project) =>
        project.projectKey === rawKey ||
        project.projectIds?.has(rawKey) ||
        project.memberKeys.has(`${entry.suggestion.sourceEnvironmentId}:${rawKey}`),
    );
    if (matched) {
      return { projectKey: matched.projectKey, projectLabel: matched.label };
    }
  }
  return {
    projectKey: entry.suggestion.projectKey,
    projectLabel: entry.suggestion.projectLabel,
  };
}

export function useForkBoardSuggestionActions(options?: {
  readonly masterEnvironmentId?: EnvironmentId | null;
  readonly projects?: ReadonlyArray<BoardProjectInfo>;
  readonly canOperate?: boolean;
}) {
  const t = useT();
  const fallbackMasterEnvironmentId = useMasterBoardEnvironmentId();
  const fallbackProjects = useBoardProjectLookup();
  const fallbackCanOperate = useCanOperateBoard();

  const masterEnvironmentId =
    options?.masterEnvironmentId !== undefined
      ? options.masterEnvironmentId
      : fallbackMasterEnvironmentId;
  const projects = options?.projects ?? fallbackProjects;
  const canOperate = options?.canOperate ?? fallbackCanOperate;

  const [busyKey, setBusyKey] = useState<string | null>(null);

  const acceptSuggestion = useAtomCommand(forkBoardCommands.acceptSuggestion, {
    reportFailure: false,
  });
  const createTask = useAtomCommand(forkBoardCommands.createTask, { reportFailure: false });
  const dismissSuggestion = useAtomCommand(forkBoardCommands.dismissSuggestion, {
    reportFailure: false,
  });
  const dismissAllSuggestions = useAtomCommand(forkBoardCommands.dismissAllSuggestions, {
    reportFailure: false,
  });

  const acceptEntryInternal = async (entry: ScopedBoardSuggestion): Promise<string | null> => {
    if (masterEnvironmentId === null) return null;

    if (entry.hostEnvironmentId === masterEnvironmentId) {
      const result = await acceptSuggestion({
        environmentId: masterEnvironmentId,
        input: { suggestionId: entry.suggestion.id },
      });
      if (result._tag === "Success") {
        return result.value.id;
      }
      toastFailure(result);
      return null;
    }

    const unifiedProject = resolveUnifiedProject(entry, projects);
    const created = await createTask({
      environmentId: masterEnvironmentId,
      input: {
        title: entry.suggestion.title,
        description: entry.suggestion.description,
        stage: "todo",
        projectKey: unifiedProject.projectKey,
        projectLabel: unifiedProject.projectLabel,
        preferredEnvironmentId: entry.suggestion.sourceEnvironmentId,
        priority: entry.suggestion.priority,
        rawInput: entry.suggestion.rawInput,
        confirmedScope: entry.suggestion.confirmedScope,
        constraints: entry.suggestion.constraints,
        acceptance: [...entry.suggestion.acceptance],
        sourceEnvironmentId: entry.suggestion.sourceEnvironmentId,
        sourceThreadId: entry.suggestion.sourceThreadId,
      },
    });
    if (created._tag !== "Success") {
      toastFailure(created);
      return null;
    }
    await dismissSuggestion({
      environmentId: entry.hostEnvironmentId,
      input: { suggestionId: entry.suggestion.id },
    });
    return created.value.id;
  };

  const acceptOne = async (entry: ScopedBoardSuggestion): Promise<string | null> => {
    if (!canOperate || masterEnvironmentId === null || busyKey !== null) return null;
    setBusyKey(entry.suggestion.id);
    const taskId = await acceptEntryInternal(entry);
    setBusyKey(null);
    if (taskId !== null) {
      toastManager.add({ type: "success", title: t("Added to Todo") });
    }
    return taskId;
  };

  const acceptMany = async (entries: ReadonlyArray<ScopedBoardSuggestion>): Promise<number> => {
    if (!canOperate || masterEnvironmentId === null || busyKey !== null || entries.length === 0) {
      return 0;
    }
    setBusyKey("__all__");
    let acceptedCount = 0;
    for (const entry of entries) {
      const taskId = await acceptEntryInternal(entry);
      if (taskId !== null) acceptedCount += 1;
    }
    setBusyKey(null);
    if (acceptedCount === 1) {
      toastManager.add({ type: "success", title: t("Added to Todo") });
    } else if (acceptedCount > 1) {
      toastManager.add({
        type: "success",
        title: t("Added {count} tasks to Todo", { count: acceptedCount }),
      });
    }
    return acceptedCount;
  };

  const dismissOne = async (entry: ScopedBoardSuggestion): Promise<boolean> => {
    if (!canOperate || busyKey !== null) return false;
    setBusyKey(entry.suggestion.id);
    const result = await dismissSuggestion({
      environmentId: entry.hostEnvironmentId,
      input: { suggestionId: entry.suggestion.id },
    });
    setBusyKey(null);
    if (result._tag !== "Success") {
      toastFailure(result);
      return false;
    }
    return true;
  };

  const dismissMany = async (entries: ReadonlyArray<ScopedBoardSuggestion>): Promise<boolean> => {
    if (!canOperate || busyKey !== null || entries.length === 0) return false;
    setBusyKey("__all__");
    let allOk = true;
    for (const entry of entries) {
      const result = await dismissSuggestion({
        environmentId: entry.hostEnvironmentId,
        input: { suggestionId: entry.suggestion.id },
      });
      if (result._tag !== "Success") {
        allOk = false;
        toastFailure(result);
      }
    }
    setBusyKey(null);
    return allOk;
  };

  const dismissAllHosts = async (
    entries: ReadonlyArray<ScopedBoardSuggestion>,
  ): Promise<boolean> => {
    if (!canOperate || busyKey !== null || entries.length === 0) return false;
    setBusyKey("__all__");
    const hosts = [...new Set(entries.map((entry) => entry.hostEnvironmentId))];
    let allOk = true;
    for (const hostId of hosts) {
      const result = await dismissAllSuggestions({ environmentId: hostId, input: {} });
      if (result._tag !== "Success") {
        allOk = false;
        toastFailure(result);
      }
    }
    setBusyKey(null);
    return allOk;
  };

  return {
    canOperate,
    busyKey,
    acceptOne,
    acceptMany,
    dismissOne,
    dismissMany,
    dismissAllHosts,
  };
}
