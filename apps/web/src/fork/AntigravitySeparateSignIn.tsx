// fork: the default Antigravity instance signs in with the agy CLI's own login, which holds one account.
import type { ProviderInstanceConfig } from "@t3tools/contracts";

import { SettingsRow } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { useT } from "../hooks/useT";
import { ensureLocalApi } from "../localApi";

export function AntigravitySeparateSignIn({
  readOnly,
  onConfirm,
}: {
  readonly readOnly: boolean;
  readonly onConfirm: () => void;
}) {
  const t = useT();
  return (
    <SettingsRow
      title={t("Multiple accounts")}
      description={t(
        "This instance uses the agy CLI's sign-in on this machine, which holds one account. Use a separate sign-in to choose another account or save several.",
      )}
      control={
        <Button
          size="sm"
          variant="outline"
          disabled={readOnly}
          onClick={() => {
            void ensureLocalApi()
              .dialogs.confirm(
                t(
                  "Use a separate sign-in? Running threads on this instance stop, and you sign in to Google again here. The agy CLI keeps its own sign-in.",
                ),
              )
              .then((confirmed) => {
                if (confirmed) onConfirm();
              });
          }}
        >
          {t("Use separate sign-in")}
        </Button>
      }
    />
  );
}

export const withSeparateAntigravitySignIn = (
  instance: ProviderInstanceConfig,
): ProviderInstanceConfig => ({
  ...instance,
  config: { ...(instance.config as Record<string, unknown> | undefined), loginSource: "profile" },
});
