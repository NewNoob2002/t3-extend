import { assert, describe, it } from "@effect/vitest";
import type { SDKControlGetContextUsageResponse } from "@anthropic-ai/claude-agent-sdk";

import { claudeContextBreakdown } from "./claudeContextBreakdown.ts";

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
    { id: "mcp_tools", name: "MCP tools", tokens: 120, color: "x", kind: "used" },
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
  it("classifies rows by id and kind, keeps what a deferred tool would take", () => {
    const result = claudeContextBreakdown(usage, "live", "2026-12-11T00:00:00.000Z");
    assert.equal(result.basis, "exact");
    assert.equal(result.totalTokens, 447200);
    assert.deepEqual(
      result.categories.map((category) => [category.id, category.kind]),
      [
        ["system_prompt", "used"],
        ["system_tools_deferred", "deferred"],
        ["mcp_tools", "used"],
        ["memory_files", "used"],
        ["messages", "used"],
        ["autocompact_buffer", "buffer"],
        ["free_space", "free"],
        ["other", "used"],
      ],
    );
    assert.equal(result.categories.find((c) => c.id === "memory_files")?.count, 2);
    assert.equal(result.categories.find((c) => c.id === "mcp_tools")?.count, 1);
    assert.deepEqual(
      result.mcpTools.map((tool) => [tool.name, tool.tokens, tool.deferred]),
      [
        ["mcp__other__b", 70, true],
        ["mcp__t3-code__a", 50, undefined],
      ],
    );
    assert.deepEqual(result.skills, [{ name: "review", detail: "tools", tokens: 10 }]);
  });

  it("names a row it has no id for, and reads the kind of one from an older CLI", () => {
    const result = claudeContextBreakdown(
      {
        ...usage,
        categories: [
          { name: "Free space", tokens: 9, color: "x", id: "free_space" },
          { name: "Something new", tokens: 3, color: "x" },
          { name: "Another new one", tokens: 4, color: "x" },
        ],
      } as unknown as SDKControlGetContextUsageResponse,
      "live",
      "2026-12-11T00:00:00.000Z",
    );
    assert.deepEqual(
      result.categories.map((c) => [c.id, c.kind, c.label]),
      [
        ["free_space", "free", undefined],
        ["other", "used", "Something new"],
        ["other", "used", "Another new one"],
      ],
    );
  });

  it("says nothing about MCP when the process that counted started none", () => {
    const result = claudeContextBreakdown(usage, "resumed", "2026-12-11T00:00:00.000Z");
    assert.isFalse(result.categories.some((category) => category.id === "mcp_tools"));
    assert.deepEqual(result.mcpTools, []);
  });
});
