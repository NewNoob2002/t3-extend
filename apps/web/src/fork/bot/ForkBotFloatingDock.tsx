// fork: floating bottom-right Bot chat dock with topic switcher, scheduled tasks, settings, and fullscreen expand.
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ThreadId } from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  BotIcon,
  CalendarClockIcon,
  Maximize2Icon,
  PlusIcon,
  Settings2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "../../components/ui/empty";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { toastManager } from "../../components/ui/toast";
import { useT } from "../../hooks/useT";
import { useQuietThreadShells } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { ForkBoardMiniChat } from "../board/ForkBoardMiniChat";
import {
  forkBoardCommands,
  refreshForkBotState,
  useBoardEnvironments,
  useBoardUiStore,
  useBotAttentionStatus,
  useBotScheduledTasks,
  useCanOperateBoard,
  useForkBotState,
  useMasterBoardEnvironmentId,
} from "../board/boardStore";
import { BotSettingsDialog } from "./BotSettingsDialog";
import { ForkBotSchedulesDialog } from "./ForkBotSchedulesDialog";

export function ForkBotFloatingDock({ hidden = false }: { readonly hidden?: boolean }) {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const botDockOpen = useBoardUiStore((state) => state.botDockOpen);
  const setBotDockOpen = useBoardUiStore((state) => state.setBotDockOpen);
  const selectedTopicId = useBoardUiStore((state) => state.botSelectedTopicId);
  const setSelectedTopicId = useBoardUiStore((state) => state.setBotSelectedTopicId);
  const setMasterEnvironmentId = useBoardUiStore((state) => state.setMasterEnvironmentId);

  const onBotFullPage = pathname === "/bot" || pathname === "/bot/";

  if (hidden || onBotFullPage) return null;

  if (!botDockOpen) {
    return (
      <ForkBotFloatingLauncher
        onOpen={(attentionThreadId) => {
          if (attentionThreadId !== null) {
            setSelectedTopicId(attentionThreadId);
          }
          setBotDockOpen(true);
        }}
      />
    );
  }

  return (
    <ForkBotFloatingDockContent
      selectedTopicId={selectedTopicId}
      onSelectTopicId={setSelectedTopicId}
      onSelectMasterHost={(environmentId) => {
        setMasterEnvironmentId(environmentId);
        setSelectedTopicId(null);
      }}
      onClose={() => setBotDockOpen(false)}
      onExpandFullScreen={() => {
        setBotDockOpen(false);
        void navigate({ to: "/bot" });
      }}
    />
  );
}

function ForkBotFloatingLauncher({
  onOpen,
}: {
  readonly onOpen: (attentionThreadId: ThreadId | null) => void;
}) {
  const t = useT();
  const botAttention = useBotAttentionStatus();
  const label = botAttention.hasAttention
    ? t("Bot has new updates")
    : botAttention.isWorking
      ? t("Bot is working")
      : t("Bot");

  return (
    <div className="fixed right-4 bottom-4 z-40 [-webkit-app-region:no-drag]">
      <SharedTooltipTrigger
        render={
          <button
            type="button"
            data-fork-bot-launcher=""
            aria-label={label}
            onClick={() => onOpen(botAttention.latestAttentionThreadId)}
            className="relative flex size-10 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-card/95 text-foreground shadow-lg/20 ring-1 ring-black/5 backdrop-blur-sm transition-[background-color,border-color,box-shadow,transform] hover:border-border hover:bg-accent focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring active:scale-95 dark:ring-white/10"
          />
        }
        label={label}
        side="left"
      >
        <BotIcon className="size-4.5" />
        {botAttention.hasAttention ? (
          <span
            aria-hidden
            className="absolute top-0 right-0 size-2.5 rounded-full bg-warning ring-2 ring-background"
          />
        ) : botAttention.isWorking ? (
          <span
            aria-hidden
            className="absolute top-0 right-0 size-2 rounded-full bg-info ring-2 ring-background"
          />
        ) : null}
      </SharedTooltipTrigger>
    </div>
  );
}

function ForkBotFloatingDockContent({
  selectedTopicId,
  onSelectTopicId,
  onSelectMasterHost,
  onClose,
  onExpandFullScreen,
}: {
  readonly selectedTopicId: ThreadId | null;
  readonly onSelectTopicId: (threadId: ThreadId | null) => void;
  readonly onSelectMasterHost: (
    environmentId: NonNullable<ReturnType<typeof useMasterBoardEnvironmentId>>,
  ) => void;
  readonly onClose: () => void;
  readonly onExpandFullScreen: () => void;
}) {
  const t = useT();
  const masterEnvironmentId = useMasterBoardEnvironmentId();
  const environments = useBoardEnvironments();
  const canOperate = useCanOperateBoard();
  const { state: botState } = useForkBotState(masterEnvironmentId);
  const botAttention = useBotAttentionStatus();
  const { enabledCount: enabledSchedulesCount } = useBotScheduledTasks(
    masterEnvironmentId,
    botState?.bot.projectId ?? null,
  );
  const allThreads = useQuietThreadShells();

  const newTopic = useAtomCommand(forkBoardCommands.newBotTopic, { reportFailure: false });
  const [startingTopic, setStartingTopic] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [schedulesOpen, setSchedulesOpen] = useState(false);

  const bot = botState?.bot ?? null;
  const recentThreadIds = botState?.recentThreadIds ?? [];
  const activeThreadId =
    selectedTopicId !== null && recentThreadIds.includes(selectedTopicId)
      ? selectedTopicId
      : (bot?.activeThreadId ?? recentThreadIds[0] ?? null);

  const masterEnv =
    masterEnvironmentId === null
      ? null
      : (environments.find((env) => env.environmentId === masterEnvironmentId) ?? null);
  const botDisplayName = !bot?.name || bot.name === "主 Bot" ? t("Bot") : bot.name;

  const titleByThreadId = new Map<ThreadId, string>();
  if (masterEnvironmentId !== null) {
    for (const thread of allThreads) {
      if (thread.environmentId === masterEnvironmentId) {
        titleByThreadId.set(thread.id, thread.title);
      }
    }
  }
  const recentTopicOptions = recentThreadIds.map((threadId) => ({
    threadId,
    title: titleByThreadId.get(threadId) ?? threadId,
    needsAttention: botAttention.attentionThreadIds.has(threadId),
  }));

  const activeTopicTitle =
    recentTopicOptions.find((topic) => topic.threadId === activeThreadId)?.title ??
    t("Recent topics");

  const handleNewTopic = async () => {
    if (masterEnvironmentId === null || !canOperate || startingTopic) return;
    setStartingTopic(true);
    const result = await newTopic({
      environmentId: masterEnvironmentId,
      input: {},
    });
    setStartingTopic(false);
    if (result._tag === "Success") {
      onSelectTopicId(result.value.bot.activeThreadId);
      refreshForkBotState(masterEnvironmentId);
      toastManager.add({ type: "success", title: t("Started a new topic") });
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: failure instanceof Error ? failure.message : String(failure),
      });
    }
  };

  return (
    <>
      <section
        aria-label={botDisplayName}
        data-fork-bot-floating-dock=""
        onKeyDown={(event) => {
          if (
            event.key === "Escape" &&
            !event.defaultPrevented &&
            !settingsOpen &&
            !schedulesOpen
          ) {
            onClose();
          }
        }}
        className="fixed right-4 bottom-4 z-(--z-sheet) flex h-[min(68dvh,42rem)] w-[min(calc(100vw-2rem),31rem)] flex-col overflow-hidden rounded-xl border border-border/80 bg-background shadow-2xl/30 ring-1 ring-black/5 [-webkit-app-region:no-drag] dark:ring-white/10"
      >
        <header className="flex h-11 shrink-0 items-center justify-between gap-2 border-b border-border/60 bg-background/95 px-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <span className="relative flex shrink-0 items-center">
              <BotIcon className="size-4 text-muted-foreground" />
              <span
                aria-hidden
                className={
                  masterEnv?.connected
                    ? "absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-success ring-1 ring-background"
                    : "absolute -right-0.5 -bottom-0.5 size-1.5 rounded-full bg-muted-foreground/50 ring-1 ring-background"
                }
              />
            </span>
            <span className="shrink-0 text-sm font-medium tracking-tight text-foreground">
              {botDisplayName}
            </span>

            {recentTopicOptions.length > 1 && activeThreadId !== null ? (
              <div className="min-w-0 max-w-44">
                <Select
                  value={activeThreadId}
                  onValueChange={(value) => {
                    if (value) onSelectTopicId(value as ThreadId);
                  }}
                >
                  <SelectTrigger size="compact" variant="ghost">
                    <SelectValue>{activeTopicTitle}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {recentTopicOptions.map((topic) => (
                      <SelectItem key={topic.threadId} value={topic.threadId}>
                        <span className="flex items-center gap-1.5">
                          {topic.needsAttention ? (
                            <span
                              aria-hidden
                              className="size-1.5 shrink-0 rounded-full bg-warning"
                            />
                          ) : null}
                          <span className="truncate">{topic.title}</span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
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
                    disabled={startingTopic || masterEnvironmentId === null}
                    onClick={() => void handleNewTopic()}
                  />
                }
                label={t("New topic")}
              >
                <PlusIcon className="size-3.5" />
              </SharedTooltipTrigger>
            ) : null}

            <SharedTooltipTrigger
              render={
                <Button
                  aria-label={t("Scheduled tasks")}
                  size="icon-xs"
                  variant="ghost"
                  className="relative"
                  disabled={masterEnvironmentId === null}
                  onClick={() => setSchedulesOpen(true)}
                />
              }
              label={t("Scheduled tasks")}
            >
              <CalendarClockIcon className="size-3.5" />
              {enabledSchedulesCount > 0 ? (
                <span
                  aria-hidden
                  className="absolute top-1 right-1 size-1.5 rounded-full bg-info"
                />
              ) : null}
            </SharedTooltipTrigger>

            {canOperate ? (
              <SharedTooltipTrigger
                render={
                  <Button
                    aria-label={t("Bot settings")}
                    size="icon-xs"
                    variant="ghost"
                    disabled={bot === null}
                    onClick={() => setSettingsOpen(true)}
                  />
                }
                label={t("Bot settings")}
              >
                <Settings2Icon className="size-3.5" />
              </SharedTooltipTrigger>
            ) : null}

            <SharedTooltipTrigger
              render={
                <Button
                  aria-label={t("Open full screen")}
                  size="icon-xs"
                  variant="ghost"
                  onClick={onExpandFullScreen}
                />
              }
              label={t("Open full screen")}
            >
              <Maximize2Icon className="size-3.5" />
            </SharedTooltipTrigger>

            <SharedTooltipTrigger
              render={
                <Button aria-label={t("Close")} size="icon-xs" variant="ghost" onClick={onClose} />
              }
              label={t("Close")}
            >
              <XIcon className="size-3.5" />
            </SharedTooltipTrigger>
          </div>
        </header>

        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {masterEnvironmentId !== null && activeThreadId !== null ? (
            <ForkBoardMiniChat
              environmentId={masterEnvironmentId}
              threadId={activeThreadId}
              onJumpToThread={onExpandFullScreen}
            />
          ) : (
            <Empty className="flex-1">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <BotIcon />
                </EmptyMedia>
                <EmptyTitle>{t("Start a conversation with Bot")}</EmptyTitle>
                <EmptyDescription>
                  {t(
                    "Bot coordinates requirements, board cards, scheduled check-ins, and dispatches execution threads to your hosts.",
                  )}
                </EmptyDescription>
              </EmptyHeader>
              {canOperate && masterEnvironmentId !== null ? (
                <EmptyContent>
                  <Button size="sm" disabled={startingTopic} onClick={() => void handleNewTopic()}>
                    <PlusIcon className="size-4" />
                    {t("Start first topic")}
                  </Button>
                </EmptyContent>
              ) : null}
            </Empty>
          )}
        </div>
      </section>

      <BotSettingsDialog
        open={settingsOpen}
        bot={bot}
        masterEnvironmentId={masterEnvironmentId}
        environments={environments}
        onSelectMasterHost={onSelectMasterHost}
        onOpenChange={setSettingsOpen}
      />

      <ForkBotSchedulesDialog
        open={schedulesOpen}
        bot={bot}
        masterEnvironmentId={masterEnvironmentId}
        activeThreadId={activeThreadId}
        onOpenChange={setSchedulesOpen}
      />
    </>
  );
}
