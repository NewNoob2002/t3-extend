// fork: opens the project board from the top of the thread list.
import { useNavigation } from "@react-navigation/native";
import { View } from "react-native";

import { Chip } from "../../components/ui/Chip";
import { useT } from "../../hooks/useT";

export function BoardHomeEntry() {
  const t = useT();
  const navigation = useNavigation();
  return (
    <View className="flex-row px-4 pb-2">
      <Chip
        label={t("Project board")}
        icon="square.grid.2x2"
        trailingIcon="chevron.right"
        onPress={() => navigation.navigate("Board")}
      />
    </View>
  );
}
