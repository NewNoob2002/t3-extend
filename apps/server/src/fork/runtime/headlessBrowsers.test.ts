import { ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  classifyHeadlessBrowserProcess,
  detectHeadlessBrowsers,
  parsePsElapsedSeconds,
  parsePsEnvThreadIds,
  parsePsProcessTable,
} from "./headlessBrowsers.ts";

describe("headlessBrowsers", () => {
  it("parses ps elapsed time formats accurately", () => {
    expect(parsePsElapsedSeconds("42")).toBe(42);
    expect(parsePsElapsedSeconds("03:15")).toBe(195);
    expect(parsePsElapsedSeconds("02:10:05")).toBe(7_805);
    expect(parsePsElapsedSeconds("1-02:00:00")).toBe(93_600);
  });

  it("parses ps process table and thread env map", () => {
    const table = parsePsProcessTable(
      [
        "  1200     1  1200 102400 01:05:00 /Users/dev/Library/Caches/ms-playwright/chromium_headless_shell-1169/chrome-headless-shell --headless",
        "  1201  1200  1200  51200 01:05:00 /Users/dev/Library/Caches/ms-playwright/chromium_headless_shell-1169/chrome-headless-shell --type=renderer",
      ].join("\n"),
    );
    expect(table).toHaveLength(2);
    expect(table[0]?.rssBytes).toBe(102400 * 1024);
    expect(table[0]?.uptimeSeconds).toBe(3_900);

    const envs = parsePsEnvThreadIds(
      "  1200 /bin/chromium --headless HOME=/Users/dev T3CODE_THREAD_ID=thread-abc FOO=1",
    );
    expect(envs.get(1200)).toBe(ThreadId.make("thread-abc"));
  });

  it("never classifies normal user browsers or desktop Electron apps as headless test browsers", () => {
    expect(
      classifyHeadlessBrowserProcess(
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --profile-directory=Default",
        "/Users/dev/.t3extend/server-browser/profiles",
      ),
    ).toBeNull();

    expect(
      classifyHeadlessBrowserProcess(
        "/Applications/Arc.app/Contents/MacOS/Arc --remote-debugging-port=9222",
        "/Users/dev/.t3extend/server-browser/profiles",
      ),
    ).toBeNull();

    expect(
      classifyHeadlessBrowserProcess(
        "/Applications/T3 Extend.app/Contents/MacOS/T3 Extend --remote-debugging-port=9333",
        "/Users/dev/.t3extend/server-browser/profiles",
      ),
    ).toBeNull();

    expect(
      classifyHeadlessBrowserProcess(
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --headless=new --user-data-dir=/tmp/pw-1",
        "/Users/dev/.t3extend/server-browser/profiles",
      ),
    ).toMatchObject({ engine: "headless-chromium", isHelper: false });
  });

  it("groups helpers under browser root, flags orphans, and protects active tests", () => {
    const processes = [
      // Normal user Chrome (must be excluded)
      {
        pid: 100,
        ppid: 1,
        pgid: 100,
        rssBytes: 900_000_000,
        uptimeSeconds: 10_000,
        command: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      },
      // Orphan Playwright headless browser + renderer helper
      {
        pid: 200,
        ppid: 1,
        pgid: 200,
        rssBytes: 400_000_000,
        uptimeSeconds: 3_600,
        command:
          "/Users/dev/Library/Caches/ms-playwright/chromium_headless_shell/chrome-headless-shell --headless",
      },
      {
        pid: 201,
        ppid: 200,
        pgid: 200,
        rssBytes: 300_000_000,
        uptimeSeconds: 3_600,
        command:
          "/Users/dev/Library/Caches/ms-playwright/chromium_headless_shell/chrome-headless-shell --type=renderer",
      },
      // Active Vitest runner + its headless Chromium (must be marked active-test)
      {
        pid: 300,
        ppid: 50,
        pgid: 300,
        rssBytes: 150_000_000,
        uptimeSeconds: 60,
        command: "node /repo/node_modules/.bin/vitest run src/App.browser.test.tsx",
      },
      {
        pid: 301,
        ppid: 300,
        pgid: 300,
        rssBytes: 250_000_000,
        uptimeSeconds: 55,
        command:
          "/Users/dev/Library/Caches/ms-playwright/chromium/chrome --headless --remote-debugging-port=9222",
      },
      // T3 ServerBrowser idle instance owned by server PID 50
      {
        pid: 400,
        ppid: 50,
        pgid: 400,
        rssBytes: 200_000_000,
        uptimeSeconds: 600,
        command:
          "/Users/dev/Library/Caches/ms-playwright/chromium_headless_shell/chrome-headless-shell --user-data-dir=/Users/dev/.t3extend/server-browser/profiles/default",
      },
    ];

    const detected = detectHeadlessBrowsers({
      processes,
      envThreadIds: new Map(),
      activeThreadIds: new Set(),
      threadTitles: new Map(),
      serverProfilesDir: "/Users/dev/.t3extend/server-browser/profiles",
      ownServerPid: 50,
    });

    expect(detected).toHaveLength(3);
    expect(detected[0]).toMatchObject({
      pid: 200,
      engine: "playwright",
      status: "orphan",
      rssBytes: 700_000_000,
      processCount: 2,
    });
    expect(detected[1]).toMatchObject({
      pid: 400,
      engine: "t3-preview",
      status: "idle",
      rssBytes: 200_000_000,
      processCount: 1,
    });
    expect(detected[2]).toMatchObject({
      pid: 301,
      engine: "vitest",
      status: "active-test",
      rssBytes: 250_000_000,
      processCount: 1,
    });
  });
});
