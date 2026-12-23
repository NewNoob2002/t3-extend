// fork: expandable multi-line quick-capture composer on the board with image/file attachments and auto task-kind detection.
import type { BoardProjectInfo } from "@t3tools/client-runtime/fork/board/boardProjection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  FORK_BOARD_TASK_KINDS,
  inferForkBoardTaskKind,
  type EnvironmentId,
  type ForkBoardTaskKind,
} from "@t3tools/contracts";
import { ChevronUpIcon, CornerDownLeftIcon, PaperclipIcon, PlusIcon } from "lucide-react";
import { useRef, useState, type ClipboardEvent, type DragEvent } from "react";

import { ComposerAttachInput } from "../../components/chat/ComposerAttachmentStrip";

import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { useT } from "../../hooks/useT";
import { cn } from "../../lib/utils";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  BoardDraftAttachments,
  extractClipboardAttachmentFiles,
  useBoardAttachmentUploads,
} from "./BoardAttachments";
import { BoardProjectBadge, type BoardProjectVisual } from "./BoardProjectBadge";
import { BoardTaskKindBadge, boardTaskKindLabel } from "./BoardTaskKindBadge";
import { forkBoardCommands } from "./boardStore";

const AUTO_VALUE = "__auto__";

interface ForkBoardQuickCaptureBarProps {
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly activeProjectKey: string | null;
  readonly activeEnvironmentId: EnvironmentId | null;
  readonly projects: ReadonlyArray<BoardProjectInfo>;
  readonly projectVisualsByKey: ReadonlyMap<string, BoardProjectVisual>;
  readonly canOperate: boolean;
}

export function ForkBoardQuickCaptureBar({
  masterEnvironmentId,
  activeProjectKey,
  activeEnvironmentId,
  projects,
  projectVisualsByKey,
  canOperate,
}: ForkBoardQuickCaptureBarProps) {
  const t = useT();
  const quickCapture = useAtomCommand(forkBoardCommands.quickCapture, { reportFailure: false });
  const uploads = useBoardAttachmentUploads(masterEnvironmentId);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [expanded, setExpanded] = useState(false);
  const [text, setText] = useState("");
  const [selectedProjectKey, setSelectedProjectKey] = useState<string>(
    activeProjectKey ?? AUTO_VALUE,
  );
  const [syncedFilterProjectKey, setSyncedFilterProjectKey] = useState<string | null>(
    activeProjectKey,
  );
  const [selectedTaskKind, setSelectedTaskKind] = useState<string>(AUTO_VALUE);
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (activeProjectKey !== syncedFilterProjectKey) {
    setSyncedFilterProjectKey(activeProjectKey);
    if (!expanded) {
      setSelectedProjectKey(activeProjectKey ?? AUTO_VALUE);
    }
  }

  if (!canOperate || masterEnvironmentId === null) return null;

  const chosenProject =
    selectedProjectKey === AUTO_VALUE
      ? null
      : (projects.find((project) => project.projectKey === selectedProjectKey) ?? null);
  const activeFilterProject =
    activeProjectKey === null
      ? null
      : (projects.find((project) => project.projectKey === activeProjectKey) ?? null);
  const explicitTaskKind: ForkBoardTaskKind | null =
    selectedTaskKind !== AUTO_VALUE &&
    FORK_BOARD_TASK_KINDS.includes(selectedTaskKind as ForkBoardTaskKind)
      ? (selectedTaskKind as ForkBoardTaskKind)
      : null;

  const trimmedText = text.trim();
  const previewInferredKind = trimmedText.length > 0 ? inferForkBoardTaskKind(trimmedText) : null;
  const effectivePreviewKind = explicitTaskKind ?? previewInferredKind;

  const projectTriggerLabel = chosenProject ? chosenProject.label : t("Auto-match project");

  const hasContent = trimmedText.length > 0 || uploads.draftAttachments.length > 0;
  const canSubmit = hasContent && !submitting && !uploads.hasUploading;

  const openExpanded = () => {
    setSelectedProjectKey(activeProjectKey ?? AUTO_VALUE);
    setExpanded(true);
  };

  const handleCollapse = () => {
    setExpanded(false);
  };

  const handlePaste = (event: ClipboardEvent<HTMLElement>) => {
    const extracted = extractClipboardAttachmentFiles(event.clipboardData);
    if (extracted.files.length === 0) return;
    if (extracted.preventDefault) {
      event.preventDefault();
    }
    if (!expanded) {
      openExpanded();
    }
    void uploads.addFiles(extracted.files);
  };

  const handleDragOver = (event: DragEvent<HTMLElement>) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLElement>) => {
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    event.preventDefault();
    setDragActive(false);
    if (!expanded) {
      openExpanded();
    }
    void uploads.addFiles(files);
  };

  const handleCapture = async () => {
    if (!hasContent || submitting) return;
    if (uploads.hasUploading) {
      toastManager.add({
        type: "info",
        title: t("Wait for attachments to finish uploading"),
      });
      return;
    }
    if (uploads.hasFailed) {
      toastManager.add({
        type: "warning",
        title: t("Some attachments failed to upload. Retry or remove them before saving."),
      });
      return;
    }

    setSubmitting(true);
    const readyAttachments = uploads.toReadyAttachments();
    const result = await quickCapture({
      environmentId: masterEnvironmentId,
      input: {
        rawText: trimmedText,
        ...(chosenProject !== null
          ? { projectKey: chosenProject.projectKey, projectLabel: chosenProject.label }
          : {}),
        ...(activeEnvironmentId !== null ? { preferredEnvironmentId: activeEnvironmentId } : {}),
        ...(explicitTaskKind !== null ? { taskKind: explicitTaskKind } : {}),
        ...(readyAttachments.length > 0 ? { attachments: [...readyAttachments] } : {}),
        knownProjects: projects.slice(0, 120).map((project) => ({
          projectKey: project.projectKey,
          label: project.label,
        })),
      },
    });
    setSubmitting(false);

    if (result._tag === "Success") {
      setText("");
      setSelectedTaskKind(AUTO_VALUE);
      setSelectedProjectKey(activeProjectKey ?? AUTO_VALUE);
      uploads.clearAttachments({ keepUploadedOnServer: true });
      setExpanded(false);
      toastManager.add({
        type: "success",
        title: t("Added to Todo, organizing in background…"),
      });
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
    <div
      data-fork-board-quick-capture=""
      onPaste={handlePaste}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={cn(
        "border-b border-border/60 bg-background/70 px-4 py-2 transition-colors",
        dragActive && "bg-accent/35",
      )}
    >
      <ComposerAttachInput
        ref={fileInputRef}
        onPickFiles={(picked) => {
          if (picked.length > 0) {
            void uploads.addFiles(picked);
          }
        }}
      />

      {!expanded ? (
        <button
          type="button"
          data-fork-board-quick-capture-trigger=""
          onClick={openExpanded}
          className="flex w-full cursor-text items-center justify-between gap-2 rounded-lg border border-border/70 bg-card/65 px-3 py-2 text-left text-xs text-muted-foreground transition-colors hover:border-border hover:bg-card focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring outline-none"
        >
          <span className="flex min-w-0 items-center gap-2">
            <PlusIcon className="size-3.5 shrink-0 text-muted-foreground/80" />
            <span className="truncate">
              {hasContent
                ? trimmedText ||
                  t("{count} attachments", { count: uploads.draftAttachments.length })
                : t("Jot down a task… (multi-line, images & files)")}
            </span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5">
            {activeFilterProject ? (
              <BoardProjectBadge
                projectLabel={activeFilterProject.label}
                visual={projectVisualsByKey.get(activeFilterProject.projectKey)}
              />
            ) : (
              <span className="hidden text-2xs text-muted-foreground/75 sm:inline">
                {t("Auto-match project")}
              </span>
            )}
          </span>
        </button>
      ) : (
        <div
          data-fork-board-quick-capture-composer=""
          className={cn(
            "flex flex-col gap-2.5 rounded-lg border border-border/80 bg-card/90 p-3 shadow-2xs",
            dragActive && "border-primary/60 ring-1 ring-inset ring-primary/30",
          )}
        >
          <Textarea
            autoFocus
            rows={4}
            value={text}
            disabled={submitting}
            placeholder={t(
              "Write your task in detail… Supports multiple lines, images, and files (⌘/Ctrl + Enter to save)",
            )}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey) &&
                !event.nativeEvent.isComposing
              ) {
                event.preventDefault();
                void handleCapture();
              } else if (event.key === "Escape" && !hasContent) {
                event.preventDefault();
                handleCollapse();
              }
            }}
          />

          {uploads.draftAttachments.length > 0 ? (
            <BoardDraftAttachments
              environmentId={masterEnvironmentId}
              attachments={uploads.draftAttachments}
              onRemove={uploads.removeAttachment}
              onRetry={uploads.retryAttachment}
            />
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <SharedTooltipTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    disabled={submitting}
                    onClick={() => fileInputRef.current?.click()}
                  />
                }
                label={t("Paste or drop images or files here")}
              >
                <PaperclipIcon className="size-3.5" />
                <span>{t("Add attachment")}</span>
              </SharedTooltipTrigger>

              <Select
                value={selectedProjectKey}
                disabled={submitting}
                onValueChange={(value) => setSelectedProjectKey(value ?? AUTO_VALUE)}
              >
                <SelectTrigger size="compact" variant="ghost">
                  <SelectValue>{projectTriggerLabel}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={AUTO_VALUE}>{t("Auto-match project")}</SelectItem>
                  {projects.map((project) => (
                    <SelectItem key={project.projectKey} value={project.projectKey}>
                      {project.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>

              <Select
                value={selectedTaskKind}
                disabled={submitting}
                onValueChange={(value) => setSelectedTaskKind(value ?? AUTO_VALUE)}
              >
                <SelectTrigger size="compact" variant="ghost">
                  <SelectValue>
                    {explicitTaskKind !== null ? (
                      <BoardTaskKindBadge kind={explicitTaskKind} />
                    ) : effectivePreviewKind !== null ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="text-2xs text-muted-foreground">{t("Auto")}</span>
                        <BoardTaskKindBadge kind={effectivePreviewKind} />
                      </span>
                    ) : (
                      t("Auto type")
                    )}
                  </SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={AUTO_VALUE}>{t("Auto type")}</SelectItem>
                  {FORK_BOARD_TASK_KINDS.map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {boardTaskKindLabel(kind, t)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <span className="hidden text-2xs text-muted-foreground/75 md:inline">
                {t("⌘/Ctrl + Enter to save")}
              </span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={submitting}
                aria-label={t("Collapse quick capture")}
                onClick={handleCollapse}
              >
                <ChevronUpIcon className="size-3.5" />
              </Button>
              <Button
                type="button"
                size="xs"
                disabled={!canSubmit}
                onClick={() => void handleCapture()}
              >
                <CornerDownLeftIcon className="size-3" />
                {t("Capture")}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
