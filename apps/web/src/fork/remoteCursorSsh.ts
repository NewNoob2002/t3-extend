// fork: desktop renderer bridge and ticket responder for opening remote files in Cursor over T3's tunnel.
import type { EnvironmentId } from "@t3tools/contracts";
import {
  REMOTE_CURSOR_SSH_BRIDGE_GLOBAL,
  REMOTE_CURSOR_SSH_ROUTE,
  type RemoteCursorSshBridge,
  type RemoteCursorSshOpenInput,
} from "@t3tools/shared/forkRemoteCursorSsh";

import { environmentCatalog } from "../connection/catalog";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readPreviewTunnelUrl } from "../state/previewTunnel";

const PREVIEW_TUNNEL_PATH = "/api/preview/tunnel";

export function getRemoteCursorSshBridge(): RemoteCursorSshBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as unknown as Record<string, RemoteCursorSshBridge | undefined>)[
    REMOTE_CURSOR_SSH_BRIDGE_GLOBAL
  ];
}

/**
 * Reuses the environment's preview-tunnel media ticket (same `terminal:operate` scope & clock-skew
 * caching) and targets `/api/fork/remote-ssh`.
 */
async function readRemoteCursorSshTunnelUrl(environmentId: EnvironmentId): Promise<string | null> {
  const previewUrl = await readPreviewTunnelUrl(environmentId);
  if (previewUrl === null) return null;
  try {
    const parsed = new URL(previewUrl);
    if (!parsed.pathname.endsWith(PREVIEW_TUNNEL_PATH)) return null;
    parsed.pathname = `${parsed.pathname.slice(0, -PREVIEW_TUNNEL_PATH.length)}${REMOTE_CURSOR_SSH_ROUTE}`;
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function openInRemoteCursorTunnel(input: RemoteCursorSshOpenInput): Promise<boolean> {
  const bridge = getRemoteCursorSshBridge();
  if (bridge === undefined) return false;
  try {
    return await bridge.openInCursor(input);
  } catch {
    return false;
  }
}

/** App-lifetime listeners: answer tunnel ticket requests and prune listeners for removed environments. */
export function startRemoteCursorSshBridge(): () => void {
  const bridge = getRemoteCursorSshBridge();
  if (bridge === undefined) return () => {};

  const stopAccess = bridge.onAccessRequest(({ requestId, environmentId }) => {
    void readRemoteCursorSshTunnelUrl(environmentId as EnvironmentId).then((url) =>
      bridge.resolveAccess(requestId, url),
    );
  });

  let lastSyncedKey = "";
  const stopCatalogSync = appAtomRegistry.subscribe(
    environmentCatalog.catalogValueAtom,
    (catalog) => {
      if (!catalog.isReady) return;
      const ids = [...catalog.entries.keys()].toSorted();
      const key = ids.join("\n");
      if (key === lastSyncedKey) return;
      lastSyncedKey = key;
      void bridge.syncEnvironments(ids).catch(() => {
        lastSyncedKey = "";
      });
    },
    { immediate: true },
  );

  return () => {
    stopAccess();
    stopCatalogSync();
  };
}
