// fork: mobile draft-chat banner displaying the attached board task card with expandable brief and detach button.
import { buildBoardTaskBriefMarkdown } from "@t3tools/client-runtime/fork/board/boardTasks";
import type { EnvironmentId, ForkCrew, ModelSelection } from "@t3tools/contracts";
import { buildCrewBrief, resolveCrewOwnerModel } from "@t3tools/shared/forkCrew";
import { useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useMarkdownPreviewStyles } from "../../features/files/FileMarkdownPreview";
import { ListFilterMenu } from "../../features/layout/workspace/ListFilterMenu";
import { useT } from "../../hooks/useT";
import { cn } from "../../lib/cn";
import type { ModelOption } from "../../lib/modelOptions";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { BoardDraftCrewRoles } from "./BoardDraftCrewRoles";
import {
  detachBoardTaskFromDraft,
  setBoardDraftCrew,
  useAttachedBoardTask,
} from "./boardDraftLinkStore";
import { useForkBoardSnapshot } from "./boardStore";
import { boardTaskKindBadgeClasses, boardTaskKindLabel } from "./boardTaskMeta";
import { changeCrewDraftModel, findCrewOwnerSelection } from "./crewDraftModel";

export function ForkBoardDraftCardBanner(props: {
  readonly requestId: string | null | undefined;
  readonly draftKey: string | null;
  readonly environmentId: EnvironmentId | null;
  readonly selectedModel: ModelSelection | null;
  readonly modelOptions: ReadonlyArray<ModelOption>;
}) {
  const t = useT();
  const attached = useAttachedBoardTask(props.requestId);
  const [expanded, setExpanded] = useState(false);
  const markdownStyles = useMarkdownPreviewStyles();

  const { snapshot } = useForkBoardSnapshot(attached?.masterEnvironmentId ?? null);

  const { requestId, draftKey, modelOptions } = props;
  if (attached === null || !requestId) return null;
  const kindStyle = attached.taskKind ? boardTaskKindBadgeClasses(attached.taskKind) : null;
  // Absent on hosts older than saved crews.
  const crews = snapshot?.crews ?? [];
  const crew = attached.crew ?? null;
  const ownerModelMissing =
    crew !== null &&
    resolveCrewOwnerModel(crew) !== null &&
    findCrewOwnerSelection(crew, modelOptions) === null;
  const noCrewLabel = t("None", undefined, "board crew");
  const taskBrief = buildBoardTaskBriefMarkdown(attached);

  const changeModel = (next: ForkCrew | null) =>
    draftKey === null
      ? null
      : changeCrewDraftModel(
          draftKey,
          attached.crewModel ?? null,
          next === null ? null : findCrewOwnerSelection(next, modelOptions),
        );
  const chooseCrew = (next: ForkCrew | null) =>
    setBoardDraftCrew(requestId, next, changeModel(next));
  const detach = () => {
    changeModel(null);
    detachBoardTaskFromDraft(requestId);
  };

  return (
    <View className="mx-1 mb-2 rounded-2xl border border-border-subtle bg-grouped-card px-3 py-2.5">
      <View className="flex-row items-center gap-2">
        <SymbolView name="rectangle.3.group" size={14} tintColorClassName="accent-icon-muted" />
        <Text className="shrink-0 font-mono text-xs text-foreground-muted">{attached.code}</Text>
        {attached.taskKind !== null && kindStyle !== null ? (
          <View className={cn("rounded px-1.5 py-0.5", kindStyle.container)}>
            <Text className={cn("font-t3-medium text-2xs", kindStyle.text)}>
              {boardTaskKindLabel(attached.taskKind, t)}
            </Text>
          </View>
        ) : null}
        <Text className="min-w-0 flex-1 font-t3-medium text-xs text-foreground" numberOfLines={1}>
          {attached.title}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={expanded ? t("Hide details") : t("View details")}
          hitSlop={8}
          onPress={() => setExpanded((prev) => !prev)}
          className="px-1 py-0.5 active:opacity-70"
        >
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={14}
            tintColorClassName="accent-icon-muted"
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("Detach task")}
          hitSlop={8}
          onPress={detach}
          className="px-1 py-0.5 active:opacity-70"
        >
          <SymbolView name="xmark" size={14} tintColorClassName="accent-icon-muted" />
        </Pressable>
      </View>

      <View className="mt-1 flex-row items-center justify-between gap-2">
        <Text className="text-2xs text-foreground-muted">{t("Links to this task when sent")}</Text>
        {attached.attachments.length > 0 ? (
          <View className="flex-row items-center gap-1">
            <SymbolView name="paperclip" size={11} tintColorClassName="accent-icon-muted" />
            <Text className="text-2xs text-foreground-muted">
              {t("{count} attachments", { count: attached.attachments.length })}
            </Text>
          </View>
        ) : null}
      </View>

      {crews.length > 0 || crew !== null ? (
        <View className="mt-2 flex-row items-center justify-between gap-3">
          <Text className="font-t3-medium text-xs text-foreground">{t("Crew")}</Text>
          <ListFilterMenu
            label={crew?.name ?? noCrewLabel}
            accessibilityLabel={t("Choose a crew")}
            active={crew !== null}
            actions={[
              { id: "none", title: noCrewLabel, state: crew === null ? "on" : "off" },
              ...crews.map((candidate) => ({
                id: `crew:${candidate.id}`,
                title: candidate.name,
                subtitle: candidate.roles.map((role) => role.handle).join(", "),
                state: candidate.id === crew?.id ? ("on" as const) : ("off" as const),
              })),
            ]}
            onSelect={(id) =>
              chooseCrew(crews.find((candidate) => `crew:${candidate.id}` === id) ?? null)
            }
          />
        </View>
      ) : null}
      {crew !== null && draftKey !== null && props.environmentId !== null ? (
        <BoardDraftCrewRoles
          requestId={requestId}
          draftKey={draftKey}
          environmentId={props.environmentId}
          crew={crew}
          ownerModel={props.selectedModel}
        />
      ) : null}
      {ownerModelMissing ? (
        <Text className="mt-1 text-2xs text-foreground-muted">
          {t("The owner's model is not available on this host, so the current model stays.")}
        </Text>
      ) : null}

      {expanded ? (
        <View className="mt-2 max-h-48 border-t border-border-subtle pt-2">
          <SelectableMarkdownText
            markdown={crew ? `${buildCrewBrief(crew)}\n\n---\n${taskBrief}` : taskBrief}
            textStyle={markdownStyles.nativeTextStyle}
          />
        </View>
      ) : null}
    </View>
  );
}
