// fork: compact draft-composer banner displaying the attached board task card (expandable preview + one-click detach).
import { buildBoardTaskBriefMarkdown } from "@t3tools/client-runtime/fork/board/boardTasks";
import type { ForkCrew } from "@t3tools/contracts";
import { buildCrewBrief, resolveCrewOwnerModel, withCrewRoleModel } from "@t3tools/shared/forkCrew";
import { createModelSelection, normalizeSelectionOptions } from "@t3tools/shared/model";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  LayoutDashboardIcon,
  PaperclipIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import ChatMarkdown from "../../components/ChatMarkdown";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { useComposerDraftStore, type DraftId } from "../../composerDraftStore";
import { useT } from "../../hooks/useT";
import { useEnvironmentProviders } from "../../state/environments";
import { changeCrewDraftModel } from "../crew/crewDraftModel";
import { CrewModelField } from "../crew/CrewModelField";
import { findCrewModel } from "../crew/crewForm.logic";
import { BoardTaskKindBadge } from "./BoardTaskKindBadge";
import { useBoardDraftLinkStore } from "./boardDraftLinkStore";
import { useBoardCrews } from "./boardStore";

const NO_CREW = "__none__";

interface ForkBoardDraftCardBannerProps {
  readonly draftId: DraftId | null;
}

export function ForkBoardDraftCardBanner({ draftId }: ForkBoardDraftCardBannerProps) {
  const t = useT();
  const attached = useBoardDraftLinkStore((state) =>
    draftId !== null ? (state.attachedByDraftId[draftId] ?? null) : null,
  );
  const detachTask = useBoardDraftLinkStore((state) => state.detachTask);
  const [expanded, setExpanded] = useState(false);

  const setCrew = useBoardDraftLinkStore((state) => state.setCrew);
  const crews = useBoardCrews(attached?.masterEnvironmentId ?? null);
  const draftEnvironmentId = useComposerDraftStore((state) =>
    draftId !== null ? (state.getDraftSession(draftId)?.environmentId ?? null) : null,
  );
  const providersByEnv = useEnvironmentProviders();

  if (attached === null || draftId === null) return null;

  const providers =
    draftEnvironmentId === null ? [] : (providersByEnv.get(draftEnvironmentId) ?? []);
  const crew = attached.crew ?? null;
  const ownerModel = crew === null ? null : resolveCrewOwnerModel(crew);
  const ownerModelMissing = ownerModel !== null && findCrewModel(providers, ownerModel) === null;
  const taskBrief = buildBoardTaskBriefMarkdown(attached);
  const briefMarkdown = crew === null ? taskBrief : `${buildCrewBrief(crew)}\n\n---\n${taskBrief}`;

  const chooseCrew = (next: ForkCrew | null) => {
    const selection = next === null ? null : resolveCrewOwnerModel(next);
    const found = selection === null ? null : findCrewModel(providers, selection);
    // This draft only: a crew's model must not become the remembered default.
    const modelSelection =
      selection === null || found === null
        ? null
        : normalizeSelectionOptions(
            createModelSelection(selection.instanceId, selection.model, selection.options),
            found.provider.driver,
            found.model.capabilities,
          );
    setCrew(
      draftId,
      next,
      changeCrewDraftModel(draftId, attached.crewModel ?? null, modelSelection),
    );
  };

  const detach = () => {
    changeCrewDraftModel(draftId, attached.crewModel ?? null, null);
    detachTask(draftId);
  };

  return (
    <div
      data-fork-board-draft-banner=""
      className="@container/board-draft mx-auto mb-2 w-full max-w-3xl rounded-xl border border-border/70 bg-card/85 px-3 py-2 text-xs shadow-2xs"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <LayoutDashboardIcon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-mono text-2xs text-muted-foreground">{attached.code}</span>
          {attached.taskKind !== null ? <BoardTaskKindBadge kind={attached.taskKind} /> : null}
          <span className="truncate font-medium text-foreground">{attached.title}</span>
          {attached.attachments.length > 0 ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 font-mono text-2xs text-muted-foreground">
              <PaperclipIcon className="size-3" aria-hidden />
              {attached.attachments.length}
            </span>
          ) : null}
          <span className="hidden shrink-0 text-2xs text-muted-foreground/80 @2xl/board-draft:inline">
            · {t("Links to this task when sent")}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {crews !== null && (crews.length > 0 || crew !== null) ? (
            <Select
              value={crew?.id ?? NO_CREW}
              onValueChange={(value) =>
                chooseCrew(crews.find((candidate) => candidate.id === value) ?? null)
              }
            >
              <SelectTrigger size="xs" aria-label={t("Crew")}>
                <SelectValue>{t("Crew: {name}", { name: crew?.name ?? t("None") })}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={NO_CREW}>{t("None")}</SelectItem>
                {crews.map((candidate) => (
                  <SelectItem key={candidate.id} value={candidate.id}>
                    {candidate.name}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          ) : null}
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
          >
            {expanded ? (
              <>
                <ChevronUpIcon className="size-3" />
                {t("Hide details")}
              </>
            ) : (
              <>
                <ChevronDownIcon className="size-3" />
                {t("View details")}
              </>
            )}
          </Button>
          <Button size="icon-xs" variant="ghost" aria-label={t("Detach task")} onClick={detach}>
            <XIcon className="size-3.5 text-muted-foreground" />
          </Button>
        </div>
      </div>

      {ownerModelMissing ? (
        <p className="mt-1 text-2xs text-muted-foreground">
          {t("The owner's model is not available on this host, so the current model stays.")}
        </p>
      ) : null}

      {crew !== null && crew.roles.length > 1 && draftEnvironmentId !== null ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
          {crew.roles.slice(1).map((role) => (
            <div key={role.handle} className="flex min-w-0 items-center gap-1.5">
              <span className="text-2xs text-muted-foreground">{role.handle}</span>
              <CrewModelField
                environmentId={draftEnvironmentId}
                selection={role.modelSelection}
                onChange={(modelSelection) =>
                  setCrew(
                    draftId,
                    withCrewRoleModel(crew, role.handle, modelSelection),
                    attached.crewModel ?? null,
                  )
                }
              />
            </div>
          ))}
        </div>
      ) : null}

      {expanded ? (
        <div className="mt-2 max-h-56 overflow-y-auto border-t border-border/60 pt-2 text-xs text-muted-foreground">
          <ChatMarkdown text={briefMarkdown} cwd={undefined} lineBreaks />
        </div>
      ) : null}
    </div>
  );
}
