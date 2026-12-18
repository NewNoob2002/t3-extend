// fork: use a native modal so the preview stays readable with a narrow keyboard viewport.
import { useAtomValue } from "@effect/atom-react";
import { useNavigation, useIsFocused } from "@react-navigation/native";
import {
  canEnhanceDraft,
  createDraftEnhancement,
  draftEnhancementView,
} from "@t3tools/client-runtime/fork/draftEnhancement";
import type { EnvironmentId, ProjectId, ServerSettings } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useState, useSyncExternalStore, type RefObject } from "react";
import { Modal, ScrollView, View } from "react-native";
import type { ComposerEditorHandle } from "../components/ComposerEditor";
import { ComposerInlineControl } from "../components/ComposerToolbar";
import { AppText as Text } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { useT } from "../hooks/useT";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import { getComposerDraftSnapshot, setComposerDraftText } from "../state/use-composer-drafts";

interface Props {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly draftKey: string;
  readonly text: string;
  readonly settings: ServerSettings;
  readonly editor: RefObject<ComposerEditorHandle | null>;
  readonly readResetGeneration: () => number;
}

export function DraftEnhancement(props: Props) {
  const allowed = useAtomValue(serverEnvironment.enhanceDraft.permissionAtom(props.environmentId));
  const focused = useIsFocused();
  return focused && allowed && canEnhanceDraft(props.text) ? <DraftControl {...props} /> : null;
}

function DraftControl(props: Props) {
  const { text, environmentId, projectId, draftKey } = props;
  const t = useT();
  const navigation = useNavigation();
  const enhance = useAtomCommand(serverEnvironment.enhanceDraft, { reportFailure: false });
  const [controller] = useState(createDraftEnhancement);
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const view = draftEnhancementView(state, text, t);
  const read = () => (navigation.isFocused() ? getComposerDraftSnapshot(draftKey).text : null);
  const start = () => {
    void controller.start(text, async (signal) => {
      await props.editor.current?.flushPendingInput();
      if (signal.aborted || read() !== text) return null;
      const result = await enhance({ environmentId, input: { text, projectId } }, { signal });
      return result._tag === "Success" ? result.value.text : null;
    });
  };
  const replace = async () => {
    const generation = props.readResetGeneration();
    await props.editor.current?.flushPendingInput();
    if (generation !== props.readResetGeneration()) return;
    controller.replace(state, read(), (replacement) => setComposerDraftText(draftKey, replacement));
  };
  return (
    <>
      <ComposerInlineControl
        iconOnly
        showChevron={false}
        minTouchWidth={40}
        label={view.label}
        icon={view.undo ? "arrow.uturn.backward" : "pencil"}
        onPress={view.undo ? () => void replace() : start}
      />
      {view.open ? (
        <Modal transparent animationType="fade" onRequestClose={controller.dismiss}>
          <View className="flex-1 items-center justify-center bg-black/40 px-5 py-12">
            <View className="max-h-full w-full max-w-lg gap-4 rounded-3xl bg-screen p-5">
              <View className="gap-1">
                <Text accessibilityRole="header" className="text-lg font-t3-bold text-foreground">
                  {t("Draft preview")}
                </Text>
                <Text numberOfLines={1} className="text-xs text-foreground-muted">
                  {t("Text generation model · {model}", {
                    model: resolveProjectSettings(props.settings, projectId).settings
                      .textGenerationModelSelection.model,
                  })}
                </Text>
              </View>
              <ScrollView className="shrink" keyboardShouldPersistTaps="handled">
                {view.message ? (
                  <Text accessibilityLiveRegion="polite" className="text-sm text-foreground-muted">
                    {view.message}
                  </Text>
                ) : null}
                {view.preview ? (
                  <View className="gap-4">
                    <Text selectable className="text-base text-foreground">
                      {view.preview.revised}
                    </Text>
                    <View className="gap-1 rounded-xl bg-subtle p-3">
                      <Text className="text-xs font-t3-medium text-foreground-muted">
                        {t("Original draft")}
                      </Text>
                      <Text selectable className="text-sm text-foreground-muted">
                        {view.preview.original}
                      </Text>
                    </View>
                  </View>
                ) : null}
              </ScrollView>
              <View className="flex-row flex-wrap justify-end gap-2">
                <Button
                  tone="text"
                  label={state.phase === "unchanged" ? t("Close") : t("Cancel")}
                  onPress={controller.dismiss}
                />
                {view.retry ? <Button tone="primary" label={t("Retry")} onPress={start} /> : null}
                {view.preview ? (
                  <Button
                    tone="primary"
                    label={t("Apply to draft")}
                    onPress={() => void replace()}
                  />
                ) : null}
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}
