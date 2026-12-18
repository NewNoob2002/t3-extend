// fork: one model for titles and draft edits, using the Threads page’s scoped settings writer.
import { useAtomValue } from "@effect/atom-react";
import {
  isProviderTextGenerationCapable,
  ProviderInstanceId,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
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
import { useAtomCommand } from "../state/use-atom-command";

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

type Choice = {
  id: string;
  name: string;
  provider: string;
  instanceId: ProviderInstanceId;
  model: string;
};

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
  const canList = useAtomValue(
    serverEnvironment.listTextGeneratorModels.permissionAtom(environmentId),
  );
  const list = useAtomCommand(serverEnvironment.listTextGeneratorModels, { reportFailure: false });
  const [catalog, setCatalog] = useState<{ choices: Choice[]; failed: boolean } | null>(null);
  const [loading, setLoading] = useState(false);
  const open = async () => {
    setLoading(true);
    const generators = Object.entries(target.settings.textGenerators).filter(
      ([, config]) => config.enabled,
    );
    const results = await Promise.all(
      generators.map(async ([key, config]) => {
        const instanceId = ProviderInstanceId.make(key);
        const result = await list({ environmentId, input: { id: instanceId } });
        if (result._tag !== "Success") return null;
        return result.value.models.map(({ id, name }) => ({
          id: instanceId + ":" + id,
          name,
          provider: config.label ?? instanceId,
          instanceId,
          model: id,
        }));
      }),
    );
    setCatalog({
      choices: results.flatMap((result) => result ?? []),
      failed: results.includes(null),
    });
    setLoading(false);
  };
  const footer =
    managedSettingReason(targets, ["textGenerationModelSelection"]) ??
    t("Used for draft enhancement and thread titles.");
  const expanded = catalog && !disabled && canList;
  const choices =
    expanded && config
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
        ).map((option) => ({
          id: option.key,
          name: option.label,
          provider: option.providerLabel,
          instanceId: option.selection.instanceId,
          model: option.selection.model,
        }))
      : [];
  return (
    <>
      <SettingsSection
        title={t("Text generation")}
        footer={
          expanded && catalog.failed ? t("Some generators could not list their models.") : footer
        }
      >
        <SettingsRow
          icon="pencil"
          disabled={disabled || !canList || loading}
          label={t("Text generation model")}
          value={loading ? t("Loading the model list.") : selection.model}
          valuePosition="below"
          onPress={expanded ? () => setCatalog(null) : () => void open()}
        />
      </SettingsSection>
      {expanded ? (
        <CatalogPicker
          items={[...choices, ...catalog.choices]}
          value={selection.instanceId + ":" + selection.model}
          searchLabel={t("Search models")}
          placeholder={t("Search models")}
          empty={t("No matching models")}
          showAllLabel={(count) => t("Show all models ({count})", { count })}
          describe={(entry) => entry.provider}
          onChange={({ instanceId, model }) => {
            setCatalog(null);
            if (instanceId !== selection.instanceId || model !== selection.model) {
              write({ textGenerationModelSelection: { instanceId, model } });
            }
          }}
        />
      ) : null}
    </>
  );
}
