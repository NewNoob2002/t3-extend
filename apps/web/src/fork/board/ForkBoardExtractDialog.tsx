// fork: preview and batch-add dialog for in-chat Todo extraction and project-scoped task splitting.
import {
  deriveLogicalProjectKeyFromSettings,
  selectProjectGroupingSettings,
} from "@t3tools/client-runtime/state/project-grouping";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  ForkBoardExtractedCandidate,
  ForkBoardExtractFromThreadMode,
  ForkBoardExtractFromThreadResult,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon, ChevronUpIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";

import ChatMarkdown from "../../components/ChatMarkdown";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { toastManager } from "../../components/ui/toast";
import { useClientSettings } from "../../hooks/useSettings";
import { useT } from "../../hooks/useT";
import { useProjects } from "../../state/entities";
import { useAtomCommand } from "../../state/use-atom-command";
import { BoardTaskKindBadge } from "./BoardTaskKindBadge";
import { forkBoardCommands, useMasterBoardEnvironmentId } from "./boardStore";

interface EditableCandidate {
  readonly id: string;
  readonly selected: boolean;
  readonly title: string;
  readonly item: ForkBoardExtractedCandidate;
}

interface ForkBoardExtractDialogProps {
  readonly open: boolean;
  readonly mode: ForkBoardExtractFromThreadMode;
  readonly loading: boolean;
  readonly errorMessage: string | null;
  readonly result: ForkBoardExtractFromThreadResult | null;
  readonly onOpenChange: (open: boolean) => void;
}

export function ForkBoardExtractDialog({
  open,
  mode,
  loading,
  errorMessage,
  result,
  onOpenChange,
}: ForkBoardExtractDialogProps) {
  const t = useT();
  const navigate = useNavigate();
  const masterEnvironmentId = useMasterBoardEnvironmentId();
  const rawProjects = useProjects();
  const groupingSettings = useClientSettings(selectProjectGroupingSettings);
  const batchCreateTasks = useAtomCommand(forkBoardCommands.batchCreateTasks, {
    reportFailure: false,
  });

  const [syncedResult, setSyncedResult] = useState<ForkBoardExtractFromThreadResult | null>(null);
  const [candidates, setCandidates] = useState<ReadonlyArray<EditableCandidate>>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (result !== syncedResult) {
    setSyncedResult(result);
    setExpandedId(null);
    setCandidates(
      (result?.items ?? []).map((item, index) => ({
        id: `cand-${index}`,
        selected: true,
        title: item.title,
        item,
      })),
    );
  }

  const selectedItems = candidates.filter(
    (entry) => entry.selected && entry.title.trim().length > 0,
  );

  const resolveUnifiedProject = () => {
    if (!result) return { projectKey: null, projectLabel: null };
    if (result.projectKey) {
      const physical = rawProjects.find(
        (project) =>
          project.environmentId === result.sourceEnvironmentId && project.id === result.projectKey,
      );
      if (physical) {
        return {
          projectKey: deriveLogicalProjectKeyFromSettings(physical, groupingSettings),
          projectLabel: physical.title,
        };
      }
    }
    return {
      projectKey: result.projectKey,
      projectLabel: result.projectLabel,
    };
  };

  const handleConfirm = async () => {
    if (!result || masterEnvironmentId === null || selectedItems.length === 0 || submitting) return;
    setSubmitting(true);
    const project = resolveUnifiedProject();
    const createResult = await batchCreateTasks({
      environmentId: masterEnvironmentId,
      input: {
        tasks: selectedItems.map((entry) => ({
          title: entry.title.trim(),
          description: entry.item.description,
          stage: "todo" as const,
          projectKey: project.projectKey,
          projectLabel: project.projectLabel,
          preferredEnvironmentId: result.sourceEnvironmentId,
          priority: entry.item.priority,
          ...(entry.item.taskKind !== undefined ? { taskKind: entry.item.taskKind } : {}),
          rawInput: entry.item.rawInput || entry.item.description,
          confirmedScope: entry.item.confirmedScope,
          constraints: entry.item.constraints,
          acceptance: [...entry.item.acceptance],
          sourceEnvironmentId: result.sourceEnvironmentId,
          sourceThreadId: result.sourceThreadId,
        })),
      },
    });
    setSubmitting(false);

    if (createResult._tag === "Success") {
      onOpenChange(false);
      toastManager.add({
        type: "success",
        title: t("Added {count} tasks to Todo", { count: createResult.value.tasks.length }),
        actionProps: {
          children: t("Open Project Board"),
          onClick: () => {
            void navigate({ to: "/board" });
          },
        },
      });
      return;
    }
    if (!isAtomCommandInterrupted(createResult)) {
      const failure = squashAtomCommandFailure(createResult);
      toastManager.add({
        type: "error",
        title: failure instanceof Error ? failure.message : String(failure),
      });
    }
  };

  const dialogTitle = mode === "split" ? t("Split into tasks") : t("Extract todos from chat");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{dialogTitle}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-xs text-muted-foreground">
              <Loader2Icon className="size-4 animate-spin" />
              <span>{t("Analyzing this chat…")}</span>
            </div>
          ) : errorMessage !== null ? (
            <p className="py-8 text-center text-xs text-destructive">{errorMessage}</p>
          ) : candidates.length === 0 ? (
            <p className="py-8 text-center text-xs text-muted-foreground">
              {mode === "split"
                ? t("Could not find a splittable plan or requirement in this chat.")
                : t("No unimplemented follow-up todos were found in this chat.")}
            </p>
          ) : (
            <div className="flex max-h-[60vh] flex-col gap-2.5 overflow-y-auto pr-1">
              {candidates.map((entry) => {
                const isExpanded = expandedId === entry.id;
                return (
                  <div
                    key={entry.id}
                    className="flex flex-col gap-2 rounded-lg border border-border/70 bg-card/60 p-3"
                  >
                    <div className="flex items-center gap-2.5">
                      <Checkbox
                        checked={entry.selected}
                        onCheckedChange={(checked) =>
                          setCandidates((prev) =>
                            prev.map((item) =>
                              item.id === entry.id ? { ...item, selected: checked === true } : item,
                            ),
                          )
                        }
                      />
                      <div className="min-w-0 flex-1">
                        <Input
                          size="sm"
                          value={entry.title}
                          onChange={(event) =>
                            setCandidates((prev) =>
                              prev.map((item) =>
                                item.id === entry.id
                                  ? { ...item, title: event.target.value }
                                  : item,
                              ),
                            )
                          }
                        />
                      </div>
                      {entry.item.taskKind !== undefined && entry.item.taskKind !== null ? (
                        <BoardTaskKindBadge kind={entry.item.taskKind} />
                      ) : null}
                      <Button
                        size="icon-xs"
                        variant="ghost"
                        aria-label={isExpanded ? t("Hide details") : t("View details")}
                        onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                      >
                        {isExpanded ? (
                          <ChevronUpIcon className="size-3.5" />
                        ) : (
                          <ChevronDownIcon className="size-3.5" />
                        )}
                      </Button>
                    </div>

                    {entry.item.description ? (
                      <p className="pl-7 text-xs leading-relaxed text-muted-foreground">
                        {entry.item.description}
                      </p>
                    ) : null}

                    {isExpanded ? (
                      <div className="mt-1 flex flex-col gap-2 border-t border-border/50 pt-2 pl-7 text-xs text-muted-foreground">
                        {entry.item.confirmedScope ? (
                          <div>
                            <span className="font-medium text-foreground">
                              {t("Confirmed scope")}
                            </span>
                            <ChatMarkdown text={entry.item.confirmedScope} cwd={undefined} />
                          </div>
                        ) : null}
                        {entry.item.constraints ? (
                          <div>
                            <span className="font-medium text-foreground">
                              {t("Constraints and open questions")}
                            </span>
                            <ChatMarkdown text={entry.item.constraints} cwd={undefined} />
                          </div>
                        ) : null}
                        {entry.item.acceptance.length > 0 ? (
                          <div className="flex flex-col gap-1">
                            <span className="font-medium text-foreground">
                              {t("Acceptance criteria")}
                            </span>
                            <ul className="list-disc pl-4">
                              {entry.item.acceptance.map((ac) => (
                                <li key={ac.id}>{ac.text}</li>
                              ))}
                            </ul>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button
            size="sm"
            disabled={
              loading || submitting || selectedItems.length === 0 || masterEnvironmentId === null
            }
            onClick={() => void handleConfirm()}
          >
            {t("Add to Todo ({count})", { count: selectedItems.length })}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
