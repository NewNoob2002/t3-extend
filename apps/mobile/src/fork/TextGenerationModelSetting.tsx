// fork: one model for titles and draft edits, using the Threads page’s scoped settings writer.
import { useAtomValue } from "@effect/atom-react";
import { isProviderTextGenerationCapable, type ServerSettingsPatch } from "@t3tools/contracts";
import { useState } from "react";
import { CatalogPicker } from "../features/settings/CatalogPicker";
import { SettingsRow } from "../features/settings/components/SettingsRow";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import {
  managedSettingReason,
  type ScopedMobileSettingsTarget,
} from "../features/settings/settings-scoped-server";
import { useT } from "../hooks/useT";
import { buildModelOptions } from "../lib/modelOptions";
import { serverEnvironment } from "../state/server";

interface Props {
  targets: readonly ScopedMobileSettingsTarget[];
  disabled: boolean;
  write: (patch: ServerSettingsPatch) => void;
}

export function TextGenerationModelSetting(props: Props) {
  const t = useT();
  const [target] = props.targets;
  if (props.targets.length !== 1 || !target) {
    return (
      <SettingsSection title={t("Text generation")}>
        <SettingsRow
          icon="pencil"
          disabled
          label={t("Text generation model")}
          value={t("Select one environment or project to choose a model.")}
          valuePosition="below"
        />
      </SettingsSection>
    );
  }
  return <ModelSetting {...props} target={target} />;
}

function ModelSetting({
  target,
  targets,
  disabled,
  write,
}: Props & { target: ScopedMobileSettingsTarget }) {
  const t = useT();
  const { environmentId } = target.environment;
  const config = useAtomValue(serverEnvironment.configValueAtom(environmentId));
  const selection = target.settings.textGenerationModelSelection;
  const [open, setOpen] = useState(false);
  const footer =
    managedSettingReason(targets, ["textGenerationModelSelection"]) ??
    t("Used for draft enhancement and thread titles.");
  const expanded = open && !disabled && !!config;
  const choices = expanded
    ? buildModelOptions(
        {
          ...config,
          providers: config.providers.filter(isProviderTextGenerationCapable).map((provider) => ({
            ...provider,
            models: provider.models.filter((model) => model.supportsTextGeneration !== false),
          })),
        },
        null,
        undefined,
        target.projectId,
      )
    : [];
  return (
    <>
      <SettingsSection title={t("Text generation")} footer={footer}>
        <SettingsRow
          icon="pencil"
          disabled={disabled || !config}
          label={t("Text generation model")}
          value={selection.model}
          valuePosition="below"
          onPress={() => setOpen(!open)}
        />
      </SettingsSection>
      {expanded ? (
        <CatalogPicker
          items={choices.map((option) => ({
            id: option.key,
            name: option.label,
            provider: option.providerLabel,
            ...option.selection,
          }))}
          value={selection.instanceId + ":" + selection.model}
          searchLabel={t("Search models")}
          placeholder={t("Search models")}
          empty={t("No matching models")}
          showAllLabel={(count) => t("Show all models ({count})", { count })}
          describe={(entry) => entry.provider}
          onChange={({ instanceId, model }) => {
            setOpen(false);
            if (instanceId !== selection.instanceId || model !== selection.model) {
              write({ textGenerationModelSelection: { instanceId, model } });
            }
          }}
        />
      ) : null}
    </>
  );
}
