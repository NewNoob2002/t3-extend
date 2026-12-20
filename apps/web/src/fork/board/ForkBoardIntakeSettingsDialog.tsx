// fork: compact board helper settings dialog (two-gate auto-extract toggle + optional lightweight helper model).
import type { BoardEnvironmentInfo } from "@t3tools/client-runtime/fork/board/boardProjection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentId,
  ForkBoardIntakeSettings,
  ModelSelection,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { toastManager } from "../../components/ui/toast";
import { useT } from "../../hooks/useT";
import { useEnvironmentProviders } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { forkBoardCommands } from "./boardStore";

const AUTO_MODEL_VALUE = "__auto__";

function encodeModelValue(selection: ModelSelection | null): string {
  if (!selection) return AUTO_MODEL_VALUE;
  return `${selection.instanceId}::${selection.model}`;
}

function decodeModelValue(value: string): ModelSelection | null {
  if (!value || value === AUTO_MODEL_VALUE) return null;
  const sep = value.indexOf("::");
  if (sep <= 0) return null;
  return {
    instanceId: value.slice(0, sep) as ProviderInstanceId,
    model: value.slice(sep + 2),
  };
}

interface ForkBoardIntakeSettingsDialogProps {
  readonly open: boolean;
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly environments: ReadonlyArray<BoardEnvironmentInfo>;
  readonly intakeSettings: ForkBoardIntakeSettings;
  readonly onOpenChange: (open: boolean) => void;
}

export function ForkBoardIntakeSettingsDialog({
  open,
  masterEnvironmentId,
  environments,
  intakeSettings,
  onOpenChange,
}: ForkBoardIntakeSettingsDialogProps) {
  const t = useT();
  const providersByEnv = useEnvironmentProviders();
  const updateIntakeSettings = useAtomCommand(forkBoardCommands.updateIntakeSettings, {
    reportFailure: false,
  });

  const [autoExtractEnabled, setAutoExtractEnabled] = useState(intakeSettings.autoExtractEnabled);
  const [modelValue, setModelValue] = useState(
    encodeModelValue(intakeSettings.helperModelSelection),
  );
  const [saving, setSaving] = useState(false);

  const [lastOpen, setLastOpen] = useState(open);
  if (open !== lastOpen) {
    setLastOpen(open);
    if (open) {
      setAutoExtractEnabled(intakeSettings.autoExtractEnabled);
      setModelValue(encodeModelValue(intakeSettings.helperModelSelection));
    }
  }

  const hostProviders =
    masterEnvironmentId === null ? [] : (providersByEnv.get(masterEnvironmentId) ?? []);
  const modelOptions: Array<{ readonly value: string; readonly label: string }> = [];
  for (const provider of hostProviders) {
    if (!provider.enabled || !provider.installed) continue;
    for (const model of provider.models) {
      if (model.supportsTextGeneration === false) continue;
      modelOptions.push({
        value: `${provider.instanceId}::${model.slug}`,
        label: `${provider.displayName ?? provider.instanceId} · ${model.name || model.slug}`,
      });
    }
  }

  const selectedModelLabel =
    modelValue === AUTO_MODEL_VALUE
      ? t("Auto pick fastest model")
      : (modelOptions.find((option) => option.value === modelValue)?.label ?? modelValue);

  const handleSave = async () => {
    if (masterEnvironmentId === null || saving) return;
    setSaving(true);
    const decodedModel = decodeModelValue(modelValue);
    const masterResult = await updateIntakeSettings({
      environmentId: masterEnvironmentId,
      input: {
        autoExtractEnabled,
        helperModelSelection: decodedModel,
      },
    });
    if (masterResult._tag !== "Success") {
      setSaving(false);
      if (!isAtomCommandInterrupted(masterResult)) {
        const failure = squashAtomCommandFailure(masterResult);
        toastManager.add({
          type: "error",
          title: failure instanceof Error ? failure.message : String(failure),
        });
      }
      return;
    }

    // Mirror the auto-extract on/off toggle to other connected hosts so the switch applies everywhere.
    for (const env of environments) {
      if (!env.connected || env.environmentId === masterEnvironmentId) continue;
      await updateIntakeSettings({
        environmentId: env.environmentId,
        input: { autoExtractEnabled },
      });
    }

    setSaving(false);
    toastManager.add({ type: "success", title: t("Saved") });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t("Board smart intake")}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/60 bg-card/50 p-3">
              <Checkbox
                checked={autoExtractEnabled}
                onCheckedChange={(checked) => setAutoExtractEnabled(checked === true)}
                className="mt-0.5"
              />
              <div className="flex flex-col gap-1">
                <span className="text-xs font-medium text-foreground">
                  {t("Auto-extract todos from chats")}
                </span>
                <span className="text-2xs leading-relaxed text-muted-foreground">
                  {t(
                    "Filters locally with zero tokens first, and only uses a lightweight model when a turn mentions deferred follow-up ideas.",
                  )}
                </span>
              </div>
            </label>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                {t("Helper model")}
              </label>
              <Select
                value={modelValue}
                onValueChange={(value) => setModelValue(value ?? AUTO_MODEL_VALUE)}
              >
                <SelectTrigger size="sm">
                  <SelectValue>{selectedModelLabel}</SelectValue>
                </SelectTrigger>
                <SelectPopup>
                  <SelectItem value={AUTO_MODEL_VALUE}>{t("Auto pick fastest model")}</SelectItem>
                  {modelOptions.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
              <p className="text-2xs text-muted-foreground/85">
                {t("Used for quick-capture organizing and chat todo extraction.")}
              </p>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button
            size="sm"
            disabled={saving || masterEnvironmentId === null}
            onClick={() => void handleSave()}
          >
            {t("Save")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
