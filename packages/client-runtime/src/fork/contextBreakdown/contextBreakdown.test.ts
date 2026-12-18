import {
  NodeId,
  ProviderThreadId,
  ProviderTurnId,
  RunAttemptId,
  ThreadId,
  type OrchestrationV2ProviderTurn,
  type ThreadContextBreakdown,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { translatorFor } from "../../i18n/store.ts";
import { v2MessageRow, v2Projection } from "../../state/orchestrationV2TestFixtures.ts";
import { buildContextBreakdownView, deriveThreadContextDetails } from "./contextBreakdown.ts";
import { replyTurnDetails } from "./turnDetails.ts";

const projection = (usage: Record<string, unknown> | undefined, driver = "claudeAgent") =>
  ({
    thread: { activeProviderThreadId: "pt-1", forkedFrom: null },
    contextTransfers: [],
    runs: [],
    attempts: [],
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
  it("ignores rolled back turns and retired providers when displaying a model", () => {
    const result = deriveThreadContextDetails({
      thread: { activeProviderThreadId: "active", forkedFrom: null },
      contextTransfers: [],
      providerThreads: [{ id: "active", driver: "codex", contextUsage: null }],
      runs: [{ id: "undo", status: "rolled_back" }],
      attempts: [{ id: "discarded", runId: "undo" }],
      providerTurns: [
        { providerThreadId: "active", status: "completed", model: "retained" },
        {
          providerThreadId: "active",
          status: "completed",
          model: "undone",
          runAttemptId: "discarded",
        },
        { providerThreadId: "retired", status: "completed", model: "old" },
      ],
    } as never);
    expect(result.lastTurn?.model).toBe("retained");
  });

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

// fork: a follow-up native turn can share the old reply's run and attempt.
it("keeps the reply's own model, cache and usage even when its attempt continued", () => {
  const first: OrchestrationV2ProviderTurn = {
    id: ProviderTurnId.make("first"),
    nodeId: NodeId.make("node"),
    providerThreadId: ProviderThreadId.make("provider"),
    runAttemptId: RunAttemptId.make("attempt"),
    ordinal: 1,
    nativeTurnRef: null,
    startedAt: DateTime.makeUnsafe("2026-12-11T09:59:58Z"),
    completedAt: DateTime.makeUnsafe("2026-12-11T10:00:00Z"),
    status: "completed",
    modelObservation: {
      requestedModel: "auto",
      responseCount: 1,
      responses: [{ ordinal: 1, model: "older" }],
    },
    tokenUsage: {
      usedTokens: 100,
      inputTokens: 100,
      cachedInputTokens: 25,
      updatedAt: "2026-12-11T10:00:00Z",
    },
    turnTokenUsage: {
      usageScope: "main_agent",
      usageStatus: "complete",
      hasSubagents: false,
      inputTokens: 400,
      outputTokens: 17,
    },
  };
  const next = {
    ...first,
    id: ProviderTurnId.make("next"),
    ordinal: 2,
    modelObservation: { requestedModel: "newer", responseCount: 0, responses: [] },
    tokenUsage: {
      usedTokens: 100,
      inputTokens: 100,
      cachedInputTokens: 90,
      updatedAt: "2026-12-11T10:01:00Z",
    },
    turnTokenUsage: undefined,
  };
  const row = v2MessageRow("reply", 1);
  if (row.item.type !== "user_message") throw new Error("Expected a message fixture");
  const reply = {
    ...row,
    item: {
      ...row.item,
      type: "assistant_message" as const,
      streaming: false,
      providerTurnId: first.id,
      providerThreadId: first.providerThreadId,
      startedAt: DateTime.makeUnsafe("2026-12-11T09:59:59Z"),
      completedAt: first.completedAt,
    },
  };
  const thread = { ...v2Projection, providerTurns: [first, next], turnItems: [reply.item] };
  const t = translatorFor("en");
  expect(replyTurnDetails(thread, reply, t)).toMatchObject({
    summary: { names: ["older"], metrics: [{ value: 400 }, { value: 17 }] },
    cache: { hitPercent: 25 },
    timing: expect.stringContaining("17 tok/s"),
  });
  expect(replyTurnDetails({ ...thread, turnItems: [] }, reply, t)?.timing).toBe("");
  expect(replyTurnDetails({ ...thread, providerTurns: [next] }, reply, t)).toBeNull();
  expect(
    replyTurnDetails(thread, { ...reply, sourceThreadId: ThreadId.make("other") }, t),
  ).toBeNull();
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

  it("lists used parts, then free space, then the reserve, and counts nothing for rows loaded on demand", () => {
    const view = buildContextBreakdownView(breakdown);
    expect(view.rows.map((row) => [row.id, row.percent])).toEqual([
      ["system_prompt", 2],
      ["skills", 8],
      ["system_tools_deferred", null],
      ["mcp_tools", null],
      ["free_space", 86.7],
      ["autocompact_buffer", 3.3],
    ]);
    expect(view.rows.find((row) => row.id === "skills")?.items).toHaveLength(2);
    expect(view.rows.find((row) => row.id === "system_tools_deferred")?.tokens).toBe(4_800);
    expect(view.segments.map((segment) => segment.id)).toEqual(["system_prompt", "skills"]);
    expect(view.reserve?.widthPercent).toBeCloseTo(3.3);
    expect(view.rows.find((row) => row.id === "mcp_tools")).toMatchObject({ notCounted: true });
    expect(view.mcpNotCounted).toBe(true);
    expect(view.estimated).toBe(false);
  });

  it("measures free space against the window the header uses, not the provider's smaller one", () => {
    const view = buildContextBreakdownView(
      {
        ...breakdown,
        maxTokens: 150_000,
        categories: [
          { id: "system_prompt", kind: "used", tokens: 20_000 },
          { id: "autocompact_buffer", kind: "buffer", tokens: 33_000 },
          { id: "free_space", kind: "free", tokens: 97_000 },
        ],
      },
      1_000_000,
    );
    const tokens = (id: string) => view.rows.find((row) => row.id === id)?.tokens;
    expect(tokens("free_space")).toBe(947_000);
    expect(view.rows.reduce((sum, row) => sum + row.tokens, 0)).toBe(1_000_000);
    expect(view.rows.find((row) => row.id === "system_prompt")?.percent).toBe(2);
  });

  it("splits the MCP list between loaded and on-demand rows and counts what is not listed", () => {
    const view = buildContextBreakdownView({
      ...breakdown,
      source: "live",
      categories: [
        { id: "mcp_tools", kind: "used", tokens: 900, count: 3 },
        { id: "mcp_tools_deferred", kind: "deferred", tokens: 50, count: 1 },
      ],
      mcpTools: [
        { name: "a", tokens: 600 },
        { name: "b", tokens: 300 },
        { name: "c", tokens: 50, deferred: true },
      ],
    });
    const mcp = view.rows.find((row) => row.id === "mcp_tools");
    expect(mcp?.items.map((item) => item.name)).toEqual(["a", "b"]);
    expect(mcp?.moreItems).toBe(1);
    expect(
      view.rows.find((row) => row.id === "mcp_tools_deferred")?.items.map((item) => item.name),
    ).toEqual(["c"]);
    expect(view.mcpNotCounted).toBe(false);
  });

  it("flags a session whose earlier history is only a total, and counts it as used", () => {
    const view = buildContextBreakdownView({
      ...breakdown,
      source: "transcript",
      categories: [
        { id: "skills", kind: "used", tokens: 3_000 },
        { id: "earlier_history", kind: "used", tokens: 97_000 },
        { id: "free_space", kind: "free", tokens: 900_000 },
      ],
    });
    expect(view.hasEarlierHistory).toBe(true);
    expect(view.segments.map((segment) => segment.id)).toEqual(["skills", "earlier_history"]);
    expect(buildContextBreakdownView(breakdown).hasEarlierHistory).toBe(false);
  });

  it("marks an estimate", () => {
    expect(
      buildContextBreakdownView({ ...breakdown, basis: "estimated", source: "transcript" }),
    ).toMatchObject({ estimated: true, mcpNotCounted: false });
  });
});
