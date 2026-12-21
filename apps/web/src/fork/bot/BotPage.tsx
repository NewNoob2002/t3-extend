// fork: Master Bot coordinator view — isolated chat workspace with clean New Topic, recent topic switcher, board jump, and profile rules dialog.
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ThreadId } from "@t3tools/contracts";
import { useNavigate, useRouter } from "@tanstack/react-router";
import {
  BotIcon,
  CalendarClockIcon,
  LayoutDashboardIcon,
  Minimize2Icon,
  PlusIcon,
  Settings2Icon,
} from "lucide-react";
import { useState } from "react";

import ChatView from "../../components/ChatView";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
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
import { SidebarInset } from "../../components/ui/sidebar";
import { toastManager } from "../../components/ui/toast";
import { isElectron } from "../../env";
import { useT } from "../../hooks/useT";
import { useQuietThreadShells } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  forkBoardCommands,
  refreshForkBotState,
  useBoardEnvironments,
  useBoardNeedsYouCount,
  useBoardUiStore,
  useBotAttentionStatus,
  useBotScheduledTasks,
  useCanOperateBoard,
  useForkBotState,
  useMasterBoardEnvironmentId,
} from "../board/boardStore";
import { BotSettingsDialog } from "./BotSettingsDialog";
import { ForkBotSchedulesDialog } from "./ForkBotSchedulesDialog";

export function BotPage() {
  const t = useT();
  const navigate = useNavigate();
  const router = useRouter();
  const masterEnvironmentId = useMasterBoardEnvironmentId();
  const environments = useBoardEnvironments();
  const canOperate = useCanOperateBoard();
  const needsYouCount = useBoardNeedsYouCount();
  const { state: botState } = useForkBotState(masterEnvironmentId);
  const botAttention = useBotAttentionStatus();
  const { enabledCount: enabledSchedulesCount } = useBotScheduledTasks(
    masterEnvironmentId,
    botState?.bot.projectId ?? null,
  );
  const setMasterEnvironmentId = useBoardUiStore((state) => state.setMasterEnvironmentId);
  const selectedTopicId = useBoardUiStore((state) => state.botSelectedTopicId);
  const setSelectedTopicId = useBoardUiStore((state) => state.setBotSelectedTopicId);
  const setBotDockOpen = useBoardUiStore((state) => state.setBotDockOpen);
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
  const onlineCount = environments.filter((env) => env.connected).length;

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
  const botDisplayName = !bot?.name || bot.name === "主 Bot" ? t("Bot") : bot.name;

  const handleMinimizeToFloating = () => {
    setBotDockOpen(true);
    if (router.history.canGoBack()) {
      router.history.back();
      return;
    }
    void navigate({ to: "/board" });
  };

  const handleNewTopic = async () => {
    if (masterEnvironmentId === null || !canOperate || startingTopic) return;
    setStartingTopic(true);
    const result = await newTopic({
      environmentId: masterEnvironmentId,
      input: {},
    });
    setStartingTopic(false);
    if (result._tag === "Success") {
      setSelectedTopicId(result.value.bot.activeThreadId);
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

  const activeTopicTitle =
    recentTopicOptions.find((topic) => topic.threadId === activeThreadId)?.title ??
    t("Recent topics");

  return (
    <SidebarInset className="flex h-svh min-h-0 flex-col overflow-hidden md:h-dvh">
      <WorkspacePageHeader
        electron={isElectron}
        className="justify-between border-b border-border/60"
      >
        <div className="flex min-w-0 items-center gap-2.5 [-webkit-app-region:no-drag]">
          <div className="flex items-center gap-2">
            <BotIcon className="size-4 text-muted-foreground" />
            <h1 className="truncate text-sm font-medium tracking-tight text-foreground">
              {botDisplayName}
            </h1>
          </div>

          <span className="hidden items-center gap-1.5 text-xs text-muted-foreground sm:inline-flex">
            <span
              className={
                masterEnv?.connected
                  ? "size-1.5 rounded-full bg-success"
                  : "size-1.5 rounded-full bg-muted-foreground/50"
              }
            />
            {masterEnv !== null ? (
              <span>
                {masterEnv.shortLabel} · {t("{count} hosts online", { count: onlineCount })}
              </span>
            ) : (
              <span>{t("Host offline")}</span>
            )}
          </span>

          {recentTopicOptions.length > 1 && activeThreadId !== null ? (
            <div className="hidden max-w-52 md:block">
              <Select
                value={activeThreadId}
                onValueChange={(value) => {
                  if (value) setSelectedTopicId(value as ThreadId);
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
                          <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning" />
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

        {/* Icon-first controls */}
        <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
          {canOperate ? (
            <SharedTooltipTrigger
              render={
                <Button
                  aria-label={t("New topic")}
                  size="icon-sm"
                  variant="ghost"
                  disabled={startingTopic || masterEnvironmentId === null}
                  onClick={() => void handleNewTopic()}
                />
              }
              label={t("New topic")}
            >
              <PlusIcon className="size-4" />
            </SharedTooltipTrigger>
          ) : null}

          <SharedTooltipTrigger
            render={
              <Button
                aria-label={t("Scheduled tasks")}
                size="icon-sm"
                variant="ghost"
                className="relative"
                disabled={masterEnvironmentId === null}
                onClick={() => setSchedulesOpen(true)}
              />
            }
            label={t("Scheduled tasks")}
          >
            <CalendarClockIcon className="size-4" />
            {enabledSchedulesCount > 0 ? (
              <span
                aria-hidden
                className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-info"
              />
            ) : null}
          </SharedTooltipTrigger>

          <SharedTooltipTrigger
            render={
              <Button
                aria-label={t("Project board")}
                size="icon-sm"
                variant="ghost"
                className="relative"
                onClick={() => void navigate({ to: "/board" })}
              />
            }
            label={t("Project board")}
          >
            <LayoutDashboardIcon className="size-4" />
            {needsYouCount > 0 ? (
              <span
                aria-hidden
                className="absolute top-1.5 right-1.5 size-1.5 rounded-full bg-warning"
              />
            ) : null}
          </SharedTooltipTrigger>

          {canOperate ? (
            <SharedTooltipTrigger
              render={
                <Button
                  aria-label={t("Bot settings")}
                  size="icon-sm"
                  variant="ghost"
                  disabled={bot === null}
                  onClick={() => setSettingsOpen(true)}
                />
              }
              label={t("Bot settings")}
            >
              <Settings2Icon className="size-4" />
            </SharedTooltipTrigger>
          ) : null}

          <SharedTooltipTrigger
            render={
              <Button
                aria-label={t("Switch to floating window")}
                size="icon-sm"
                variant="ghost"
                onClick={handleMinimizeToFloating}
              />
            }
            label={t("Switch to floating window")}
          >
            <Minimize2Icon className="size-4" />
          </SharedTooltipTrigger>
        </div>
      </WorkspacePageHeader>

      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {masterEnvironmentId !== null && activeThreadId !== null ? (
          <ChatView
            key={`${masterEnvironmentId}:${activeThreadId}`}
            environmentId={masterEnvironmentId}
            threadId={activeThreadId}
            routeKind="server"
            reserveTitleBarControlInset={false}
            suppressHeader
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

      <BotSettingsDialog
        open={settingsOpen}
        bot={bot}
        masterEnvironmentId={masterEnvironmentId}
        environments={environments}
        onSelectMasterHost={(environmentId) => {
          setMasterEnvironmentId(environmentId);
          setSelectedTopicId(null);
        }}
        onOpenChange={setSettingsOpen}
      />

      <ForkBotSchedulesDialog
        open={schedulesOpen}
        bot={bot}
        masterEnvironmentId={masterEnvironmentId}
        activeThreadId={activeThreadId}
        onOpenChange={setSchedulesOpen}
      />
    </SidebarInset>
  );
}
