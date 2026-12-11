import type { ThreadContextBreakdown } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  buildContextBreakdownView,
  deriveThreadContextDetails,
  supportsContextBreakdown,
} from "./contextBreakdown.ts";

const projection = (usage: Record<string, unknown> | undefined, driver = "claudeAgent") =>
  ({
    thread: { activeProviderThreadId: "pt-1", forkedFrom: null },
    contextTransfers: [],
    providerThreads: [{ id: "pt-1", driver, contextUsage: null }],
    providerTurns:
      usage === undefined
        ? []
        : [
            {
              providerThreadId: "pt-1",
              tokenUsage: { usedTokens: 1, updatedAt: "2026-12-11T10:00:00.000Z", ...usage },
            },
          ],
  }) as never;

describe("deriveThreadContextDetails", () => {
  it("splits the last request's prompt into read, written and uncached", () => {
    expect(
      deriveThreadContextDetails(
        projection({
          inputTokens: 447_134,
          cachedInputTokens: 447_100,
          cacheCreationInputTokens: 33,
        }),
      ),
    ).toEqual({
      driver: "claudeAgent",
      promptTokens: 447_134,
      cacheReadTokens: 447_100,
      cacheWriteTokens: 33,
      uncachedTokens: 1,
      hitPercent: 99.9,
    });
  });

  it("leaves the write out where the provider does not report it", () => {
    expect(
      deriveThreadContextDetails(
        projection({ inputTokens: 1000, cachedInputTokens: 250 }, "codex"),
      ),
    ).toMatchObject({ cacheWriteTokens: null, uncachedTokens: 750, hitPercent: 25 });
  });

  it("has no cache numbers before a request, or without a cached count", () => {
    expect(deriveThreadContextDetails(projection(undefined))).toMatchObject({
      driver: "claudeAgent",
      hitPercent: null,
    });
    expect(deriveThreadContextDetails(projection({ inputTokens: 1000 }))).toMatchObject({
      hitPercent: null,
    });
  });
});

describe("buildContextBreakdownView", () => {
  const breakdown: ThreadContextBreakdown = {
    basis: "exact",
    source: "resumed",
    model: null,
    totalTokens: 100_000,
    maxTokens: 1_000_000,
    categories: [
      { id: "system_prompt", kind: "used", tokens: 20_000 },
      { id: "system_tools_deferred", kind: "deferred", tokens: 4_800 },
      { id: "skills", kind: "used", tokens: 80_000, count: 2 },
      { id: "custom_agents", kind: "used", tokens: 0 },
      { id: "autocompact_buffer", kind: "buffer", tokens: 33_000 },
      { id: "free_space", kind: "free", tokens: 867_000 },
    ],
    memoryFiles: [],
    skills: [
      { name: "review", detail: "user", tokens: 50_000 },
      { name: "deploy", tokens: 5, deferred: true },
    ],
    agents: [],
    mcpTools: [],
    generatedAt: "2026-12-11T10:00:00.000Z",
  };

  it("draws used and reserved parts, counts nothing for rows loaded on demand", () => {
    const view = buildContextBreakdownView(breakdown);
    expect(view.rows.map((row) => [row.id, row.percent])).toEqual([
      ["system_prompt", 2],
      ["system_tools_deferred", null],
      ["skills", 8],
      ["autocompact_buffer", 3.3],
      ["free_space", 86.7],
    ]);
    expect(view.rows.find((row) => row.id === "skills")?.items).toHaveLength(2);
    expect(view.segments.map((segment) => [segment.id, segment.hatched])).toEqual([
      ["system_prompt", false],
      ["skills", false],
      ["autocompact_buffer", true],
    ]);
    expect(view.mcpNotCounted).toBe(true);
    expect(view.estimated).toBe(false);
  });

  it("marks an estimate", () => {
    expect(
      buildContextBreakdownView({ ...breakdown, basis: "estimated", source: "transcript" }),
    ).toMatchObject({ estimated: true, mcpNotCounted: false });
  });
});

describe("supportsContextBreakdown", () => {
  it("is Claude and Codex only", () => {
    expect(supportsContextBreakdown("claudeAgent")).toBe(true);
    expect(supportsContextBreakdown("codex")).toBe(true);
    expect(supportsContextBreakdown("antigravity")).toBe(false);
    expect(supportsContextBreakdown(null)).toBe(false);
  });
});
