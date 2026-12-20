// fork: four-swimlane cross-environment project board page (Linear-style, icon-first, zero clutter).
import type {
  BoardCard,
  BoardLaneId,
  BoardOrdinaryThreadMode,
} from "@t3tools/client-runtime/fork/board/boardProjection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ForkBoardActiveStage, ThreadId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { ArchiveIcon, BotIcon, LayoutGridIcon, PlusIcon, Rows3Icon } from "lucide-react";

import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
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
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { BoardDetailDrawer } from "./BoardDetailDrawer";
import { BoardArchiveSheet, BoardCreateTaskDialog } from "./BoardDialogs";
import { BoardLane } from "./BoardLane";
import { forkBoardCommands, useBoardUiStore, useProjectedBoard } from "./boardStore";

const ALL_VALUE = "__all__";
const LANES: ReadonlyArray<BoardLaneId> = ["idea", "todo", "doing", "needs"];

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

export function BoardPage() {
  const t = useT();
  const navigate = useNavigate();
  const { masterEnvironmentId, environments, projects, projection, canOperate } =
    useProjectedBoard();

  const projectKey = useBoardUiStore((state) => state.projectKey);
  const filterEnvironmentId = useBoardUiStore((state) => state.filterEnvironmentId);
  const layout = useBoardUiStore((state) => state.layout);
  const ordinaryThreadMode = useBoardUiStore((state) => state.ordinaryThreadMode);
  const searchQuery = useBoardUiStore((state) => state.searchQuery);
  const selectedCardKey = useBoardUiStore((state) => state.selectedCardKey);
  const createDialogOpen = useBoardUiStore((state) => state.createDialogOpen);
  const createDialogStage = useBoardUiStore((state) => state.createDialogStage);
  const archiveSheetOpen = useBoardUiStore((state) => state.archiveSheetOpen);

  const setProjectKey = useBoardUiStore((state) => state.setProjectKey);
  const setFilterEnvironmentId = useBoardUiStore((state) => state.setFilterEnvironmentId);
  const setLayout = useBoardUiStore((state) => state.setLayout);
  const setOrdinaryThreadMode = useBoardUiStore((state) => state.setOrdinaryThreadMode);
  const setSearchQuery = useBoardUiStore((state) => state.setSearchQuery);
  const setSelectedCardKey = useBoardUiStore((state) => state.setSelectedCardKey);
  const openCreateDialog = useBoardUiStore((state) => state.openCreateDialog);
  const closeCreateDialog = useBoardUiStore((state) => state.closeCreateDialog);
  const setArchiveSheetOpen = useBoardUiStore((state) => state.setArchiveSheetOpen);

  const moveStage = useAtomCommand(forkBoardCommands.moveStage, { reportFailure: false });
  const updateTask = useAtomCommand(forkBoardCommands.updateTask, { reportFailure: false });
  const setManualNeedsYou = useAtomCommand(forkBoardCommands.setManualNeedsYou, {
    reportFailure: false,
  });
  const promoteThread = useAtomCommand(forkBoardCommands.promoteThread, { reportFailure: false });

  const allVisibleCards: ReadonlyArray<BoardCard> = [
    ...projection.lanes.idea,
    ...projection.lanes.todo,
    ...projection.lanes.doing,
    ...projection.lanes.needs,
  ];
  const selectedCard =
    selectedCardKey === null
      ? null
      : (allVisibleCards.find((card) => card.key === selectedCardKey) ?? null);

  const handleJumpToThread = (environmentId: EnvironmentId, threadId: ThreadId) => {
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams({ environmentId, threadId }),
    });
  };

  const handlePromoteOrdinary = async (card: BoardCard) => {
    if (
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
      setSelectedCardKey(result.value.id);
    } else {
      toastCommandFailure(result);
    }
  };

  const handleQuickStart = async (card: BoardCard) => {
    if (card.kind !== "task" || !card.task || masterEnvironmentId === null || !canOperate) return;
    const result = await moveStage({
      environmentId: masterEnvironmentId,
      input: { taskId: card.task.id, stage: "doing" },
    });
    if (result._tag === "Success") {
      setSelectedCardKey(card.task.id);
    } else {
      toastCommandFailure(result);
    }
  };

  const handleDropCard = async (
    cardKey: string,
    targetLane: BoardLaneId,
    targetGroup?: { readonly projectKey: string | null; readonly projectLabel: string | null },
  ) => {
    if (masterEnvironmentId === null || !canOperate) return;
    const card = allVisibleCards.find((entry) => entry.key === cardKey);
    if (!card || card.kind !== "task" || !card.task) return;

    if (targetGroup !== undefined && card.projectKey !== targetGroup.projectKey) {
      const projectResult = await updateTask({
        environmentId: masterEnvironmentId,
        input: {
          taskId: card.task.id,
          projectKey: targetGroup.projectKey,
          projectLabel: targetGroup.projectLabel,
        },
      });
      if (projectResult._tag !== "Success") {
        toastCommandFailure(projectResult);
      }
    }

    if (targetLane === "needs") {
      if (!card.task.manualNeedsYou) {
        const result = await setManualNeedsYou({
          environmentId: masterEnvironmentId,
          input: { taskId: card.task.id, manualNeedsYou: true },
        });
        if (result._tag !== "Success") toastCommandFailure(result);
      }
      return;
    }

    if (card.task.manualNeedsYou) {
      const clearResult = await setManualNeedsYou({
        environmentId: masterEnvironmentId,
        input: { taskId: card.task.id, manualNeedsYou: false },
      });
      if (clearResult._tag !== "Success") toastCommandFailure(clearResult);
    }
    if (card.task.stage !== targetLane) {
      const stageResult = await moveStage({
        environmentId: masterEnvironmentId,
        input: { taskId: card.task.id, stage: targetLane as ForkBoardActiveStage },
      });
      if (stageResult._tag !== "Success") toastCommandFailure(stageResult);
    }
  };

  const selectedProjectLabel =
    projectKey === null
      ? t("All projects")
      : (projection.projectOptions.find((option) => option.projectKey === projectKey)?.label ??
        t("All projects"));

  const selectedHostLabel =
    filterEnvironmentId === null
      ? t("All hosts")
      : (environments.find((env) => env.environmentId === filterEnvironmentId)?.label ??
        t("All hosts"));

  const selectedOrdinaryModeLabel =
    ordinaryThreadMode === "recent_24h"
      ? t("Active 24h")
      : ordinaryThreadMode === "running_only"
        ? t("Running only")
        : t("Tasks only");

  const handleOrdinaryModeChange = (value: string | null) => {
    if (value === "recent_24h" || value === "running_only" || value === "off") {
      setOrdinaryThreadMode(value satisfies BoardOrdinaryThreadMode);
    }
  };

  return (
    <SidebarInset className="flex h-svh min-h-0 flex-col overflow-hidden md:h-dvh">
      <WorkspacePageHeader
        electron={isElectron}
        className="justify-between border-b border-border/60"
      >
        <div className="flex min-w-0 items-center gap-2 [-webkit-app-region:no-drag]">
          <h1 className="shrink-0 text-sm font-medium tracking-tight text-foreground">
            {t("Project board")}
          </h1>

          <div className="hidden items-center gap-1.5 lg:flex">
            <Select
              value={projectKey ?? ALL_VALUE}
              onValueChange={(value) => setProjectKey(!value || value === ALL_VALUE ? null : value)}
            >
              <SelectTrigger size="compact" variant="ghost">
                <SelectValue>{selectedProjectLabel}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={ALL_VALUE}>{t("All projects")}</SelectItem>
                {projection.projectOptions.map((option) => (
                  <SelectItem key={option.projectKey} value={option.projectKey}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>

            <Select
              value={filterEnvironmentId ?? ALL_VALUE}
              onValueChange={(value) =>
                setFilterEnvironmentId(
                  !value || value === ALL_VALUE ? null : (value as EnvironmentId),
                )
              }
            >
              <SelectTrigger size="compact" variant="ghost">
                <SelectValue>{selectedHostLabel}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value={ALL_VALUE}>{t("All hosts")}</SelectItem>
                {environments.map((env) => (
                  <SelectItem key={env.environmentId} value={env.environmentId}>
                    {env.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>

            <Select value={ordinaryThreadMode} onValueChange={handleOrdinaryModeChange}>
              <SelectTrigger size="compact" variant="ghost">
                <SelectValue>{selectedOrdinaryModeLabel}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                <SelectItem value="recent_24h">{t("Active 24h")}</SelectItem>
                <SelectItem value="running_only">{t("Running only")}</SelectItem>
                <SelectItem value="off">{t("Tasks only")}</SelectItem>
              </SelectPopup>
            </Select>

            <div className="w-40">
              <Input
                size="sm"
                value={searchQuery}
                placeholder={t("Filter tasks…")}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
            </div>
          </div>
        </div>

        {/* Restrained icon-first action bar */}
        <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
          <SharedTooltipTrigger
            render={
              <Button
                aria-label={layout === "flat" ? t("Group by project") : t("Flat view")}
                size="icon-sm"
                variant="ghost"
                onClick={() => setLayout(layout === "flat" ? "grouped" : "flat")}
              />
            }
            label={layout === "flat" ? t("Group by project") : t("Flat view")}
          >
            {layout === "flat" ? (
              <LayoutGridIcon className="size-4" />
            ) : (
              <Rows3Icon className="size-4" />
            )}
          </SharedTooltipTrigger>

          <SharedTooltipTrigger
            render={
              <Button
                aria-label={t("Archived tasks")}
                size="icon-sm"
                variant="ghost"
                onClick={() => setArchiveSheetOpen(true)}
              />
            }
            label={t("Archived tasks")}
          >
            <ArchiveIcon className="size-4" />
          </SharedTooltipTrigger>

          <SharedTooltipTrigger
            render={
              <Button
                aria-label={t("Master Bot")}
                size="icon-sm"
                variant="ghost"
                onClick={() => void navigate({ to: "/bot" })}
              />
            }
            label={t("Master Bot")}
          >
            <BotIcon className="size-4" />
          </SharedTooltipTrigger>

          {canOperate ? (
            <SharedTooltipTrigger
              render={
                <Button
                  aria-label={t("New task")}
                  size="icon-sm"
                  variant="ghost"
                  onClick={() => openCreateDialog("idea")}
                />
              }
              label={t("New task")}
            >
              <PlusIcon className="size-4" />
            </SharedTooltipTrigger>
          ) : null}
        </div>
      </WorkspacePageHeader>

      {/* Compact filter strip for narrow viewports */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 px-3.5 py-2 lg:hidden">
        <Select
          value={projectKey ?? ALL_VALUE}
          onValueChange={(value) => setProjectKey(!value || value === ALL_VALUE ? null : value)}
        >
          <SelectTrigger size="compact" variant="ghost">
            <SelectValue>{selectedProjectLabel}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value={ALL_VALUE}>{t("All projects")}</SelectItem>
            {projection.projectOptions.map((option) => (
              <SelectItem key={option.projectKey} value={option.projectKey}>
                {option.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>

        <Select
          value={filterEnvironmentId ?? ALL_VALUE}
          onValueChange={(value) =>
            setFilterEnvironmentId(!value || value === ALL_VALUE ? null : (value as EnvironmentId))
          }
        >
          <SelectTrigger size="compact" variant="ghost">
            <SelectValue>{selectedHostLabel}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value={ALL_VALUE}>{t("All hosts")}</SelectItem>
            {environments.map((env) => (
              <SelectItem key={env.environmentId} value={env.environmentId}>
                {env.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>

        <Select value={ordinaryThreadMode} onValueChange={handleOrdinaryModeChange}>
          <SelectTrigger size="compact" variant="ghost">
            <SelectValue>{selectedOrdinaryModeLabel}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            <SelectItem value="recent_24h">{t("Active 24h")}</SelectItem>
            <SelectItem value="running_only">{t("Running only")}</SelectItem>
            <SelectItem value="off">{t("Tasks only")}</SelectItem>
          </SelectPopup>
        </Select>

        <div className="min-w-28 flex-1">
          <Input
            size="sm"
            value={searchQuery}
            placeholder={t("Filter tasks…")}
            onChange={(event) => setSearchQuery(event.target.value)}
          />
        </div>
      </div>

      {!canOperate && masterEnvironmentId !== null ? (
        <div className="border-b border-border/60 bg-muted/30 px-4 py-1.5 text-xs text-muted-foreground">
          {t("Board is read-only on this connection.")}
        </div>
      ) : null}

      {/* Main four-swimlane canvas */}
      <main className="flex min-h-0 flex-1 flex-col overflow-hidden px-3.5 py-3">
        {layout === "flat" ? (
          <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto">
            {LANES.map((laneId) => (
              <BoardLane
                key={laneId}
                laneId={laneId}
                cards={projection.lanes[laneId]}
                selectedCardKey={selectedCardKey}
                canOperate={canOperate}
                onSelectCard={(card) => setSelectedCardKey(card.key)}
                onJumpToThread={handleJumpToThread}
                onPromoteOrdinary={(card) => void handlePromoteOrdinary(card)}
                onQuickStart={(card) => void handleQuickStart(card)}
                onQuickCreate={(stage) => openCreateDialog(stage)}
                onDropCard={(key, lane) => void handleDropCard(key, lane)}
              />
            ))}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto">
            {/* Shared sticky column header row */}
            <div className="sticky top-0 z-10 grid min-w-220 grid-cols-4 gap-3 border-b border-border/60 bg-background/95 py-2 backdrop-blur-xs">
              {LANES.map((laneId) => {
                const label =
                  laneId === "idea"
                    ? t("Idea", undefined, "board")
                    : laneId === "todo"
                      ? t("To do", undefined, "board")
                      : laneId === "doing"
                        ? t("Doing", undefined, "board")
                        : t("Needs you", undefined, "board");
                return (
                  <div key={laneId} className="flex items-center gap-2 px-1">
                    {laneId === "needs" ? (
                      <span className="size-1.5 rounded-full bg-warning" aria-hidden />
                    ) : null}
                    <span className="text-xs font-medium text-muted-foreground">{label}</span>
                    <span className="font-mono text-2xs text-muted-foreground/75">
                      {projection.lanes[laneId].length}
                    </span>
                  </div>
                );
              })}
            </div>

            {projection.projectGroups.length === 0 ? (
              <p className="px-2 py-8 text-xs text-muted-foreground">
                {t("No tasks in this lane")}
              </p>
            ) : (
              projection.projectGroups.map((group) => (
                <section key={group.projectKey ?? "__unassigned__"} className="flex flex-col gap-2">
                  <div className="flex items-center gap-2 px-1">
                    <h3 className="text-xs font-medium text-foreground">
                      {group.label || t("Unassigned")}
                    </h3>
                    <span className="font-mono text-2xs text-muted-foreground">{group.count}</span>
                  </div>
                  <div className="grid min-w-220 grid-cols-4 gap-3">
                    {LANES.map((laneId) => (
                      <BoardLane
                        key={laneId}
                        laneId={laneId}
                        cards={group.lanes[laneId]}
                        selectedCardKey={selectedCardKey}
                        canOperate={canOperate}
                        compactHeader
                        onSelectCard={(card) => setSelectedCardKey(card.key)}
                        onJumpToThread={handleJumpToThread}
                        onPromoteOrdinary={(card) => void handlePromoteOrdinary(card)}
                        onQuickStart={(card) => void handleQuickStart(card)}
                        onDropCard={(key, lane) =>
                          void handleDropCard(key, lane, {
                            projectKey: group.projectKey,
                            projectLabel: group.projectKey === null ? null : group.label || null,
                          })
                        }
                      />
                    ))}
                  </div>
                </section>
              ))
            )}
          </div>
        )}
      </main>

      <BoardDetailDrawer
        card={selectedCard}
        masterEnvironmentId={masterEnvironmentId}
        environments={environments}
        projects={projects}
        canOperate={canOperate}
        onClose={() => setSelectedCardKey(null)}
        onJumpToThread={handleJumpToThread}
        onOpenMasterBot={() => void navigate({ to: "/bot" })}
        onPromoted={(taskId) => setSelectedCardKey(taskId)}
      />

      <BoardCreateTaskDialog
        open={createDialogOpen && canOperate}
        defaultStage={createDialogStage}
        masterEnvironmentId={masterEnvironmentId}
        projects={projects}
        environments={environments}
        onOpenChange={(open) => (!open ? closeCreateDialog() : undefined)}
        onCreated={(taskId) => setSelectedCardKey(taskId)}
      />

      <BoardArchiveSheet
        open={archiveSheetOpen}
        archivedCards={projection.archived}
        masterEnvironmentId={masterEnvironmentId}
        canOperate={canOperate}
        onOpenChange={setArchiveSheetOpen}
      />
    </SidebarInset>
  );
}
