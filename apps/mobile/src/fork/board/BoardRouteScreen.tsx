// fork: the project board on the phone: jot a task down, see each lane, open a card.
import { useNavigation } from "@react-navigation/native";
import {
  boardCardAsk,
  type BoardCard,
  type BoardLaneId,
} from "@t3tools/client-runtime/fork/board/boardProjection";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { useState } from "react";
import { Keyboard, Pressable, ScrollView, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { ListFilterMenu } from "../../features/layout/workspace/ListFilterMenu";
import { useT } from "../../hooks/useT";
import { useAtomCommand } from "../../state/use-atom-command";
import { boardLaneLabel, boardRunStatusLabel, boardTaskKindLabel } from "./boardLabels";
import { boardCommands, chooseBoardEnvironment, useBoard } from "./boardState";

const LANES: ReadonlyArray<BoardLaneId> = ["todo", "doing", "review", "done"];

export function BoardRouteScreen() {
  const t = useT();
  const navigation = useNavigation();
  const [lane, setLane] = useState<BoardLaneId>("todo");
  const [projectKey, setProjectKey] = useState<string | null>(null);
  const board = useBoard(projectKey);
  const project = board.projects.find((candidate) => candidate.projectKey === projectKey);
  const environment = board.environments.find(
    (candidate) => candidate.environmentId === board.environmentId,
  );
  const cards = board.projection.lanes[lane].filter((card) => card.task !== null);

  return (
    <View className="flex-1">
      <AppBar title={t("Project board")} onBack={() => navigation.goBack()} hideBottomBorder />
      <ScreenContent surface="screen" avoidsKeyboard>
        {board.status === "ready" ? (
          <ScreenScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 10 }}
          >
            <View className="gap-3 pb-1">
              {board.canOperate ? (
                <QuickCapture
                  key={projectKey ?? ""}
                  environmentId={board.environmentId}
                  projects={board.projects}
                  project={project ?? null}
                  onCaptured={() => setLane("todo")}
                />
              ) : null}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ gap: 8 }}
              >
                {board.environments.length > 1 ? (
                  <ListFilterMenu
                    label={environment?.label ?? ""}
                    accessibilityLabel={t("Choose the computer whose board to show")}
                    actions={board.environments.map((candidate) => ({
                      id: candidate.environmentId,
                      title: candidate.label,
                      state: candidate === environment ? ("on" as const) : ("off" as const),
                    }))}
                    onSelect={(id) => {
                      const next = board.environments.find(
                        (candidate) => candidate.environmentId === id,
                      );
                      if (next) chooseBoardEnvironment(next.environmentId);
                    }}
                  />
                ) : null}
                <ListFilterMenu
                  label={project?.label ?? t("All projects")}
                  accessibilityLabel={t("Filter the board by project")}
                  active={project !== undefined}
                  actions={[
                    {
                      id: "all",
                      title: t("All projects"),
                      state: projectKey === null ? ("on" as const) : ("off" as const),
                    },
                    ...board.projects.map((candidate) => ({
                      id: `project:${candidate.projectKey}`,
                      title: candidate.label,
                      state:
                        candidate.projectKey === projectKey ? ("on" as const) : ("off" as const),
                    })),
                  ]}
                  onSelect={(id) =>
                    setProjectKey(id === "all" ? null : id.slice("project:".length))
                  }
                />
              </ScrollView>
              <SegmentedControl
                role="tab"
                selected={lane}
                onSelect={setLane}
                options={LANES.map((value) => ({
                  value,
                  label: `${boardLaneLabel(t, value)} ${
                    board.projection.lanes[value].filter((card) => card.task !== null).length
                  }`,
                }))}
              />
            </View>
            {cards.length === 0 ? (
              <Text className="py-10 text-center text-foreground-muted">
                {t("No tasks in this lane")}
              </Text>
            ) : (
              cards.map((card) => (
                <BoardCardRow
                  key={card.key}
                  card={card}
                  onPress={() => {
                    if (card.task) navigation.navigate("BoardTask", { taskId: card.task.id });
                  }}
                />
              ))
            )}
          </ScreenScrollView>
        ) : board.status === "loading" ? (
          <View className="flex-1 items-center justify-center">
            <AppActivityIndicator />
          </View>
        ) : (
          <View className="flex-1 justify-center p-6">
            <EmptyState
              title={t("Board unavailable")}
              detail={t(
                "Connect to a computer running T3 Extend 0.1.17-1.17 or later to use its board.",
              )}
            />
          </View>
        )}
      </ScreenContent>
    </View>
  );
}

function BoardCardRow({
  card,
  onPress,
}: {
  readonly card: BoardCard;
  readonly onPress: () => void;
}) {
  const t = useT();
  const status =
    card.enrichmentStatus?.state === "pending"
      ? t("Organizing…")
      : card.enrichmentStatus?.state === "failed"
        ? t("Auto-organize failed")
        : boardRunStatusLabel(t, card.runStatus);
  const ask = boardCardAsk(card);
  const meta = [
    card.code,
    card.taskKind ? boardTaskKindLabel(t, card.taskKind) : null,
    card.projectLabel,
  ].filter((part) => part !== null);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[card.title, ...meta, status, ask].filter(Boolean).join(", ")}
      onPress={onPress}
      className="gap-1.5 rounded-2xl bg-secondary p-4 active:opacity-70"
    >
      <Text textRole="caption" numberOfLines={1} className="text-foreground-muted">
        {meta.join(" · ")}
      </Text>
      <Text className="font-t3-medium" numberOfLines={3}>
        {card.title}
      </Text>
      {card.description.trim() ? (
        <Text textRole="footnote" numberOfLines={2} className="text-foreground-muted">
          {card.description.trim()}
        </Text>
      ) : null}
      {status ? (
        <Text textRole="caption" className="font-t3-medium text-foreground-secondary">
          {status}
        </Text>
      ) : null}
      {ask !== null ? (
        <Text textRole="footnote" numberOfLines={2}>
          {ask}
        </Text>
      ) : null}
    </Pressable>
  );
}

function QuickCapture({
  environmentId,
  projects,
  project,
  onCaptured,
}: {
  readonly environmentId: ReturnType<typeof useBoard>["environmentId"];
  readonly projects: ReturnType<typeof useBoard>["projects"];
  readonly project: ReturnType<typeof useBoard>["projects"][number] | null;
  readonly onCaptured: () => void;
}) {
  const t = useT();
  const capture = useAtomCommand(boardCommands.quickCapture, { reportFailure: false });
  const [text, setText] = useState("");
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const submit = async () => {
    const rawText = text.trim();
    if (rawText.length === 0 || environmentId === null || pending) return;
    setPending(true);
    setFailed(false);
    const result = await capture({
      environmentId,
      input: {
        rawText,
        ...(project ? { projectKey: project.projectKey, projectLabel: project.label } : {}),
        knownProjects: projects
          .slice(0, 200)
          .map((known) => ({ projectKey: known.projectKey, label: known.label })),
      },
    });
    setPending(false);
    if (result._tag === "Success") {
      setText("");
      Keyboard.dismiss();
      onCaptured();
    } else if (!isAtomCommandInterrupted(result)) setFailed(true);
  };
  return (
    <View className="gap-2">
      <AppTextInput
        multiline
        value={text}
        onChangeText={setText}
        maxLength={12_000}
        accessibilityLabel={t("Quick capture")}
        placeholder={t("Jot down a task…")}
        className="max-h-40 min-h-12 px-4 py-3"
      />
      {failed ? (
        <Text accessibilityRole="alert" textRole="footnote" className="text-danger-foreground">
          {t("Could not save the task. Check the connection and try again.")}
        </Text>
      ) : null}
      <View className="flex-row justify-end">
        <Button
          size="compact"
          label={t("Capture")}
          loading={pending}
          disabled={text.trim().length === 0}
          onPress={() => void submit()}
        />
      </View>
    </View>
  );
}
