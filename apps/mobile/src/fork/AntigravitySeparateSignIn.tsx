// fork: the default Antigravity instance signs in with the agy CLI's own login, which holds one account.
import type { ServerProvider } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import * as Dialog from "../components/ui/Dialog";
import { AppText as Text } from "../components/ui/AppText";
import { ListActionRow } from "../components/ui/ListActionRow";
import { useProviderInstanceMutation } from "../features/settings/ClaudeAccounts";
import type { SettingsTarget } from "../features/settings/settings-environment-filter";
import { useT } from "../hooks/useT";

export function AntigravitySeparateSignIn({
  environment,
  provider,
}: {
  readonly environment: SettingsTarget;
  readonly provider: ServerProvider;
}) {
  const t = useT();
  const gt = useGT();
  const { run, pending, error } = useProviderInstanceMutation(environment, "Antigravity");
  if (!provider.auth.sharedLogin) return null;
  const instanceId = provider.instanceId;
  const instance = environment.serverConfig.settings.providerInstances[instanceId] ?? {
    driver: provider.driver,
    enabled: provider.enabled,
  };
  return (
    <View className="border-t border-border-subtle">
      <View className="px-4 pt-3">
        <Text textRole="footnote" className="text-foreground-muted">
          {t(
            "This instance uses the agy CLI's sign-in on this machine, which holds one account. Use a separate sign-in to choose another account or save several.",
          )}
        </Text>
        {error === null ? null : (
          <Text textRole="footnote" className="text-danger-foreground">
            {error}
          </Text>
        )}
      </View>
      <ListActionRow
        label={t("Use separate sign-in")}
        icon="person.crop.circle"
        loading={pending}
        onPress={() =>
          Dialog.alert(
            t(
              "Use a separate sign-in? Running threads on this instance stop, and you sign in to Google again here. The agy CLI keeps its own sign-in.",
            ),
            undefined,
            [
              { text: gt`Cancel`, style: "cancel" },
              {
                text: t("Use separate sign-in"),
                onPress: () => {
                  void run({
                    operation: "upsert",
                    instanceId,
                    instance: {
                      ...instance,
                      config: {
                        ...(instance.config as Record<string, unknown> | undefined),
                        loginSource: "profile",
                      },
                    },
                  });
                },
              },
            ],
          )
        }
      />
    </View>
  );
}
