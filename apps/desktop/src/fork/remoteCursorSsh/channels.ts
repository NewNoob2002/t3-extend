// fork: kept free of imports because the sandboxed preload bundles this file.
export const REMOTE_CURSOR_SSH_OPEN_CHANNEL = "t3x:remote-cursor-ssh:open";
export const REMOTE_CURSOR_SSH_ACCESS_REQUEST_CHANNEL = "t3x:remote-cursor-ssh:access-request";
export const REMOTE_CURSOR_SSH_ACCESS_RESPONSE_CHANNEL = "t3x:remote-cursor-ssh:access-response";
export const REMOTE_CURSOR_SSH_SYNC_ENVIRONMENTS_CHANNEL =
  "t3x:remote-cursor-ssh:sync-environments";
// Mirrors REMOTE_CURSOR_SSH_BRIDGE_GLOBAL in @t3tools/shared/forkRemoteCursorSsh.
export const REMOTE_CURSOR_SSH_BRIDGE_GLOBAL = "t3xRemoteCursorBridge";
