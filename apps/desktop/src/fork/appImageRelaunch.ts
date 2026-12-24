// oxlint-disable effecttsgo/node-builtin-import -- the relauncher must outlive this process, detached from Effect's scopes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";

import { stripAppImageRuntimeEnv } from "@t3tools/shared/appImageRuntimeEnv";
import type * as Electron from "electron";

const WAIT_THEN_EXEC =
  'pid=$1; shift; while kill -0 "$pid" 2>/dev/null; do sleep 0.1; done; exec "$@"';

/**
 * Restarts an AppImage once this process exits; false when this is not one. Electron's own relauncher
 * runs from the AppImage's mount, which disappears with this process, so it dies before starting anything.
 */
export function relaunchAppImage(
  options: Electron.RelaunchOptions,
  host: Pick<NodeJS.Process, "platform" | "env" | "execPath" | "pid"> = process,
): boolean {
  const appImage = host.platform === "linux" ? host.env.APPIMAGE?.trim() : undefined;
  if (!appImage) return false;
  const target =
    options.execPath === undefined || options.execPath === host.execPath
      ? appImage
      : options.execPath;
  const highest = Math.max(2, ...NodeFS.readdirSync("/proc/self/fd").map(Number));
  const devNull = NodeFS.openSync("/dev/null", "r+");
  try {
    // Chromium's and the AppImage runtime's descriptors are not close-on-exec. The runtime's keepalive
    // pipe would hold the old mount open for as long as the new app runs, so every one is replaced.
    const stdio = Array.from({ length: highest + 1 }, () => devNull);
    const child = NodeChildProcess.spawn(
      "/bin/sh",
      ["-c", WAIT_THEN_EXEC, "sh", String(host.pid), target, ...(options.args ?? [])],
      { detached: true, stdio, env: stripAppImageRuntimeEnv(host.env) },
    );
    child.unref();
  } finally {
    NodeFS.closeSync(devNull);
  }
  return true;
}
