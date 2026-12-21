// fork: composer-attached todo detection card for the active thread, synced in real time with the Project Board.
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { FORK_BOT_PROJECT_ID_PREFIX } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, LayoutDashboardIcon, ListTodoIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { ComposerBanner } from "../../components/chat/ComposerBanner";
import type { ComposerBannerStackItem } from "../../components/chat/ComposerBannerStack";
import { Button } from "../../components/ui/button";
import { useT } from "../../hooks/useT";
import { useThreadPendingSuggestions } from "./boardStore";
import { useForkBoardSuggestionActions } from "./useForkBoardSuggestionActions";

export function useForkBoardThreadSuggestionBannerItem(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id" | "projectId"> | null,
): ComposerBannerStackItem | null {
  const t = useT();
  const navigate = useNavigate();
  const eligible = thread !== null && !thread.projectId.startsWith(FORK_BOT_PROJECT_ID_PREFIX);
  const suggestions = useThreadPendingSuggestions(
    eligible ? thread.environmentId : null,
    eligible ? thread.id : null,
  );
  const { canOperate, busyKey, acceptOne, acceptMany, dismissOne, dismissMany } =
    useForkBoardSuggestionActions();

  const threadKey = eligible ? `${thread.environmentId}:${thread.id}` : null;
  const [expandedThreadKey, setExpandedThreadKey] = useState<string | null>(null);
  const expanded = threadKey !== null && expandedThreadKey === threadKey && suggestions.length > 0;

  if (suggestions.length === 0) return null;

  const first = suggestions[0]!;
  const isSingle = suggestions.length === 1;
  const isAllBusy = busyKey === "__all__";
  const toggleExpanded = () =>
    setExpandedThreadKey((current) => (current === threadKey ? null : threadKey));

  return {
    id: "fork-board-thread-suggestions",
    variant: "warning",
    group: "attention",
    icon: <ListTodoIcon className="text-warning-foreground" />,
    title: isSingle
      ? t("Detected 1 todo")
      : t("Detected {count} todos", { count: suggestions.length }),
    ...(!expanded ? { description: first.suggestion.title } : {}),
    actions: (
      <>
        <Button size="xs" variant="ghost" onClick={toggleExpanded}>
          {expanded ? t("Hide", undefined, "board") : isSingle ? t("View details") : t("Review")}
        </Button>
        {canOperate ? (
          isSingle ? (
            !expanded ? (
              <Button
                size="xs"
                variant="secondary"
                disabled={busyKey !== null}
                onClick={() => void acceptOne(first)}
              >
                <CheckIcon className="size-3" />
                {t("Add to Todo")}
              </Button>
            ) : null
          ) : (
            <Button
              size="xs"
              variant="secondary"
              disabled={busyKey !== null}
              onClick={() => void acceptMany(suggestions)}
            >
              <CheckIcon className="size-3" />
              {t("Add all")}
            </Button>
          )
        ) : null}
      </>
    ),
    ...(canOperate
      ? {
          dismissLabel: isSingle ? t("Dismiss") : t("Dismiss all"),
          onDismiss: () => {
            void dismissMany(suggestions);
          },
        }
      : {}),
    ...(expanded
      ? {
          children: (
            <div data-fork-thread-suggestions-panel="" className="px-1.5 pt-1 pb-1">
              <ComposerBanner.Scroll className="max-h-52">
                <div className="flex flex-col gap-1.5">
                  {suggestions.map((entry) => {
                    const item = entry.suggestion;
                    const busy = isAllBusy || busyKey === item.id;
                    return (
                      <div
                        key={`${entry.hostEnvironmentId}:${item.id}`}
                        className="flex items-start justify-between gap-2.5 rounded-lg border border-border/60 bg-background/75 px-2.5 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-foreground">{item.title}</p>
                          {item.description ? (
                            <p className="mt-0.5 line-clamp-2 text-2xs leading-relaxed text-muted-foreground">
                              {item.description}
                            </p>
                          ) : null}
                        </div>
                        {canOperate ? (
                          <div className="flex shrink-0 items-center gap-1 pt-0.5">
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={busy}
                              onClick={() => void acceptOne(entry)}
                            >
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
              </ComposerBanner.Scroll>
              <div className="mt-1.5 flex items-center justify-between gap-2 px-1 text-2xs text-muted-foreground">
                <span>{t("Synced with Project Board")}</span>
                <Button size="xs" variant="ghost" onClick={() => void navigate({ to: "/board" })}>
                  <LayoutDashboardIcon className="size-3" />
                  {t("Open Project Board")}
                </Button>
              </div>
            </div>
          ),
        }
      : {}),
  };
}
