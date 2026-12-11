import { assert, describe, it } from "@effect/vitest";
import type { ThreadContextBreakdown } from "@t3tools/contracts";
import {
  ProviderInstanceId,
  ProviderSessionId,
  ProviderThreadId,
  ThreadId,
} from "@t3tools/contracts";
import type { SDKControlGetContextUsageResponse } from "@anthropic-ai/claude-agent-sdk";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ProviderSessionManager from "../../orchestration-v2/ProviderSessionManager.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { claudeContextBreakdown } from "./claudeContextBreakdown.ts";
import * as ContextBreakdown from "./ContextBreakdown.ts";

const usage = {
  categories: [
    { id: "system_prompt", name: "System prompt", tokens: 1800, color: "x", kind: "used" },
    {
      id: "system_tools_deferred",
      name: "System tools (deferred)",
      tokens: 4800,
      color: "x",
      kind: "deferred",
      isDeferred: true,
    },
    { id: "memory_files", name: "Memory files", tokens: 8400, color: "x", kind: "used" },
    { id: "messages", name: "Messages", tokens: 427000, color: "x", kind: "used" },
    {
      id: "autocompact_buffer",
      name: "Autocompact buffer",
      tokens: 33000,
      color: "x",
      kind: "buffer",
    },
    { id: "free_space", name: "Free space", tokens: 189800, color: "x", kind: "free" },
    { name: "A row a newer CLI adds", tokens: 12, color: "x", kind: "used" },
  ],
  totalTokens: 447200,
  maxTokens: 1000000,
  rawMaxTokens: 1000000,
  percentage: 44.7,
  gridRows: [],
  model: "claude-haiku-5-5",
  memoryFiles: [
    { path: "/a/CLAUDE.md", type: "Project", tokens: 100 },
    { path: "/b/CLAUDE.md", type: "User", tokens: 8300 },
  ],
  mcpTools: [
    { name: "mcp__t3-code__a", serverName: "t3-code", tokens: 50, isLoaded: true },
    { name: "mcp__other__b", serverName: "other", tokens: 70, isLoaded: false },
  ],
  agents: [],
  skills: {
    totalSkills: 1,
    includedSkills: 1,
    tokens: 10,
    skillFrontmatter: [{ name: "review", source: "user", pluginName: "tools", tokens: 10 }],
  },
  isAutoCompactEnabled: true,
  apiUsage: null,
} satisfies SDKControlGetContextUsageResponse;

describe("claudeContextBreakdown", () => {
  it("classifies rows by id and kind, and leaves deferred entries uncounted", () => {
    const result = claudeContextBreakdown(usage, "resumed", "2026-12-11T00:00:00.000Z");
    assert.equal(result.basis, "exact");
    assert.equal(result.source, "resumed");
    assert.equal(result.totalTokens, 447200);
    assert.deepEqual(
      result.categories.map((category) => [category.id, category.kind]),
      [
        ["system_prompt", "used"],
        ["system_tools_deferred", "deferred"],
        ["memory_files", "used"],
        ["messages", "used"],
        ["autocompact_buffer", "buffer"],
        ["free_space", "free"],
        ["other", "used"],
      ],
    );
    assert.equal(result.categories.find((c) => c.id === "memory_files")?.count, 2);
    assert.deepEqual(
      result.mcpTools.map((tool) => [tool.name, tool.tokens]),
      [
        ["mcp__t3-code__a", 50],
        ["mcp__other__b", null],
      ],
    );
    assert.deepEqual(result.skills, [{ name: "review", detail: "tools", tokens: 10 }]);
  });
});

const threadId = ThreadId.make("thread:breakdown");
const providerInstanceId = ProviderInstanceId.make("claudeAgent");
const providerSessionId = ProviderSessionId.make("session:breakdown");
const breakdown = (source: ThreadContextBreakdown["source"]): ThreadContextBreakdown => ({
  basis: "exact",
  source,
  model: null,
  totalTokens: 1,
  maxTokens: 2,
  categories: [],
  memoryFiles: [],
  skills: [],
  agents: [],
  mcpTools: [],
  generatedAt: "2026-12-11T00:00:00.000Z",
});

const run = (options: {
  readonly live: Option.Option<{ readonly answer: ThreadContextBreakdown | undefined }>;
  readonly adapterAnswers: boolean;
}) => {
  const records = {
    thread: {
      activeProviderThreadId: ProviderThreadId.make("pt"),
      modelSelection: { instanceId: providerInstanceId, model: "haiku" },
      worktreePath: null,
    },
    providerThreads: [
      {
        id: ProviderThreadId.make("pt"),
        providerInstanceId,
        providerSessionId,
        nativeThreadRef: { driver: "claudeAgent", nativeId: "native", strength: "strong" },
      },
    ],
    providerSessions: [{ id: providerSessionId, cwd: "/work" }],
  };
  const layer = ContextBreakdown.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(ThreadManagement.ThreadManagementService)({
          getThreadRecords: () => Effect.succeed(records as never),
        }),
        Layer.mock(ProviderSessionManager.ProviderSessionManagerV2)({
          get: () =>
            Effect.succeed(
              Option.map(options.live, (live) => ({
                contextBreakdown: () => Effect.succeed(live.answer),
              })) as never,
            ),
        }),
        Layer.mock(ProviderAdapterRegistry.ProviderAdapterRegistryV2)({
          get: () =>
            Effect.succeed(
              (options.adapterAnswers
                ? { contextBreakdown: () => Effect.succeed(breakdown("resumed")) }
                : {}) as never,
            ),
        }),
      ),
    ),
  );
  return Effect.gen(function* () {
    return yield* (yield* ContextBreakdown.ContextBreakdown).get({ threadId });
  }).pipe(Effect.provide(layer));
};

describe("ContextBreakdown", () => {
  it.effect("prefers the live session's answer", () =>
    Effect.gen(function* () {
      const result = yield* run({
        live: Option.some({ answer: breakdown("live") }),
        adapterAnswers: true,
      });
      assert.equal(result.source, "live");
    }),
  );

  it.effect("falls back to the adapter when the live session holds no process", () =>
    Effect.gen(function* () {
      const result = yield* run({
        live: Option.some({ answer: undefined }),
        adapterAnswers: true,
      });
      assert.equal(result.source, "resumed");
    }),
  );

  it.effect("is unsupported when neither can answer", () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(run({ live: Option.none(), adapterAnswers: false }));
      assert.isTrue(Exit.isFailure(exit));
      assert.include(JSON.stringify(exit), "unsupported");
    }),
  );
});
