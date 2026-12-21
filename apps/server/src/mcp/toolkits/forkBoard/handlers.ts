import { FORK_BOT_PROJECT_ID_PREFIX, ForkBoardError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as ForkBoardService from "../../../fork/bots/ForkBoardService.ts";
import * as ProjectService from "../../../project/ProjectService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { readCaller } from "../../threadAccess.ts";
import { ForkBoardToolkit } from "./tools.ts";

const make = Effect.gen(function* () {
  const board = yield* ForkBoardService.ForkBoardService;
  const projectServiceOption = yield* Effect.serviceOption(ProjectService.ProjectService);

  return {
    t3_board_list: McpToolAccess.reads((input) =>
      Effect.gen(function* () {
        yield* readCaller();
        const tasks = yield* board.listTasks({
          ...(input.stage === undefined ? {} : { stage: input.stage }),
          ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
          ...(input.includeArchived === undefined
            ? {}
            : { includeArchived: input.includeArchived }),
        });
        return { tasks };
      }),
    ),
    t3_board_create_task: McpToolAccess.writes((input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const threads = yield* ThreadManagementService.ThreadManagementService;

        let inferredSourceEnvironmentId = input.sourceEnvironmentId;
        let inferredSourceThreadId = input.sourceThreadId;
        if (inferredSourceThreadId === undefined) {
          if (scope.thread !== undefined) {
            inferredSourceEnvironmentId = inferredSourceEnvironmentId ?? scope.environmentId;
            inferredSourceThreadId = scope.thread.threadId;
          } else if (scope.client?.senderThread !== undefined) {
            inferredSourceEnvironmentId =
              inferredSourceEnvironmentId ?? scope.client.senderThread.environmentId;
            inferredSourceThreadId = scope.client.senderThread.threadId;
          }
        }

        let inferredProjectKey = input.projectKey;
        let inferredProjectLabel = input.projectLabel;
        if (
          inferredProjectKey === undefined &&
          inferredProjectLabel === undefined &&
          scope.thread !== undefined
        ) {
          const shell = yield* threads
            .getThreadShell(scope.thread.threadId)
            .pipe(Effect.orElseSucceed(() => null));
          if (shell !== null && !shell.projectId.startsWith(FORK_BOT_PROJECT_ID_PREFIX)) {
            inferredProjectKey = shell.projectId;
            if (Option.isSome(projectServiceOption)) {
              const project = yield* projectServiceOption.value
                .getById(shell.projectId)
                .pipe(Effect.orElseSucceed(() => Option.none()));
              if (Option.isSome(project)) {
                inferredProjectLabel = project.value.title;
              }
            }
          }
        }

        const task = yield* board.createTask({
          title: input.title,
          ...(input.description === undefined ? {} : { description: input.description }),
          ...(input.stage === undefined ? {} : { stage: input.stage }),
          ...(inferredProjectKey === undefined ? {} : { projectKey: inferredProjectKey }),
          ...(inferredProjectLabel === undefined ? {} : { projectLabel: inferredProjectLabel }),
          ...(input.preferredEnvironmentId === undefined
            ? {}
            : { preferredEnvironmentId: input.preferredEnvironmentId }),
          ...(input.priority === undefined ? {} : { priority: input.priority }),
          ...(input.rawInput === undefined ? {} : { rawInput: input.rawInput }),
          ...(input.confirmedScope === undefined ? {} : { confirmedScope: input.confirmedScope }),
          ...(input.constraints === undefined ? {} : { constraints: input.constraints }),
          ...(input.acceptance === undefined ? {} : { acceptance: input.acceptance }),
          ...(input.manualNeedsYou === undefined ? {} : { manualNeedsYou: input.manualNeedsYou }),
          ...(input.manualNeedsYouReason === undefined
            ? {}
            : { manualNeedsYouReason: input.manualNeedsYouReason }),
          ...(inferredSourceEnvironmentId === undefined
            ? {}
            : { sourceEnvironmentId: inferredSourceEnvironmentId }),
          ...(inferredSourceThreadId === undefined
            ? {}
            : { sourceThreadId: inferredSourceThreadId }),
        });
        return { task };
      }),
    ),
    t3_board_update_task: McpToolAccess.writes((input) =>
      Effect.gen(function* () {
        const task = yield* board.updateTask({
          taskId: input.taskId,
          ...(input.title === undefined ? {} : { title: input.title }),
          ...(input.description === undefined ? {} : { description: input.description }),
          ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
          ...(input.projectLabel === undefined ? {} : { projectLabel: input.projectLabel }),
          ...(input.preferredEnvironmentId === undefined
            ? {}
            : { preferredEnvironmentId: input.preferredEnvironmentId }),
          ...(input.priority === undefined ? {} : { priority: input.priority }),
          ...(input.rawInput === undefined ? {} : { rawInput: input.rawInput }),
          ...(input.confirmedScope === undefined ? {} : { confirmedScope: input.confirmedScope }),
          ...(input.constraints === undefined ? {} : { constraints: input.constraints }),
          ...(input.acceptance === undefined ? {} : { acceptance: input.acceptance }),
          ...(input.manualNeedsYou === undefined ? {} : { manualNeedsYou: input.manualNeedsYou }),
          ...(input.manualNeedsYouReason === undefined
            ? {}
            : { manualNeedsYouReason: input.manualNeedsYouReason }),
        });
        return { task };
      }),
    ),
    t3_board_move_stage: McpToolAccess.writes((input) =>
      Effect.gen(function* () {
        const task =
          input.stage === "archived"
            ? yield* board.archiveTask(input.taskId)
            : yield* board.moveStage({ taskId: input.taskId, stage: input.stage });
        return { task };
      }),
    ),
    t3_board_link_thread: McpToolAccess.writes((input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const task = yield* board.linkThread({
          taskId: input.taskId,
          environmentId: input.threadEnvironmentId ?? scope.environmentId,
          threadId: input.threadId,
          ...(input.role === undefined ? {} : { role: input.role }),
        });
        return { task };
      }),
    ),
    t3_board_propose_suggestion: McpToolAccess.writes((input) =>
      Effect.gen(function* () {
        const scope = yield* McpInvocationContext.McpInvocationContext;
        const sourceThreadId = input.sourceThreadId ?? scope.thread?.threadId;
        if (!sourceThreadId) {
          return yield* new ForkBoardError({
            reason: "invalid_input",
            message: "sourceThreadId is required when proposing a suggestion outside a thread.",
          });
        }
        const suggestion = yield* board.createSuggestion({
          title: input.title,
          ...(input.description === undefined ? {} : { description: input.description }),
          ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
          ...(input.projectLabel === undefined ? {} : { projectLabel: input.projectLabel }),
          ...(input.priority === undefined ? {} : { priority: input.priority }),
          ...(input.rawInput === undefined ? {} : { rawInput: input.rawInput }),
          ...(input.confirmedScope === undefined ? {} : { confirmedScope: input.confirmedScope }),
          ...(input.constraints === undefined ? {} : { constraints: input.constraints }),
          ...(input.acceptance === undefined ? {} : { acceptance: input.acceptance }),
          sourceEnvironmentId: scope.environmentId,
          sourceThreadId,
          ...(input.sourceThreadTitle === undefined
            ? {}
            : { sourceThreadTitle: input.sourceThreadTitle }),
        });
        return { suggestion };
      }),
    ),
  } satisfies McpToolAccess.Handlers<typeof ForkBoardToolkit.tools>;
});

export const layer = McpToolAccess.toLayer(ForkBoardToolkit, make);
