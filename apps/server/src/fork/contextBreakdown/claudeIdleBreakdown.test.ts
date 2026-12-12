import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  ClaudeSettings,
  ProviderInstanceId,
  ThreadId,
  type OrchestrationV2ProviderThread,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as ClaudeAdapterV2 from "../../orchestration-v2/Adapters/ClaudeAdapterV2.ts";

const threadId = ThreadId.make("thread:idle-breakdown");
const providerThread = {
  nativeThreadRef: { driver: "claudeAgent", nativeId: "native-idle", strength: "strong" },
  providerSessionId: "session:idle-breakdown",
} as unknown as OrchestrationV2ProviderThread;
const modelSelection = {
  instanceId: ProviderInstanceId.make(ClaudeAdapterV2.CLAUDE_PROVIDER),
  model: "claude-haiku-4-5-20251001",
};

const settingsWithLaunchArgs = Schema.decodeSync(ClaudeSettings)({
  launchArgs: "--mcp-config /tmp/user-servers.json --add-dir /tmp/extra",
});

const usage = {
  categories: [{ id: "messages", name: "Messages", tokens: 10, color: "x", kind: "used" }],
  totalTokens: 10,
  maxTokens: 200_000,
  rawMaxTokens: 200_000,
  percentage: 0,
  gridRows: [],
  model: "claude-haiku-4-5-20251001",
  memoryFiles: [],
  mcpTools: [{ name: "mcp__t3-code__a", serverName: "t3-code", tokens: 5 }],
  agents: [],
  isAutoCompactEnabled: true,
  apiUsage: null,
};

/** An adapter whose Claude processes are doubles that count how often they are closed. */
const withAdapter = <A, E>(
  getContextUsage: Effect.Effect<typeof usage, never>,
  run: (input: {
    readonly adapter: ProviderAdapter.ProviderAdapterV2["Service"];
    readonly closed: () => number;
    readonly opened: () => ReadonlyArray<Record<string, unknown>>;
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const fileSystem = yield* FileSystem.FileSystem;
    const attachmentsDir = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-idle-claude-" });
    let closed = 0;
    const opened: Array<Record<string, unknown>> = [];
    const adapter = yield* ClaudeAdapterV2.makeClaudeAdapterV2({
      instanceId: ClaudeAdapterV2.CLAUDE_DEFAULT_INSTANCE_ID,
      settings: settingsWithLaunchArgs,
      environment: {},
      attachmentsDir,
      fileSystem,
      path: yield* Path.Path,
      random: yield* SecureRandom.SecureRandom,
      idAllocator: yield* IdAllocator.IdAllocatorV2,
      queryRunner: {
        allocateSessionId: Effect.succeed("unused"),
        open: (input) =>
          Effect.sync(() => {
            opened.push(input.options as unknown as Record<string, unknown>);
            return {
              messages: Stream.never,
              getContextUsage: getContextUsage as never,
              close: Effect.sync(() => {
                closed += 1;
              }),
            } as never;
          }),
        forkSession: () => Effect.die("unused"),
        subagentLaunchToolUseId: () => Effect.succeed(null),
        subagentModel: () => Effect.succeed(null),
        assertComplete: Effect.void,
      },
    });
    return yield* run({ adapter, closed: () => closed, opened: () => opened });
  }).pipe(
    Effect.provide(
      Layer.mergeAll(
        IdAllocator.layer.pipe(Layer.provide(NodeCrypto.layer)),
        McpProviderSessions.layer,
        NodeServices.layer,
        NodeCrypto.layer,
      ),
    ),
  );
const ask = (adapter: ProviderAdapter.ProviderAdapterV2["Service"]) =>
  adapter.contextBreakdown!({ threadId, providerThread, modelSelection, cwd: "/workspace" });

describe("the short-lived Claude process that counts an idle thread's context", () => {
  it.effect("starts none of the user's MCP servers or hooks, writes nothing, and is closed", () =>
    withAdapter(Effect.succeed(usage), ({ adapter, closed, opened }) =>
      Effect.gen(function* () {
        const result = (yield* ask(adapter)) as unknown as { source: string; mcpTools: unknown[] };
        assert.equal(result.source, "resumed");
        // Nothing of MCP is reported, so no number can contradict the note that it was not counted.
        assert.deepEqual(result.mcpTools, []);
        assert.equal(closed(), 1);
        const options = opened()[0]!;
        assert.equal(options.persistSession, false);
        assert.equal(options.strictMcpConfig, true);
        assert.deepEqual((options.settings as { disableAllHooks?: boolean }).disableAllHooks, true);
        assert.isUndefined((options.extraArgs as Record<string, unknown>)["mcp-config"]);
        assert.isUndefined(options.mcpServers);
        assert.equal((options.env as Record<string, string>).ENABLE_CLAUDEAI_MCP_SERVERS, "false");
      }),
    ),
  );

  it.effect("is closed when the count takes too long", () =>
    withAdapter(Effect.never, ({ adapter, closed }) =>
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Effect.exit(ask(adapter)));
        yield* TestClock.adjust("91 seconds");
        const exit = yield* Fiber.join(fiber);
        assert.isTrue(Exit.isFailure(exit));
        assert.include(JSON.stringify(exit), "timeout");
        assert.equal(closed(), 1);
      }),
    ),
  );

  it.effect("is closed when the person stops waiting", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      yield* withAdapter(
        Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
        ({ adapter, closed }) =>
          Effect.gen(function* () {
            const fiber = yield* Effect.forkChild(ask(adapter));
            yield* Deferred.await(started);
            yield* Fiber.interrupt(fiber);
            assert.equal(closed(), 1);
          }),
      );
    }),
  );
});
