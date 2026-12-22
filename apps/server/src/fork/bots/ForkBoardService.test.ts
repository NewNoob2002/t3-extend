import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  EnvironmentId,
  FORK_PRIMARY_BOT_ID,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../../config.ts";
import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import { advertisedJsonSchema } from "../../mcp/advertisedJsonSchema.ts";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolExposure from "../../mcp/McpToolExposure.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as ForkBoardHandlers from "../../mcp/toolkits/forkBoard/handlers.ts";
import { ForkBoardToolkit } from "../../mcp/toolkits/forkBoard/tools.ts";
import { OrchestratorV2 } from "../../orchestration-v2/Orchestrator.ts";
import { ThreadLaunchService } from "../../orchestration-v2/ThreadLaunchService.ts";
import { ThreadManagementService } from "../../orchestration-v2/ThreadManagementService.ts";
import { ProjectService } from "../../project/ProjectService.ts";
import { ProviderRegistry } from "../../provider/ProviderRegistry.ts";
import { ServerSettingsService } from "../../serverSettings.ts";
import { TextGeneration } from "../../textGeneration/TextGeneration.ts";
import * as ForkBoardIntakeService from "./ForkBoardIntakeService.ts";
import * as ForkBoardService from "./ForkBoardService.ts";
import * as ForkBotService from "./ForkBotService.ts";
import {
  buildThreadExtractPrompt,
  hasFollowUpTodoSignal,
  isSuggestionDuplicateOfTask,
} from "./forkBoardIntakeLogic.ts";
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
      expect(first.stage).toBe("todo");
      expect(first.completedAt).toBeNull();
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
      expect(moved.completedAt).toBeNull();

      const doneTask = yield* board.moveStage({ taskId: first.id, stage: "done" });
      expect(doneTask.stage).toBe("done");
      expect(doneTask.completedAt).not.toBeNull();

      const reopened = yield* board.moveStage({ taskId: first.id, stage: "doing" });
      expect(reopened.stage).toBe("doing");
      expect(reopened.completedAt).toBeNull();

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
      expect(promoted1.sourceEnvironmentId).toBe(envMbp);
      expect(promoted1.sourceThreadId).toBe(ThreadId.make("thread-ordinary"));
      expect(promoted2.id).toBe(promoted1.id);
      expect(promoted1.links).toHaveLength(1);

      yield* board.archiveTask(promoted1.id);
      const archivedManualExit = yield* Effect.exit(
        board.setManualNeedsYou({ taskId: promoted1.id, manualNeedsYou: true }),
      );
      expect(Exit.isFailure(archivedManualExit)).toBe(true);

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

it.effect(
  "keeps getState read-only, isolates copied-DB baseDir workspaces, and clamps runtimeMode",
  () =>
    Effect.gen(function* () {
      const launchedInputs: Array<{
        readonly projectId: string;
        readonly title: string;
        readonly runtimeMode: string;
        readonly generateTitle: boolean | undefined;
      }> = [];
      const createdProjects: Array<{ readonly id: string; readonly workspaceRoot: string }> = [];
      const updatedProjects: Array<{
        readonly projectId: string;
        readonly workspaceRoot?: string;
        readonly title?: string;
      }> = [];
      const fixedTime = "2026-12-19T10:00:00.000Z";
      let storedProject: {
        readonly id: ProjectId;
        readonly title: string;
        readonly workspaceRoot: string;
      } | null = null;

      const stubProjects = {
        getById: (projectId: ProjectId) =>
          Effect.sync(() =>
            storedProject !== null && storedProject.id === projectId
              ? Option.some({
                  ...storedProject,
                  defaultModelSelection: null,
                  scripts: [],
                  trackedFolders: [],
                  createdAt: fixedTime,
                  updatedAt: fixedTime,
                  deletedAt: null,
                })
              : Option.none(),
          ),
        getByWorkspaceRoot: (workspaceRoot: string) =>
          Effect.sync(() =>
            storedProject !== null && storedProject.workspaceRoot === workspaceRoot
              ? Option.some({
                  ...storedProject,
                  defaultModelSelection: null,
                  scripts: [],
                  trackedFolders: [],
                  createdAt: fixedTime,
                  updatedAt: fixedTime,
                  deletedAt: null,
                })
              : Option.none(),
          ),
        update: (input: {
          readonly projectId: ProjectId;
          readonly workspaceRoot?: string;
          readonly title?: string;
        }) =>
          Effect.sync(() => {
            updatedProjects.push({
              projectId: input.projectId,
              ...(input.workspaceRoot === undefined ? {} : { workspaceRoot: input.workspaceRoot }),
              ...(input.title === undefined ? {} : { title: input.title }),
            });
            if (storedProject !== null && storedProject.id === input.projectId) {
              storedProject = {
                id: storedProject.id,
                title: input.title ?? storedProject.title,
                workspaceRoot: input.workspaceRoot ?? storedProject.workspaceRoot,
              };
            }
            return {
              id: input.projectId,
              title: storedProject?.title ?? "",
              workspaceRoot: storedProject?.workspaceRoot ?? "",
              defaultModelSelection: null,
              scripts: [],
              trackedFolders: [],
              createdAt: fixedTime,
              updatedAt: fixedTime,
              deletedAt: null,
            };
          }),
        bootstrap: (input: {
          readonly projectId: ProjectId;
          readonly title: string;
          readonly workspaceRoot: string;
        }) =>
          Effect.sync(() => {
            createdProjects.push({ id: input.projectId, workspaceRoot: input.workspaceRoot });
            storedProject = {
              id: input.projectId,
              title: input.title,
              workspaceRoot: input.workspaceRoot,
            };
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
          readonly runtimeMode: string;
          readonly generateTitle?: boolean;
          readonly threadId?: ThreadId;
        }) =>
          Effect.sync(() => {
            launchedInputs.push({
              projectId: input.projectId,
              title: input.title,
              runtimeMode: input.runtimeMode,
              generateTitle: input.generateTitle,
            });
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
            supportedRuntimeModes: [
              "approval-required",
              "auto-accept-edits",
              "auto",
              "full-access",
            ],
          },
        ]),
      } as unknown as ProviderRegistry["Service"];

      const stubSettings = {
        getSettings: Effect.succeed({
          defaultModelSelection: null,
          defaultRuntimeMode: "full-access",
        }),
        managedPolicy: {
          organization: "Acme Corp",
          limits: { maxRuntimeMode: "auto-accept-edits" },
        },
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

      const botLayer = ForkBotService.layer.pipe(
        Layer.provideMerge(ForkBoardService.layer),
        Layer.provideMerge(deps),
      );

      yield* Effect.gen(function* () {
        const botService = yield* ForkBotService.ForkBotService;
        const sql = yield* SqlClient.SqlClient;
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const config = yield* ServerConfig;

        const expectedWorkspace = path.resolve(config.baseDir, "bots", "primary");
        const staleLiveWorkspace = "/stale-live-install/.t3extend/bots/primary";

        // Simulate a dev worktree DB copied from a live install with stale workspace_path + project binding.
        storedProject = {
          id: ProjectId.make("project:fork-bot:primary"),
          title: "主 Bot",
          workspaceRoot: staleLiveWorkspace,
        };
        yield* sql`
          UPDATE fork_bots
          SET workspace_path = ${staleLiveWorkspace},
              project_id = ${"project:fork-bot:primary"}
          WHERE id = ${FORK_PRIMARY_BOT_ID}
        `;

        // getState must remain strictly read-only and never bind to staleLiveWorkspace.
        const readOnlyState = yield* botService.getState();
        expect(readOnlyState.bot.id).toBe(FORK_PRIMARY_BOT_ID);
        expect(readOnlyState.bot.workspacePath).toBe(expectedWorkspace);
        expect(readOnlyState.bot.projectId).toBeNull();
        expect(createdProjects).toHaveLength(0);
        expect(updatedProjects).toHaveLength(0);
        expect(yield* fs.exists(path.join(expectedWorkspace, "AGENTS.md"))).toBe(false);

        // Write path relocates project workspaceRoot under current baseDir and writes AGENTS.md there.
        const updated = yield* botService.updateProfile({
          name: "总控助手",
          systemPrompt: "# Custom Bot Rules\nNever touch business repositories directly.",
        });
        expect(updated.bot.name).toBe("总控助手");
        expect(updated.bot.workspacePath).toBe(expectedWorkspace);
        expect(updated.bot.projectId).toBe("project:fork-bot:primary");
        expect(updatedProjects).toEqual([
          {
            projectId: "project:fork-bot:primary",
            workspaceRoot: expectedWorkspace,
            title: "总控助手",
          },
        ]);
        const updatedPrompt = yield* fs.readFileString(path.join(expectedWorkspace, "AGENTS.md"));
        expect(updatedPrompt).toContain("Never touch business repositories directly.");

        // newTopic clamps runtimeMode to managedPolicy ceiling instead of hardcoding full-access.
        const topicState = yield* botService.newTopic({
          title: "规划本周看板需求",
        });
        expect(launchedInputs).toEqual([
          {
            projectId: "project:fork-bot:primary",
            title: "规划本周看板需求",
            runtimeMode: "auto-accept-edits",
            generateTitle: false,
          },
        ]);
        expect(topicState.bot.projectId).toBe("project:fork-bot:primary");
        expect(topicState.bot.activeThreadId).not.toBeNull();
        expect(topicState.recentThreadIds[0]).toBe(topicState.bot.activeThreadId);

        // Sending from draft mode seeds the title from the first line and enables AI title generation.
        const draftLaunch = yield* botService.newTopic({
          initialMessage: "帮我看看本周看板里有哪些卡住的任务\n顺便总结一下",
        });
        expect(launchedInputs.at(-1)).toEqual({
          projectId: "project:fork-bot:primary",
          title: "帮我看看本周看板里有哪些卡住的任务",
          runtimeMode: "auto-accept-edits",
          generateTitle: true,
        });
        expect(draftLaunch.bot.activeThreadId).not.toBe(topicState.bot.activeThreadId);
        expect(ForkBotService.deriveBotTopicFallbackTitle({})).toBe("New topic");
      }).pipe(Effect.provide(botLayer));
    }),
);

it.effect(
  "enforces orchestration capability and fenced-link isolation on ForkBoard MCP tools",
  () =>
    Effect.gen(function* () {
      const stubThreads = {
        getThreadShell: () => Effect.succeed(null),
      } as unknown as ThreadManagementService["Service"];

      const baseLayer = Layer.mergeAll(
        makeBoardLayer(),
        Layer.succeed(ThreadManagementService, stubThreads),
      );
      const toolkitLayer = McpToolAccess.HandlersLayer.layer(ForkBoardHandlers.layer).pipe(
        Layer.provideMerge(baseLayer),
      );

      const envId = EnvironmentId.make("env-mini");

      yield* Effect.gen(function* () {
        const toolkit = yield* ForkBoardToolkit;
        const callTool = <Name extends keyof typeof ForkBoardToolkit.tools>(
          name: Name,
          params: Parameters<typeof toolkit.handle<Name>>[1],
          scope: McpInvocationContext.McpInvocationScope,
        ) =>
          toolkit.handle(name, params).pipe(
            Stream.unwrap,
            Stream.runCollect,
            Effect.map((items) => items.at(-1)!),
            Effect.provideService(McpInvocationContext.McpInvocationContext, scope),
          );

        // 1. t3_board_list must reject callers lacking orchestration capability.
        const unauthScope: McpInvocationContext.McpInvocationScope = {
          environmentId: envId,
          issuedAt: 0,
          requestNamespace: "test",
          thread: undefined,
          client: undefined,
          capabilities: new Set(),
        };
        const deniedList = yield* callTool("t3_board_list", {}, unauthScope);
        expect(deniedList.isFailure).toBe(true);
        expect(deniedList.result).toMatchObject({ code: "capability_denied" });

        // 2. Fenced linked caller (access below full-access) must be denied writes.
        const fencedLinkedScope: McpInvocationContext.McpInvocationScope = {
          environmentId: envId,
          issuedAt: 0,
          requestNamespace: "test",
          thread: undefined,
          capabilities: new Set(["orchestration"]),
          client: {
            sessionId: "sess:fenced",
            label: "Remote Fenced",
            access: "auto",
            linked: true,
          },
        };
        const deniedWrite = yield* callTool(
          "t3_board_create_task",
          { title: "Should fail on fenced link" },
          fencedLinkedScope,
        );
        expect(deniedWrite.isFailure).toBe(true);
        expect(deniedWrite.result).toMatchObject({ code: "capability_denied" });

        // 3. Full-access linked caller is allowed to create and list tasks.
        const fullAccessLinkedScope: McpInvocationContext.McpInvocationScope = {
          environmentId: envId,
          issuedAt: 0,
          requestNamespace: "test",
          thread: undefined,
          capabilities: new Set(["orchestration"]),
          client: {
            sessionId: "sess:full",
            label: "Master Bot Host",
            access: "full-access",
            linked: true,
          },
        };
        const created = yield* callTool(
          "t3_board_create_task",
          { title: "Allowed on full-access link" },
          fullAccessLinkedScope,
        );
        expect(created.isFailure).toBe(false);
        expect(created.result).toMatchObject({
          task: { title: "Allowed on full-access link" },
        });

        const listed = yield* callTool("t3_board_list", {}, fullAccessLinkedScope);
        expect(listed.isFailure).toBe(false);
        expect(listed.result).toMatchObject({
          tasks: [expect.objectContaining({ title: "Allowed on full-access link" })],
        });

        // 4. Linked sender thread auto-fills sourceEnvironmentId / sourceThreadId when omitted.
        const remoteSenderEnv = EnvironmentId.make("env-remote-laptop");
        const remoteSenderThread = ThreadId.make("thread-remote-chat");
        const fromLinkedThreadScope: McpInvocationContext.McpInvocationScope = {
          environmentId: envId,
          issuedAt: 0,
          requestNamespace: "test",
          thread: undefined,
          capabilities: new Set(["orchestration"]),
          client: {
            sessionId: "sess:full",
            label: "Master Bot Host",
            access: "full-access",
            linked: true,
            senderThread: {
              environmentId: remoteSenderEnv,
              threadId: remoteSenderThread,
              title: "AIforHere chat",
            },
          },
        };
        const createdWithSource = yield* callTool(
          "t3_board_create_task",
          { title: "Auto-linked from ordinary chat" },
          fromLinkedThreadScope,
        );
        expect(createdWithSource.isFailure).toBe(false);
        expect(createdWithSource.result).toMatchObject({
          task: {
            title: "Auto-linked from ordinary chat",
            sourceEnvironmentId: remoteSenderEnv,
            sourceThreadId: remoteSenderThread,
          },
        });

        // 5. tool_search discovers t3_board_* for both English and Chinese board/todo queries.
        const exposure = McpToolExposure.make(
          () =>
            Object.values(ForkBoardToolkit.tools).map((tool) => ({
              name: tool.name,
              description: tool.description ?? "",
              inputSchema: {},
            })),
          () => Effect.void,
        );
        for (const query of ["看板 待办", "任务卡", "kanban todo", "t3_board"]) {
          const hits = yield* exposure.search("sess-search", query, { mode: "deferred-proxy" });
          expect(hits.some((tool) => tool.name === "t3_board_create_task")).toBe(true);
        }
      }).pipe(Effect.provide(toolkitLayer));
    }),
);

it("gates auto-extract locally with zero tokens on ordinary coding turns and matches genuine follow-ups", () => {
  expect(hasFollowUpTodoSignal("Fixed the button padding and ran unit tests, all 12 pass.")).toBe(
    false,
  );
  expect(hasFollowUpTodoSignal("已修复深色模式下的边框颜色，测试全部通过。")).toBe(false);
  expect(hasFollowUpTodoSignal("这个导出功能我们先放到下个版本再做，先记一下。")).toBe(true);
  expect(hasFollowUpTodoSignal("Good catch, let's defer pagination to a follow-up task.")).toBe(
    true,
  );
});

it.effect(
  "runs quick-capture immediate create + async enrichment, two-gate auto-extract, and suggestion accept/dismiss",
  () =>
    Effect.gen(function* () {
      const envId = EnvironmentId.make("env-intake-test");
      const projId = ProjectId.make("proj-t3x");
      const ordinaryThreadId = ThreadId.make("thread-ordinary-chat");
      const noisyThreadId = ThreadId.make("thread-no-signal");
      const helperPrompts: Array<string> = [];

      const messagesByThread = new Map<
        ThreadId,
        ReadonlyArray<{
          readonly role: "user" | "assistant";
          readonly text: string;
          readonly runId: string | null;
          readonly streaming: boolean;
        }>
      >([
        [
          noisyThreadId,
          [
            { role: "user", text: "Fix typo in README", runId: null, streaming: false },
            {
              role: "assistant",
              text: "Fixed the typo and verified diff.",
              runId: "run-quiet",
              streaming: false,
            },
          ],
        ],
        [
          ordinaryThreadId,
          [
            {
              role: "user",
              text: "先只做列表页，CSV 导出我们以后再做，先记一下放到下个版本",
              runId: null,
              streaming: false,
            },
            {
              role: "assistant",
              text: "好的，列表页已经完成，CSV 导出留到后续版本处理。",
              runId: "run-followup",
              streaming: false,
            },
          ],
        ],
      ]);

      const shellsByThread = new Map<ThreadId, Record<string, unknown>>([
        [
          noisyThreadId,
          {
            id: noisyThreadId,
            projectId: projId,
            title: "Fix typo",
            lineage: {
              parentThreadId: null,
              relationshipToParent: null,
              rootThreadId: noisyThreadId,
            },
            latestRunId: "run-quiet",
            activeRunId: null,
            status: "completed",
            deletedAt: null,
            archivedAt: null,
          },
        ],
        [
          ordinaryThreadId,
          {
            id: ordinaryThreadId,
            projectId: projId,
            title: "实现列表页",
            lineage: {
              parentThreadId: null,
              relationshipToParent: null,
              rootThreadId: ordinaryThreadId,
            },
            latestRunId: "run-followup",
            activeRunId: null,
            status: "completed",
            deletedAt: null,
            archivedAt: null,
          },
        ],
      ]);

      const eventsPulled = yield* Deferred.make<void>();
      const domainEvents = Stream.fromIterable([
        { type: "run.updated", threadId: noisyThreadId },
        { type: "run.updated", threadId: ordinaryThreadId },
        { type: "run.updated", threadId: ordinaryThreadId },
      ]).pipe(Stream.ensuring(Deferred.succeed(eventsPulled, undefined).pipe(Effect.asVoid)));

      const stubTextGen = {
        generateTranscriptionPostProcessing: (input: { readonly prompt: string }) =>
          Effect.sync(() => {
            helperPrompts.push(input.prompt);
            if (input.prompt.includes("User Quick Note:")) {
              return {
                transcription: JSON.stringify({
                  title: "深色模式优化按钮对比度",
                  description: "修复登录按钮在深色主题下文字看不清的问题。",
                  projectKey: "logical:t3-extend",
                  priority: "high",
                  confirmedScope: "仅调整登录页主按钮深色态对比度",
                  constraints: "",
                  acceptance: ["深色模式下按钮清晰可读"],
                }),
              };
            }
            return {
              transcription: JSON.stringify({
                items: [
                  {
                    title: "支持列表页 CSV 导出",
                    description: "用户希望在后续版本补齐列表页数据导出为 CSV 文件。",
                    priority: "medium",
                    rawInput: "CSV 导出我们以后再做，先记一下放到下个版本",
                    confirmedScope: "导出当前筛选后的列表数据为 CSV",
                    constraints: "暂不阻塞当前列表页上线",
                    acceptance: ["支持一键导出 CSV 文件"],
                  },
                ],
              }),
            };
          }),
      } as unknown as TextGeneration["Service"];

      const stubThreads = {
        streamDomainEvents: domainEvents,
        getThreadShell: (threadId: ThreadId) =>
          Effect.succeed((shellsByThread.get(threadId) ?? null) as never),
        getThreadRecords: (threadId: ThreadId) =>
          Effect.succeed({ messages: messagesByThread.get(threadId) ?? [] } as never),
      } as unknown as ThreadManagementService["Service"];

      const stubProjects = {
        snapshot: Effect.succeed({
          projects: [
            {
              id: projId,
              title: "t3-extend",
              workspaceRoot: "/tmp/t3-extend",
              deletedAt: null,
            },
          ],
        }),
        getById: (id: ProjectId) =>
          Effect.succeed(
            id === projId
              ? Option.some({ id: projId, title: "t3-extend", workspaceRoot: "/tmp/t3-extend" })
              : Option.none(),
          ),
      } as unknown as ProjectService["Service"];

      const stubProviders = {
        getProviders: Effect.succeed([
          {
            instanceId: ProviderInstanceId.make("codex"),
            driver: "codex",
            enabled: true,
            installed: true,
            status: "ready",
            auth: { status: "authenticated" },
            models: [{ slug: "gpt-5.4-mini", name: "GPT-5.4 Mini", supportsTextGeneration: true }],
          },
        ]),
      } as unknown as ProviderRegistry["Service"];

      const stubSettings = {
        getSettings: Effect.succeed({
          providerInstances: [],
          defaultModelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5.4-mini",
          },
          textGenerationModelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5.4-mini",
          },
        }),
      } as unknown as ServerSettingsService["Service"];

      const stubEnv = {
        getEnvironmentId: Effect.succeed(envId),
      } as unknown as ServerEnvironment["Service"];

      const deps = Layer.mergeAll(
        NodeSqliteClient.layer({ filename: ":memory:" }),
        ServerConfig.layerTest(process.cwd(), { prefix: "t3x-fork-intake-test-" }),
        Layer.succeed(TextGeneration, stubTextGen),
        Layer.succeed(ThreadManagementService, stubThreads),
        Layer.succeed(ProjectService, stubProjects),
        Layer.succeed(ProviderRegistry, stubProviders),
        Layer.succeed(ServerSettingsService, stubSettings),
        Layer.succeed(ServerEnvironment, stubEnv),
      ).pipe(Layer.provideMerge(NodeServices.layer));

      const testLayer = ForkBoardIntakeService.layer.pipe(
        Layer.provideMerge(ForkBoardService.layer),
        Layer.provideMerge(deps),
      );

      yield* Effect.scoped(
        Effect.gen(function* () {
          const board = yield* ForkBoardService.ForkBoardService;
          const intake = yield* ForkBoardIntakeService.ForkBoardIntakeService;

          // 1. Auto-extract watches completed runs: noisyThreadId is dropped at Gate 1 (0 LLM calls),
          //    ordinaryThreadId runs Gate 2 exactly once despite duplicate run.updated events.
          yield* intake.start();
          yield* Deferred.await(eventsPulled);
          yield* intake.drain;

          const snapAfterAuto = yield* board.snapshot;
          expect(helperPrompts).toHaveLength(1);
          expect(snapAfterAuto.suggestions).toHaveLength(1);
          expect(snapAfterAuto.suggestions?.[0]?.title).toBe("支持列表页 CSV 导出");

          // Accepting suggestion creates formal todo task carrying source thread metadata.
          const acceptedTask = yield* board.acceptSuggestion(snapAfterAuto.suggestions![0]!.id);
          expect(acceptedTask.stage).toBe("todo");
          expect(acceptedTask.sourceEnvironmentId).toBe(envId);
          expect(acceptedTask.sourceThreadId).toBe(ordinaryThreadId);
          expect(acceptedTask.acceptance).toHaveLength(1);
          expect((yield* board.snapshot).suggestions).toEqual([]);

          // 2. Quick capture creates card immediately and enriches asynchronously with project match.
          const captured = yield* intake.quickCapture({
            rawText: "t3-extend 登录按钮在深色模式下看不清，回头调下对比度",
            knownProjects: [{ projectKey: "logical:t3-extend", label: "t3-extend" }],
          });
          expect(captured.stage).toBe("todo");
          yield* intake.drain;

          const enriched = yield* board.getTask(captured.id);
          expect(enriched.title).toBe("深色模式优化按钮对比度");
          expect(enriched.projectKey).toBe("logical:t3-extend");
          expect(enriched.priority).toBe("high");
          expect(enriched.acceptance).toHaveLength(1);

          // 3. Manual extractFromThread(mode: "split") + batchCreateTasks
          const splitResult = yield* intake.extractFromThread({
            threadId: ordinaryThreadId,
            mode: "split",
          });
          expect(splitResult.items).toHaveLength(1);
          const batchCreated = yield* board.batchCreateTasks(
            splitResult.items.map((item) => ({
              title: item.title,
              description: item.description,
              stage: "todo" as const,
              projectKey: splitResult.projectKey,
              projectLabel: splitResult.projectLabel,
              sourceEnvironmentId: splitResult.sourceEnvironmentId,
              sourceThreadId: splitResult.sourceThreadId,
            })),
          );
          expect(batchCreated).toHaveLength(1);

          // 4. Intake settings toggle persists and reflects in snapshot.
          const updatedSettings = yield* board.updateIntakeSettings({ autoExtractEnabled: false });
          expect(updatedSettings.autoExtractEnabled).toBe(false);
          expect((yield* board.snapshot).intakeSettings?.autoExtractEnabled).toBe(false);
        }),
      ).pipe(Effect.provide(testLayer));
    }),
);

it("deduplicates already-tracked task cards without false positives across projects or distinct follow-ups", () => {
  const envId = EnvironmentId.make("env-local");
  const threadId = ThreadId.make("thread-remote-ssh");
  const te1 = {
    code: "TE-1",
    title: "远程 Cursor 内置 SSH 隧道支持 Windows 远端宿主",
    stage: "todo",
    projectKey: "proj-t3-extend",
    projectLabel: "t3-extend",
    sourceEnvironmentId: envId,
    sourceThreadId: threadId,
  };

  // Repro 1: Run 4 suggestion explicitly mentions TE-1 as already listed on the board.
  expect(
    isSuggestionDuplicateOfTask(
      {
        title: "支持 Windows 远端的 Cursor 文件打开",
        description: "Windows 远端支持已列入 t3-extend 看板待办 `TE-1`，功能尚未实现。",
        projectKey: "proj-t3-extend",
        projectLabel: "t3-extend",
        sourceEnvironmentId: envId,
        sourceThreadId: threadId,
      },
      te1,
    ),
  ).toBe(true);

  // Repro 2: Run 5 suggestion paraphrases TE-1's title even without relying on the code.
  expect(
    isSuggestionDuplicateOfTask(
      {
        title: "为 Cursor 内置 SSH 隧道支持 Windows 远端",
        description: "后续在现有隧道方案上补齐 Windows 远端。",
        projectKey: "proj-t3-extend",
        projectLabel: "t3-extend",
        sourceEnvironmentId: envId,
        sourceThreadId: threadId,
      },
      te1,
    ),
  ).toBe(true);

  // Genuine distinct follow-up in the same thread must NOT be suppressed.
  expect(
    isSuggestionDuplicateOfTask(
      {
        title: "给远程 Cursor 内置 SSH 隧道增加自动重连",
        description: "网络短暂波动断开后自动恢复隧道连接。",
        projectKey: "proj-t3-extend",
        projectLabel: "t3-extend",
        sourceEnvironmentId: envId,
        sourceThreadId: threadId,
      },
      te1,
    ),
  ).toBe(false);

  // Similar titles belonging to different projects must NOT collide.
  const mr1 = {
    code: "MR-1",
    title: "aiforhere：跟进 Gemini 3.8 Flash 涨价（1/1）与 Gemini 4 缓存写收费（1/12）定价修改",
    stage: "todo",
    projectKey: "github.com/simpleeve/model-router-huang",
    projectLabel: "model-router",
    sourceEnvironmentId: envId,
    sourceThreadId: ThreadId.make("thread-bot-pricing"),
  };
  expect(
    isSuggestionDuplicateOfTask(
      {
        title:
          "SundayRouter：跟进 Gemini 3.8 Flash 涨价（1/1）与 Gemini 4 缓存写收费（1/12）定价修改",
        projectKey: "proj-sunday-pool",
        projectLabel: "sunday-pool",
        sourceEnvironmentId: envId,
        sourceThreadId: ThreadId.make("thread-bot-pricing"),
      },
      mr1,
    ),
  ).toBe(false);

  const prompt = buildThreadExtractPrompt({
    mode: "todos",
    threadTitle: "Cursor 打开远程文件",
    projectLabel: "t3-extend",
    transcript: "[Assistant]\n已创建看板待办卡 TE-1。",
    maxItems: 3,
    existingItems: [
      {
        kind: "task",
        code: "TE-1",
        title: te1.title,
        status: "todo",
        sameThread: true,
      },
    ],
  });
  expect(prompt).toContain("Already Tracked (DO NOT duplicate or rephrase any of these):");
  expect(prompt).toContain("[task TE-1 | todo | this thread]");
});

it.effect(
  "suppresses duplicate auto-extracted suggestions for existing/dismissed items and settles matching pending suggestions when a task card is created",
  () =>
    Effect.gen(function* () {
      const envId = EnvironmentId.make("env-dedupe-test");
      const projId = ProjectId.make("proj-t3-extend");
      const threadId = ThreadId.make("thread-remote-cursor");
      const helperPrompts: Array<string> = [];

      const messages = [
        {
          role: "user" as const,
          text: "先支持 macos/linux，windows 开一个 backlog 和看板待办卡，回头顺手加上连接自动重连",
          runId: null,
          streaming: false,
        },
        {
          role: "assistant" as const,
          text: "已完成本期实现，并已创建 Windows 远端支持的看板待办卡 TE-1。",
          runId: "run-4",
          streaming: false,
        },
      ];

      const eventsPulled = yield* Deferred.make<void>();
      const domainEvents = Stream.fromIterable([{ type: "run.updated", threadId }]).pipe(
        Stream.ensuring(Deferred.succeed(eventsPulled, undefined).pipe(Effect.asVoid)),
      );

      const stubTextGen = {
        generateTranscriptionPostProcessing: (input: { readonly prompt: string }) =>
          Effect.sync(() => {
            helperPrompts.push(input.prompt);
            return {
              transcription: JSON.stringify({
                items: [
                  {
                    title: "支持 Windows 远端的 Cursor 文件打开",
                    description: "Windows 远端支持已列入 t3-extend 看板待办 `TE-1`，功能尚未实现。",
                    priority: "medium",
                    rawInput: "windows 开一个 backlog 和看板待办卡",
                    confirmedScope: "在已有待办 `TE-1` 下实现 Windows 远端支持",
                    constraints: "",
                    acceptance: [],
                  },
                  {
                    title: "为 Cursor 内置 SSH 隧道支持 Windows 远端",
                    description: "Windows 远端宿主仍在 Backlog，已有看板卡 `TE-1`。",
                    priority: "medium",
                    rawInput: "远程 Cursor 内置 SSH 隧道支持 Windows 远端宿主",
                    confirmedScope: "",
                    constraints: "",
                    acceptance: [],
                  },
                  {
                    title: "给远程 Cursor 内置 SSH 隧道增加自动重连",
                    description: "弱网断线后自动重建隧道，不要求用户重新点击打开。",
                    priority: "low",
                    rawInput: "回头顺手加上连接自动重连",
                    confirmedScope: "",
                    constraints: "",
                    acceptance: [],
                  },
                ],
              }),
            };
          }),
      } as unknown as TextGeneration["Service"];

      const stubThreads = {
        streamDomainEvents: domainEvents,
        getThreadShell: () =>
          Effect.succeed({
            id: threadId,
            projectId: projId,
            title: "Cursor 打开远程文件的通道与回收方案",
            lineage: {
              parentThreadId: null,
              relationshipToParent: null,
              rootThreadId: threadId,
            },
            latestRunId: "run-4",
            activeRunId: null,
            status: "completed",
            deletedAt: null,
            archivedAt: null,
          } as never),
        getThreadRecords: () => Effect.succeed({ messages } as never),
      } as unknown as ThreadManagementService["Service"];

      const stubProjects = {
        snapshot: Effect.succeed({
          projects: [
            {
              id: projId,
              title: "t3-extend",
              workspaceRoot: "/tmp/t3-extend",
              deletedAt: null,
            },
          ],
        }),
        getById: (id: ProjectId) =>
          Effect.succeed(
            id === projId
              ? Option.some({
                  id: projId,
                  title: "t3-extend",
                  workspaceRoot: "/tmp/t3-extend",
                  repositoryIdentity: {
                    canonicalKey: "github.com/pingdotgg/t3code",
                    locator: {
                      source: "git-remote",
                      remoteName: "upstream",
                      remoteUrl: "https://github.com/pingdotgg/t3code.git",
                    },
                    origin: {
                      canonicalKey: "github.com/simpleeve/t3-extend",
                      remoteUrl: "https://github.com/SimpleEve/t3-extend.git",
                      displayName: "SimpleEve/t3-extend",
                    },
                  },
                })
              : Option.none(),
          ),
      } as unknown as ProjectService["Service"];

      const stubProviders = {
        getProviders: Effect.succeed([
          {
            instanceId: ProviderInstanceId.make("codex"),
            driver: "codex",
            enabled: true,
            installed: true,
            status: "ready",
            auth: { status: "authenticated" },
            models: [{ slug: "gpt-5.4-mini", name: "GPT-5.4 Mini", supportsTextGeneration: true }],
          },
        ]),
      } as unknown as ProviderRegistry["Service"];

      const stubSettings = {
        getSettings: Effect.succeed({
          providerInstances: [],
          defaultModelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5.4-mini",
          },
          textGenerationModelSelection: {
            instanceId: ProviderInstanceId.make("codex"),
            model: "gpt-5.4-mini",
          },
        }),
      } as unknown as ServerSettingsService["Service"];

      const stubEnv = {
        getEnvironmentId: Effect.succeed(envId),
      } as unknown as ServerEnvironment["Service"];

      const deps = Layer.mergeAll(
        NodeSqliteClient.layer({ filename: ":memory:" }),
        ServerConfig.layerTest(process.cwd(), { prefix: "t3x-fork-dedupe-test-" }),
        Layer.succeed(TextGeneration, stubTextGen),
        Layer.succeed(ThreadManagementService, stubThreads),
        Layer.succeed(ProjectService, stubProjects),
        Layer.succeed(ProviderRegistry, stubProviders),
        Layer.succeed(ServerSettingsService, stubSettings),
        Layer.succeed(ServerEnvironment, stubEnv),
      ).pipe(Layer.provideMerge(NodeServices.layer));

      const testLayer = ForkBoardIntakeService.layer.pipe(
        Layer.provideMerge(ForkBoardService.layer),
        Layer.provideMerge(deps),
      );

      yield* Effect.scoped(
        Effect.gen(function* () {
          const board = yield* ForkBoardService.ForkBoardService;
          const intake = yield* ForkBoardIntakeService.ForkBoardIntakeService;

          // 1. User already created TE-1 orally via t3_board_create_task before run finishes.
          const te1 = yield* board.createTask({
            title: "远程 Cursor 内置 SSH 隧道支持 Windows 远端宿主",
            stage: "todo",
            projectKey: projId,
            projectLabel: "t3-extend",
            sourceEnvironmentId: envId,
            sourceThreadId: threadId,
          });
          expect(te1.code).toBe("TE-1");

          // 2. Auto-extract injects TE-1 into prompt and drops both duplicate Windows suggestions,
          //    keeping only the genuinely new auto-reconnect suggestion.
          yield* intake.start();
          yield* Deferred.await(eventsPulled);
          yield* intake.drain;

          expect(helperPrompts).toHaveLength(1);
          expect(helperPrompts[0]).toContain("[task TE-1 | todo | this thread]");
          expect(helperPrompts[0]).toContain("远程 Cursor 内置 SSH 隧道支持 Windows 远端宿主");

          const snapAfterAuto = yield* board.snapshot;
          expect(snapAfterAuto.suggestions?.map((item) => item.title)).toEqual([
            "给远程 Cursor 内置 SSH 隧道增加自动重连",
          ]);

          // 3. Re-suggesting a paraphrased version of an existing or dismissed suggestion is dropped.
          const dismissedId = snapAfterAuto.suggestions![0]!.id;
          yield* board.dismissSuggestion(dismissedId);
          const duplicateAfterDismiss = yield* board.createSuggestion({
            title: "远程 Cursor 内置 SSH 隧道增加自动重连",
            projectKey: projId,
            projectLabel: "t3-extend",
            sourceEnvironmentId: envId,
            sourceThreadId: threadId,
          });
          expect(duplicateAfterDismiss).toBeNull();
          expect((yield* board.snapshot).suggestions).toEqual([]);

          // 4. Manual extractFromThread(mode: "todos") still filters already-created TE-1,
          //    but lets the user recover a previously dismissed idea if desired.
          const manual = yield* intake.extractFromThread({
            threadId,
            mode: "todos",
          });
          expect(manual.items.map((item) => item.title)).toEqual([
            "给远程 Cursor 内置 SSH 隧道增加自动重连",
          ]);

          // 5. Creating a task directly from the thread settles matching pending suggestions
          //    without touching unrelated pending suggestions in the same thread.
          const reconnectPending = yield* board.createSuggestion({
            title: "支持远程 SSH 隧道断线自动重连",
            projectKey: projId,
            projectLabel: "t3-extend",
            sourceEnvironmentId: envId,
            sourceThreadId: threadId,
          });
          const unrelatedPending = yield* board.createSuggestion({
            title: "补齐远程文件查看器右键复制路径",
            projectKey: projId,
            projectLabel: "t3-extend",
            sourceEnvironmentId: envId,
            sourceThreadId: threadId,
          });
          expect(reconnectPending).not.toBeNull();
          expect(unrelatedPending).not.toBeNull();

          yield* board.createTask({
            title: "远程 SSH 隧道断线自动重连支持",
            stage: "todo",
            projectKey: projId,
            projectLabel: "t3-extend",
            sourceEnvironmentId: envId,
            sourceThreadId: threadId,
          });

          const snapAfterDirectCreate = yield* board.snapshot;
          expect(snapAfterDirectCreate.suggestions?.map((item) => item.title)).toEqual([
            "补齐远程文件查看器右键复制路径",
          ]);
        }),
      ).pipe(Effect.provide(testLayer));
    }),
);
