// fork: who does what in the picked crew, and on which model, for this draft only.
import { StackActions, useNavigation } from "@react-navigation/native";
import type { EnvironmentId, ForkCrew, ModelSelection } from "@t3tools/contracts";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { ListFilterMenu } from "../../features/layout/workspace/ListFilterMenu";
import { useT } from "../../hooks/useT";
import { useEnvironmentServerConfig } from "../../state/entities";
import { updateComposerDraftSettings } from "../../state/use-composer-drafts";
import { formatBotModelSelectionLabel, openBotModelPicker } from "../bot/botModelPickerStore";
import { setBoardDraftCrewMemberModel } from "./boardDraftLinkStore";

export function BoardDraftCrewRoles(props: {
  readonly requestId: string;
  readonly draftKey: string;
  /** The computer the chat starts on, whose models the crew runs on. */
  readonly environmentId: EnvironmentId;
  readonly crew: ForkCrew;
  /** The draft's own model: the owner is the chat itself. */
  readonly ownerModel: ModelSelection | null;
}) {
  const t = useT();
  const navigation = useNavigation();
  const serverConfig = useEnvironmentServerConfig(props.environmentId);
  const { requestId, draftKey, environmentId, ownerModel } = props;
  const [owner, ...members] = props.crew.roles;

  const pickModel = (
    selectedModel: ModelSelection | null,
    onChange: (next: ModelSelection) => void,
  ) => {
    openBotModelPicker({ environmentId, selectedModel, onChange });
    navigation.dispatch(StackActions.push("BotModelPicker"));
  };
  const label = (selection: ModelSelection | null) =>
    formatBotModelSelectionLabel(selection, serverConfig, t("Automatic"));

  return (
    <View className="mt-2 gap-2">
      {owner ? (
        <View className="flex-row items-center justify-between gap-3">
          <Text className="shrink-0 text-xs text-foreground" numberOfLines={1}>
            {owner.handle} · {t("Owner")}
          </Text>
          <View className="min-w-0 shrink">
            <Chip
              size="small"
              label={label(ownerModel)}
              trailingIcon="chevron.right"
              accessibilityLabel={`${owner.handle}, ${label(ownerModel)}`}
              onPress={() =>
                pickModel(ownerModel, (modelSelection) =>
                  updateComposerDraftSettings(draftKey, { modelSelection }),
                )
              }
            />
          </View>
        </View>
      ) : null}
      {members.map(({ handle, modelSelection }) => (
        <View key={handle} className="flex-row items-center justify-between gap-3">
          <Text className="shrink-0 text-xs text-foreground" numberOfLines={1}>
            {handle}
          </Text>
          <View className="min-w-0 shrink">
            <ListFilterMenu
              label={label(modelSelection)}
              accessibilityLabel={`${handle}, ${label(modelSelection)}`}
              actions={[
                {
                  id: "automatic",
                  title: t("Automatic"),
                  state: modelSelection === null ? "on" : "off",
                },
                { id: "pick", title: t("Select a model") },
              ]}
              onSelect={(id) =>
                id === "automatic"
                  ? setBoardDraftCrewMemberModel(requestId, handle, null)
                  : pickModel(modelSelection, (next) =>
                      setBoardDraftCrewMemberModel(requestId, handle, next),
                    )
              }
            />
          </View>
        </View>
      ))}
    </View>
  );
}
