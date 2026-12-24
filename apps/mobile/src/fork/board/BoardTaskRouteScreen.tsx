// fork: one board card on the phone: read it, move it, start or open its chats.
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import {
  formatBoardTaskMessage,
  resolveBoardTaskProject,
} from "@t3tools/client-runtime/fork/board/boardTasks";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type { ForkBoardActiveStage } from "@t3tools/contracts";
import { resolveCrewOwnerModel } from "@t3tools/shared/forkCrew";
import { normalizeSelectionOptions } from "@t3tools/shared/model";
import { useState } from "react";
import { View } from "react-native";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { NavigationRow } from "../../components/ui/NavigationRow";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { ListFilterMenu } from "../../features/layout/workspace/ListFilterMenu";
import { useSelectWorkspaceDetail } from "../../features/layout/workspace/useSelectWorkspaceDetail";
import { useT } from "../../hooks/useT";
import { buildModelOptions, serverConfigForCwd } from "../../lib/modelOptions";
import { useProjects, useServerConfigs } from "../../state/entities";
import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  createNewTaskDraft,
  setComposerDraftText,
  updateComposerDraftSettings,
  waitForComposerDraftsLoaded,
} from "../../state/use-composer-drafts";
import { rememberBoardDraft } from "./boardDraftLinks";
import { boardLaneLabel, boardRunStatusLabel, boardTaskKindLabel } from "./boardLabels";
import { boardCommands, findBoardCard, useBoard } from "./boardState";

const STAGES: ReadonlyArray<ForkBoardActiveStage> = ["todo", "doing", "done"];

export function BoardTaskRouteScreen({ route }: StaticScreenProps<{ readonly taskId: string }>) {
  const t = useT();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const board = useBoard(null);
  const rawProjects = useProjects();
  const serverConfigs = useServerConfigs();
  const groupingSettings = useMobileProjectGroupingSettings();
  const moveStage = useAtomCommand(boardCommands.moveStage, { reportFailure: false });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [crewId, setCrewId] = useState<string | null>(null);
  const card = findBoardCard(board.projection, route.params.taskId);
  const task = card?.task ?? null;
  const close = () => navigation.goBack();

  if (card === null || task === null || board.environmentId === null) {
    return (
      <View className="flex-1">
        <AppBar title={t("Task")} onBack={close} />
        <ScreenContent surface="screen">
          <View className="flex-1 justify-center p-6">
            <EmptyState
              title={t("Task not found")}
              detail={t("It may have been deleted, or its computer is offline.")}
            />
          </View>
        </ScreenContent>
      </View>
    );
  }

  const boardEnvironmentId = board.environmentId;
  // A crew deleted on the computer while this screen is open counts as none.
  const crew = board.crews.find((candidate) => candidate.id === crewId) ?? null;
  const noCrewLabel = t("None", undefined, "board crew");
  const status = boardRunStatusLabel(t, card.runStatus);
  const attachmentCount = task.attachments?.length ?? 0;
  const move = async (stage: ForkBoardActiveStage) => {
    if (pending || stage === task.stage) return;
    setPending(true);
    setError(null);
    const result = await moveStage({
      environmentId: boardEnvironmentId,
      input: { taskId: task.id, stage },
    });
    setPending(false);
    if (result._tag !== "Success" && !isAtomCommandInterrupted(result)) {
      setError(t("Could not move the task. Check the connection and try again."));
    }
  };
  const startChat = async () => {
    const project = resolveBoardTaskProject({
      task,
      masterEnvironmentId: boardEnvironmentId,
      connectedEnvironmentIds: new Set(
        board.environments
          .filter((environment) => environment.connected)
          .map((environment) => environment.environmentId),
      ),
      rawProjects,
      groupingSettings,
    });
    const projectShell = rawProjects.find(
      (candidate) =>
        candidate.id === project?.projectId && candidate.environmentId === project.environmentId,
    );
    if (project === null || projectShell === undefined) {
      setError(t("Assign this task to a project on your computer first."));
      return;
    }
    setPending(true);
    setError(null);
    await waitForComposerDraftsLoaded();
    const draftId = createNewTaskDraft(project);
    setComposerDraftText(
      draftId,
      formatBoardTaskMessage({ ...task, taskKind: task.taskKind ?? null }, "", crew),
    );
    // The owner's model only applies where the draft's computer offers it.
    const ownerModel = crew ? resolveCrewOwnerModel(crew) : null;
    const option = ownerModel
      ? buildModelOptions(
          serverConfigForCwd(serverConfigs.get(project.environmentId), projectShell.workspaceRoot),
          null,
          undefined,
          project.projectId,
          true,
        ).find(
          (candidate) =>
            candidate.selection.instanceId === ownerModel.instanceId &&
            candidate.selection.model === ownerModel.model,
        )
      : undefined;
    if (ownerModel && option) {
      updateComposerDraftSettings(draftId, {
        modelSelection: normalizeSelectionOptions(
          ownerModel.options
            ? { ...option.selection, options: ownerModel.options }
            : option.selection,
          option.providerDriver,
          option.capabilities,
        ),
      });
    }
    rememberBoardDraft(draftId, { environmentId: boardEnvironmentId, task });
    setPending(false);
    selectDetail({
      name: "Thread",
      params: { draft: { ...project, title: projectShell.title, draftId } },
    });
  };

  return (
    <View className="flex-1">
      <AppBar title={task.code} onBack={close} />
      <ScreenContent surface="screen">
        <ScreenScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 16 }}>
          <View className="gap-2">
            <Text textRole="caption" className="text-foreground-muted">
              {[
                task.taskKind ? boardTaskKindLabel(t, task.taskKind) : null,
                card.projectLabel,
                status,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
            <Text textRole="title" selectable>
              {task.title}
            </Text>
          </View>
          {board.canOperate ? (
            <SegmentedControl
              role="button"
              selected={task.stage as ForkBoardActiveStage}
              onSelect={(stage) => void move(stage)}
              options={STAGES.map((stage) => ({ value: stage, label: boardLaneLabel(t, stage) }))}
            />
          ) : null}
          {error ? (
            <Text accessibilityRole="alert" className="text-danger-foreground">
              {error}
            </Text>
          ) : null}
          {board.canOperate && board.crews.length > 0 ? (
            <View className="flex-row items-center justify-between gap-3">
              <Text className="font-t3-medium">{t("Crew")}</Text>
              <ListFilterMenu
                label={crew?.name ?? noCrewLabel}
                accessibilityLabel={t("Choose a crew")}
                active={crew !== null}
                actions={[
                  {
                    id: "none",
                    title: noCrewLabel,
                    state: crew === null ? ("on" as const) : ("off" as const),
                  },
                  ...board.crews.map((candidate) => ({
                    id: `crew:${candidate.id}`,
                    title: candidate.name,
                    subtitle: candidate.roles.map((role) => role.handle).join(", "),
                    state: candidate === crew ? ("on" as const) : ("off" as const),
                  })),
                ]}
                onSelect={(id) => setCrewId(id === "none" ? null : id.slice("crew:".length))}
              />
            </View>
          ) : null}
          {board.canOperate ? (
            <Button
              fullWidth
              icon="square.and.pencil"
              label={t("Start chat")}
              loading={pending}
              onPress={() => void startChat()}
            />
          ) : null}
          <TaskSection text={task.description} />
          <TaskSection title={t("Confirmed scope")} text={task.confirmedScope} />
          {task.rawInput.trim() !== task.description.trim() &&
          task.rawInput.trim() !== task.title.trim() ? (
            <TaskSection title={t("Original idea")} text={task.rawInput} />
          ) : null}
          <TaskSection title={t("Constraints")} text={task.constraints} />
          <TaskSection
            title={t("Acceptance criteria")}
            text={task.acceptance.map((item) => `${item.done ? "☑" : "☐"} ${item.text}`).join("\n")}
          />
          {attachmentCount > 0 ? (
            <Text textRole="footnote" className="text-foreground-muted">
              {t("{count} attachments. Open the board on a computer to see them.", {
                count: attachmentCount,
              })}
            </Text>
          ) : null}
          {card.linkedThreads.length > 0 ? (
            <View className="gap-2">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {t("Linked chats")}
              </Text>
              <View className="overflow-hidden rounded-2xl">
                {card.linkedThreads.map((link) => (
                  <NavigationRow
                    key={`${link.environmentId}:${link.threadId}`}
                    title={link.title}
                    subtitle={link.environmentShortLabel}
                    disabled={link.thread === null}
                    onPress={() =>
                      selectDetail({
                        name: "Thread",
                        params: { environmentId: link.environmentId, threadId: link.threadId },
                      })
                    }
                  />
                ))}
              </View>
            </View>
          ) : null}
        </ScreenScrollView>
      </ScreenContent>
    </View>
  );
}

function TaskSection({ title, text }: { readonly title?: string; readonly text: string }) {
  if (text.trim().length === 0) return null;
  return (
    <View className="gap-1.5">
      {title ? (
        <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
          {title}
        </Text>
      ) : null}
      <Text selectable>{text.trim()}</Text>
    </View>
  );
}
