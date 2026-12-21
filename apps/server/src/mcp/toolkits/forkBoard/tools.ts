import {
  EnvironmentId,
  FORK_BOARD_MAX_ACCEPTANCE_ITEMS,
  ForkBoardAcceptanceItem,
  ForkBoardActiveStage,
  ForkBoardError,
  ForkBoardLinkRole,
  ForkBoardPriority,
  ForkBoardStage,
  ForkBoardSuggestion,
  ForkBoardTask,
  OrchestratorMcpEnvironmentTarget,
  OrchestratorMcpFailure,
  ThreadId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as Tool from "effect/ai/Tool";
import * as Toolkit from "effect/ai/Toolkit";

import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ForkBoardService from "../../../fork/bots/ForkBoardService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const dependencies = [
  McpInvocationContext.McpInvocationContext,
  ThreadManagementService.ThreadManagementService,
  ForkBoardService.ForkBoardService,
];

const ForkBoardToolError = Schema.Union([OrchestratorMcpFailure, ForkBoardError]);

export const ForkBoardToolkit = Toolkit.make(
  Tool.make("t3_board_list", {
    description:
      "List tasks on the four-swimlane project board. Pass environmentId to read a linked host's board.",
    parameters: Schema.Struct({
      environmentId: OrchestratorMcpEnvironmentTarget,
      stage: Schema.optional(
        ForkBoardStage.annotate({
          description: "Filter by underlying stage: todo, doing, done, or archived.",
        }),
      ),
      projectKey: Schema.optional(
        TrimmedNonEmptyString.check(Schema.isMaxLength(240)).annotate({
          description: "Filter by projectKey.",
        }),
      ),
      includeArchived: Schema.optional(
        Schema.Boolean.annotate({ description: "Include archived tasks when stage is omitted." }),
      ),
    }),
    success: Schema.Struct({
      tasks: Schema.Array(ForkBoardTask),
    }),
    failure: ForkBoardToolError,
    failureMode: "return" as const,
    dependencies,
  })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false),
  Tool.make("t3_board_create_task", {
    description:
      "Create a todo or kanban task card on the project board with optional four-section spec (rawInput, confirmedScope, constraints, acceptance). Project and source thread default to the calling thread when omitted.",
    parameters: Schema.Struct({
      environmentId: OrchestratorMcpEnvironmentTarget,
      title: TrimmedNonEmptyString.check(Schema.isMaxLength(240)).annotate({
        description: "Short, scannable task title.",
      }),
      description: Schema.optional(
        Schema.String.check(Schema.isMaxLength(2_000)).annotate({
          description: "Concise 1-2 line card summary.",
        }),
      ),
      stage: Schema.optional(
        ForkBoardActiveStage.annotate({ description: "Initial stage: todo, doing, or done." }),
      ),
      projectKey: Schema.optional(
        Schema.NullOr(Schema.String.check(Schema.isMaxLength(240))).annotate({
          description: "Project identifier key.",
        }),
      ),
      projectLabel: Schema.optional(
        Schema.NullOr(Schema.String.check(Schema.isMaxLength(120))).annotate({
          description: "Short project display name.",
        }),
      ),
      preferredEnvironmentId: Schema.optional(
        Schema.NullOr(EnvironmentId).annotate({ description: "Preferred execution host ID." }),
      ),
      priority: Schema.optional(ForkBoardPriority),
      rawInput: Schema.optional(
        Schema.String.check(Schema.isMaxLength(12_000)).annotate({
          description: "The user's original intent / words.",
        }),
      ),
      confirmedScope: Schema.optional(
        Schema.String.check(Schema.isMaxLength(12_000)).annotate({
          description: "Confirmed scope and decisions.",
        }),
      ),
      constraints: Schema.optional(
        Schema.String.check(Schema.isMaxLength(12_000)).annotate({
          description: "Constraints, risks, and open questions.",
        }),
      ),
      acceptance: Schema.optional(
        Schema.Array(ForkBoardAcceptanceItem)
          .check(Schema.isMaxLength(FORK_BOARD_MAX_ACCEPTANCE_ITEMS))
          .annotate({
            description: "Checkable acceptance criteria list.",
          }),
      ),
      manualNeedsYou: Schema.optional(
        Schema.Boolean.annotate({
          description: "Set true to float the task into the Needs You swimlane.",
        }),
      ),
      manualNeedsYouReason: Schema.optional(
        Schema.NullOr(Schema.String.check(Schema.isMaxLength(400))).annotate({
          description: "Why human decision or review is needed.",
        }),
      ),
      sourceEnvironmentId: Schema.optional(
        Schema.NullOr(EnvironmentId).annotate({
          description: "Origin environment ID when created from a chat thread.",
        }),
      ),
      sourceThreadId: Schema.optional(
        Schema.NullOr(ThreadId).annotate({
          description: "Origin thread ID when created from a chat thread.",
        }),
      ),
    }),
    success: Schema.Struct({ task: ForkBoardTask }),
    failure: ForkBoardToolError,
    failureMode: "return" as const,
    dependencies,
  }).annotate(Tool.Destructive, true),
  Tool.make("t3_board_update_task", {
    description:
      "Update a board task's summary, four-section specification, acceptance checklist, or manual Needs You status.",
    parameters: Schema.Struct({
      environmentId: OrchestratorMcpEnvironmentTarget,
      taskId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)).annotate({
        description: "Board task ID (e.g. task:...).",
      }),
      title: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(240))),
      description: Schema.optional(Schema.String.check(Schema.isMaxLength(2_000))),
      projectKey: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(240)))),
      projectLabel: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(120)))),
      preferredEnvironmentId: Schema.optional(Schema.NullOr(EnvironmentId)),
      priority: Schema.optional(ForkBoardPriority),
      rawInput: Schema.optional(Schema.String.check(Schema.isMaxLength(12_000))),
      confirmedScope: Schema.optional(Schema.String.check(Schema.isMaxLength(12_000))),
      constraints: Schema.optional(Schema.String.check(Schema.isMaxLength(12_000))),
      acceptance: Schema.optional(
        Schema.Array(ForkBoardAcceptanceItem).check(
          Schema.isMaxLength(FORK_BOARD_MAX_ACCEPTANCE_ITEMS),
        ),
      ),
      manualNeedsYou: Schema.optional(Schema.Boolean),
      manualNeedsYouReason: Schema.optional(
        Schema.NullOr(Schema.String.check(Schema.isMaxLength(400))),
      ),
    }),
    success: Schema.Struct({ task: ForkBoardTask }),
    failure: ForkBoardToolError,
    failureMode: "return" as const,
    dependencies,
  }).annotate(Tool.Destructive, true),
  Tool.make("t3_board_move_stage", {
    description:
      "Move a board task between todo, doing, done, or archived (archiving hides it into the archive drawer).",
    parameters: Schema.Struct({
      environmentId: OrchestratorMcpEnvironmentTarget,
      taskId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)).annotate({
        description: "Board task ID.",
      }),
      stage: ForkBoardStage.annotate({
        description: "Target stage: todo, doing, done, or archived.",
      }),
    }),
    success: Schema.Struct({ task: ForkBoardTask }),
    failure: ForkBoardToolError,
    failureMode: "return" as const,
    dependencies,
  }).annotate(Tool.Destructive, true),
  Tool.make("t3_board_link_thread", {
    description:
      "Link an execution thread on any environment to a board task card so the board reflects its live runtime status.",
    parameters: Schema.Struct({
      environmentId: OrchestratorMcpEnvironmentTarget,
      taskId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)).annotate({
        description: "Board task ID.",
      }),
      threadEnvironmentId: Schema.optional(
        EnvironmentId.annotate({
          description:
            "Environment ID where threadId runs. Defaults to the board host environment.",
        }),
      ),
      threadId: ThreadId.annotate({ description: "Execution thread ID to link." }),
      role: Schema.optional(
        ForkBoardLinkRole.annotate({ description: "primary, subtask, or review." }),
      ),
    }),
    success: Schema.Struct({ task: ForkBoardTask }),
    failure: ForkBoardToolError,
    failureMode: "return" as const,
    dependencies,
  }).annotate(Tool.Destructive, true),
  Tool.make("t3_board_propose_suggestion", {
    description:
      "Propose a lightweight follow-up task suggestion onto the board's suggestion bar for the user to accept or dismiss later, without modifying the Todo lane directly.",
    parameters: Schema.Struct({
      environmentId: OrchestratorMcpEnvironmentTarget,
      title: TrimmedNonEmptyString.check(Schema.isMaxLength(240)).annotate({
        description: "Short actionable follow-up title.",
      }),
      description: Schema.optional(
        Schema.String.check(Schema.isMaxLength(2_000)).annotate({
          description: "Concise Markdown summary with relevant context.",
        }),
      ),
      projectKey: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(240)))),
      projectLabel: Schema.optional(Schema.NullOr(Schema.String.check(Schema.isMaxLength(120)))),
      priority: Schema.optional(ForkBoardPriority),
      rawInput: Schema.optional(Schema.String.check(Schema.isMaxLength(12_000))),
      confirmedScope: Schema.optional(Schema.String.check(Schema.isMaxLength(12_000))),
      constraints: Schema.optional(Schema.String.check(Schema.isMaxLength(12_000))),
      acceptance: Schema.optional(
        Schema.Array(ForkBoardAcceptanceItem).check(
          Schema.isMaxLength(FORK_BOARD_MAX_ACCEPTANCE_ITEMS),
        ),
      ),
      sourceThreadId: Schema.optional(
        ThreadId.annotate({ description: "Source thread ID. Defaults to the caller's thread." }),
      ),
      sourceThreadTitle: Schema.optional(Schema.String.check(Schema.isMaxLength(200))),
    }),
    success: Schema.Struct({ suggestion: Schema.NullOr(ForkBoardSuggestion) }),
    failure: ForkBoardToolError,
    failureMode: "return" as const,
    dependencies,
  }).annotate(Tool.Destructive, true),
);
