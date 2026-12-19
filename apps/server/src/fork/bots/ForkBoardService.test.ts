import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  FORK_PRIMARY_BOT_ID,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../../config.ts";
import { advertisedJsonSchema } from "../../mcp/advertisedJsonSchema.ts";
import { ForkBoardToolkit } from "../../mcp/toolkits/forkBoard/tools.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import { ThreadLaunchService } from "../../orchestration-v2/ThreadLaunchService.ts";
import { ProjectService } from "../../project/ProjectService.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import * as ForkBoardService from "./ForkBoardService.ts";
import * as ForkBotService from "./ForkBotService.ts";
import * as ForkBotsLayer from "./layer.ts";
import { deriveProjectCodePrefix } from "./schema.ts";

const makeBoardLayer = () =>
  ForkBoardService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        NodeSqliteClient.layer({ filename: ":memory:" }),
        ServerConfig.layerTest(process.cwd(), { prefix: "t3x-fork-board-test-" }),
      ).pipe(Layer.provideMerge(NodeServices.layer)),
    ),
  );

it("derives readable two-character task code prefixes", () => {
  expect(deriveProjectCodePrefix("t3-extend", null)).toBe("TE");
  expect(deriveProjectCodePrefix("mira", null)).toBe("MI");
  expect(deriveProjectCodePrefix("x", null)).toBe("XX");
  expect(deriveProjectCodePrefix("中文项目", null)).toBe("BD");
  expect(deriveProjectCodePrefix(null, null)).toBe("BD");
});

it("advertises valid JSON schemas for every ForkBoard MCP tool", () => {
  for (const tool of Object.values(ForkBoardToolkit.tools)) {
    const schema = advertisedJsonSchema(tool);
    expect(schema, tool.name).toMatchObject({ type: "object" });
  }
});

it.effect(
  "persists tasks, allocates monotonic codes, links multi-env threads, and streams updates",
  () =>
    Effect.gen(function* () {
      const board = yield* ForkBoardService.ForkBoardService;

      const initial = yield* board.snapshot;
      expect(initial.tasks).toEqual([]);
      expect(initial.bots.map((bot) => bot.id)).toEqual([FORK_PRIMARY_BOT_ID]);

      const updatesFiber = yield* board.subscribe.pipe(
        Stream.take(3),
        Stream.runCollect,
        Effect.forkChild,
      );

      const first = yield* board.createTask({
        title: "重构推送队列",
        description: "统一离线重试与节流策略",
        stage: "idea",
        projectKey: "proj:t3-extend",
        projectLabel: "t3-extend",
        priority: "high",
        rawInput: "推送有时候会重复发，需要治理一下",
        confirmedScope: "仅重构服务端重试队列",
        constraints: "不能破坏已有 APNs 通道",
        acceptance: [
          { id: "ac-1", text: "离线恢复后不重复推送", done: false },
          { id: "ac-2", text: "单测全绿", done: true },
        ],
      });
      expect(first.code).toBe("TE-1");
      expect(first.stage).toBe("idea");
      expect(first.priority).toBe("high");
      expect(first.acceptance).toHaveLength(2);

      const second = yield* board.createTask({
        title: "补齐看板筛选",
        projectKey: "proj:t3-extend",
        projectLabel: "t3-extend",
        stage: "todo",
      });
      expect(second.code).toBe("TE-2");

      const moved = yield* board.moveStage({ taskId: first.id, stage: "doing" });
      expect(moved.stage).toBe("doing");

      const envMini = EnvironmentId.make("env-mini");
      const envMbp = EnvironmentId.make("env-mbp");
      const t1 = ThreadId.make("thread-1");
      const t2 = ThreadId.make("thread-2");

      yield* board.linkThread({
        taskId: first.id,
        environmentId: envMini,
        threadId: t1,
        role: "primary",
      });
      const linked = yield* board.linkThread({
        taskId: first.id,
        environmentId: envMbp,
        threadId: t2,
        role: "subtask",
      });
      expect(linked.links).toHaveLength(2);
      expect(linked.links.map((link) => `${link.environmentId}:${link.threadId}`)).toEqual([
        "env-mini:thread-1",
        "env-mbp:thread-2",
      ]);

      const flagged = yield* board.setManualNeedsYou({
        taskId: first.id,
        manualNeedsYou: true,
        reason: "等待确认最终交互方案",
      });
      expect(flagged.manualNeedsYou).toBe(true);
      expect(flagged.manualNeedsYouReason).toBe("等待确认最终交互方案");

      const clearedFlag = yield* board.updateTask({
        taskId: first.id,
        manualNeedsYou: false,
      });
      expect(clearedFlag.manualNeedsYou).toBe(false);
      expect(clearedFlag.manualNeedsYouReason).toBeNull();

      const archived = yield* board.archiveTask(first.id);
      expect(archived.stage).toBe("archived");
      expect(archived.archivedAt).not.toBeNull();
      expect(archived.manualNeedsYou).toBe(false);

      const activeList = yield* board.listTasks();
      expect(activeList.map((task) => task.id)).toEqual([second.id]);

      const restored = yield* board.restoreTask({ taskId: first.id });
      expect(restored.stage).toBe("todo");
      expect(restored.archivedAt).toBeNull();

      const promoted1 = yield* board.promoteThread({
        environmentId: envMbp,
        threadId: ThreadId.make("thread-ordinary"),
        title: "普通对话转任务",
        projectLabel: "mira",
      });
      const promoted2 = yield* board.promoteThread({
        environmentId: envMbp,
        threadId: ThreadId.make("thread-ordinary"),
        title: "重复转正应幂等",
        projectLabel: "mira",
      });
      expect(promoted1.code).toBe("MI-1");
      expect(promoted2.id).toBe(promoted1.id);
      expect(promoted1.links).toHaveLength(1);

      yield* board.archiveTask(promoted1.id);
      const repromoted = yield* board.promoteThread({
        environmentId: envMbp,
        threadId: ThreadId.make("thread-ordinary"),
        title: "已归档任务再次转正应恢复",
        projectLabel: "mira",
      });
      expect(repromoted.id).toBe(promoted1.id);
      expect(repromoted.stage).toBe("doing");
      expect(repromoted.archivedAt).toBeNull();

      const unlinked = yield* board.unlinkThread({
        taskId: first.id,
        environmentId: envMbp,
        threadId: t2,
      });
      expect(unlinked.links).toHaveLength(1);

      yield* board.deleteTask(second.id);
      const remaining = yield* board.listTasks({ includeArchived: true });
      expect(remaining.map((task) => task.id).toSorted()).toEqual(
        [first.id, promoted1.id].toSorted(),
      );

      const streamSnapshots = yield* Fiber.join(updatesFiber);
      expect(streamSnapshots.length).toBe(3);
    }).pipe(Effect.provide(makeBoardLayer())),
);

it.effect("syncs isolated workspace instruction files and launches Master Bot topics", () =>
  Effect.gen(function* () {
    const launchedInputs: Array<{ readonly projectId: string; readonly title: string }> = [];
    const createdProjects: Array<{ readonly id: string; readonly workspaceRoot: string }> = [];
    const fixedTime = "2026-12-19T10:00:00.000Z";

    const stubProjects = {
      getById: () => Effect.succeedNone,
      getByWorkspaceRoot: () => Effect.succeedNone,
      bootstrap: (input: {
        readonly projectId: string;
        readonly title: string;
        readonly workspaceRoot: string;
      }) =>
        Effect.sync(() => {
          createdProjects.push({ id: input.projectId, workspaceRoot: input.workspaceRoot });
          return {
            created: true,
            project: {
              id: input.projectId,
              title: input.title,
              workspaceRoot: input.workspaceRoot,
              defaultModelSelection: null,
              scripts: [],
              trackedFolders: [],
              createdAt: fixedTime,
              updatedAt: fixedTime,
              deletedAt: null,
            },
          };
        }),
    } as unknown as ProjectService["Service"];

    const stubLaunches = {
      launch: (input: {
        readonly projectId: string;
        readonly title: string;
        readonly threadId?: ThreadId;
      }) =>
        Effect.sync(() => {
          launchedInputs.push({ projectId: input.projectId, title: input.title });
          return {
            threadId: input.threadId ?? ThreadId.make("thread:bot:test"),
            projection: {},
            resumed: false,
          };
        }),
    } as unknown as ThreadLaunchService["Service"];

    const stubOrchestrator = {
      getShellSnapshot: () => Effect.succeed({ snapshotSequence: 1, threads: [] }),
      getThreadShell: () => Effect.succeed(null),
    } as unknown as OrchestratorV2["Service"];

    const stubProviders = {
      getProviders: Effect.succeed([
        {
          instanceId: ProviderInstanceId.make("codex"),
          driverKind: "codex",
          enabled: true,
          installed: true,
          status: "ready",
          auth: { status: "authenticated" },
          models: [{ slug: "gpt-6.3-astra", name: "GPT-6.3 Astra" }],
        },
      ]),
    } as unknown as ProviderRegistry["Service"];

    const stubSettings = {
      getSettings: Effect.succeed({ defaultModelSelection: null }),
    } as unknown as ServerSettingsService["Service"];

    const deps = Layer.mergeAll(
      NodeSqliteClient.layer({ filename: ":memory:" }),
      ServerConfig.layerTest(process.cwd(), { prefix: "t3x-fork-bot-test-" }),
      Layer.succeed(ProjectService, stubProjects),
      Layer.succeed(ThreadLaunchService, stubLaunches),
      Layer.succeed(OrchestratorV2, stubOrchestrator),
      Layer.succeed(ProviderRegistry, stubProviders),
      Layer.succeed(ServerSettingsService, stubSettings),
    ).pipe(Layer.provideMerge(NodeServices.layer));

    const botLayer = ForkBotsLayer.layer.pipe(Layer.provideMerge(deps));

    yield* Effect.gen(function* () {
      const botService = yield* ForkBotService.ForkBotService;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const state = yield* botService.getState();
      expect(state.bot.id).toBe(FORK_PRIMARY_BOT_ID);
      expect(state.bot.projectId).toBe("project:fork-bot:primary");
      expect(createdProjects).toHaveLength(1);

      const agentsMdPath = path.join(state.bot.workspacePath, "AGENTS.md");
      const initialPrompt = yield* fs.readFileString(agentsMdPath);
      expect(initialPrompt).toContain("主 Bot 工作规则");

      const updated = yield* botService.updateProfile({
        name: "总控助手",
        systemPrompt: "# Custom Bot Rules\nNever touch business repositories directly.",
      });
      expect(updated.bot.name).toBe("总控助手");
      const updatedPrompt = yield* fs.readFileString(agentsMdPath);
      expect(updatedPrompt).toContain("Never touch business repositories directly.");

      const topicState = yield* botService.newTopic({
        title: "规划本周看板需求",
      });
      expect(launchedInputs).toHaveLength(1);
      expect(launchedInputs[0]).toEqual({
        projectId: "project:fork-bot:primary",
        title: "规划本周看板需求",
      });
      expect(topicState.bot.projectId).toBe("project:fork-bot:primary");
      expect(topicState.bot.activeThreadId).not.toBeNull();
      expect(topicState.recentThreadIds[0]).toBe(topicState.bot.activeThreadId);
    }).pipe(Effect.provide(botLayer));
  }),
);
