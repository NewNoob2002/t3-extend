// fork: create-task dialog and archived-tasks slide-over sheet for the four-swimlane project board.
import type {
  BoardCard,
  BoardEnvironmentInfo,
  BoardProjectInfo,
} from "@t3tools/client-runtime/fork/board/boardProjection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ForkBoardActiveStage, ForkBoardPriority } from "@t3tools/contracts";
import { RotateCcwIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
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
import { useAtomCommand } from "../../state/use-atom-command";
import { forkBoardCommands } from "./boardStore";

const NONE_OPTION = "__none__";

export function BoardCreateTaskDialog({
  open,
  defaultStage,
  masterEnvironmentId,
  projects,
  environments,
  onOpenChange,
  onCreated,
}: {
  readonly open: boolean;
  readonly defaultStage: ForkBoardActiveStage;
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly projects: ReadonlyArray<BoardProjectInfo>;
  readonly environments: ReadonlyArray<BoardEnvironmentInfo>;
  readonly onOpenChange: (open: boolean) => void;
  readonly onCreated?: (taskId: string) => void;
}) {
  const t = useT();
  const createTask = useAtomCommand(forkBoardCommands.createTask, { reportFailure: false });
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [stage, setStage] = useState<ForkBoardActiveStage>(defaultStage);
  const [priority, setPriority] = useState<ForkBoardPriority>("medium");
  const [projectKey, setProjectKey] = useState<string>(NONE_OPTION);
  const [preferredEnvId, setPreferredEnvId] = useState<string>(NONE_OPTION);
  const [submitting, setSubmitting] = useState(false);

  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) {
      setStage(defaultStage);
      setTitle("");
      setDescription("");
      setPriority("medium");
      setProjectKey(NONE_OPTION);
      setPreferredEnvId(NONE_OPTION);
    }
  }

  const handleSubmit = async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle || masterEnvironmentId === null || submitting) return;
    setSubmitting(true);
    const chosenProject =
      projectKey === NONE_OPTION
        ? null
        : (projects.find((entry) => entry.projectKey === projectKey) ?? null);
    const chosenEnv = preferredEnvId === NONE_OPTION ? null : (preferredEnvId as EnvironmentId);

    const result = await createTask({
      environmentId: masterEnvironmentId,
      input: {
        title: trimmedTitle,
        description: description.trim(),
        stage,
        priority,
        projectKey: chosenProject?.projectKey ?? null,
        projectLabel: chosenProject?.label ?? null,
        preferredEnvironmentId: chosenEnv,
        rawInput: description.trim() || trimmedTitle,
      },
    });
    setSubmitting(false);

    if (result._tag === "Success") {
      toastManager.add({ type: "success", title: t("Task created") });
      onOpenChange(false);
      onCreated?.(result.value.id);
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

  const stageLabel =
    stage === "idea"
      ? t("Idea", undefined, "board")
      : stage === "todo"
        ? t("To do", undefined, "board")
        : t("Doing", undefined, "board");
  const priorityLabel =
    priority === "high" ? t("High") : priority === "low" ? t("Low") : t("Medium");
  const projectLabelText =
    projectKey === NONE_OPTION
      ? t("Unassigned")
      : (projects.find((project) => project.projectKey === projectKey)?.label ?? t("Unassigned"));
  const preferredEnvLabel =
    preferredEnvId === NONE_OPTION
      ? t("All hosts")
      : (environments.find((env) => env.environmentId === preferredEnvId)?.label ?? t("All hosts"));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("New task")}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3.5">
            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-muted-foreground">{t("Title")}</label>
              <Input
                autoFocus
                value={title}
                placeholder={t("Describe what you want to do…")}
                onChange={(event) => setTitle(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault();
                    void handleSubmit();
                  }
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-muted-foreground">{t("Summary")}</label>
              <Textarea
                rows={3}
                value={description}
                placeholder={t("Describe what you want to do…")}
                onChange={(event) => setDescription(event.target.value)}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-muted-foreground">{t("Stage")}</label>
                <Select
                  value={stage}
                  onValueChange={(value) => {
                    if (value === "idea" || value === "todo" || value === "doing") setStage(value);
                  }}
                >
                  <SelectTrigger size="sm">
                    <SelectValue>{stageLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="idea">{t("Idea", undefined, "board")}</SelectItem>
                    <SelectItem value="todo">{t("To do", undefined, "board")}</SelectItem>
                    <SelectItem value="doing">{t("Doing", undefined, "board")}</SelectItem>
                  </SelectPopup>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-muted-foreground">{t("Priority")}</label>
                <Select
                  value={priority}
                  onValueChange={(value) => {
                    if (value === "low" || value === "medium" || value === "high") {
                      setPriority(value);
                    }
                  }}
                >
                  <SelectTrigger size="sm">
                    <SelectValue>{priorityLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value="high">{t("High")}</SelectItem>
                    <SelectItem value="medium">{t("Medium")}</SelectItem>
                    <SelectItem value="low">{t("Low")}</SelectItem>
                  </SelectPopup>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-muted-foreground">{t("Project")}</label>
                <Select
                  value={projectKey}
                  onValueChange={(value) => setProjectKey(value ?? NONE_OPTION)}
                >
                  <SelectTrigger size="sm">
                    <SelectValue>{projectLabelText}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={NONE_OPTION}>{t("Unassigned")}</SelectItem>
                    {projects.map((project) => (
                      <SelectItem key={project.projectKey} value={project.projectKey}>
                        {project.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-muted-foreground">
                  {t("Preferred host")}
                </label>
                <Select
                  value={preferredEnvId}
                  onValueChange={(value) => setPreferredEnvId(value ?? NONE_OPTION)}
                >
                  <SelectTrigger size="sm">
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
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button
            size="sm"
            disabled={title.trim().length === 0 || masterEnvironmentId === null || submitting}
            onClick={() => void handleSubmit()}
          >
            {t("Create task")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function BoardArchiveSheet({
  open,
  archivedCards,
  masterEnvironmentId,
  canOperate,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly archivedCards: ReadonlyArray<BoardCard>;
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly canOperate: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const restoreTask = useAtomCommand(forkBoardCommands.restoreTask, { reportFailure: false });
  const deleteTask = useAtomCommand(forkBoardCommands.deleteTask, { reportFailure: false });
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const handleRestore = async (taskId: string) => {
    if (masterEnvironmentId === null || !canOperate) return;
    setBusyTaskId(taskId);
    const result = await restoreTask({
      environmentId: masterEnvironmentId,
      input: { taskId, stage: "todo" },
    });
    setBusyTaskId(null);
    if (result._tag === "Success") {
      toastManager.add({ type: "success", title: t("Task restored") });
    } else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: failure instanceof Error ? failure.message : String(failure),
      });
    }
  };

  const handleDelete = async (taskId: string) => {
    if (masterEnvironmentId === null || !canOperate) return;
    setBusyTaskId(taskId);
    const result = await deleteTask({
      environmentId: masterEnvironmentId,
      input: { taskId },
    });
    setBusyTaskId(null);
    if (result._tag === "Success") {
      toastManager.add({ type: "success", title: t("Task deleted") });
    } else if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: failure instanceof Error ? failure.message : String(failure),
      });
    }
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetPopup side="right">
        <SheetHeader>
          <SheetTitle>{t("Archived tasks")}</SheetTitle>
          <SheetDescription>{archivedCards.length}</SheetDescription>
        </SheetHeader>
        <div data-slot="sheet-panel" className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {archivedCards.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              {t("No archived tasks yet.")}
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {archivedCards.map((card) => {
                const taskId = card.task?.id ?? card.key;
                const busy = busyTaskId === taskId;
                return (
                  <div
                    key={card.key}
                    className="flex items-start justify-between gap-3 rounded-lg border border-border/65 bg-card/60 px-3 py-2.5"
                  >
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
                        <span className="font-mono">{card.code}</span>
                        {card.projectLabel ? (
                          <>
                            <span aria-hidden>·</span>
                            <span className="truncate">{card.projectLabel}</span>
                          </>
                        ) : null}
                      </div>
                      <p className="text-xs font-medium text-foreground">{card.title}</p>
                    </div>
                    {canOperate ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          size="xs"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleRestore(taskId)}
                        >
                          <RotateCcwIcon className="size-3" />
                          {t("Restore to To do")}
                        </Button>
                        <Button
                          aria-label={t("Delete task")}
                          size="icon-xs"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => void handleDelete(taskId)}
                        >
                          <Trash2Icon className="size-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </SheetPopup>
    </Sheet>
  );
}
