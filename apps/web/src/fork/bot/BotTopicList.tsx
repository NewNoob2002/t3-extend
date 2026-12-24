// fork: reusable Master Bot topic history list for both the floating slide-over drawer and full-screen sidebar.
import type { ThreadId } from "@t3tools/contracts";
import {
  ArchiveIcon,
  ArchiveRestoreIcon,
  ChevronRightIcon,
  MessageSquarePlusIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useRef, useState } from "react";

import { RelativeTime } from "../../components/RelativeTime";
import { ThreadSearchMatchExcerpt } from "../../components/ThreadSearchMatch";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../components/ui/input-group";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { useT } from "../../hooks/useT";
import { cn } from "../../lib/utils";
import {
  focusBotSearchSnippet,
  type BotTopicItem,
  type BotTopicSearchMatch,
  type BotTopicSearchRow,
} from "./botTopics.logic";

export function BotTopicList({
  variant,
  activeTopics,
  totalActiveCount,
  archivedTopics,
  isLoadingArchived,
  searchQuery,
  isSearchPending,
  activeThreadId,
  isDraftView,
  canOperate,
  busyThreadId,
  onSearchQueryChange,
  onSelectTopic,
  onStartNewDraft,
  onRenameTopic,
  onArchiveTopic,
  onRestoreTopic,
  onDeleteTopic,
  onClose,
}: {
  readonly variant: "drawer" | "sidebar";
  readonly activeTopics: ReadonlyArray<BotTopicSearchRow>;
  readonly totalActiveCount: number;
  readonly archivedTopics: ReadonlyArray<BotTopicItem>;
  readonly isLoadingArchived: boolean;
  readonly searchQuery: string;
  readonly isSearchPending: boolean;
  readonly activeThreadId: ThreadId | null;
  readonly isDraftView: boolean;
  readonly canOperate: boolean;
  readonly busyThreadId: ThreadId | null;
  readonly onSearchQueryChange: (value: string) => void;
  readonly onSelectTopic: (threadId: ThreadId, contentMatch?: BotTopicSearchMatch | null) => void;
  readonly onStartNewDraft: () => void;
  readonly onRenameTopic: (
    threadId: ThreadId,
    rawTitle: string,
    currentTitle: string,
  ) => Promise<boolean>;
  readonly onArchiveTopic: (topic: BotTopicItem) => Promise<void>;
  readonly onRestoreTopic: (topic: BotTopicItem) => Promise<boolean | void>;
  readonly onDeleteTopic: (topic: BotTopicItem) => Promise<void>;
  readonly onClose?: () => void;
}) {
  const t = useT();
  const [archivedExpanded, setArchivedExpanded] = useState(false);
  const [editing, setEditing] = useState<{
    readonly threadId: ThreadId;
    readonly originalTitle: string;
    readonly value: string;
  } | null>(null);
  const renameCancelledRef = useRef(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const isSearching = searchQuery.trim().length > 0;
  const effectiveArchivedExpanded = isSearching ? archivedTopics.length > 0 : archivedExpanded;

  const startEditing = (topic: BotTopicItem) => {
    if (!canOperate || busyThreadId !== null) return;
    renameCancelledRef.current = false;
    setEditing({
      threadId: topic.threadId,
      originalTitle: topic.title,
      value: topic.title,
    });
  };

  const commitEditing = () => {
    if (editing === null || renameCancelledRef.current) {
      renameCancelledRef.current = false;
      setEditing(null);
      return;
    }
    const target = editing;
    setEditing(null);
    void onRenameTopic(target.threadId, target.value, target.originalTitle);
  };

  const showArchivedSection = isSearching
    ? archivedTopics.length > 0
    : archivedTopics.length > 0 || isLoadingArchived;
  const headerCount = isSearching ? activeTopics.length + archivedTopics.length : totalActiveCount;

  return (
    <aside
      aria-label={t("Bot topics")}
      data-fork-bot-topic-list={variant}
      className={cn(
        "flex h-full min-h-0 flex-col bg-background",
        variant === "drawer"
          ? "w-[min(100%,18.5rem)] border-r border-border/70 shadow-xl/25"
          : "w-60 shrink-0 border-r border-border/60 bg-background/60",
      )}
    >
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/50 px-3">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-xs font-medium text-muted-foreground">{t("Topics")}</span>
          {headerCount > 0 ? (
            <span className="text-2xs tabular-nums text-muted-foreground/70">{headerCount}</span>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          {canOperate ? (
            <SharedTooltipTrigger
              render={
                <Button
                  aria-label={t("New topic")}
                  size="icon-xs"
                  variant="ghost"
                  onClick={onStartNewDraft}
                />
              }
              label={t("New topic")}
            >
              <PlusIcon className="size-3.5" />
            </SharedTooltipTrigger>
          ) : null}
          {onClose ? (
            <SharedTooltipTrigger
              render={
                <Button aria-label={t("Close")} size="icon-xs" variant="ghost" onClick={onClose} />
              }
              label={t("Close")}
            >
              <XIcon className="size-3.5" />
            </SharedTooltipTrigger>
          ) : null}
        </div>
      </div>

      <div className="shrink-0 border-b border-border/40 px-2 py-1.5">
        <InputGroup
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.defaultPrevented) return;
            if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
            const composing = event.nativeEvent.isComposing || event.keyCode === 229;
            if (composing) {
              event.stopPropagation();
              return;
            }
            if (searchQuery.length === 0) return;
            event.preventDefault();
            event.stopPropagation();
            onSearchQueryChange("");
          }}
        >
          <InputGroupAddon>
            <SearchIcon aria-hidden className="size-3.5 text-muted-foreground" />
          </InputGroupAddon>
          <InputGroupInput
            ref={searchInputRef}
            size="sm"
            type="text"
            role="searchbox"
            enterKeyHint="search"
            spellCheck={false}
            autoComplete="off"
            aria-label={t("Search topics…")}
            placeholder={t("Search topics…")}
            value={searchQuery}
            onChange={(event) => onSearchQueryChange(event.currentTarget.value)}
          />
          {searchQuery.length > 0 ? (
            <InputGroupAddon align="inline-end">
              <Button
                type="button"
                size="icon-micro"
                variant="ghost-muted"
                aria-label={t("Clear search")}
                onClick={() => {
                  onSearchQueryChange("");
                  searchInputRef.current?.focus();
                }}
              >
                <XIcon className="size-3" />
              </Button>
            </InputGroupAddon>
          ) : null}
        </InputGroup>
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-1.5 py-1.5">
        {!isSearching && isDraftView && canOperate ? (
          <div className="mb-1 flex items-center gap-1.5 rounded-md bg-accent/70 px-2 py-1.5 text-foreground">
            <MessageSquarePlusIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-xs font-medium">{t("New topic")}</span>
            <span className="shrink-0 text-2xs text-muted-foreground">{t("Draft")}</span>
          </div>
        ) : null}

        {activeTopics.length === 0 ? (
          isSearching ? (
            archivedTopics.length === 0 ? (
              <p className="px-2 py-4 text-center text-2xs text-muted-foreground">
                {isSearchPending ? t("Searching…") : t("No matching topics")}
              </p>
            ) : null
          ) : (
            <p className="px-2 py-4 text-center text-2xs text-muted-foreground">
              {t("No topics yet")}
            </p>
          )
        ) : (
          <div className="flex flex-col gap-0.5">
            {activeTopics.map(({ topic, contentMatch }) => {
              const selected = !isDraftView && activeThreadId === topic.threadId;
              const isEditing = editing?.threadId === topic.threadId;
              const isBusy = busyThreadId === topic.threadId;
              const displayTitle = topic.title.trim() || t("Untitled topic");

              if (isEditing && editing !== null) {
                return (
                  <div key={topic.threadId} className="px-1 py-0.5">
                    <Input
                      size="compact"
                      autoFocus
                      aria-label={t("Rename topic")}
                      value={editing.value}
                      onChange={(event) => setEditing({ ...editing, value: event.target.value })}
                      onKeyDown={(event) => {
                        if (event.key === "Escape") {
                          event.preventDefault();
                          event.stopPropagation();
                          renameCancelledRef.current = true;
                          setEditing(null);
                          return;
                        }
                        if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                          event.preventDefault();
                          commitEditing();
                        }
                      }}
                      onBlur={commitEditing}
                    />
                  </div>
                );
              }

              return (
                <div
                  key={topic.threadId}
                  data-fork-bot-topic-row={topic.threadId}
                  className={cn(
                    "group relative flex flex-col gap-0.5 rounded-md px-2 py-1.5 transition-colors",
                    selected
                      ? "bg-accent/75 text-foreground"
                      : "text-foreground/85 hover:bg-accent/45 hover:text-foreground",
                  )}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectTopic(topic.threadId, contentMatch)}
                      onDoubleClick={() => startEditing(topic)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left outline-none focus-visible:underline"
                    >
                      {topic.needsAttention ? (
                        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
                      ) : topic.isWorking ? (
                        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-info" />
                      ) : null}
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate text-xs",
                          selected ? "font-medium" : "font-normal",
                        )}
                      >
                        {displayTitle}
                      </span>
                    </button>

                    <span
                      className={cn(
                        "shrink-0 text-2xs tabular-nums text-muted-foreground/75",
                        canOperate && "group-hover:hidden group-focus-within:hidden",
                      )}
                    >
                      <RelativeTime timestamp={topic.updatedAt} />
                    </span>

                    {canOperate ? (
                      <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex">
                        <SharedTooltipTrigger
                          render={
                            <Button
                              aria-label={t("Rename topic")}
                              size="icon-micro"
                              variant="ghost-muted"
                              disabled={isBusy}
                              onClick={() => startEditing(topic)}
                            />
                          }
                          label={t("Rename topic")}
                        >
                          <PencilIcon />
                        </SharedTooltipTrigger>

                        <SharedTooltipTrigger
                          render={
                            <Button
                              aria-label={t("Archive topic")}
                              size="icon-micro"
                              variant="ghost-muted"
                              disabled={isBusy || !topic.canArchive}
                              onClick={() => void onArchiveTopic(topic)}
                            />
                          }
                          label={
                            topic.canArchive
                              ? t("Archive topic")
                              : t("Stop the running reply before archiving")
                          }
                        >
                          <ArchiveIcon />
                        </SharedTooltipTrigger>

                        <SharedTooltipTrigger
                          render={
                            <Button
                              aria-label={t("Delete topic")}
                              size="icon-micro"
                              variant="ghost-destructive"
                              disabled={isBusy}
                              onClick={() => void onDeleteTopic(topic)}
                            />
                          }
                          label={t("Delete topic")}
                        >
                          <Trash2Icon />
                        </SharedTooltipTrigger>
                      </div>
                    ) : null}
                  </div>

                  {contentMatch !== null ? (
                    <button
                      type="button"
                      tabIndex={-1}
                      onClick={() => onSelectTopic(topic.threadId, contentMatch)}
                      className="min-w-0 cursor-pointer text-left outline-none"
                    >
                      <ThreadSearchMatchExcerpt
                        match={{
                          ...contentMatch,
                          snippet: focusBotSearchSnippet(contentMatch.snippet, contentMatch.query),
                        }}
                        multiline
                        emphasizeMatch
                      />
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}

        {showArchivedSection ? (
          <div className="mt-2.5 border-t border-border/50 pt-2">
            <button
              type="button"
              aria-expanded={effectiveArchivedExpanded}
              onClick={() => setArchivedExpanded((open) => !open)}
              className="flex w-full cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-left text-2xs font-medium text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
            >
              <ChevronRightIcon
                className={cn(
                  "size-3 shrink-0 transition-transform",
                  effectiveArchivedExpanded && "rotate-90",
                )}
              />
              <ArchiveIcon className="size-3 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{t("Archived")}</span>
              {!isLoadingArchived || archivedTopics.length > 0 ? (
                <span className="tabular-nums text-muted-foreground/75">
                  {archivedTopics.length}
                </span>
              ) : null}
            </button>

            {effectiveArchivedExpanded ? (
              <div className="mt-1 flex flex-col gap-0.5">
                {isLoadingArchived && archivedTopics.length === 0 ? (
                  <p className="px-2 py-2 text-2xs text-muted-foreground">
                    {t("Loading archived topics…")}
                  </p>
                ) : (
                  archivedTopics.map((topic) => {
                    const isBusy = busyThreadId === topic.threadId;
                    const displayTitle = topic.title.trim() || t("Untitled topic");
                    return (
                      <div
                        key={topic.threadId}
                        data-fork-bot-archived-row={topic.threadId}
                        className="group flex items-center gap-1.5 rounded-md px-2 py-1.5 text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
                      >
                        <span className="min-w-0 flex-1 truncate text-xs">{displayTitle}</span>

                        <span
                          className={cn(
                            "shrink-0 text-2xs tabular-nums text-muted-foreground/70",
                            canOperate && "group-hover:hidden group-focus-within:hidden",
                          )}
                        >
                          <RelativeTime timestamp={topic.archivedAt ?? topic.updatedAt} />
                        </span>

                        {canOperate ? (
                          <div className="hidden shrink-0 items-center gap-0.5 group-hover:flex group-focus-within:flex">
                            <SharedTooltipTrigger
                              render={
                                <Button
                                  aria-label={t("Restore topic")}
                                  size="icon-micro"
                                  variant="ghost-muted"
                                  disabled={isBusy}
                                  onClick={() => void onRestoreTopic(topic)}
                                />
                              }
                              label={t("Restore topic")}
                            >
                              <ArchiveRestoreIcon />
                            </SharedTooltipTrigger>

                            <SharedTooltipTrigger
                              render={
                                <Button
                                  aria-label={t("Delete topic")}
                                  size="icon-micro"
                                  variant="ghost-destructive"
                                  disabled={isBusy}
                                  onClick={() => void onDeleteTopic(topic)}
                                />
                              }
                              label={t("Delete topic")}
                            >
                              <Trash2Icon />
                            </SharedTooltipTrigger>
                          </div>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </aside>
  );
}
