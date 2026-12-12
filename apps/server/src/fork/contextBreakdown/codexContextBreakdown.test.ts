// oxlint-disable effecttsgo/node-builtin-import -- The fixture writes compressed Codex rollouts using Node zstd.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeZlib from "node:zlib";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { codexContextBreakdown, distributeTokens } from "./codexContextBreakdown.ts";
import { readCodexRolloutBreakdown } from "./codexRollout.ts";

let ordinal = 0;
const line = (type: string, payload: unknown) =>
  JSON.stringify({ timestamp: "2026-12-11T10:00:00.000Z", ordinal: (ordinal += 1), type, payload });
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
const sessionMeta = (extra: Record<string, unknown> = {}) =>
  line("session_meta", { id: "abc", base_instructions: { text: "x".repeat(3600) }, ...extra });

const rollout = [
  sessionMeta(),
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

const run = (text: string, extra: { continuesEarlierFile?: boolean } = {}) =>
  codexContextBreakdown({
    rollout: text,
    maxTokens: undefined,
    generatedAt: "2026-12-11T00:00:00.000Z",
    ...extra,
  });
const tokensOf = (result: ReturnType<typeof run>, id: string) =>
  result?.categories.find((category) => category.id === id)?.tokens;

describe("codexContextBreakdown", () => {
  it("scales the estimated parts so they add up to Codex's own total", () => {
    const result = run(rollout);
    assert.equal(result?.basis, "estimated");
    assert.equal(result?.source, "transcript");
    assert.equal(result?.totalTokens, 9_800);
    assert.equal(result?.maxTokens, 258_400);
    const used = result?.categories.filter((category) => category.kind === "used") ?? [];
    assert.equal(
      used.reduce((sum, category) => sum + category.tokens, 0),
      9_800,
    );
    assert.equal(tokensOf(result, "reasoning"), 150);
    assert.equal(tokensOf(result, "free_space"), 248_600);
    assert.isAbove(tokensOf(result, "system_tools") ?? 0, 0);
    assert.deepEqual(
      result?.memoryFiles.map((file) => file.name),
      ["/work/app/AGENTS.md"],
    );
    assert.deepEqual(result?.skills.map((skill) => skill.name).toSorted(), ["deploy", "review"]);
  });

  it("drops what a rollback removed and what a compaction replaced", () => {
    const rolledBack = run(
      [rollout, line("event_msg", { type: "thread_rolled_back", num_turns: 1 })].join("\n"),
    );
    // The only real user turn is gone, and so is the total reported for it.
    assert.isUndefined(tokensOf(rolledBack, "messages"));

    const compacted = run(
      [
        rollout,
        line("compacted", { message: "summary of the work" }),
        tokenCount(2_000, 50, 0),
      ].join("\n"),
    );
    assert.equal(compacted?.totalTokens, 2_050);
  });

  it("does not call history that is not in the file tool definitions", () => {
    // The first request already carries a long conversation this file does not hold.
    const resumed = [
      sessionMeta({ history_base: { thread_id: "abc", end_ordinal_exclusive: 4219 } }),
      message("user", "continue"),
      tokenCount(514_000, 100, 0),
    ].join("\n");
    assert.isUndefined(tokensOf(run(resumed), "system_tools"));
    assert.equal(run(resumed)?.totalTokens, 514_100);
    // The same holds for a file that is named as the continuation of another.
    const named = [sessionMeta(), message("user", "continue"), tokenCount(514_000, 100, 0)].join(
      "\n",
    );
    assert.isUndefined(tokensOf(run(named, { continuesEarlierFile: true }), "system_tools"));

    // A compaction rebuilds the whole context in the file, so the next request can size the tools.
    const rebuilt = [
      resumed,
      line("compacted", {
        replacement_history: [
          {
            type: "message",
            role: "user",
            content: [{ type: "input_text", text: "q".repeat(3600) }],
          },
        ],
      }),
      tokenCount(14_000, 100, 0),
    ].join("\n");
    const tools = tokensOf(run(rebuilt), "system_tools") ?? 0;
    assert.isAbove(tools, 0);
    assert.isBelow(tools, 14_100);
    // The history the file lacks is shown as its own row, not pinned on the parts that are here.
    const lacking = run(resumed);
    assert.equal(
      tokensOf(lacking, "earlier_history"),
      514_100 - (tokensOf(lacking, "system_prompt") ?? 0) - (tokensOf(lacking, "messages") ?? 0),
    );
    assert.isBelow(tokensOf(lacking, "messages") ?? 0, 100);
    const used = lacking?.categories.filter((category) => category.kind === "used") ?? [];
    assert.equal(
      used.reduce((sum, category) => sum + category.tokens, 0),
      514_100,
    );
    // After a compaction the file holds it all again, and there is nothing left to name.
    assert.isUndefined(tokensOf(run(rebuilt), "earlier_history"));
    // A remainder no tool list could be is still not shown as tools.
    const absurd = [sessionMeta(), message("user", "hi"), tokenCount(900_000, 100, 0)].join("\n");
    assert.isUndefined(tokensOf(run(absurd), "system_tools"));
  });

  it("counts a sub-agent's answer, and an image as an image, not as its base64", () => {
    const image = line("response_item", {
      type: "function_call_output",
      output: {
        content: [
          { type: "input_image", image_url: `data:image/png;base64,${"A".repeat(2_000_000)}` },
        ],
      },
    });
    const withImage = run([sessionMeta(), image, tokenCount(5_000, 10, 0)].join("\n"));
    // 765 tokens, not half a million: the tool results stay a small part of the total.
    assert.isBelow(tokensOf(withImage, "tool_calls") ?? 0, 5_000);
    assert.isAbove(tokensOf(withImage, "system_prompt") ?? 0, 0);

    const agent = line("response_item", {
      type: "agent_message",
      content: [{ type: "input_text", text: "the sub-agent's result ".repeat(40) }],
    });
    assert.isAbove(tokensOf(run([sessionMeta(), agent].join("\n")), "messages") ?? 0, 0);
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

describe("readCodexRolloutBreakdown", () => {
  const withHome = <A, E>(
    run: (input: { home: string; fileSystem: FileSystem.FileSystem }) => Effect.Effect<A, E>,
  ) =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "codex-home-"));
      return yield* run({ home, fileSystem }).pipe(
        Effect.ensuring(Effect.sync(() => NodeFS.rmSync(home, { recursive: true, force: true }))),
      );
    }).pipe(Effect.provide(NodeServices.layer));
  // A UUIDv7 that starts 2026-12-11T02:00:00Z.
  const id = "019b0b4e-3a80-7222-8333-444455556666";
  const day = (home: string, date: string) => {
    const directory = NodePath.join(home, "sessions", ...date.split("-"));
    NodeFS.mkdirSync(directory, { recursive: true });
    return directory;
  };
  const read = (home: string, fileSystem: FileSystem.FileSystem, nativeId = id) =>
    readCodexRolloutBreakdown({
      fileSystem,
      home,
      nativeId,
      maxTokens: undefined,
      generatedAt: "2026-12-11T00:00:00.000Z",
    });

  it.effect("finds a conversation's file by id, plain or zstd, and not another's", () =>
    withHome(({ home, fileSystem }) =>
      Effect.gen(function* () {
        const directory = day(home, "2026-12-11");
        NodeFS.writeFileSync(
          NodePath.join(directory, `rollout-2026-12-11T10-00-00-${id}.jsonl.zst`),
          NodeZlib.zstdCompressSync(rollout),
        );
        NodeFS.writeFileSync(
          NodePath.join(directory, "rollout-2026-12-11T10-00-00-other.jsonl"),
          "not this one",
        );
        assert.equal((yield* read(home, fileSystem))?.totalTokens, 9_800);
        const missing = yield* Effect.flip(
          read(home, fileSystem, "019b0b4e-0000-7000-8000-000000000000"),
        );
        assert.equal(missing.reason, "not_found");
      }),
    ),
  );

  it.effect("finds a file outside the day its id says, and one that was archived", () =>
    withHome(({ home, fileSystem }) =>
      Effect.gen(function* () {
        const elsewhere = day(home, "2026-12-01");
        NodeFS.writeFileSync(
          NodePath.join(elsewhere, `rollout-2026-12-01T10-00-00-${id}.jsonl`),
          rollout,
        );
        assert.equal((yield* read(home, fileSystem))?.totalTokens, 9_800);
        const archivedId = "019b0b4e-3a80-7222-8333-000000000001";
        NodeFS.mkdirSync(NodePath.join(home, "archived_sessions"), { recursive: true });
        NodeFS.writeFileSync(
          NodePath.join(
            home,
            "archived_sessions",
            `rollout-2026-12-11T10-00-00-${archivedId}.jsonl`,
          ),
          rollout,
        );
        assert.equal((yield* read(home, fileSystem, archivedId))?.totalTokens, 9_800);
      }),
    ),
  );

  it.effect("reads what follows the last compaction however long the file is before it", () =>
    withHome(({ home, fileSystem }) =>
      Effect.gen(function* () {
        const directory = day(home, "2026-12-11");
        const filler = message("user", "f".repeat(300));
        const file = NodePath.join(directory, `rollout-2026-12-11T10-00-00-${id}.jsonl`);
        const compactedAt = [
          sessionMeta(),
          ...Array.from({ length: 20 }, () => filler),
          line("compacted", { message: "summary" }),
          tokenCount(500, 5, 0),
        ].join("\n");
        NodeFS.writeFileSync(file, compactedAt);
        const limits = { sinceCompaction: 2_000, inFile: 1_000_000 };
        // 20 lines of filler are over the limit, but they are before the compaction.
        const result = yield* readCodexRolloutBreakdown({
          fileSystem,
          home,
          nativeId: id,
          maxTokens: undefined,
          generatedAt: "2026-12-11T00:00:00.000Z",
          limits,
        });
        assert.equal(result?.totalTokens, 505);
        NodeFS.writeFileSync(
          file,
          [sessionMeta(), ...Array.from({ length: 20 }, () => filler)].join("\n"),
        );
        const tooLarge = yield* Effect.flip(
          readCodexRolloutBreakdown({
            fileSystem,
            home,
            nativeId: id,
            maxTokens: undefined,
            generatedAt: "2026-12-11T00:00:00.000Z",
            limits,
          }),
        );
        assert.equal(tooLarge.reason, "too_large");
      }),
    ),
  );
});
