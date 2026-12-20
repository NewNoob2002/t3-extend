// fork: calm collapsible suggestions bar for auto-extracted follow-up tasks from everyday chats.
import type { BoardProjectInfo } from "@t3tools/client-runtime/fork/board/boardProjection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  ArrowUpRightIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  InboxIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { toastManager } from "../../components/ui/toast";
import { useT } from "../../hooks/useT";
import { useAtomCommand } from "../../state/use-atom-command";
import { forkBoardCommands, type ScopedBoardSuggestion } from "./boardStore";

interface ForkBoardSuggestionsBarProps {
  readonly suggestions: ReadonlyArray<ScopedBoardSuggestion>;
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly projects: ReadonlyArray<BoardProjectInfo>;
  readonly canOperate: boolean;
  readonly onJumpToThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  readonly onAccepted: (taskId: string) => void;
}

function toastFailure(
  result: { readonly _tag: "Success" } | { readonly _tag: "Failure"; readonly cause: unknown },
) {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result as never)) return;
  const failure = squashAtomCommandFailure(result as never);
  toastManager.add({
    type: "error",
    title: failure instanceof Error ? failure.message : String(failure),
  });
}

export function ForkBoardSuggestionsBar({
  suggestions,
  masterEnvironmentId,
  projects,
  canOperate,
  onJumpToThread,
  onAccepted,
}: ForkBoardSuggestionsBarProps) {
  const t = useT();
  const [expanded, setExpanded] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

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

  if (suggestions.length === 0) return null;

  const resolveUnifiedProject = (entry: ScopedBoardSuggestion) => {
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
  };

  const handleAccept = async (entry: ScopedBoardSuggestion) => {
    if (!canOperate || masterEnvironmentId === null || busyId !== null) return;
    setBusyId(entry.suggestion.id);

    if (entry.hostEnvironmentId === masterEnvironmentId) {
      const result = await acceptSuggestion({
        environmentId: masterEnvironmentId,
        input: { suggestionId: entry.suggestion.id },
      });
      setBusyId(null);
      if (result._tag === "Success") {
        toastManager.add({ type: "success", title: t("Added to Todo") });
        onAccepted(result.value.id);
      } else {
        toastFailure(result);
      }
      return;
    }

    const unifiedProject = resolveUnifiedProject(entry);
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
      setBusyId(null);
      toastFailure(created);
      return;
    }
    await dismissSuggestion({
      environmentId: entry.hostEnvironmentId,
      input: { suggestionId: entry.suggestion.id },
    });
    setBusyId(null);
    toastManager.add({ type: "success", title: t("Added to Todo") });
    onAccepted(created.value.id);
  };

  const handleDismiss = async (entry: ScopedBoardSuggestion) => {
    if (!canOperate || busyId !== null) return;
    setBusyId(entry.suggestion.id);
    const result = await dismissSuggestion({
      environmentId: entry.hostEnvironmentId,
      input: { suggestionId: entry.suggestion.id },
    });
    setBusyId(null);
    if (result._tag !== "Success") toastFailure(result);
  };

  const handleDismissAll = async () => {
    if (!canOperate || busyId !== null) return;
    setBusyId("__all__");
    const hosts = [...new Set(suggestions.map((entry) => entry.hostEnvironmentId))];
    for (const hostId of hosts) {
      const result = await dismissAllSuggestions({ environmentId: hostId, input: {} });
      if (result._tag !== "Success") toastFailure(result);
    }
    setBusyId(null);
    setExpanded(false);
  };

  return (
    <div
      data-fork-board-suggestions=""
      className="border-b border-border/60 bg-accent/25 px-4 py-2 text-xs"
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 items-center gap-2 text-left text-foreground hover:opacity-85"
        >
          <InboxIcon className="size-3.5 shrink-0 text-warning" />
          <span className="truncate font-medium">
            {t("{count} suggested tasks from your chats", { count: suggestions.length })}
          </span>
          {expanded ? (
            <ChevronUpIcon className="size-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronDownIcon className="size-3.5 shrink-0 text-muted-foreground" />
          )}
        </button>

        <div className="flex shrink-0 items-center gap-1">
          <Button size="xs" variant="ghost" onClick={() => setExpanded((prev) => !prev)}>
            {expanded ? t("Hide", undefined, "board") : t("Review")}
          </Button>
          {canOperate ? (
            <Button
              size="xs"
              variant="ghost"
              disabled={busyId !== null}
              onClick={() => void handleDismissAll()}
            >
              {t("Dismiss all")}
            </Button>
          ) : null}
        </div>
      </div>

      {expanded ? (
        <div className="mt-2.5 flex max-h-64 flex-col gap-2 overflow-y-auto pr-0.5">
          {suggestions.map((entry) => {
            const item = entry.suggestion;
            const busy = busyId === item.id || busyId === "__all__";
            return (
              <div
                key={`${entry.hostEnvironmentId}:${item.id}`}
                className="flex items-start justify-between gap-3 rounded-lg border border-border/70 bg-card/85 px-3 py-2"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-1.5 text-2xs text-muted-foreground">
                    {item.projectLabel ? <span>{item.projectLabel}</span> : null}
                    {item.projectLabel && item.sourceThreadTitle ? (
                      <span aria-hidden>·</span>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => onJumpToThread(item.sourceEnvironmentId, item.sourceThreadId)}
                      className="inline-flex min-w-0 items-center gap-0.5 text-muted-foreground hover:text-foreground"
                    >
                      <span className="truncate">
                        {item.sourceThreadTitle || t("From source chat")}
                      </span>
                      <ArrowUpRightIcon className="size-3 shrink-0" />
                    </button>
                  </div>
                  <p className="font-medium text-foreground">{item.title}</p>
                  {item.description ? (
                    <p className="line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                      {item.description}
                    </p>
                  ) : null}
                </div>

                {canOperate ? (
                  <div className="flex shrink-0 items-center gap-1 pt-0.5">
                    <Button size="xs" disabled={busy} onClick={() => void handleAccept(entry)}>
                      <CheckIcon className="size-3" />
                      {t("Add to Todo")}
                    </Button>
                    <Button
                      size="icon-xs"
                      variant="ghost"
                      aria-label={t("Dismiss")}
                      disabled={busy}
                      onClick={() => void handleDismiss(entry)}
                    >
                      <XIcon className="size-3.5 text-muted-foreground" />
                    </Button>
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
