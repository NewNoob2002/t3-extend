// fork: slide-over right detail drawer for board tasks and ordinary threads (inline approvals, 4-section spec, cross-env linked threads, direct dispatch).
import type {
  BoardCard,
  BoardEnvironmentInfo,
  BoardProjectInfo,
} from "@t3tools/client-runtime/fork/board/boardProjection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  clampManagedRuntimeMode,
  CommandId,
  DEFAULT_SERVER_SETTINGS,
  FORK_BOT_PROJECT_ID_PREFIX,
  MessageId,
  type EnvironmentId,
  type ForkBoardAcceptanceItem,
  type ForkBoardActiveStage,
  type ForkBoardPriority,
  type ThreadId,
} from "@t3tools/contracts";
import {
  ArchiveIcon,
  ArrowUpRightIcon,
  BotIcon,
  FlagIcon,
  PlayIcon,
  PlusIcon,
  Trash2Icon,
  UnlinkIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { ProviderInstanceIcon } from "../../components/chat/ProviderInstanceIcon";
import { resolveCompatibleRuntimeMode } from "../../components/chat/runtimeModeConfig";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import {
  Sheet,
  SheetDescription,
  SheetHeader,
  SheetPopup,
  SheetTitle,
} from "../../components/ui/sheet";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { useT } from "../../hooks/useT";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useProjects, useServerConfigs } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { BoardInlinePendingActions } from "./BoardInlinePendingActions";
import { forkBoardCommands, refreshForkBotState } from "./boardStore";

const NONE_OPTION = "__none__";
const MAX_BOT_TOPIC_TITLE_LEN = 200;
const MAX_BOT_INITIAL_MESSAGE_LEN = 20_000;
let clientIdCounter = 0;

function nextClientId(prefix: string): string {
  clientIdCounter += 1;
  return `${prefix}:${Date.now().toString(36)}-${clientIdCounter}`;
}

function truncateText(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  return `${value.slice(0, Math.max(0, maxLength - 1))}…`;
}

function toastCommandFailure(
  result: { readonly _tag: "Success" } | { readonly _tag: "Failure"; readonly cause: unknown },
): void {
  if (result._tag !== "Failure" || isAtomCommandInterrupted(result as never)) return;
  const failure = squashAtomCommandFailure(result as never);
  toastManager.add({
    type: "error",
    title: failure instanceof Error ? failure.message : String(failure),
  });
}

interface BoardDetailDrawerProps {
  readonly card: BoardCard | null;
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly environments: ReadonlyArray<BoardEnvironmentInfo>;
  readonly projects: ReadonlyArray<BoardProjectInfo>;
  readonly canOperate: boolean;
  readonly onClose: () => void;
  readonly onJumpToThread: (environmentId: EnvironmentId, threadId: ThreadId) => void;
  readonly onOpenMasterBot: () => void;
  readonly onPromoted: (taskId: string) => void;
}

export function BoardDetailDrawer({
  card,
  masterEnvironmentId,
  environments,
  projects,
  canOperate,
  onClose,
  onJumpToThread,
  onOpenMasterBot,
  onPromoted,
}: BoardDetailDrawerProps) {
  const t = useT();
  const rawProjects = useProjects();
  const serverConfigs = useServerConfigs();
  const providersByEnv = useEnvironmentProviders();

  const updateTask = useAtomCommand(forkBoardCommands.updateTask, { reportFailure: false });
  const moveStage = useAtomCommand(forkBoardCommands.moveStage, { reportFailure: false });
  const archiveTask = useAtomCommand(forkBoardCommands.archiveTask, { reportFailure: false });
  const deleteTask = useAtomCommand(forkBoardCommands.deleteTask, { reportFailure: false });
  const linkThread = useAtomCommand(forkBoardCommands.linkThread, { reportFailure: false });
  const unlinkThread = useAtomCommand(forkBoardCommands.unlinkThread, { reportFailure: false });
  const promoteThread = useAtomCommand(forkBoardCommands.promoteThread, { reportFailure: false });
  const setManualNeedsYou = useAtomCommand(forkBoardCommands.setManualNeedsYou, {
    reportFailure: false,
  });
  const launchThread = useAtomCommand(forkBoardCommands.launchThread, { reportFailure: false });
  const newBotTopic = useAtomCommand(forkBoardCommands.newBotTopic, { reportFailure: false });

  const task = card?.task ?? null;
  const loadedCardKey = task?.id ?? card?.key ?? "__closed__";
  const loadedTaskUpdatedAt = task?.updatedAt ?? "";

  const [syncedCardKey, setSyncedCardKey] = useState(loadedCardKey);
  const [syncedTaskUpdatedAt, setSyncedTaskUpdatedAt] = useState(loadedTaskUpdatedAt);
  const [formDirty, setFormDirty] = useState(false);
  const [title, setTitle] = useState(task?.title ?? card?.title ?? "");
  const [description, setDescription] = useState(task?.description ?? card?.description ?? "");
  const [stage, setStage] = useState<ForkBoardActiveStage>(
    task && task.stage !== "archived" ? task.stage : "doing",
  );
  const [priority, setPriority] = useState<ForkBoardPriority>(task?.priority ?? "medium");
  const [projectKey, setProjectKey] = useState<string>(task?.projectKey ?? NONE_OPTION);
  const [preferredEnvId, setPreferredEnvId] = useState<string>(
    task?.preferredEnvironmentId ?? NONE_OPTION,
  );
  const [rawInput, setRawInput] = useState(task?.rawInput ?? "");
  const [confirmedScope, setConfirmedScope] = useState(task?.confirmedScope ?? "");
  const [constraints, setConstraints] = useState(task?.constraints ?? "");
  const [acceptance, setAcceptance] = useState<ReadonlyArray<ForkBoardAcceptanceItem>>(
    task?.acceptance ?? [],
  );
  const [newAcceptanceText, setNewAcceptanceText] = useState("");
  const [manualReasonDraft, setManualReasonDraft] = useState(task?.manualNeedsYouReason ?? "");
  const [saving, setSaving] = useState(false);

  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchEnvId, setDispatchEnvId] = useState<string>(
    task?.preferredEnvironmentId ?? environments[0]?.environmentId ?? NONE_OPTION,
  );
  const [dispatchProjectId, setDispatchProjectId] = useState<string>(NONE_OPTION);
  const [dispatchPrompt, setDispatchPrompt] = useState("");
  const [dispatching, setDispatching] = useState(false);

  if (loadedCardKey !== syncedCardKey) {
    setSyncedCardKey(loadedCardKey);
    setSyncedTaskUpdatedAt(loadedTaskUpdatedAt);
    setFormDirty(false);
    setTitle(task?.title ?? card?.title ?? "");
    setDescription(task?.description ?? card?.description ?? "");
    setStage(task && task.stage !== "archived" ? task.stage : "doing");
    setPriority(task?.priority ?? "medium");
    setProjectKey(task?.projectKey ?? NONE_OPTION);
    setPreferredEnvId(task?.preferredEnvironmentId ?? NONE_OPTION);
    setRawInput(task?.rawInput ?? "");
    setConfirmedScope(task?.confirmedScope ?? "");
    setConstraints(task?.constraints ?? "");
    setAcceptance(task?.acceptance ?? []);
    setNewAcceptanceText("");
    setManualReasonDraft(task?.manualNeedsYouReason ?? "");
    setDispatchOpen(false);
    setDispatchEnvId(
      task?.preferredEnvironmentId ??
        masterEnvironmentId ??
        environments[0]?.environmentId ??
        NONE_OPTION,
    );
    setDispatchProjectId(NONE_OPTION);
    setDispatchPrompt("");
  } else if (loadedTaskUpdatedAt !== syncedTaskUpdatedAt) {
    setSyncedTaskUpdatedAt(loadedTaskUpdatedAt);
    if (!formDirty && task !== null) {
      setTitle(task.title);
      setDescription(task.description);
      setStage(task.stage !== "archived" ? task.stage : "doing");
      setPriority(task.priority);
      setProjectKey(task.projectKey ?? NONE_OPTION);
      setPreferredEnvId(task.preferredEnvironmentId ?? NONE_OPTION);
      setRawInput(task.rawInput);
      setConfirmedScope(task.confirmedScope);
      setConstraints(task.constraints);
      setAcceptance(task.acceptance);
      if (manualReasonDraft.length === 0) {
        setManualReasonDraft(task.manualNeedsYouReason ?? "");
      }
    }
  }

  const pendingActionThreads = (card?.linkedThreads ?? []).filter(
    (entry) =>
      entry.hasPendingApprovals || entry.hasPendingUserInput || entry.hasPendingSubagentRequest,
  );

  const projectsOnDispatchHost =
    dispatchEnvId === NONE_OPTION
      ? []
      : rawProjects.filter(
          (project) =>
            project.environmentId === dispatchEnvId &&
            !project.id.startsWith(FORK_BOT_PROJECT_ID_PREFIX),
        );

  const handleSaveTask = async (overrideAcceptance?: ReadonlyArray<ForkBoardAcceptanceItem>) => {
    if (!task || masterEnvironmentId === null || !canOperate || saving) return;
    const trimmedTitle = title.trim();
    if (!trimmedTitle) return;
    setSaving(true);
    let nextProjectKey: string | null = null;
    let nextProjectLabel: string | null = null;
    if (projectKey !== NONE_OPTION) {
      const chosenProject = projects.find((entry) => entry.projectKey === projectKey) ?? null;
      if (chosenProject !== null) {
        nextProjectKey = chosenProject.projectKey;
        nextProjectLabel = chosenProject.label;
      } else {
        // Preserve unknown/offline or MCP-assigned project identifiers instead of wiping them to null.
        nextProjectKey = projectKey;
        nextProjectLabel = task.projectKey === projectKey ? task.projectLabel : projectKey;
      }
    }
    const chosenEnv = preferredEnvId === NONE_OPTION ? null : (preferredEnvId as EnvironmentId);

    const updateResult = await updateTask({
      environmentId: masterEnvironmentId,
      input: {
        taskId: task.id,
        title: trimmedTitle,
        description: description.trim(),
        priority,
        projectKey: nextProjectKey,
        projectLabel: nextProjectLabel,
        preferredEnvironmentId: chosenEnv,
        rawInput,
        confirmedScope,
        constraints,
        acceptance: overrideAcceptance ?? acceptance,
      },
    });
    if (updateResult._tag !== "Success") {
      setSaving(false);
      toastCommandFailure(updateResult);
      return;
    }
    if (task.stage !== stage) {
      const stageResult = await moveStage({
        environmentId: masterEnvironmentId,
        input: { taskId: task.id, stage },
      });
      if (stageResult._tag !== "Success") {
        setSaving(false);
        toastCommandFailure(stageResult);
        return;
      }
    }
    setFormDirty(false);
    setSaving(false);
    toastManager.add({ type: "success", title: t("Saved") });
  };

  const handleToggleAcceptance = (itemId: string, done: boolean) => {
    const next = acceptance.map((item) => (item.id === itemId ? { ...item, done } : item));
    setAcceptance(next);
    void handleSaveTask(next);
  };

  const handleAddAcceptance = () => {
    const trimmed = newAcceptanceText.trim();
    if (!trimmed) return;
    const next: ReadonlyArray<ForkBoardAcceptanceItem> = [
      ...acceptance,
      { id: nextClientId("ac"), text: trimmed, done: false },
    ];
    setAcceptance(next);
    setNewAcceptanceText("");
    void handleSaveTask(next);
  };

  const handleRemoveAcceptance = (itemId: string) => {
    const next = acceptance.filter((item) => item.id !== itemId);
    setAcceptance(next);
    void handleSaveTask(next);
  };

  const handleToggleManualNeedsYou = async () => {
    if (!task || masterEnvironmentId === null || !canOperate) return;
    const nextFlag = !task.manualNeedsYou;
    const result = await setManualNeedsYou({
      environmentId: masterEnvironmentId,
      input: {
        taskId: task.id,
        manualNeedsYou: nextFlag,
        reason: nextFlag ? manualReasonDraft.trim() || null : null,
      },
    });
    if (result._tag !== "Success") {
      toastCommandFailure(result);
    }
  };

  const handleArchive = async () => {
    if (!task || masterEnvironmentId === null || !canOperate) return;
    const result = await archiveTask({
      environmentId: masterEnvironmentId,
      input: { taskId: task.id },
    });
    if (result._tag === "Success") {
      toastManager.add({ type: "success", title: t("Task archived") });
      onClose();
    } else {
      toastCommandFailure(result);
    }
  };

  const handleDelete = async () => {
    if (!task || masterEnvironmentId === null || !canOperate) return;
    const result = await deleteTask({
      environmentId: masterEnvironmentId,
      input: { taskId: task.id },
    });
    if (result._tag === "Success") {
      toastManager.add({ type: "success", title: t("Task deleted") });
      onClose();
    } else {
      toastCommandFailure(result);
    }
  };

  const handlePromoteOrdinary = async () => {
    if (
      !card ||
      card.kind !== "ordinary" ||
      !card.ordinaryThread ||
      masterEnvironmentId === null ||
      !canOperate
    ) {
      return;
    }
    const result = await promoteThread({
      environmentId: masterEnvironmentId,
      input: {
        environmentId: card.ordinaryThread.environmentId,
        threadId: card.ordinaryThread.id,
        title: card.title,
        description: card.description,
        projectKey: card.projectKey,
        projectLabel: card.projectLabel,
        stage: "doing",
      },
    });
    if (result._tag === "Success") {
      toastManager.add({ type: "success", title: t("Task promoted to board") });
      onPromoted(result.value.id);
    } else {
      toastCommandFailure(result);
    }
  };

  const handleUnlink = async (envId: EnvironmentId, threadId: ThreadId) => {
    if (!task || masterEnvironmentId === null || !canOperate) return;
    const result = await unlinkThread({
      environmentId: masterEnvironmentId,
      input: { taskId: task.id, environmentId: envId, threadId },
    });
    if (result._tag !== "Success") {
      toastCommandFailure(result);
    }
  };

  const handleSendToMasterBot = async () => {
    if (!task || masterEnvironmentId === null || !canOperate) return;
    const specLines = [
      `请帮我推进看板任务 ${task.code}「${task.title}」。`,
      task.description ? `摘要：${task.description}` : "",
      task.rawInput ? `原话：${task.rawInput}` : "",
      task.confirmedScope ? `已确认：${task.confirmedScope}` : "",
      task.constraints ? `约束与未决：${task.constraints}` : "",
      task.acceptance.length > 0
        ? `验收标准：\n${task.acceptance.map((item) => `- [${item.done ? "x" : " "}] ${item.text}`).join("\n")}`
        : "",
      `任务 ID：${task.id}。请不要直接改业务代码，按需先确认细节或直接派发到合适主机的独立线程并关联回此任务。`,
    ].filter(Boolean);

    const result = await newBotTopic({
      environmentId: masterEnvironmentId,
      input: {
        title: truncateText(`${task.code} ${task.title}`, MAX_BOT_TOPIC_TITLE_LEN),
        initialMessage: truncateText(specLines.join("\n\n"), MAX_BOT_INITIAL_MESSAGE_LEN),
      },
    });
    if (result._tag === "Success") {
      refreshForkBotState(masterEnvironmentId);
      onClose();
      onOpenMasterBot();
    } else {
      toastCommandFailure(result);
    }
  };

  const handleDirectDispatch = async () => {
    if (!task || masterEnvironmentId === null || !canOperate || dispatching) return;
    if (dispatchEnvId === NONE_OPTION || dispatchProjectId === NONE_OPTION) return;
    const targetEnvId = dispatchEnvId as EnvironmentId;
    const targetProject = projectsOnDispatchHost.find((p) => p.id === dispatchProjectId);
    if (!targetProject) return;

    const hostProviders = providersByEnv.get(targetEnvId) ?? [];
    const availableProvider =
      hostProviders.find((p) => p.enabled && p.installed && p.models.length > 0) ??
      hostProviders.find((p) => p.models.length > 0);
    const defaultModel =
      targetProject.defaultModelSelection ??
      (availableProvider
        ? { instanceId: availableProvider.instanceId, model: availableProvider.models[0]!.slug }
        : null);
    if (!defaultModel) {
      toastManager.add({ type: "error", title: t("No available model on this host.") });
      return;
    }

    const selectedProvider =
      hostProviders.find((p) => p.instanceId === defaultModel.instanceId) ?? availableProvider;
    const targetSettings =
      appAtomRegistry.get(serverEnvironment.settingsValueAtom(targetEnvId)) ??
      DEFAULT_SERVER_SETTINGS;
    const { modes: compatibleModes, mode: compatibleMode } = resolveCompatibleRuntimeMode(
      targetSettings.defaultRuntimeMode,
      selectedProvider?.supportedRuntimeModes,
    );
    const targetManagedPolicy = serverConfigs.get(targetEnvId)?.managedPolicy;
    const runtimeMode =
      clampManagedRuntimeMode(targetManagedPolicy, compatibleMode, compatibleModes) ??
      "approval-required";

    setDispatching(true);
    const promptBody =
      dispatchPrompt.trim() ||
      [
        `任务 ${task.code}：${task.title}`,
        task.confirmedScope || task.description || task.rawInput,
        task.constraints ? `约束：${task.constraints}` : "",
        task.acceptance.length > 0
          ? `验收标准：\n${task.acceptance.map((item) => `- ${item.text}`).join("\n")}`
          : "",
      ]
        .filter(Boolean)
        .join("\n\n");

    const launchResult = await launchThread({
      environmentId: targetEnvId,
      input: {
        commandId: CommandId.make(nextClientId("cmd:board-dispatch")),
        creationSource: "web",
        projectId: targetProject.id,
        title: truncateText(`${task.code} ${task.title}`, MAX_BOT_TOPIC_TITLE_LEN),
        modelSelection: defaultModel,
        runtimeMode,
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        initialMessage: {
          messageId: MessageId.make(nextClientId("msg:board-dispatch")),
          text: promptBody,
          attachments: [],
        },
      },
    });
    if (launchResult._tag === "Success") {
      const linkResult = await linkThread({
        environmentId: masterEnvironmentId,
        input: {
          taskId: task.id,
          environmentId: targetEnvId,
          threadId: launchResult.value.threadId,
          role: task.links.length === 0 ? "primary" : "subtask",
        },
      });
      if (linkResult._tag !== "Success") {
        toastCommandFailure(linkResult);
        setDispatching(false);
        return;
      }
      if (task.stage !== "doing") {
        const stageResult = await moveStage({
          environmentId: masterEnvironmentId,
          input: { taskId: task.id, stage: "doing" },
        });
        if (stageResult._tag !== "Success") {
          toastCommandFailure(stageResult);
        }
      }
      setDispatchOpen(false);
      toastManager.add({ type: "success", title: t("Task dispatched") });
    } else {
      toastCommandFailure(launchResult);
    }
    setDispatching(false);
  };

  const stageLabel =
    stage === "idea"
      ? t("Idea", undefined, "board")
      : stage === "todo"
        ? t("To do", undefined, "board")
        : t("Doing", undefined, "board");
  const priorityLabel =
    priority === "high" ? t("High") : priority === "low" ? t("Low") : t("Medium");
  const knownProject =
    projectKey === NONE_OPTION
      ? null
      : (projects.find((project) => project.projectKey === projectKey) ?? null);
  const preservedProjectOption =
    projectKey !== NONE_OPTION && knownProject === null
      ? {
          projectKey,
          label: task?.projectKey === projectKey ? (task.projectLabel ?? projectKey) : projectKey,
        }
      : null;
  const projectLabelText =
    projectKey === NONE_OPTION
      ? t("Unassigned")
      : (knownProject?.label ?? preservedProjectOption?.label ?? t("Unassigned"));
  const preferredEnvLabel =
    preferredEnvId === NONE_OPTION
      ? t("All hosts")
      : (environments.find((env) => env.environmentId === preferredEnvId)?.label ?? t("All hosts"));
  const dispatchEnvLabel =
    dispatchEnvId === NONE_OPTION
      ? t("Select a host")
      : (environments.find((env) => env.environmentId === dispatchEnvId)?.label ??
        t("Select a host"));
  const dispatchProjectLabel =
    dispatchProjectId === NONE_OPTION
      ? t("Select a project")
      : (projectsOnDispatchHost.find((project) => project.id === dispatchProjectId)?.title ??
        t("Select a project"));

  return (
    <Sheet open={card !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <SheetPopup side="right" className="max-w-xl">
        {card !== null ? (
          <>
            <SheetHeader>
              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                <span className="font-mono">
                  {card.kind === "task" ? card.code : t("Ordinary thread")}
                </span>
                {card.projectLabel ? (
                  <>
                    <span aria-hidden>·</span>
                    <span>{card.projectLabel}</span>
                  </>
                ) : null}
                {card.hostShortLabels.length > 0 ? (
                  <>
                    <span aria-hidden>·</span>
                    <span className="font-mono">{card.hostShortLabels.join(", ")}</span>
                  </>
                ) : null}
              </div>
              <SheetTitle>{card.title}</SheetTitle>
              {card.description ? <SheetDescription>{card.description}</SheetDescription> : null}
            </SheetHeader>

            <div data-slot="sheet-panel" className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
              <div className="flex flex-col gap-5 pb-4">
                {/* Inline live approvals / questions / subagent waits */}
                {pendingActionThreads.map((entry) => (
                  <BoardInlinePendingActions
                    key={`${entry.environmentId}:${entry.threadId}`}
                    environmentId={entry.environmentId}
                    threadId={entry.threadId}
                    hostLabel={entry.environmentLabel}
                    hasPendingSubagentRequest={entry.hasPendingSubagentRequest}
                    hasPendingUserInput={entry.hasPendingUserInput}
                    onJumpToThread={() => onJumpToThread(entry.environmentId, entry.threadId)}
                  />
                ))}

                {/* Manual Needs You notice */}
                {task?.manualNeedsYou ? (
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2.5 text-xs">
                    <div className="flex min-w-0 flex-col gap-0.5">
                      <span className="font-medium text-warning">
                        {t("Waiting for your decision")}
                      </span>
                      {task.manualNeedsYouReason ? (
                        <span className="text-muted-foreground">{task.manualNeedsYouReason}</span>
                      ) : null}
                    </div>
                    {canOperate ? (
                      <Button
                        size="xs"
                        variant="outline"
                        onClick={() => void handleToggleManualNeedsYou()}
                      >
                        {t("Clear Needs You")}
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                {/* Ordinary thread quick actions */}
                {card.kind === "ordinary" && card.ordinaryThread ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-border p-3">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        onJumpToThread(card.ordinaryThread!.environmentId, card.ordinaryThread!.id)
                      }
                    >
                      <ArrowUpRightIcon className="size-3.5" />
                      {t("Open thread")}
                    </Button>
                    {canOperate ? (
                      <Button size="sm" onClick={() => void handlePromoteOrdinary()}>
                        <PlusIcon className="size-3.5" />
                        {t("Promote to task")}
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                {/* Formal task editing & 4-section spec */}
                {task !== null ? (
                  <>
                    <div className="flex flex-col gap-3">
                      <Input
                        value={title}
                        disabled={!canOperate}
                        aria-label={t("Title")}
                        onChange={(event) => {
                          setTitle(event.target.value);
                          setFormDirty(true);
                        }}
                      />
                      <Textarea
                        rows={2}
                        value={description}
                        disabled={!canOperate}
                        placeholder={t("Summary")}
                        onChange={(event) => {
                          setDescription(event.target.value);
                          setFormDirty(true);
                        }}
                      />

                      <div className="grid grid-cols-2 gap-2.5">
                        <div className="flex flex-col gap-1">
                          <span className="text-2xs text-muted-foreground">{t("Stage")}</span>
                          <Select
                            value={stage}
                            disabled={!canOperate}
                            onValueChange={(value) => {
                              if (value === "idea" || value === "todo" || value === "doing") {
                                setStage(value);
                                setFormDirty(true);
                              }
                            }}
                          >
                            <SelectTrigger size="compact">
                              <SelectValue>{stageLabel}</SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              <SelectItem value="idea">{t("Idea", undefined, "board")}</SelectItem>
                              <SelectItem value="todo">{t("To do", undefined, "board")}</SelectItem>
                              <SelectItem value="doing">
                                {t("Doing", undefined, "board")}
                              </SelectItem>
                            </SelectPopup>
                          </Select>
                        </div>

                        <div className="flex flex-col gap-1">
                          <span className="text-2xs text-muted-foreground">{t("Priority")}</span>
                          <Select
                            value={priority}
                            disabled={!canOperate}
                            onValueChange={(value) => {
                              if (value === "low" || value === "medium" || value === "high") {
                                setPriority(value);
                                setFormDirty(true);
                              }
                            }}
                          >
                            <SelectTrigger size="compact">
                              <SelectValue>{priorityLabel}</SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              <SelectItem value="high">{t("High")}</SelectItem>
                              <SelectItem value="medium">{t("Medium")}</SelectItem>
                              <SelectItem value="low">{t("Low")}</SelectItem>
                            </SelectPopup>
                          </Select>
                        </div>

                        <div className="flex flex-col gap-1">
                          <span className="text-2xs text-muted-foreground">{t("Project")}</span>
                          <Select
                            value={projectKey}
                            disabled={!canOperate}
                            onValueChange={(value) => {
                              setProjectKey(value ?? NONE_OPTION);
                              setFormDirty(true);
                            }}
                          >
                            <SelectTrigger size="compact">
                              <SelectValue>{projectLabelText}</SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              <SelectItem value={NONE_OPTION}>{t("Unassigned")}</SelectItem>
                              {preservedProjectOption !== null ? (
                                <SelectItem value={preservedProjectOption.projectKey}>
                                  {preservedProjectOption.label}
                                </SelectItem>
                              ) : null}
                              {projects.map((project) => (
                                <SelectItem key={project.projectKey} value={project.projectKey}>
                                  {project.label}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        </div>

                        <div className="flex flex-col gap-1">
                          <span className="text-2xs text-muted-foreground">
                            {t("Preferred host")}
                          </span>
                          <Select
                            value={preferredEnvId}
                            disabled={!canOperate}
                            onValueChange={(value) => {
                              setPreferredEnvId(value ?? NONE_OPTION);
                              setFormDirty(true);
                            }}
                          >
                            <SelectTrigger size="compact">
                              <SelectValue>{preferredEnvLabel}</SelectValue>
                            </SelectTrigger>
                            <SelectPopup>
                              <SelectItem value={NONE_OPTION}>{t("All hosts")}</SelectItem>
                              {environments.map((env) => (
                                <SelectItem key={env.environmentId} value={env.environmentId}>
                                  {env.label}
                                </SelectItem>
                              ))}
                            </SelectPopup>
                          </Select>
                        </div>
                      </div>
                    </div>

                    {/* 4-section spec */}
                    <div className="flex flex-col gap-3 border-t border-border/60 pt-4">
                      <div className="flex flex-col gap-1">
                        <label className="text-2xs font-medium text-muted-foreground">
                          {t("Original words")}
                        </label>
                        <Textarea
                          rows={2}
                          value={rawInput}
                          disabled={!canOperate}
                          onChange={(event) => {
                            setRawInput(event.target.value);
                            setFormDirty(true);
                          }}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-2xs font-medium text-muted-foreground">
                          {t("Confirmed scope")}
                        </label>
                        <Textarea
                          rows={2}
                          value={confirmedScope}
                          disabled={!canOperate}
                          onChange={(event) => {
                            setConfirmedScope(event.target.value);
                            setFormDirty(true);
                          }}
                        />
                      </div>
                      <div className="flex flex-col gap-1">
                        <label className="text-2xs font-medium text-muted-foreground">
                          {t("Constraints and open questions")}
                        </label>
                        <Textarea
                          rows={2}
                          value={constraints}
                          disabled={!canOperate}
                          onChange={(event) => {
                            setConstraints(event.target.value);
                            setFormDirty(true);
                          }}
                        />
                      </div>

                      {/* Acceptance checklist */}
                      <div className="flex flex-col gap-2">
                        <span className="text-2xs font-medium text-muted-foreground">
                          {t("Acceptance criteria")}
                        </span>
                        <div className="flex flex-col gap-1.5">
                          {acceptance.map((item) => (
                            <div
                              key={item.id}
                              className="group/ac flex items-center justify-between gap-2 rounded-md border border-border/50 px-2.5 py-1.5"
                            >
                              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-xs">
                                <Checkbox
                                  checked={item.done}
                                  disabled={!canOperate}
                                  onCheckedChange={(checked) =>
                                    handleToggleAcceptance(item.id, checked === true)
                                  }
                                />
                                <span
                                  className={
                                    item.done
                                      ? "text-muted-foreground line-through"
                                      : "text-foreground"
                                  }
                                >
                                  {item.text}
                                </span>
                              </label>
                              {canOperate ? (
                                <div className="opacity-0 transition-opacity group-hover/ac:opacity-100 focus-within:opacity-100">
                                  <Button
                                    aria-label={t("Delete")}
                                    size="icon-xs"
                                    variant="ghost"
                                    onClick={() => handleRemoveAcceptance(item.id)}
                                  >
                                    <XIcon className="size-3" />
                                  </Button>
                                </div>
                              ) : null}
                            </div>
                          ))}
                        </div>
                        {canOperate ? (
                          <div className="flex items-center gap-1.5">
                            <Input
                              size="sm"
                              value={newAcceptanceText}
                              placeholder={t("Add acceptance item")}
                              onChange={(event) => setNewAcceptanceText(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  handleAddAcceptance();
                                }
                              }}
                            />
                            <Button
                              size="xs"
                              variant="outline"
                              disabled={newAcceptanceText.trim().length === 0}
                              onClick={handleAddAcceptance}
                            >
                              <PlusIcon className="size-3.5" />
                            </Button>
                          </div>
                        ) : null}
                      </div>

                      {canOperate ? (
                        <div className="flex justify-end">
                          <Button
                            size="xs"
                            disabled={saving || title.trim().length === 0}
                            onClick={() => void handleSaveTask()}
                          >
                            {t("Save changes")}
                          </Button>
                        </div>
                      ) : null}
                    </div>

                    {/* Linked cross-environment threads & dispatch */}
                    <div className="flex flex-col gap-2.5 border-t border-border/60 pt-4">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-2xs font-medium text-muted-foreground">
                          {t("Linked threads")}
                        </span>
                        {canOperate ? (
                          <div className="flex items-center gap-1.5">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => void handleSendToMasterBot()}
                            >
                              <BotIcon className="size-3.5" />
                              {t("Send to Master Bot")}
                            </Button>
                            <Button
                              size="xs"
                              variant="outline"
                              onClick={() => setDispatchOpen((prev) => !prev)}
                            >
                              <PlayIcon className="size-3" />
                              {t("Dispatch to host")}
                            </Button>
                          </div>
                        ) : null}
                      </div>

                      {dispatchOpen && canOperate ? (
                        <div className="flex flex-col gap-2 rounded-lg border border-border bg-card/60 p-3">
                          <div className="grid grid-cols-2 gap-2">
                            <Select
                              value={dispatchEnvId}
                              onValueChange={(value) => {
                                setDispatchEnvId(value ?? NONE_OPTION);
                                setDispatchProjectId(NONE_OPTION);
                              }}
                            >
                              <SelectTrigger size="compact">
                                <SelectValue>{dispatchEnvLabel}</SelectValue>
                              </SelectTrigger>
                              <SelectPopup>
                                {environments.map((env) => (
                                  <SelectItem key={env.environmentId} value={env.environmentId}>
                                    {env.label}
                                  </SelectItem>
                                ))}
                              </SelectPopup>
                            </Select>

                            <Select
                              value={dispatchProjectId}
                              onValueChange={(value) => setDispatchProjectId(value ?? NONE_OPTION)}
                            >
                              <SelectTrigger size="compact">
                                <SelectValue>{dispatchProjectLabel}</SelectValue>
                              </SelectTrigger>
                              <SelectPopup>
                                {projectsOnDispatchHost.map((project) => (
                                  <SelectItem key={project.id} value={project.id}>
                                    {project.title}
                                  </SelectItem>
                                ))}
                              </SelectPopup>
                            </Select>
                          </div>

                          <Textarea
                            rows={2}
                            value={dispatchPrompt}
                            placeholder={t("Initial prompt for worker thread")}
                            onChange={(event) => setDispatchPrompt(event.target.value)}
                          />
                          <div className="flex justify-end gap-1.5">
                            <Button
                              size="xs"
                              variant="ghost"
                              onClick={() => setDispatchOpen(false)}
                            >
                              {t("Cancel")}
                            </Button>
                            <Button
                              size="xs"
                              disabled={
                                dispatching ||
                                dispatchEnvId === NONE_OPTION ||
                                dispatchProjectId === NONE_OPTION
                              }
                              onClick={() => void handleDirectDispatch()}
                            >
                              {t("Launch thread on host")}
                            </Button>
                          </div>
                        </div>
                      ) : null}

                      {card.linkedThreads.length === 0 ? (
                        <p className="text-xs text-muted-foreground/75">
                          {t("No linked threads yet")}
                        </p>
                      ) : (
                        <div className="flex flex-col gap-1.5">
                          {card.linkedThreads.map((entry) => {
                            const providerRecord =
                              entry.providerInstanceId !== null
                                ? (providersByEnv
                                    .get(entry.environmentId)
                                    ?.find(
                                      (provider) =>
                                        provider.instanceId === entry.providerInstanceId,
                                    ) ?? null)
                                : null;
                            return (
                              <div
                                key={`${entry.environmentId}:${entry.threadId}`}
                                className="flex items-center justify-between gap-2 rounded-md border border-border/65 bg-card/50 px-2.5 py-2 text-xs"
                              >
                                <div className="flex min-w-0 flex-1 items-center gap-2">
                                  {providerRecord ? (
                                    <ProviderInstanceIcon
                                      driverKind={providerRecord.driver}
                                      displayName={
                                        providerRecord.displayName ?? providerRecord.instanceId
                                      }
                                      accentColor={providerRecord.accentColor}
                                      size="compact"
                                      showBadge={false}
                                      className="shrink-0"
                                    />
                                  ) : null}
                                  <div className="flex min-w-0 flex-col">
                                    <span className="truncate font-medium text-foreground">
                                      {entry.title}
                                    </span>
                                    <span className="truncate font-mono text-2xs text-muted-foreground">
                                      {entry.environmentShortLabel}
                                      {entry.model ? ` · ${entry.model}` : ""}
                                    </span>
                                  </div>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  <Button
                                    aria-label={t("Jump to thread")}
                                    size="icon-xs"
                                    variant="ghost"
                                    onClick={() =>
                                      onJumpToThread(entry.environmentId, entry.threadId)
                                    }
                                  >
                                    <ArrowUpRightIcon className="size-3.5" />
                                  </Button>
                                  {canOperate ? (
                                    <Button
                                      aria-label={t("Unlink thread")}
                                      size="icon-xs"
                                      variant="ghost"
                                      onClick={() =>
                                        void handleUnlink(entry.environmentId, entry.threadId)
                                      }
                                    >
                                      <UnlinkIcon className="size-3 text-muted-foreground" />
                                    </Button>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Manual Needs You toggle input */}
                    {canOperate && !task.manualNeedsYou ? (
                      <div className="flex items-center gap-1.5 border-t border-border/60 pt-4">
                        <Input
                          size="sm"
                          value={manualReasonDraft}
                          placeholder={t("Reason (optional)")}
                          onChange={(event) => setManualReasonDraft(event.target.value)}
                        />
                        <Button
                          size="xs"
                          variant="outline"
                          onClick={() => void handleToggleManualNeedsYou()}
                        >
                          <FlagIcon className="size-3" />
                          {t("Flag as Needs You")}
                        </Button>
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            </div>

            {task !== null && canOperate ? (
              <div
                data-slot="sheet-footer"
                className="flex shrink-0 items-center justify-between gap-2 border-t border-border/60 px-6 py-3"
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <Button size="xs" variant="ghost" onClick={() => void handleDelete()}>
                    <Trash2Icon className="size-3.5 text-muted-foreground" />
                    {t("Delete task")}
                  </Button>
                  <Button size="xs" variant="outline" onClick={() => void handleArchive()}>
                    <ArchiveIcon className="size-3.5" />
                    {t("Mark as done")}
                  </Button>
                </div>
              </div>
            ) : null}
          </>
        ) : null}
      </SheetPopup>
    </Sheet>
  );
}
