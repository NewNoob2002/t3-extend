// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { codexContextBreakdown, distributeTokens } from "./codexContextBreakdown.ts";
import { readCodexRollout } from "./codexRollout.ts";

const line = (type: string, payload: unknown) => JSON.stringify({ type, payload });
const message = (role: string, text: string) =>
  line("response_item", {
    type: "message",
    role,
    content: [{ type: role === "assistant" ? "output_text" : "input_text", text }],
  });
const tokenCount = (input: number, output: number, reasoning: number, window = 258_400) =>
  line("event_msg", {
    type: "token_count",
    info: {
      last_token_usage: {
        input_tokens: input,
        output_tokens: output,
        reasoning_output_tokens: reasoning,
        total_tokens: input + output,
      },
      model_context_window: window,
    },
  });

const rollout = [
  line("session_meta", { id: "abc", base_instructions: { text: "x".repeat(3600) } }),
  line("turn_context", { model: "gpt-5.5" }),
  message("developer", "<permissions>" + "p".repeat(720)),
  message("developer", "<skills_instructions>\n- review: checks a diff\n- deploy: ships it\n"),
  message("user", "# AGENTS.md instructions for /work/app\n\nbe brief " + "r".repeat(360)),
  message("user", "请帮我看看这个函数"),
  tokenCount(9_000, 200, 120),
  message("assistant", "好的"),
  line("response_item", { type: "function_call", name: "shell", arguments: '{"cmd":"ls"}' }),
  line("response_item", { type: "function_call_output", output: "a\nb\nc" }),
  tokenCount(9_500, 300, 150),
].join("\n");

describe("codexContextBreakdown", () => {
  it("scales the estimated parts so they add up to Codex's own total", () => {
    const result = codexContextBreakdown({
      rollout,
      maxTokens: undefined,
      generatedAt: "2026-12-11T00:00:00.000Z",
    });
    assert.isDefined(result);
    assert.equal(result?.basis, "estimated");
    assert.equal(result?.source, "transcript");
    assert.equal(result?.totalTokens, 9_800);
    assert.equal(result?.maxTokens, 258_400);
    const used = result?.categories.filter((category) => category.kind === "used") ?? [];
    assert.equal(
      used.reduce((sum, category) => sum + category.tokens, 0),
      9_800,
    );
    assert.equal(result?.categories.find((category) => category.id === "reasoning")?.tokens, 150);
    assert.equal(
      result?.categories.find((category) => category.id === "free_space")?.tokens,
      248_600,
    );
    assert.isAbove(result?.categories.find((c) => c.id === "system_tools")?.tokens ?? 0, 0);
    assert.deepEqual(
      result?.memoryFiles.map((file) => file.name),
      ["/work/app/AGENTS.md"],
    );
    assert.deepEqual(result?.skills.map((skill) => skill.name).toSorted(), ["deploy", "review"]);
  });

  it("drops what a rollback removed and what a compaction replaced", () => {
    const rolledBack = codexContextBreakdown({
      rollout: [rollout, line("event_msg", { type: "thread_rolled_back", num_turns: 1 })].join(
        "\n",
      ),
      maxTokens: undefined,
      generatedAt: "2026-12-11T00:00:00.000Z",
    });
    // The only real user turn is gone, and so is the total reported for it.
    assert.equal(
      rolledBack?.categories.find((c) => c.id === "messages"),
      undefined,
    );

    const compacted = codexContextBreakdown({
      rollout: [
        rollout,
        line("compacted", { message: "summary of the work" }),
        tokenCount(2_000, 50, 0),
      ].join("\n"),
      maxTokens: undefined,
      generatedAt: "2026-12-11T00:00:00.000Z",
    });
    assert.equal(compacted?.totalTokens, 2_050);
  });

  it("splits a total into whole tokens that add up", () => {
    const parts = distributeTokens(100, [1, 1, 1]);
    assert.equal(
      parts.reduce((a, b) => a + b, 0),
      100,
    );
    assert.deepEqual(distributeTokens(10, [0, 0]), [0, 0]);
  });
});

describe("readCodexRollout", () => {
  it.effect("finds a conversation's file by id, plain or zstd, in the sessions tree", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "codex-home-"));
      const day = NodePath.join(home, "sessions", "2026", "12", "11");
      NodeFS.mkdirSync(day, { recursive: true });
      const id = "0198f2a1-1111-7222-8333-444455556666";
      NodeFS.writeFileSync(
        NodePath.join(day, `rollout-2026-12-11T10-00-00-${id}.jsonl.zst`),
        NodeZlib.zstdCompressSync("zst body"),
      );
      NodeFS.writeFileSync(NodePath.join(day, "rollout-2026-12-11T10-00-00-other.jsonl"), "other");
      try {
        assert.equal(yield* readCodexRollout({ fileSystem, home, nativeId: id }), "zst body");
        const missing = yield* Effect.flip(
          readCodexRollout({ fileSystem, home, nativeId: "0198f2a1-0000-0000-0000-000000000000" }),
        );
        assert.equal(missing.reason, "not_found");
      } finally {
        NodeFS.rmSync(home, { recursive: true, force: true });
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
