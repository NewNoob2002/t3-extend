// fork: settings dialog for the Master Bot profile, coordinator rules (AGENTS.md), model, and master host.
import type { BoardEnvironmentInfo } from "@t3tools/client-runtime/fork/board/boardProjection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  ProviderInstanceId,
  type EnvironmentId,
  type ForkBotRecord,
  type ModelSelection,
} from "@t3tools/contracts";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { useT } from "../../hooks/useT";
import { useEnvironmentProviders } from "../../state/environments";
import { useAtomCommand } from "../../state/use-atom-command";
import { forkBoardCommands, refreshForkBotState } from "../board/boardStore";

const DEFAULT_MODEL_OPTION = "__host_default__";

export function BotSettingsDialog({
  open,
  bot,
  masterEnvironmentId,
  environments,
  onSelectMasterHost,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly bot: ForkBotRecord | null;
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly environments: ReadonlyArray<BoardEnvironmentInfo>;
  readonly onSelectMasterHost: (environmentId: EnvironmentId) => void;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const providersByEnv = useEnvironmentProviders();
  const updateProfile = useAtomCommand(forkBoardCommands.updateBotProfile, {
    reportFailure: false,
  });

  const syncKey = open && bot ? `${bot.id}:${bot.updatedAt}` : "__closed__";
  const [lastSyncKey, setLastSyncKey] = useState(syncKey);
  const [name, setName] = useState(bot?.name ?? "");
  const [description, setDescription] = useState(bot?.description ?? "");
  const [systemPrompt, setSystemPrompt] = useState(bot?.systemPrompt ?? "");
  const [modelKey, setModelKey] = useState<string>(
    bot?.modelSelection
      ? `${bot.modelSelection.instanceId}::${bot.modelSelection.model}`
      : DEFAULT_MODEL_OPTION,
  );
  const [saving, setSaving] = useState(false);

  if (syncKey !== lastSyncKey) {
    setLastSyncKey(syncKey);
    if (bot) {
      setName(bot.name);
      setDescription(bot.description);
      setSystemPrompt(bot.systemPrompt);
      setModelKey(
        bot.modelSelection
          ? `${bot.modelSelection.instanceId}::${bot.modelSelection.model}`
          : DEFAULT_MODEL_OPTION,
      );
    }
  }

  const hostProviders =
    masterEnvironmentId === null ? [] : (providersByEnv.get(masterEnvironmentId) ?? []);
  const modelOptions: Array<{ readonly key: string; readonly label: string }> = [];
  for (const provider of hostProviders) {
    if (!provider.enabled || !provider.installed) continue;
    for (const model of provider.models) {
      modelOptions.push({
        key: `${provider.instanceId}::${model.slug}`,
        label: `${provider.displayName ?? provider.instanceId} · ${model.name}`,
      });
    }
  }

  const handleSave = async () => {
    if (!bot || masterEnvironmentId === null || saving) return;
    const trimmedName = name.trim();
    if (!trimmedName) return;

    let modelSelection: ModelSelection | null = null;
    if (modelKey !== DEFAULT_MODEL_OPTION) {
      const separator = modelKey.indexOf("::");
      if (separator > 0) {
        modelSelection = {
          instanceId: ProviderInstanceId.make(modelKey.slice(0, separator)),
          model: modelKey.slice(separator + 2),
        };
      }
    }

    setSaving(true);
    const result = await updateProfile({
      environmentId: masterEnvironmentId,
      input: {
        botId: bot.id,
        name: trimmedName,
        description: description.trim(),
        systemPrompt,
        modelSelection,
      },
    });
    setSaving(false);

    if (result._tag === "Success") {
      refreshForkBotState(masterEnvironmentId);
      toastManager.add({ type: "success", title: t("Profile saved") });
      onOpenChange(false);
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: failure instanceof Error ? failure.message : String(failure),
      });
    }
  };

  const selectedMasterHostLabel =
    environments.find((env) => env.environmentId === masterEnvironmentId)?.label ?? "";
  const knownModelOption =
    modelKey === DEFAULT_MODEL_OPTION
      ? null
      : (modelOptions.find((option) => option.key === modelKey) ?? null);
  const preservedModelOption =
    modelKey !== DEFAULT_MODEL_OPTION && knownModelOption === null
      ? {
          key: modelKey,
          label: modelKey.includes("::") ? modelKey.replace("::", " · ") : modelKey,
        }
      : null;
  const selectedModelLabel =
    modelKey === DEFAULT_MODEL_OPTION
      ? t("Use host default model")
      : (knownModelOption?.label ?? preservedModelOption?.label ?? t("Use host default model"));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("Bot settings")}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-3.5">
            {environments.length > 1 ? (
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-muted-foreground">
                  {t("Master host")}
                </label>
                <Select
                  value={masterEnvironmentId ?? ""}
                  onValueChange={(value) => {
                    if (value) onSelectMasterHost(value as EnvironmentId);
                  }}
                >
                  <SelectTrigger size="sm">
                    <SelectValue>{selectedMasterHostLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    {environments.map((env) => (
                      <SelectItem key={env.environmentId} value={env.environmentId}>
                        {env.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            ) : null}

            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-muted-foreground">{t("Bot name")}</label>
                <Input value={name} onChange={(event) => setName(event.target.value)} />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-medium text-muted-foreground">
                  {t("Default model")}
                </label>
                <Select
                  value={modelKey}
                  onValueChange={(value) => setModelKey(value ?? DEFAULT_MODEL_OPTION)}
                >
                  <SelectTrigger size="sm">
                    <SelectValue>{selectedModelLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectPopup>
                    <SelectItem value={DEFAULT_MODEL_OPTION}>
                      {t("Use host default model")}
                    </SelectItem>
                    {preservedModelOption !== null ? (
                      <SelectItem value={preservedModelOption.key}>
                        {preservedModelOption.label}
                      </SelectItem>
                    ) : null}
                    {modelOptions.map((option) => (
                      <SelectItem key={option.key} value={option.key}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                {t("Bot description")}
              </label>
              <Input value={description} onChange={(event) => setDescription(event.target.value)} />
            </div>

            <div className="flex flex-col gap-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                {t("Coordinator rules")}
              </label>
              <Textarea
                rows={10}
                value={systemPrompt}
                onChange={(event) => setSystemPrompt(event.target.value)}
              />
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button
            size="sm"
            disabled={saving || name.trim().length === 0 || !bot}
            onClick={() => void handleSave()}
          >
            {t("Save changes")}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
