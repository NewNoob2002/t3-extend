// fork: enables `readLimitsThroughCustomEndpoint` on a Codex provider instance from Usage or Footer UI.
import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type ProviderInstanceId,
  withCodexReadLimitsThroughCustomEndpoint,
} from "@t3tools/contracts";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useState } from "react";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { toastManager } from "../components/ui/toast";
import { useT } from "../hooks/useT";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";

export function useEnableCodexCustomEndpointLimits(environmentId: EnvironmentId | null) {
  const t = useT();
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const mutateProviderInstance = useAtomCommand(serverEnvironment.mutateProviderInstance, {
    reportFailure: false,
  });
  const [enablingId, setEnablingId] = useState<string | null>(null);

  const enable = async (targetEnvironmentId: EnvironmentId, instanceId: ProviderInstanceId) => {
    const key = `${targetEnvironmentId}:${instanceId}`;
    if (
      enablingId !== null ||
      !readEnvironmentScope(targetEnvironmentId, AuthProvidersManageScope)
    ) {
      return;
    }
    const config = appAtomRegistry.get(serverEnvironment.configValueAtom(targetEnvironmentId));
    if (config === null) {
      toastManager.add({ type: "error", title: t("Could not update Codex settings") });
      return;
    }
    setEnablingId(key);
    const result = await mutateProviderInstance({
      environmentId: targetEnvironmentId,
      input: {
        patch: {},
        providerInstanceMutation: {
          operation: "upsert",
          instanceId,
          instance: withCodexReadLimitsThroughCustomEndpoint(
            config.settings.providerInstances[instanceId],
            true,
          ),
        },
      },
    });
    setEnablingId(null);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const cause = squashAtomCommandFailure(result);
      toastManager.add({
        type: "error",
        title: t("Could not update Codex settings"),
        ...(cause instanceof Error ? { description: cause.message } : {}),
      });
    }
  };

  return {
    canManage,
    isEnabling: (targetEnvironmentId: EnvironmentId, instanceId: ProviderInstanceId) =>
      enablingId === `${targetEnvironmentId}:${instanceId}`,
    enable,
  };
}
