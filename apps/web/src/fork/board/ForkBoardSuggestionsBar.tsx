// fork: calm collapsible suggestions bar for auto-extracted follow-up tasks from everyday chats.
import type { BoardProjectInfo } from "@t3tools/client-runtime/fork/board/boardProjection";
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
import { useT } from "../../hooks/useT";
import type { ScopedBoardSuggestion } from "./boardStore";
import { useForkBoardSuggestionActions } from "./useForkBoardSuggestionActions";

interface ForkBoardSuggestionsBarProps {
  readonly suggestions: ReadonlyArray<ScopedBoardSuggestion>;
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly projects: ReadonlyArray<BoardProjectInfo>;
  readonly canOperate: boolean;
  readonly onJumpToThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  readonly onAccepted: (taskId: string) => void;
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
  const { busyKey, acceptOne, dismissOne, dismissAllHosts } = useForkBoardSuggestionActions({
    masterEnvironmentId,
    projects,
    canOperate,
  });

  if (suggestions.length === 0) return null;

  const handleAccept = async (entry: ScopedBoardSuggestion) => {
    const taskId = await acceptOne(entry);
    if (taskId !== null) onAccepted(taskId);
  };

  const handleDismissAll = async () => {
    await dismissAllHosts(suggestions);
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
              disabled={busyKey !== null}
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
            const busy = busyKey === item.id || busyKey === "__all__";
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
                      onClick={() => void dismissOne(entry)}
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
