// oxlint-disable effecttsgo/node-builtin-import -- drives a real shell and process.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { expect, it } from "vite-plus/test";

import { relaunchAppImage } from "./appImageRelaunch.ts";

it.skipIf(HostProcess.Platform.defaultValue() !== "linux")(
  "starts the AppImage file, not the mounted binary, only after the old process exits",
  async () => {
    const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-relaunch-test-"));
    const output = NodePath.join(directory, "started");
    // Opening a FIFO blocks until the stand-in AppImage writes to it, so nothing here polls.
    NodeChildProcess.execFileSync("mkfifo", [output]);
    const appImage = NodePath.join(directory, "T3 Extend.AppImage");
    const old = NodeChildProcess.spawn("/bin/sh", ["-c", "read line"], {
      stdio: ["pipe", "ignore", "ignore"],
    });
    NodeFS.writeFileSync(
      appImage,
      `#!/bin/sh\nkill -0 ${old.pid} 2>/dev/null && state=running || state=exited\n` +
        `printf '%s|%s|%s' "$state" "\${APPDIR-unset}" "$*" > "${output}"\n`,
      { mode: 0o755 },
    );
    try {
      const mounted = "/tmp/.mount_T3-ExtAbCdEf/t3extend";
      expect(
        relaunchAppImage(
          { execPath: mounted, args: ["--flag", "two words"] },
          {
            platform: "linux",
            env: { ...process.env, APPIMAGE: appImage, APPDIR: "/tmp/.mount_T3-ExtAbCdEf" },
            execPath: mounted,
            pid: old.pid!,
          },
        ),
      ).toBe(true);
      const started = NodeFS.promises.readFile(output, "utf8");
      old.stdin.end();
      expect(await started).toBe("exited|unset|--flag two words");
    } finally {
      old.kill();
      NodeFS.rmSync(directory, { recursive: true, force: true });
    }
  },
);

it("leaves every other build to Electron's own relauncher", () => {
  const host = { env: {}, execPath: "/opt/T3 Extend (Beta)/t3extend", pid: 1 };
  expect(relaunchAppImage({}, { ...host, platform: "linux" })).toBe(false);
  expect(
    relaunchAppImage({}, { ...host, platform: "darwin", env: { APPIMAGE: "/x.AppImage" } }),
  ).toBe(false);
});
