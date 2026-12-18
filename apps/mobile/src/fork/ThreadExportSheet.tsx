// fork: share a local Markdown file through the native attachment flow.
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { exportThreadMarkdown } from "@t3tools/client-runtime/fork/threadMarkdown";
import { AuthOrchestrationReadScope, type ScopedThreadRef } from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";

import { AppText } from "../components/ui/AppText";
import { Button } from "../components/ui/Button";
import { ScreenContent } from "../components/ui/ScreenContent";
import { SheetHeader } from "../components/ui/SheetHeader";
import { SheetPane } from "../components/ui/SheetPane";
import { SheetScrollView } from "../components/ui/SheetScrollView";
import { ThemedSwitch } from "../components/ui/ThemedSwitch";
import { useT } from "../hooks/useT";
import { shareGeneratedAttachment } from "../lib/attachmentDownload";
import { useQuietThreadShell } from "../state/entities";
import { orchestrationEnvironment } from "../state/orchestration";
import { useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";

export function ThreadExportSheet({ route }: StaticScreenProps<ScopedThreadRef>) {
  const navigation = useNavigation();
  const thread = route.params;
  const t = useT();
  const canRead = useEnvironmentScope(thread.environmentId, AuthOrchestrationReadScope);
  const title = useQuietThreadShell(canRead ? thread : null)?.title;
  const load = useAtomCommand(orchestrationEnvironment.threadTranscript, {
    reportFailure: false,
    reportDefect: false,
  });
  const [includeWork, setIncludeWork] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = useRef<AbortController | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- abort the HTTP read before dismissing the native sheet
  useEffect(() => {
    if (!canRead) return;
    const abort = () => pending.current?.abort();
    const unsubscribe = navigation.addListener("beforeRemove", abort);
    return () => {
      unsubscribe();
      abort();
    };
  }, [navigation, canRead]);

  const close = () => {
    pending.current?.abort();
    navigation.goBack();
  };
  const share = async () => {
    if (!canRead || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true);
    setError(null);
    const failure = await exportThreadMarkdown({
      thread,
      t,
      load,
      includeWork,
      signal: controller.signal,
      save: (name, contents) =>
        shareGeneratedAttachment({
          bytes: new TextEncoder().encode(contents),
          attachment: { name, mimeType: "text/markdown" },
          signal: controller.signal,
        }),
    });
    pending.current = null;
    setBusy(false);
    if (controller.signal.aborted) return;
    if (failure) setError(failure);
    else if (navigation.isFocused()) navigation.goBack();
  };

  return (
    <SheetPane>
      <SheetHeader presentation="native" title={t("Export as Markdown")} onCancel={close} />
      <ScreenContent>
        <SheetScrollView contentContainerClassName="gap-5 px-5 pt-4">
          {title ? (
            <AppText numberOfLines={2} className="font-medium text-foreground">
              {title}
            </AppText>
          ) : null}
          <AppText className="text-sm leading-normal text-foreground-secondary">
            {t("Export all messages and plans. Check for sensitive information before sharing.")}
          </AppText>
          <View className="flex-row items-center gap-3">
            <View className="flex-1 gap-1">
              <AppText className="text-foreground">{t("Include work log")}</AppText>
              <AppText className="text-sm text-foreground-muted">
                {t("Adds progress updates, commands, file names, searches and tool names.")}
              </AppText>
            </View>
            <ThemedSwitch
              value={includeWork}
              onValueChange={setIncludeWork}
              accessibilityLabel={t("Include work log")}
              disabled={busy}
            />
          </View>
          {!canRead || error ? (
            <AppText accessibilityRole="alert" className="text-sm text-danger-foreground">
              {canRead ? error : t("Read access to this thread is required.")}
            </AppText>
          ) : null}
          <Button
            label={busy ? t("Preparing export…") : t("Save or share")}
            tone="primary"
            loading={busy}
            disabled={!canRead || busy}
            fullWidth
            onPress={() => void share()}
          />
        </SheetScrollView>
      </ScreenContent>
    </SheetPane>
  );
}
