// fork: strict fingerprinting, grouping, and safe termination for headless test browsers.
import {
  type ForkRuntimeHeadlessBrowserEntry,
  type ForkRuntimeHeadlessEngine,
  type ForkRuntimeHeadlessStatus,
  OFFICIAL_APP_NAME,
  ThreadId,
} from "@t3tools/contracts";
import { FORK } from "@t3tools/shared/forkIdentity";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { AGENT_THREAD_ENV } from "../../preview/PortScanner.ts";
import * as ProcessRunner from "../../processRunner.ts";

export interface RawProcessEntry {
  readonly pid: number;
  readonly ppid: number;
  readonly pgid: number | null;
  readonly rssBytes: number;
  readonly uptimeSeconds: number;
  readonly command: string;
}

export interface HeadlessBrowserClassification {
  readonly name: string;
  readonly engine: ForkRuntimeHeadlessEngine;
  readonly isHelper: boolean;
}

const PS_TIMEOUT_MS = 5_000;
const PS_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const KILL_GRACE_MS = 1_500;
const KILL_POLL_INTERVAL = Duration.millis(150);
const MAX_COMMAND_PREVIEW_CHARS = 240;

const BROWSER_BINARY_RE =
  /(?:^|[\\/])(chrome-headless-shell|chromium(?:-browser)?|google chrome(?: for testing)?|chrome|headless_shell|firefox|webkit(?:webprocess)?|msedge|brave browser|playwright)(?:\.exe)?(?:\s|$)/i;

const HELPER_FLAG_RE =
  /(?:^|\s)--type=(?:renderer|gpu-process|utility|zygote|crashpad-handler|broker|network|ppapi|plugin|extension-process)\b/i;

const HELPER_NAME_RE = /\b(?:Chrome|Chromium|Google Chrome|Firefox|WebKit)\s+Helper\b/i;

// Never touch T3 desktop / main Electron app windows or normal user desktop browsers.
const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const T3_DESKTOP_APP_RE = new RegExp(
  `(?:^|[\\\\/])(${escapeRegExp(FORK.appBaseName)}|${escapeRegExp(OFFICIAL_APP_NAME)}|Electron)(?:\\s+(?:Beta|Nightly|Dev))?\\.app[\\\\/]`,
  "i",
);

const TEST_RUNNER_RE =
  /\b(vitest|playwright\s+test|@playwright[\\/]test|jest|mocha|cypress|ava|tap|uvu|karma|wdio|webdriverio|pytest|cargo\s+test|go\s+test|vp\s+test|pnpm\s+test|npm\s+test|yarn\s+test|bun\s+test)\b/i;

const TEMP_PROFILE_DIR_RE = /--user-data-dir=(?:"([^"]+)"|'([^']+)'|(\S+))/i;

const TEMP_PATH_HINT_RE =
  /(?:^|[\\/])(tmp|temp|var[\\/]folders|ms-playwright|playwright(?:_chromiumdev_profile)?|puppeteer|vitest|server-browser[\\/]profiles|t3(?:code|extend)[^\\/]*[\\/](?:browser|server-browser|tmp))(?:[\\/]|$)/i;

const AGENT_THREAD_ASSIGNMENT_RE = new RegExp(`(?:^|\\s)${AGENT_THREAD_ENV}=(\\S+)`);

/** Parses POSIX `ps` etime (`[[DD-]HH:]MM:SS` or raw seconds) into seconds. */
export function parsePsElapsedSeconds(raw: string): number {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  let days = 0;
  let rest = trimmed;
  const dashIdx = rest.indexOf("-");
  if (dashIdx !== -1) {
    days = Number.parseInt(rest.slice(0, dashIdx), 10);
    rest = rest.slice(dashIdx + 1);
  }
  const parts = rest.split(":").map((part) => Number.parseInt(part, 10));
  if (parts.some((n) => !Number.isFinite(n) || n < 0) || !Number.isFinite(days) || days < 0) {
    return 0;
  }
  if (parts.length === 3) {
    return days * 86_400 + parts[0]! * 3_600 + parts[1]! * 60 + parts[2]!;
  }
  if (parts.length === 2) {
    return days * 86_400 + parts[0]! * 60 + parts[1]!;
  }
  if (parts.length === 1) {
    return days * 86_400 + parts[0]!;
  }
  return 0;
}

/** Parses `ps -A -ww -o pid=,ppid=,pgid=,rss=,etime=,command=` output. */
export function parsePsProcessTable(stdout: string): ReadonlyArray<RawProcessEntry> {
  const rows: RawProcessEntry[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+([0-9:-]+)\s+(.*)$/.exec(trimmed);
    if (!match) continue;
    const pid = Number.parseInt(match[1]!, 10);
    const ppid = Number.parseInt(match[2]!, 10);
    const pgid = Number.parseInt(match[3]!, 10);
    const rssKb = Number.parseInt(match[4]!, 10);
    if (!Number.isFinite(pid) || pid <= 0) continue;
    rows.push({
      pid,
      ppid: Number.isFinite(ppid) ? ppid : 0,
      pgid: Number.isFinite(pgid) && pgid > 0 ? pgid : null,
      rssBytes: Number.isFinite(rssKb) && rssKb > 0 ? rssKb * 1024 : 0,
      uptimeSeconds: parsePsElapsedSeconds(match[5]!),
      command: match[6]!.trim(),
    });
  }
  return rows;
}

/** Parses macOS `ps -E -ww -o pid=,command=` output for `T3CODE_THREAD_ID`. */
export function parsePsEnvThreadIds(stdout: string): ReadonlyMap<number, ThreadId> {
  const result = new Map<number, ThreadId>();
  for (const line of stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const match = /^(\d+)\s+(.*)$/.exec(trimmed);
    if (!match) continue;
    const pid = Number.parseInt(match[1]!, 10);
    if (!Number.isFinite(pid) || pid <= 0) continue;
    const envMatch = AGENT_THREAD_ASSIGNMENT_RE.exec(match[2]!);
    const rawThreadId = envMatch?.[1]?.trim();
    if (rawThreadId) {
      result.set(pid, ThreadId.make(rawThreadId));
    }
  }
  return result;
}

function normalizedPathForMatch(value: string): string {
  return value.replaceAll("\\", "/").toLowerCase();
}

/**
 * Classifies whether a command line is a headless/automated test browser.
 * Normal user browsers (Chrome/Arc/Edge/Brave/Firefox/Safari without `--headless` and outside
 * temporary/test profile paths) ALWAYS return `null`.
 */
export function classifyHeadlessBrowserProcess(
  command: string,
  serverProfilesDir: string | null,
): HeadlessBrowserClassification | null {
  const trimmed = command.trim();
  if (!trimmed) return null;

  const isHeadlessFlag = /(?:^|\s)--headless(?:=\S+)?(?:\s|$)/i.test(trimmed);
  const isHeadlessShell = /chrome-headless-shell|headless_shell/i.test(trimmed);

  // Never match T3 Extend / T3 Code Electron apps unless explicitly running headless shell.
  if (T3_DESKTOP_APP_RE.test(trimmed) && !isHeadlessShell) {
    return null;
  }

  const isHelper = HELPER_FLAG_RE.test(trimmed) || HELPER_NAME_RE.test(trimmed);
  const looksLikeBrowser =
    isHeadlessShell || BROWSER_BINARY_RE.test(trimmed) || (isHelper && isHeadlessFlag);
  if (!looksLikeBrowser) return null;

  const normalizedCmd = normalizedPathForMatch(trimmed);
  const normalizedProfilesDir = serverProfilesDir
    ? normalizedPathForMatch(serverProfilesDir)
    : null;
  const inServerProfilesDir =
    normalizedProfilesDir !== null &&
    normalizedProfilesDir.length > 0 &&
    normalizedCmd.includes(normalizedProfilesDir);

  const profileMatch = TEMP_PROFILE_DIR_RE.exec(trimmed);
  const profileDir = profileMatch?.[1] ?? profileMatch?.[2] ?? profileMatch?.[3] ?? null;
  const hasTempProfileDir =
    profileDir !== null && (TEMP_PATH_HINT_RE.test(profileDir) || inServerProfilesDir);

  const isPlaywrightBinary =
    /ms-playwright|[\\/]playwright[\\/]|playwright_chromiumdev_profile/i.test(trimmed);
  const isPuppeteer = /\bpuppeteer\b|puppeteer_dev_chrome_profile/i.test(trimmed);
  const isVitest = /\bvitest\b/i.test(trimmed);
  const hasAutomationDebugFlag =
    /--remote-debugging-(?:port|pipe)|--enable-automation|--test-type/i.test(trimmed);

  // Hard guard: a normal desktop browser without `--headless`, not a headless shell,
  // not a Playwright/Puppeteer test binary, and not using a temp/T3 profile is NEVER matched.
  const isAutomatedHeadless =
    isHeadlessShell ||
    isHeadlessFlag ||
    inServerProfilesDir ||
    (isPlaywrightBinary && (hasAutomationDebugFlag || hasTempProfileDir)) ||
    (isPuppeteer && (hasAutomationDebugFlag || hasTempProfileDir)) ||
    (hasTempProfileDir && hasAutomationDebugFlag);

  if (!isAutomatedHeadless) return null;

  let engine: ForkRuntimeHeadlessEngine;
  if (inServerProfilesDir) {
    engine = "t3-preview";
  } else if (isVitest) {
    engine = "vitest";
  } else if (isPuppeteer) {
    engine = "puppeteer";
  } else if (isPlaywrightBinary || isHeadlessShell) {
    engine = "playwright";
  } else {
    engine = "headless-chromium";
  }

  let name: string;
  if (isHeadlessShell) {
    name = "chrome-headless-shell";
  } else if (/firefox/i.test(trimmed)) {
    name = "firefox --headless";
  } else if (/webkit/i.test(trimmed)) {
    name = "webkit --headless";
  } else if (isHeadlessFlag) {
    name = "chromium --headless";
  } else {
    name = "chromium (test)";
  }

  return { name, engine, isHelper };
}

export function detectHeadlessBrowsers(input: {
  readonly processes: ReadonlyArray<RawProcessEntry>;
  readonly envThreadIds: ReadonlyMap<number, ThreadId>;
  readonly activeThreadIds: ReadonlySet<ThreadId>;
  readonly threadTitles: ReadonlyMap<ThreadId, string>;
  readonly serverProfilesDir: string | null;
  readonly ownServerPid: number;
}): ReadonlyArray<ForkRuntimeHeadlessBrowserEntry> {
  const byPid = new Map<number, RawProcessEntry>();
  const childrenByPid = new Map<number, RawProcessEntry[]>();

  for (const proc of input.processes) {
    byPid.set(proc.pid, proc);
    let children = childrenByPid.get(proc.ppid);
    if (!children) {
      children = [];
      childrenByPid.set(proc.ppid, children);
    }
    children.push(proc);
  }

  const classifications = new Map<number, HeadlessBrowserClassification>();
  for (const proc of input.processes) {
    const info = classifyHeadlessBrowserProcess(proc.command, input.serverProfilesDir);
    if (info) classifications.set(proc.pid, info);
  }

  // Only treat top-level browser root processes as rows (skip child helpers whose ancestor is also matched).
  const hasMatchedAncestor = (pid: number): boolean => {
    const seen = new Set<number>([pid]);
    let current = byPid.get(pid);
    while (current && current.ppid > 1 && !seen.has(current.ppid)) {
      seen.add(current.ppid);
      if (classifications.has(current.ppid)) return true;
      current = byPid.get(current.ppid);
    }
    return false;
  };

  const hasTestRunnerAncestor = (
    proc: RawProcessEntry,
  ): { readonly active: boolean; readonly isVitest: boolean } => {
    const seen = new Set<number>([proc.pid]);
    let current: RawProcessEntry | undefined = proc;
    let isVitest = /\bvitest\b/i.test(proc.command);
    while (current && current.ppid > 1 && !seen.has(current.ppid)) {
      seen.add(current.ppid);
      const parent = byPid.get(current.ppid);
      if (!parent) break;
      if (/\bvitest\b/i.test(parent.command)) isVitest = true;
      if (!classifications.has(parent.pid) && TEST_RUNNER_RE.test(parent.command)) {
        return { active: true, isVitest };
      }
      current = parent;
    }
    // Also check same process group peers for a live test runner (never another browser helper).
    if (proc.pgid !== null && proc.pgid !== input.ownServerPid) {
      for (const peer of input.processes) {
        if (peer.pid === proc.pid || peer.pgid !== proc.pgid) continue;
        if (classifications.has(peer.pid)) continue;
        if (TEST_RUNNER_RE.test(peer.command)) {
          return { active: true, isVitest: isVitest || /\bvitest\b/i.test(peer.command) };
        }
      }
    }
    return { active: false, isVitest };
  };

  const isOwnedByCurrentServer = (pid: number): boolean => {
    const seen = new Set<number>([pid]);
    let current = byPid.get(pid);
    while (current && current.ppid > 0 && !seen.has(current.ppid)) {
      if (current.ppid === input.ownServerPid) return true;
      seen.add(current.ppid);
      current = byPid.get(current.ppid);
    }
    return false;
  };

  const findThreadId = (pid: number): ThreadId | null => {
    const seen = new Set<number>();
    let current = byPid.get(pid);
    while (current && !seen.has(current.pid)) {
      seen.add(current.pid);
      const direct = input.envThreadIds.get(current.pid);
      if (direct !== undefined) return direct;
      if (current.ppid <= 1) break;
      current = byPid.get(current.ppid);
    }
    return null;
  };

  const collectTreeMetrics = (
    rootPid: number,
  ): { readonly rssBytes: number; readonly count: number } => {
    let rssBytes = 0;
    let count = 0;
    const queue = [rootPid];
    const seen = new Set<number>();
    while (queue.length > 0) {
      const pid = queue.shift()!;
      if (seen.has(pid)) continue;
      seen.add(pid);
      const entry = byPid.get(pid);
      if (!entry) continue;
      rssBytes += entry.rssBytes;
      count++;
      for (const child of childrenByPid.get(pid) ?? []) {
        queue.push(child.pid);
      }
    }
    return { rssBytes, count };
  };

  const entries: ForkRuntimeHeadlessBrowserEntry[] = [];
  for (const proc of input.processes) {
    if (proc.pid === input.ownServerPid) continue;
    const cls = classifications.get(proc.pid);
    if (!cls || cls.isHelper) continue;
    if (hasMatchedAncestor(proc.pid)) continue;

    const { rssBytes, count } = collectTreeMetrics(proc.pid);
    const runner = hasTestRunnerAncestor(proc);
    const threadId = findThreadId(proc.pid);
    const threadActive = threadId !== null && input.activeThreadIds.has(threadId);
    const ownedByServer = isOwnedByCurrentServer(proc.pid);

    const engine: ForkRuntimeHeadlessEngine =
      runner.isVitest && cls.engine !== "t3-preview" ? "vitest" : cls.engine;

    let status: ForkRuntimeHeadlessStatus;
    if (runner.active || threadActive) {
      status = "active-test";
    } else if (engine === "t3-preview" && ownedByServer) {
      status = "idle";
    } else if (proc.ppid <= 1 || !byPid.has(proc.ppid) || !ownedByServer || threadId !== null) {
      status = "orphan";
    } else {
      status = "idle";
    }

    entries.push({
      pid: proc.pid,
      pgid: proc.pgid,
      name: cls.name,
      engine,
      status,
      rssBytes,
      processCount: count,
      uptimeSeconds: proc.uptimeSeconds,
      threadId,
      threadTitle: threadId !== null ? (input.threadTitles.get(threadId) ?? null) : null,
      command:
        proc.command.length > MAX_COMMAND_PREVIEW_CHARS
          ? `${proc.command.slice(0, MAX_COMMAND_PREVIEW_CHARS - 1)}…`
          : proc.command,
    });
  }

  return entries.toSorted((a, b) => {
    const rank = (s: ForkRuntimeHeadlessStatus) => (s === "orphan" ? 0 : s === "idle" ? 1 : 2);
    const diff = rank(a.status) - rank(b.status);
    if (diff !== 0) return diff;
    return b.rssBytes - a.rssBytes;
  });
}

export const readLiveProcessTable = Effect.fn("ForkRuntime.readLiveProcessTable")(function* () {
  const platform = yield* HostProcess.Platform;
  const runner = yield* ProcessRunner.ProcessRunner;

  if (platform === "win32") {
    return [] as ReadonlyArray<RawProcessEntry>;
  }

  const result = yield* runner
    .run({
      command: "ps",
      args: ["-A", "-ww", "-o", "pid=,ppid=,pgid=,rss=,etime=,command="],
      timeout: Duration.millis(PS_TIMEOUT_MS),
      maxOutputBytes: PS_MAX_OUTPUT_BYTES,
      outputMode: "truncate",
    })
    .pipe(
      Effect.orElseSucceed(() => ({
        stdout: "",
        stderr: "",
        code: 1,
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
      })),
    );

  if (result.code !== 0) return [] as ReadonlyArray<RawProcessEntry>;
  return parsePsProcessTable(result.stdout);
});

export const readProcessThreadEnvs = Effect.fn("ForkRuntime.readProcessThreadEnvs")(function* (
  pids: ReadonlyArray<number>,
) {
  if (pids.length === 0) return new Map<number, ThreadId>() as ReadonlyMap<number, ThreadId>;
  const platform = yield* HostProcess.Platform;
  const runner = yield* ProcessRunner.ProcessRunner;

  if (platform === "darwin") {
    const result = yield* runner
      .run({
        command: "ps",
        args: ["-E", "-ww", "-o", "pid=,command=", "-p", pids.join(",")],
        timeout: Duration.millis(PS_TIMEOUT_MS),
        maxOutputBytes: PS_MAX_OUTPUT_BYTES,
        outputMode: "truncate",
      })
      .pipe(
        Effect.orElseSucceed(() => ({
          stdout: "",
          stderr: "",
          code: 1,
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
        })),
      );
    return result.code === 0 ? parsePsEnvThreadIds(result.stdout) : new Map<number, ThreadId>();
  }

  return new Map<number, ThreadId>() as ReadonlyMap<number, ThreadId>;
});

export const terminateProcessTree = Effect.fn("ForkRuntime.terminateProcessTree")(
  function* (input: {
    readonly rootPid: number;
    readonly processes: ReadonlyArray<RawProcessEntry>;
    readonly ownServerPid: number;
  }) {
    if (input.rootPid === input.ownServerPid || input.rootPid <= 1) {
      return { killed: false, reason: "Refusing to signal server or init process." };
    }

    const childrenByPid = new Map<number, number[]>();
    for (const proc of input.processes) {
      let list = childrenByPid.get(proc.ppid);
      if (!list) {
        list = [];
        childrenByPid.set(proc.ppid, list);
      }
      list.push(proc.pid);
    }

    // Collect descendants bottom-up so child renderers are signaled alongside the browser root.
    const targets: number[] = [];
    const seen = new Set<number>();
    const visit = (pid: number) => {
      if (seen.has(pid) || pid === input.ownServerPid || pid <= 1) return;
      seen.add(pid);
      for (const child of childrenByPid.get(pid) ?? []) {
        visit(child);
      }
      targets.push(pid);
    };
    visit(input.rootPid);

    const signalPid = (pid: number, signal: NodeJS.Signals) =>
      Effect.sync(() => {
        try {
          process.kill(pid, signal);
          return true;
        } catch (error) {
          if (error instanceof Error && "code" in error && error.code === "ESRCH") {
            return true;
          }
          return false;
        }
      });

    const isAlive = (pid: number) =>
      Effect.sync(() => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      });

    for (const pid of targets) {
      yield* signalPid(pid, "SIGTERM");
    }

    const deadline = (yield* Clock.currentTimeMillis) + KILL_GRACE_MS;
    while ((yield* Clock.currentTimeMillis) < deadline) {
      const alive = yield* isAlive(input.rootPid);
      if (!alive) return { killed: true, reason: null };
      yield* Effect.sleep(KILL_POLL_INTERVAL);
    }

    // Escalate remaining processes in the tree to SIGKILL.
    for (const pid of targets) {
      yield* signalPid(pid, "SIGKILL");
    }
    yield* Effect.sleep(Duration.millis(100));
    const stillAlive = yield* isAlive(input.rootPid);
    return stillAlive
      ? { killed: false, reason: `Process ${input.rootPid} did not exit after SIGKILL.` }
      : { killed: true, reason: null };
  },
);
