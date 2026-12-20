import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import { EnvironmentId, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

// fork: master bot and four-swimlane project board contracts.

export const FORK_PRIMARY_BOT_ID = "bot:primary" as const;
export const FORK_BOT_PROJECT_ID_PREFIX = "project:fork-bot:" as const;
export const FORK_BOARD_MAX_ACCEPTANCE_ITEMS = 100 as const;

export const FORK_BOARD_WS_METHODS = {
  botGetState: "forkBot.getState",
  botUpdateProfile: "forkBot.updateProfile",
  botNewTopic: "forkBot.newTopic",
  boardSnapshot: "forkBoard.snapshot",
  boardSubscribe: "forkBoard.subscribe",
  boardCreateTask: "forkBoard.createTask",
  boardUpdateTask: "forkBoard.updateTask",
  boardMoveStage: "forkBoard.moveStage",
  boardArchiveTask: "forkBoard.archiveTask",
  boardRestoreTask: "forkBoard.restoreTask",
  boardDeleteTask: "forkBoard.deleteTask",
  boardLinkThread: "forkBoard.linkThread",
  boardUnlinkThread: "forkBoard.unlinkThread",
  boardPromoteThread: "forkBoard.promoteThread",
  boardSetManualNeedsYou: "forkBoard.setManualNeedsYou",
  boardBatchCreateTasks: "forkBoard.batchCreateTasks",
  boardQuickCapture: "forkBoard.quickCapture",
  boardAcceptSuggestion: "forkBoard.acceptSuggestion",
  boardDismissSuggestion: "forkBoard.dismissSuggestion",
  boardDismissAllSuggestions: "forkBoard.dismissAllSuggestions",
  boardExtractFromThread: "forkBoard.extractFromThread",
  boardUpdateIntakeSettings: "forkBoard.updateIntakeSettings",
} as const;

export const ForkBotKind = Schema.Literals(["primary", "staff", "specialist"]);
export type ForkBotKind = typeof ForkBotKind.Type;

export const ForkBoardStage = Schema.Literals(["idea", "todo", "doing", "done", "archived"]);
export type ForkBoardStage = typeof ForkBoardStage.Type;

export const ForkBoardActiveStage = Schema.Literals(["todo", "doing", "done"]);
export type ForkBoardActiveStage = typeof ForkBoardActiveStage.Type;

// Accept legacy "idea" on input so older peers/MCP callers keep working across rolling updates.
const ForkBoardActiveStageInput = Schema.Literals(["idea", "todo", "doing", "done"]);

export const ForkBoardPriority = Schema.Literals(["low", "medium", "high"]);
export type ForkBoardPriority = typeof ForkBoardPriority.Type;

export const ForkBoardLinkRole = Schema.Literals(["primary", "subtask", "review"]);
export type ForkBoardLinkRole = typeof ForkBoardLinkRole.Type;

export const ForkBoardAcceptanceItem = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  done: Schema.Boolean,
});
export type ForkBoardAcceptanceItem = typeof ForkBoardAcceptanceItem.Type;

export const ForkBoardTaskLink = Schema.Struct({
  taskId: Schema.String,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  role: ForkBoardLinkRole,
  createdAt: Schema.String,
});
export type ForkBoardTaskLink = typeof ForkBoardTaskLink.Type;

export const ForkBoardTask = Schema.Struct({
  id: Schema.String,
  code: Schema.String,
  title: Schema.String,
  description: Schema.String,
  stage: ForkBoardStage,
  projectKey: Schema.NullOr(Schema.String),
  projectLabel: Schema.NullOr(Schema.String),
  primaryBotId: Schema.String,
  preferredEnvironmentId: Schema.NullOr(EnvironmentId),
  priority: ForkBoardPriority,
  rawInput: Schema.String,
  confirmedScope: Schema.String,
  constraints: Schema.String,
  acceptance: Schema.Array(ForkBoardAcceptanceItem),
  manualNeedsYou: Schema.Boolean,
  manualNeedsYouReason: Schema.NullOr(Schema.String),
  sortOrder: Schema.Number,
  links: Schema.Array(ForkBoardTaskLink),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  completedAt: Schema.optionalKey(Schema.NullOr(Schema.String)),
  archivedAt: Schema.NullOr(Schema.String),
  sourceEnvironmentId: Schema.optionalKey(Schema.NullOr(EnvironmentId)),
  sourceThreadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
});
export type ForkBoardTask = typeof ForkBoardTask.Type;

export const ForkBotRecord = Schema.Struct({
  id: Schema.String,
  kind: ForkBotKind,
  name: Schema.String,
  description: Schema.String,
  systemPrompt: Schema.String,
  modelSelection: Schema.NullOr(ModelSelection),
  workspacePath: Schema.String,
  projectId: Schema.NullOr(ProjectId),
  activeThreadId: Schema.NullOr(ThreadId),
  enabled: Schema.Boolean,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type ForkBotRecord = typeof ForkBotRecord.Type;

export const ForkBotState = Schema.Struct({
  bot: ForkBotRecord,
  recentThreadIds: Schema.Array(ThreadId),
});
export type ForkBotState = typeof ForkBotState.Type;

export const ForkBoardSuggestionStatus = Schema.Literals(["pending", "accepted", "dismissed"]);
export type ForkBoardSuggestionStatus = typeof ForkBoardSuggestionStatus.Type;

export const ForkBoardSuggestion = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  description: Schema.String,
  projectKey: Schema.NullOr(Schema.String),
  projectLabel: Schema.NullOr(Schema.String),
  priority: ForkBoardPriority,
  rawInput: Schema.String,
  confirmedScope: Schema.String,
  constraints: Schema.String,
  acceptance: Schema.Array(ForkBoardAcceptanceItem),
  sourceEnvironmentId: EnvironmentId,
  sourceThreadId: ThreadId,
  sourceThreadTitle: Schema.String,
  status: ForkBoardSuggestionStatus,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type ForkBoardSuggestion = typeof ForkBoardSuggestion.Type;

export const ForkBoardIntakeSettings = Schema.Struct({
  autoExtractEnabled: Schema.Boolean,
  helperModelSelection: Schema.NullOr(ModelSelection),
});
export type ForkBoardIntakeSettings = typeof ForkBoardIntakeSettings.Type;

export const ForkBoardSnapshot = Schema.Struct({
  revision: Schema.Number,
  tasks: Schema.Array(ForkBoardTask),
  bots: Schema.Array(ForkBotRecord),
  suggestions: Schema.optionalKey(Schema.Array(ForkBoardSuggestion)),
  intakeSettings: Schema.optionalKey(ForkBoardIntakeSettings),
});
export type ForkBoardSnapshot = typeof ForkBoardSnapshot.Type;

export const ForkBotGetStateInput = Schema.Struct({
  botId: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
});
export type ForkBotGetStateInput = typeof ForkBotGetStateInput.Type;

export const ForkBotUpdateProfileInput = Schema.Struct({
  botId: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
  name: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(400))),
  systemPrompt: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  modelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
});
export type ForkBotUpdateProfileInput = typeof ForkBotUpdateProfileInput.Type;

export const ForkBotNewTopicInput = Schema.Struct({
  botId: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
  title: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(200))),
  initialMessage: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(20_000))),
  modelSelection: Schema.optionalKey(ModelSelection),
});
export type ForkBotNewTopicInput = typeof ForkBotNewTopicInput.Type;

export const ForkBoardCreateTaskInput = Schema.Struct({
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(240)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
  stage: Schema.optionalKey(ForkBoardActiveStageInput),
  projectKey: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(240)))),
  projectLabel: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(120)))),
  primaryBotId: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
  preferredEnvironmentId: Schema.optionalKey(Schema.NullOr(EnvironmentId)),
  priority: Schema.optionalKey(ForkBoardPriority),
  rawInput: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  confirmedScope: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  constraints: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  acceptance: Schema.optionalKey(
    Schema.Array(ForkBoardAcceptanceItem).check(
      Schema.isMaxLength(FORK_BOARD_MAX_ACCEPTANCE_ITEMS),
    ),
  ),
  manualNeedsYou: Schema.optionalKey(Schema.Boolean),
  manualNeedsYouReason: Schema.optionalKey(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(400))),
  ),
  sourceEnvironmentId: Schema.optionalKey(Schema.NullOr(EnvironmentId)),
  sourceThreadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
});
export type ForkBoardCreateTaskInput = typeof ForkBoardCreateTaskInput.Type;

export const ForkBoardUpdateTaskInput = Schema.Struct({
  taskId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  title: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(240))),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
  projectKey: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(240)))),
  projectLabel: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(120)))),
  preferredEnvironmentId: Schema.optionalKey(Schema.NullOr(EnvironmentId)),
  priority: Schema.optionalKey(ForkBoardPriority),
  rawInput: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  confirmedScope: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  constraints: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  acceptance: Schema.optionalKey(
    Schema.Array(ForkBoardAcceptanceItem).check(
      Schema.isMaxLength(FORK_BOARD_MAX_ACCEPTANCE_ITEMS),
    ),
  ),
  manualNeedsYou: Schema.optionalKey(Schema.Boolean),
  manualNeedsYouReason: Schema.optionalKey(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(400))),
  ),
});
export type ForkBoardUpdateTaskInput = typeof ForkBoardUpdateTaskInput.Type;

export const ForkBoardMoveStageInput = Schema.Struct({
  taskId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  stage: ForkBoardActiveStageInput,
  sortOrder: Schema.optionalKey(Schema.Finite),
});
export type ForkBoardMoveStageInput = typeof ForkBoardMoveStageInput.Type;

export const ForkBoardTaskIdInput = Schema.Struct({
  taskId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
});
export type ForkBoardTaskIdInput = typeof ForkBoardTaskIdInput.Type;

export const ForkBoardRestoreTaskInput = Schema.Struct({
  taskId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  stage: Schema.optionalKey(ForkBoardActiveStageInput),
});
export type ForkBoardRestoreTaskInput = typeof ForkBoardRestoreTaskInput.Type;

export const ForkBoardLinkThreadInput = Schema.Struct({
  taskId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  environmentId: EnvironmentId,
  threadId: ThreadId,
  role: Schema.optionalKey(ForkBoardLinkRole),
});
export type ForkBoardLinkThreadInput = typeof ForkBoardLinkThreadInput.Type;

export const ForkBoardUnlinkThreadInput = Schema.Struct({
  taskId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  environmentId: EnvironmentId,
  threadId: ThreadId,
});
export type ForkBoardUnlinkThreadInput = typeof ForkBoardUnlinkThreadInput.Type;

export const ForkBoardPromoteThreadInput = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(240)),
  description: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(2_000))),
  projectKey: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(240)))),
  projectLabel: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(120)))),
  stage: Schema.optionalKey(ForkBoardActiveStageInput),
});
export type ForkBoardPromoteThreadInput = typeof ForkBoardPromoteThreadInput.Type;

export const ForkBoardSetManualNeedsYouInput = Schema.Struct({
  taskId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  manualNeedsYou: Schema.Boolean,
  reason: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(400)))),
});
export type ForkBoardSetManualNeedsYouInput = typeof ForkBoardSetManualNeedsYouInput.Type;

export const ForkBoardBatchCreateTasksInput = Schema.Struct({
  tasks: Schema.Array(ForkBoardCreateTaskInput).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(20),
  ),
});
export type ForkBoardBatchCreateTasksInput = typeof ForkBoardBatchCreateTasksInput.Type;

export const ForkBoardBatchCreateTasksResult = Schema.Struct({
  tasks: Schema.Array(ForkBoardTask),
});
export type ForkBoardBatchCreateTasksResult = typeof ForkBoardBatchCreateTasksResult.Type;

export const ForkBoardKnownProjectOption = Schema.Struct({
  projectKey: TrimmedNonEmptyString.check(Schema.isMaxLength(240)),
  label: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
});
export type ForkBoardKnownProjectOption = typeof ForkBoardKnownProjectOption.Type;

export const ForkBoardQuickCaptureInput = Schema.Struct({
  rawText: TrimmedNonEmptyString.check(Schema.isMaxLength(4_000)),
  projectKey: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(240)))),
  projectLabel: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(120)))),
  preferredEnvironmentId: Schema.optionalKey(Schema.NullOr(EnvironmentId)),
  knownProjects: Schema.optionalKey(
    Schema.Array(ForkBoardKnownProjectOption).check(Schema.isMaxLength(200)),
  ),
});
export type ForkBoardQuickCaptureInput = typeof ForkBoardQuickCaptureInput.Type;

export const ForkBoardSuggestionIdInput = Schema.Struct({
  suggestionId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
});
export type ForkBoardSuggestionIdInput = typeof ForkBoardSuggestionIdInput.Type;

export const ForkBoardExtractFromThreadMode = Schema.Literals(["todos", "split"]);
export type ForkBoardExtractFromThreadMode = typeof ForkBoardExtractFromThreadMode.Type;

export const ForkBoardExtractFromThreadInput = Schema.Struct({
  threadId: ThreadId,
  mode: ForkBoardExtractFromThreadMode,
});
export type ForkBoardExtractFromThreadInput = typeof ForkBoardExtractFromThreadInput.Type;

export const ForkBoardExtractedCandidate = Schema.Struct({
  title: Schema.String,
  description: Schema.String,
  priority: ForkBoardPriority,
  rawInput: Schema.String,
  confirmedScope: Schema.String,
  constraints: Schema.String,
  acceptance: Schema.Array(ForkBoardAcceptanceItem),
});
export type ForkBoardExtractedCandidate = typeof ForkBoardExtractedCandidate.Type;

export const ForkBoardExtractFromThreadResult = Schema.Struct({
  sourceEnvironmentId: EnvironmentId,
  sourceThreadId: ThreadId,
  threadTitle: Schema.String,
  projectKey: Schema.NullOr(Schema.String),
  projectLabel: Schema.NullOr(Schema.String),
  items: Schema.Array(ForkBoardExtractedCandidate),
});
export type ForkBoardExtractFromThreadResult = typeof ForkBoardExtractFromThreadResult.Type;

export const ForkBoardUpdateIntakeSettingsInput = Schema.Struct({
  autoExtractEnabled: Schema.optionalKey(Schema.Boolean),
  helperModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
});
export type ForkBoardUpdateIntakeSettingsInput = typeof ForkBoardUpdateIntakeSettingsInput.Type;

export class ForkBoardError extends Schema.TaggedError<ForkBoardError>()("ForkBoardError", {
  reason: Schema.Literals(["not_found", "invalid_input", "launch_failed", "storage"]),
  message: Schema.String,
}) {}

const ForkBoardRpcError = Schema.Union([ForkBoardError, EnvironmentAuthorizationError]);

const WsForkBotGetStateRpc = Rpc.make(FORK_BOARD_WS_METHODS.botGetState, {
  payload: ForkBotGetStateInput,
  success: ForkBotState,
  error: ForkBoardRpcError,
});
const WsForkBotUpdateProfileRpc = Rpc.make(FORK_BOARD_WS_METHODS.botUpdateProfile, {
  payload: ForkBotUpdateProfileInput,
  success: ForkBotState,
  error: ForkBoardRpcError,
});
const WsForkBotNewTopicRpc = Rpc.make(FORK_BOARD_WS_METHODS.botNewTopic, {
  payload: ForkBotNewTopicInput,
  success: ForkBotState,
  error: ForkBoardRpcError,
});
const WsForkBoardSnapshotRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardSnapshot, {
  payload: Schema.Struct({}),
  success: ForkBoardSnapshot,
  error: ForkBoardRpcError,
});
const WsForkBoardSubscribeRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardSubscribe, {
  payload: Schema.Struct({}),
  success: ForkBoardSnapshot,
  error: ForkBoardRpcError,
  stream: true,
});
const WsForkBoardCreateTaskRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardCreateTask, {
  payload: ForkBoardCreateTaskInput,
  success: ForkBoardTask,
  error: ForkBoardRpcError,
});
const WsForkBoardUpdateTaskRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardUpdateTask, {
  payload: ForkBoardUpdateTaskInput,
  success: ForkBoardTask,
  error: ForkBoardRpcError,
});
const WsForkBoardMoveStageRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardMoveStage, {
  payload: ForkBoardMoveStageInput,
  success: ForkBoardTask,
  error: ForkBoardRpcError,
});
const WsForkBoardArchiveTaskRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardArchiveTask, {
  payload: ForkBoardTaskIdInput,
  success: ForkBoardTask,
  error: ForkBoardRpcError,
});
const WsForkBoardRestoreTaskRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardRestoreTask, {
  payload: ForkBoardRestoreTaskInput,
  success: ForkBoardTask,
  error: ForkBoardRpcError,
});
const WsForkBoardDeleteTaskRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardDeleteTask, {
  payload: ForkBoardTaskIdInput,
  success: Schema.Struct({}),
  error: ForkBoardRpcError,
});
const WsForkBoardLinkThreadRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardLinkThread, {
  payload: ForkBoardLinkThreadInput,
  success: ForkBoardTask,
  error: ForkBoardRpcError,
});
const WsForkBoardUnlinkThreadRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardUnlinkThread, {
  payload: ForkBoardUnlinkThreadInput,
  success: ForkBoardTask,
  error: ForkBoardRpcError,
});
const WsForkBoardPromoteThreadRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardPromoteThread, {
  payload: ForkBoardPromoteThreadInput,
  success: ForkBoardTask,
  error: ForkBoardRpcError,
});
const WsForkBoardSetManualNeedsYouRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardSetManualNeedsYou, {
  payload: ForkBoardSetManualNeedsYouInput,
  success: ForkBoardTask,
  error: ForkBoardRpcError,
});
const WsForkBoardBatchCreateTasksRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardBatchCreateTasks, {
  payload: ForkBoardBatchCreateTasksInput,
  success: ForkBoardBatchCreateTasksResult,
  error: ForkBoardRpcError,
});
const WsForkBoardQuickCaptureRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardQuickCapture, {
  payload: ForkBoardQuickCaptureInput,
  success: ForkBoardTask,
  error: ForkBoardRpcError,
});
const WsForkBoardAcceptSuggestionRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardAcceptSuggestion, {
  payload: ForkBoardSuggestionIdInput,
  success: ForkBoardTask,
  error: ForkBoardRpcError,
});
const WsForkBoardDismissSuggestionRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardDismissSuggestion, {
  payload: ForkBoardSuggestionIdInput,
  success: Schema.Struct({}),
  error: ForkBoardRpcError,
});
const WsForkBoardDismissAllSuggestionsRpc = Rpc.make(
  FORK_BOARD_WS_METHODS.boardDismissAllSuggestions,
  {
    payload: Schema.Struct({}),
    success: Schema.Struct({}),
    error: ForkBoardRpcError,
  },
);
const WsForkBoardExtractFromThreadRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardExtractFromThread, {
  payload: ForkBoardExtractFromThreadInput,
  success: ForkBoardExtractFromThreadResult,
  error: ForkBoardRpcError,
});
const WsForkBoardUpdateIntakeSettingsRpc = Rpc.make(
  FORK_BOARD_WS_METHODS.boardUpdateIntakeSettings,
  {
    payload: ForkBoardUpdateIntakeSettingsInput,
    success: ForkBoardIntakeSettings,
    error: ForkBoardRpcError,
  },
);

export const FORK_BOARD_RPCS = [
  WsForkBotGetStateRpc,
  WsForkBotUpdateProfileRpc,
  WsForkBotNewTopicRpc,
  WsForkBoardSnapshotRpc,
  WsForkBoardSubscribeRpc,
  WsForkBoardCreateTaskRpc,
  WsForkBoardUpdateTaskRpc,
  WsForkBoardMoveStageRpc,
  WsForkBoardArchiveTaskRpc,
  WsForkBoardRestoreTaskRpc,
  WsForkBoardDeleteTaskRpc,
  WsForkBoardLinkThreadRpc,
  WsForkBoardUnlinkThreadRpc,
  WsForkBoardPromoteThreadRpc,
  WsForkBoardSetManualNeedsYouRpc,
  WsForkBoardBatchCreateTasksRpc,
  WsForkBoardQuickCaptureRpc,
  WsForkBoardAcceptSuggestionRpc,
  WsForkBoardDismissSuggestionRpc,
  WsForkBoardDismissAllSuggestionsRpc,
  WsForkBoardExtractFromThreadRpc,
  WsForkBoardUpdateIntakeSettingsRpc,
] as const;

export const FORK_BOARD_GUARDED_RPC_SCOPES = {
  [FORK_BOARD_WS_METHODS.botUpdateProfile]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.botNewTopic]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardCreateTask]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardUpdateTask]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardMoveStage]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardArchiveTask]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardRestoreTask]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardDeleteTask]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardLinkThread]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardUnlinkThread]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardPromoteThread]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardSetManualNeedsYou]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardBatchCreateTasks]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardQuickCapture]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardAcceptSuggestion]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardDismissSuggestion]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardDismissAllSuggestions]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardExtractFromThread]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardUpdateIntakeSettings]: AuthOrchestrationOperateScope,
} as const;

export const FORK_BOARD_READ_RPC_SCOPES = {
  [FORK_BOARD_WS_METHODS.botGetState]: AuthOrchestrationReadScope,
  [FORK_BOARD_WS_METHODS.boardSnapshot]: AuthOrchestrationReadScope,
  [FORK_BOARD_WS_METHODS.boardSubscribe]: AuthOrchestrationReadScope,
} as const;

export const FORK_BOARD_RPC_AGGREGATES = Object.fromEntries(
  Object.values(FORK_BOARD_WS_METHODS).map((method) => [method, "forkBoard"]),
) as Record<(typeof FORK_BOARD_WS_METHODS)[keyof typeof FORK_BOARD_WS_METHODS], "forkBoard">;
