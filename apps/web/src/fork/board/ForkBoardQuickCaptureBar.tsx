// fork: single-line quick-capture bar on the board (instant Todo card creation + background AI enrichment).
import type { BoardProjectInfo } from "@t3tools/client-runtime/fork/board/boardProjection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { CornerDownLeftIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { toastManager } from "../../components/ui/toast";
import { useT } from "../../hooks/useT";
import { useAtomCommand } from "../../state/use-atom-command";
import { forkBoardCommands } from "./boardStore";

interface ForkBoardQuickCaptureBarProps {
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly activeProjectKey: string | null;
  readonly activeEnvironmentId: EnvironmentId | null;
  readonly projects: ReadonlyArray<BoardProjectInfo>;
  readonly canOperate: boolean;
}

export function ForkBoardQuickCaptureBar({
  masterEnvironmentId,
  activeProjectKey,
  activeEnvironmentId,
  projects,
  canOperate,
}: ForkBoardQuickCaptureBarProps) {
  const t = useT();
  const quickCapture = useAtomCommand(forkBoardCommands.quickCapture, { reportFailure: false });
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);

  if (!canOperate || masterEnvironmentId === null) return null;

  const activeProject =
    activeProjectKey === null
      ? null
      : (projects.find((project) => project.projectKey === activeProjectKey) ?? null);

  const handleCapture = async () => {
    const trimmed = text.trim();
    if (!trimmed || submitting) return;
    setSubmitting(true);
    const result = await quickCapture({
      environmentId: masterEnvironmentId,
      input: {
        rawText: trimmed,
        ...(activeProject !== null
          ? { projectKey: activeProject.projectKey, projectLabel: activeProject.label }
          : {}),
        ...(activeEnvironmentId !== null ? { preferredEnvironmentId: activeEnvironmentId } : {}),
        knownProjects: projects.slice(0, 120).map((project) => ({
          projectKey: project.projectKey,
          label: project.label,
        })),
      },
    });
    setSubmitting(false);

    if (result._tag === "Success") {
      setText("");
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
      className="flex items-center gap-2 border-b border-border/60 bg-background/70 px-4 py-2"
    >
      <PlusIcon className="size-3.5 shrink-0 text-muted-foreground/80" />
      <div className="min-w-0 flex-1">
        <Input
          size="sm"
          value={text}
          disabled={submitting}
          placeholder={t("Jot down a task, press Enter to organize…")}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void handleCapture();
            }
          }}
        />
      </div>
      <span className="hidden shrink-0 text-2xs text-muted-foreground/80 sm:inline">
        {activeProject ? activeProject.label : t("Auto-match project")}
      </span>
      <Button
        size="xs"
        variant="outline"
        disabled={submitting || text.trim().length === 0}
        onClick={() => void handleCapture()}
      >
        <CornerDownLeftIcon className="size-3" />
        {t("Capture")}
      </Button>
    </div>
  );
}
