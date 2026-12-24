// fork: search on submit so a long tool history is read only when requested.
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { toolFindLabel } from "@t3tools/client-runtime/i18n";
import {
  EnvironmentId,
  MessageId,
  ThreadId,
  type OrchestrationV2SearchThreadInput,
} from "@t3tools/contracts";
import { useState } from "react";
import { Keyboard, Pressable, View } from "react-native";
import { AppBar } from "../components/ui/AppBar";
import { AppText as Text, AppTextInput } from "../components/ui/AppText";
import { IconButton } from "../components/ui/IconButton";
import { Button } from "../components/ui/Button";
import { ScreenContent } from "../components/ui/ScreenContent";
import { ScreenScrollView } from "../components/ui/ScreenScrollView";
import { requestThreadMessageJump } from "../features/threads/threadMessageJump";
import { useT } from "../hooks/useT";
import { orchestrationEnvironment } from "../state/orchestration";
import { useEnvironmentQuery } from "../state/query";

type Props = StaticScreenProps<{ environmentId: string; threadId: string }>;
type Source = OrchestrationV2SearchThreadInput["toolSource"];

export function ThreadFindRouteScreen({ route }: Props) {
  const t = useT();
  const navigation = useNavigation();
  const ref = scopeThreadRef(
    EnvironmentId.make(route.params.environmentId),
    ThreadId.make(route.params.threadId),
  );
  const [text, setText] = useState("");
  const [source, setSource] = useState<Source>();
  const [request, setRequest] = useState<OrchestrationV2SearchThreadInput | null>(null);
  const result = useEnvironmentQuery(
    request && request.threadId === ref.threadId
      ? orchestrationEnvironment.threadFind({ environmentId: ref.environmentId, input: request })
      : null,
  );
  const data = result.successResult?.value;
  const match = data?.match;
  const submit = () => {
    const query = text.trim();
    if (!query || result.isPending) return;
    Keyboard.dismiss();
    if (request && request.index === 0) result.refresh();
    else
      setRequest({
        threadId: ref.threadId,
        query,
        index: 0,
        ...(source ? { toolSource: source, skills: [] } : { includeSnippet: true }),
      });
  };
  const step = (delta: number) => {
    if (!request || !data || data.totalMatches < 2) return;
    setRequest({
      ...request,
      index: (data.activeIndex + delta + data.totalMatches) % data.totalMatches,
    });
  };
  const close = () => {
    if (navigation.canGoBack()) navigation.goBack();
  };
  const scopes = [
    [undefined, t("Messages", undefined, "find scope")],
    ["command", t("Commands", undefined, "find scope")],
    ["result", t("Tool results")],
  ] as const;
  return (
    <View className="flex-1">
      <AppBar title={t("Find in thread")} onBack={close} hideBottomBorder />
      <ScreenContent>
        <ScreenScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerClassName="gap-4 px-4 py-4"
        >
          <View className="flex-row gap-1 rounded-xl bg-secondary p-1">
            {scopes.map(([value, label]) => (
              <Pressable
                key={value ?? "message"}
                accessibilityRole="radio"
                accessibilityState={{ checked: source === value }}
                onPress={() => {
                  if (value !== source) {
                    setSource(value);
                    setRequest(null);
                  }
                }}
                className={
                  source === value
                    ? "min-h-11 flex-1 items-center justify-center rounded-lg bg-screen"
                    : "min-h-11 flex-1 items-center justify-center"
                }
              >
                <Text className="text-center font-t3-medium">{label}</Text>
              </Pressable>
            ))}
          </View>
          <View className="flex-row items-center gap-2">
            <View className="min-w-0 flex-1 rounded-xl bg-secondary px-3">
              <AppTextInput
                autoFocus
                accessibilityLabel={t("Find in thread")}
                placeholder={t("Find in thread")}
                value={text}
                maxLength={200}
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                returnKeyType="search"
                onSubmitEditing={submit}
                onChangeText={(value) => {
                  setText(value);
                  setRequest(null);
                }}
                className="min-h-11 text-foreground"
              />
            </View>
            <Button
              label={t("Search")}
              onPress={submit}
              disabled={!text.trim()}
              loading={result.isPending}
              tone="primary"
            />
          </View>
          {result.error ? <Text accessibilityRole="alert">{t("Search failed")}</Text> : null}
          {data && !match ? (
            <Text accessibilityLiveRegion="polite">{t("No matches in this thread")}</Text>
          ) : null}
          {data && match ? (
            <>
              <View className="flex-row items-center justify-between gap-2">
                <IconButton
                  accessibilityLabel={t("Previous match")}
                  icon="chevron.left"
                  disabled={data.totalMatches < 2}
                  onPress={() => step(-1)}
                />
                <Text accessibilityLiveRegion="polite">
                  {data.activeIndex + 1}/{data.totalMatches}
                </Text>
                <IconButton
                  accessibilityLabel={t("Next match")}
                  icon="chevron.right"
                  disabled={data.totalMatches < 2}
                  onPress={() => step(1)}
                />
              </View>
              <View className="gap-3 rounded-xl bg-secondary p-4">
                <Text className="font-t3-medium">{toolFindLabel(t, match.tool)}</Text>
                <Text selectable>{match.snippet}</Text>
                <Button
                  label={t("Jump to match")}
                  fullWidth
                  tone="primary"
                  onPress={() => {
                    requestThreadMessageJump(scopedThreadKey(ref), MessageId.make(match.entryId), {
                      runId: match.runId,
                      ...(match.tool ? { toolOrdinal: match.tool.ordinal } : {}),
                    });
                    close();
                  }}
                />
              </View>
            </>
          ) : null}
        </ScreenScrollView>
      </ScreenContent>
    </View>
  );
}
