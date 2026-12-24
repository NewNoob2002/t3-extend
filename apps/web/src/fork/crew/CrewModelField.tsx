// fork: one crew role's model and effort, reusing the settings pickers. null is "Automatic".
import type { EnvironmentId, ModelSelection } from "@t3tools/contracts";
import { createModelSelection, pickModelSelection } from "@t3tools/shared/model";

import { ProviderModelPicker } from "../../components/chat/ProviderModelPicker";
import { TraitsPicker } from "../../components/chat/TraitsPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useT } from "../../hooks/useT";
import { getCustomModelOptionsByInstance } from "../../modelSelection";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useEnvironmentProviders } from "../../state/environments";

export function CrewModelField({
  environmentId,
  selection,
  onChange,
}: {
  readonly environmentId: EnvironmentId;
  readonly selection: ModelSelection | null;
  readonly onChange: (selection: ModelSelection | null) => void;
}) {
  const t = useT();
  const settings = useEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const entries = providerInstanceEntriesFor(providers, settings, null);
  const selectedEntry = entries.find((entry) => entry.instanceId === selection?.instanceId);
  // The picker needs some instance to open on while the role is automatic.
  const shownEntry = selectedEntry ?? entries[0];
  const modelOptions = getCustomModelOptionsByInstance(
    settings,
    providers,
    selection?.instanceId,
    selection?.model,
  );
  const triggerLabel =
    selection === null
      ? t("Automatic")
      : selectedEntry === undefined
        ? `${selection.instanceId} · ${selection.model}`
        : undefined;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {shownEntry ? (
        <ProviderModelPicker
          environmentId={environmentId}
          activeInstanceId={shownEntry.instanceId}
          model={selection?.model ?? shownEntry.models[0]?.slug ?? ""}
          lockedProvider={null}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          instanceEntries={entries}
          modelOptionsByInstance={modelOptions}
          {...(triggerLabel === undefined ? {} : { triggerLabel })}
          onInstanceModelChange={(instanceId, model) =>
            onChange(pickModelSelection(selection, instanceId, model))
          }
        />
      ) : (
        <span className="text-xs text-muted-foreground">{triggerLabel}</span>
      )}
      {selection !== null && selectedEntry ? (
        <TraitsPicker
          provider={selectedEntry.driverKind}
          models={selectedEntry.models}
          model={selection.model}
          modelOptions={selection.options ?? []}
          allowPromptInjectedEffort={false}
          triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
          onModelOptionsChange={(options) =>
            onChange(createModelSelection(selection.instanceId, selection.model, options))
          }
        />
      ) : null}
      {selection !== null ? (
        <Button size="xs" variant="ghost" onClick={() => onChange(null)}>
          {t("Use automatic")}
        </Button>
      ) : null}
    </div>
  );
}
