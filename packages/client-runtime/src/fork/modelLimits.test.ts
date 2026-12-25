import { ProviderDriverKind, ProviderInstanceId, type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { readModelLimit } from "./modelLimits.ts";

const now = Date.parse("2026-12-25T12:00:00.000Z");
const instanceId = ProviderInstanceId.make("codex");

function provider(
  windows: NonNullable<ServerProvider["usageLimits"]>["windows"] | null,
): ServerProvider {
  return {
    instanceId,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-25T11:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...(windows === null
      ? {}
      : { usageLimits: { checkedAt: "2026-12-25T11:00:00.000Z", windows } }),
  };
}

const session = {
  id: "five_hour",
  kind: "session",
  label: "Session",
  usedPercent: 40,
  windowDurationMins: 300,
  resetsAt: "2026-12-25T14:00:00.000Z",
} as const;
const weekly = {
  id: "seven_day",
  kind: "weekly",
  label: "Weekly",
  usedPercent: 85,
  windowDurationMins: 10_080,
  resetsAt: "2026-12-28T14:00:00.000Z",
} as const;

const read = (entry: ServerProvider, showUsed = false) =>
  readModelLimit({ instanceId, model: "gpt-6.1-sol", providers: [entry], now, showUsed });

describe("readModelLimit", () => {
  it("reads the limit closest to blocking the model", () => {
    expect(read(provider([session, weekly]))).toEqual({ left: 15, displayed: 15, tone: "warning" });
    expect(read(provider([session, weekly]), true)?.displayed).toBe(85);
  });

  it("skips a window that has already reset", () => {
    const reset = { ...weekly, resetsAt: "2026-12-25T11:59:00.000Z" };
    expect(read(provider([session, reset]))).toEqual({ left: 60, displayed: 60, tone: null });
  });

  it("marks a nearly used limit as an error", () => {
    expect(read(provider([{ ...session, usedPercent: 92 }]))?.tone).toBe("error");
  });

  it("has nothing for another company's model listed under Codex", () => {
    expect(
      readModelLimit({
        instanceId,
        model: "workbuddy/deepseek-v4.1-flash",
        providers: [provider([session, weekly])],
        now,
        showUsed: false,
      }),
    ).toBeNull();
  });

  it("has nothing for an instance without a reading", () => {
    expect(read(provider(null))).toBeNull();
    expect(
      readModelLimit({ instanceId, model: "x", providers: [], now, showUsed: false }),
    ).toBeNull();
  });
});
