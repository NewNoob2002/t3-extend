import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  EnvironmentAuthorizationError,
} from "./auth.ts";
import {
  EnvironmentId,
  NonNegativeInt,
  ProjectId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import {
  ChatAttachmentId,
  PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "./chatAttachment.ts";
import { ModelSelection } from "./modelSelection.ts";

// fork: master bot and four-swimlane project board contracts.

export const FORK_PRIMARY_BOT_ID = "bot:primary" as const;
export const FORK_BOT_PROJECT_ID_PREFIX = "project:fork-bot:" as const;
export const FORK_BOARD_MAX_ACCEPTANCE_ITEMS = 100 as const;
export const FORK_BOARD_MAX_ATTACHMENTS = 12 as const;

export function isForkBotProjectId(projectId: string | null | undefined): boolean {
  return typeof projectId === "string" && projectId.startsWith(FORK_BOT_PROJECT_ID_PREFIX);
}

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
  boardRetryEnrichment: "forkBoard.retryEnrichment",
  boardExtractFromThread: "forkBoard.extractFromThread",
  boardUpdateIntakeSettings: "forkBoard.updateIntakeSettings",
  crewSave: "forkBoard.crewSave",
  crewDelete: "forkBoard.crewDelete",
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

export const FORK_BOARD_TASK_KINDS = [
  "feature",
  "bug",
  "improvement",
  "chore",
  "research",
] as const;

export const ForkBoardTaskKind = Schema.Literals(FORK_BOARD_TASK_KINDS);
export type ForkBoardTaskKind = typeof ForkBoardTaskKind.Type;

const TASK_KIND_PREFIX_PATTERNS: ReadonlyArray<readonly [ForkBoardTaskKind, RegExp]> = [
  ["bug", /^\s*(?:\[)?(?:bug|fix|hotfix|缺陷|报错|修复)(?:\]|\(|:|：|\s|$)/iu],
  ["feature", /^\s*(?:\[)?(?:feat|feature|新功能|功能)(?:\]|\(|:|：|\s|$)/iu],
  [
    "improvement",
    /^\s*(?:\[)?(?:improve|improvement|perf|refactor|opt|优化|改进|重构)(?:\]|\(|:|：|\s|$)/iu,
  ],
  ["chore", /^\s*(?:\[)?(?:chore|ci|build|release|docs?|杂项|文档|发版|运维)(?:\]|\(|:|：|\s|$)/iu],
  [
    "research",
    /^\s*(?:\[)?(?:research|spike|rfc|investigate|调研|研究|预研|排查)(?:\]|\(|:|：|\s|$)/iu,
  ],
];

const BUG_SIGNAL_PATTERN =
  /(?:\bbugs?\b|\bfix(?:es|ed|ing)?\b|\bhotfix\b|\bcrash(?:es|ed|ing)?\b|\berrors?\b|\bexceptions?\b|\bregressions?\b|\bbroken\b|\bfail(?:s|ed|ing|ure)?\b|\bnot\s+working\b|\bdoesn['’]t\s+work\b|修\s*bug|报错|异常|崩溃|闪退|白屏|卡死|故障|错位|不生效|失效|打不开|没反应|不显示|行为不对|缺陷|回归|坏了|修一下|修复)/iu;
const RESEARCH_SIGNAL_PATTERN =
  /(?:\bresearch\b|\bspike\b|\binvestigate\b|\bbenchmark\b|\bpoc\b|\brfc\b|调研|预研|技术评估|方案评估|对比分析|可行性分析|研究一下|排查一下)/iu;
const CHORE_SIGNAL_PATTERN =
  /(?:\bchore\b|\bdocs?\b|\breadme\b|\bchangelog\b|\brelease\b|\bdeploy\b|\bci\/cd\b|\bworkflow\b|\blint\b|\bbump\b|\bdependencies?\b|发版|发布流程|打包签名|升级依赖|依赖升级|构建脚本|文档补充|更新文档|补充文档)/iu;
const FEATURE_SIGNAL_PATTERN =
  /(?:\bfeature\b|\bfeat\b|\bimplement\b|\bintroduce\b|\bnew\s+\w+\b|新功能|新增|增加一个|加一个|加个|添加一个|支持.+功能)/iu;
const IMPROVEMENT_SIGNAL_PATTERN =
  /(?:\bimprove(?:ment)?\b|\boptimi[sz]e\b|\bpolish\b|\brefactor\b|\benhance(?:ment)?\b|\bcleanup\b|优化|改进|重构|精简|性能优化|体验优化|美化|更明显|突出显示)/iu;

export function inferForkBoardTaskKind(text: string): ForkBoardTaskKind {
  const trimmed = text.trim();
  if (!trimmed) return "feature";

  for (const [kind, pattern] of TASK_KIND_PREFIX_PATTERNS) {
    if (pattern.test(trimmed)) return kind;
  }
  if (BUG_SIGNAL_PATTERN.test(trimmed)) return "bug";
  if (RESEARCH_SIGNAL_PATTERN.test(trimmed)) return "research";
  if (CHORE_SIGNAL_PATTERN.test(trimmed)) return "chore";

  const hasImprovement = IMPROVEMENT_SIGNAL_PATTERN.test(trimmed);
  const hasFeature = FEATURE_SIGNAL_PATTERN.test(trimmed);
  if (hasImprovement && !hasFeature) return "improvement";
  if (hasFeature && !hasImprovement) return "feature";
  if (hasImprovement && hasFeature) {
    const firstLine = trimmed.split(/\r?\n/u)[0] ?? trimmed;
    if (IMPROVEMENT_SIGNAL_PATTERN.test(firstLine) && !FEATURE_SIGNAL_PATTERN.test(firstLine)) {
      return "improvement";
    }
    return "feature";
  }
  return "feature";
}

export const ForkBoardImageAttachment = Schema.Struct({
  type: Schema.Literal("image"),
  id: ChatAttachmentId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  mimeType: TrimmedNonEmptyString.check(Schema.isMaxLength(100), Schema.isPattern(/^image\//i)),
  sizeBytes: NonNegativeInt.check(Schema.isLessThanOrEqualTo(PROVIDER_SEND_TURN_MAX_IMAGE_BYTES)),
});
export type ForkBoardImageAttachment = typeof ForkBoardImageAttachment.Type;

export const ForkBoardFileAttachment = Schema.Struct({
  type: Schema.Literal("file"),
  id: ChatAttachmentId,
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(255)),
  mimeType: TrimmedNonEmptyString.check(Schema.isMaxLength(100)),
  sizeBytes: NonNegativeInt.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES),
  ),
});
export type ForkBoardFileAttachment = typeof ForkBoardFileAttachment.Type;

export const ForkBoardAttachment = Schema.Union([
  ForkBoardImageAttachment,
  ForkBoardFileAttachment,
]);
export type ForkBoardAttachment = typeof ForkBoardAttachment.Type;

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
  taskKind: Schema.optionalKey(Schema.NullOr(ForkBoardTaskKind)),
  rawInput: Schema.String,
  confirmedScope: Schema.String,
  constraints: Schema.String,
  acceptance: Schema.Array(ForkBoardAcceptanceItem),
  attachments: Schema.optionalKey(Schema.Array(ForkBoardAttachment)),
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

export const ForkBoardIntakeSettings = Schema.Struct({
  helperModelSelection: Schema.NullOr(ModelSelection),
});
export type ForkBoardIntakeSettings = typeof ForkBoardIntakeSettings.Type;

export const ForkBoardEnrichmentStatus = Schema.Struct({
  taskId: Schema.String,
  state: Schema.Literals(["pending", "failed"]),
  error: Schema.optionalKey(Schema.NullOr(Schema.String)),
  updatedAt: Schema.String,
});
export type ForkBoardEnrichmentStatus = typeof ForkBoardEnrichmentStatus.Type;

const FORK_CREW_MAX_ROLES = 6;

export const ForkCrewRole = Schema.Struct({
  handle: Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,39}$/)),
  instructions: Schema.String.check(Schema.isMaxLength(8_000)),
  /** null is "Automatic": the owner gets the default model, a member a different provider. */
  modelSelection: Schema.NullOr(ModelSelection),
});
export type ForkCrewRole = typeof ForkCrewRole.Type;

/** The first role owns the job; the others are members it brings in. */
export const ForkCrewRoles = Schema.Array(ForkCrewRole).check(
  Schema.isMinLength(1),
  Schema.isMaxLength(FORK_CREW_MAX_ROLES),
  Schema.makeFilter(
    (roles: ReadonlyArray<ForkCrewRole>) =>
      new Set(roles.map((role) => role.handle)).size === roles.length ||
      "Crew role handles must be unique.",
  ),
);

const forkCrewFields = {
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(80)),
  conventions: Schema.String.check(Schema.isMaxLength(12_000)),
  roles: ForkCrewRoles,
};

export const ForkCrew = Schema.Struct({
  id: Schema.String,
  ...forkCrewFields,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type ForkCrew = typeof ForkCrew.Type;

export const ForkCrewSaveInput = Schema.Struct({
  /** Absent creates a crew. */
  id: Schema.optionalKey(TrimmedNonEmptyString.check(Schema.isMaxLength(128))),
  ...forkCrewFields,
});
export type ForkCrewSaveInput = typeof ForkCrewSaveInput.Type;

export const ForkCrewIdInput = Schema.Struct({
  crewId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
});
export type ForkCrewIdInput = typeof ForkCrewIdInput.Type;

export const ForkBoardSnapshot = Schema.Struct({
  revision: Schema.Number,
  tasks: Schema.Array(ForkBoardTask),
  bots: Schema.Array(ForkBotRecord),
  intakeSettings: Schema.optionalKey(ForkBoardIntakeSettings),
  enrichmentStatuses: Schema.optionalKey(Schema.Array(ForkBoardEnrichmentStatus)),
  /** Absent from hosts without saved crews; clients hide crews then. */
  crews: Schema.optionalKey(Schema.Array(ForkCrew)),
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
  taskKind: Schema.optionalKey(Schema.NullOr(ForkBoardTaskKind)),
  rawInput: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  confirmedScope: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  constraints: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  acceptance: Schema.optionalKey(
    Schema.Array(ForkBoardAcceptanceItem).check(
      Schema.isMaxLength(FORK_BOARD_MAX_ACCEPTANCE_ITEMS),
    ),
  ),
  attachments: Schema.optionalKey(
    Schema.Array(ForkBoardAttachment).check(Schema.isMaxLength(FORK_BOARD_MAX_ATTACHMENTS)),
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
  taskKind: Schema.optionalKey(Schema.NullOr(ForkBoardTaskKind)),
  rawInput: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  confirmedScope: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  constraints: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(12_000))),
  acceptance: Schema.optionalKey(
    Schema.Array(ForkBoardAcceptanceItem).check(
      Schema.isMaxLength(FORK_BOARD_MAX_ACCEPTANCE_ITEMS),
    ),
  ),
  attachments: Schema.optionalKey(
    Schema.Array(ForkBoardAttachment).check(Schema.isMaxLength(FORK_BOARD_MAX_ATTACHMENTS)),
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
  rawText: Schema.String.check(Schema.isMaxLength(12_000)),
  projectKey: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(240)))),
  projectLabel: Schema.optionalKey(Schema.NullOr(Schema.String.check(Schema.isMaxLength(120)))),
  preferredEnvironmentId: Schema.optionalKey(Schema.NullOr(EnvironmentId)),
  taskKind: Schema.optionalKey(Schema.NullOr(ForkBoardTaskKind)),
  attachments: Schema.optionalKey(
    Schema.Array(ForkBoardAttachment).check(Schema.isMaxLength(FORK_BOARD_MAX_ATTACHMENTS)),
  ),
  knownProjects: Schema.optionalKey(
    Schema.Array(ForkBoardKnownProjectOption).check(Schema.isMaxLength(200)),
  ),
});
export type ForkBoardQuickCaptureInput = typeof ForkBoardQuickCaptureInput.Type;

export const ForkBoardRetryEnrichmentInput = Schema.Struct({
  taskId: TrimmedNonEmptyString.check(Schema.isMaxLength(128)),
  knownProjects: Schema.optionalKey(
    Schema.Array(ForkBoardKnownProjectOption).check(Schema.isMaxLength(200)),
  ),
});
export type ForkBoardRetryEnrichmentInput = typeof ForkBoardRetryEnrichmentInput.Type;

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
  taskKind: Schema.optionalKey(Schema.NullOr(ForkBoardTaskKind)),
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
const WsForkBoardRetryEnrichmentRpc = Rpc.make(FORK_BOARD_WS_METHODS.boardRetryEnrichment, {
  payload: ForkBoardRetryEnrichmentInput,
  success: ForkBoardTask,
  error: ForkBoardRpcError,
});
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

const WsForkCrewSaveRpc = Rpc.make(FORK_BOARD_WS_METHODS.crewSave, {
  payload: ForkCrewSaveInput,
  success: ForkCrew,
  error: ForkBoardRpcError,
});
const WsForkCrewDeleteRpc = Rpc.make(FORK_BOARD_WS_METHODS.crewDelete, {
  payload: ForkCrewIdInput,
  success: Schema.Struct({}),
  error: ForkBoardRpcError,
});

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
  WsForkBoardRetryEnrichmentRpc,
  WsForkBoardExtractFromThreadRpc,
  WsForkBoardUpdateIntakeSettingsRpc,
  WsForkCrewSaveRpc,
  WsForkCrewDeleteRpc,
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
  [FORK_BOARD_WS_METHODS.boardRetryEnrichment]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardExtractFromThread]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.boardUpdateIntakeSettings]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.crewSave]: AuthOrchestrationOperateScope,
  [FORK_BOARD_WS_METHODS.crewDelete]: AuthOrchestrationOperateScope,
} as const;

export const FORK_BOARD_READ_RPC_SCOPES = {
  [FORK_BOARD_WS_METHODS.botGetState]: AuthOrchestrationReadScope,
  [FORK_BOARD_WS_METHODS.boardSnapshot]: AuthOrchestrationReadScope,
  [FORK_BOARD_WS_METHODS.boardSubscribe]: AuthOrchestrationReadScope,
} as const;

export const FORK_BOARD_RPC_AGGREGATES = Object.fromEntries(
  Object.values(FORK_BOARD_WS_METHODS).map((method) => [method, "forkBoard"]),
) as Record<(typeof FORK_BOARD_WS_METHODS)[keyof typeof FORK_BOARD_WS_METHODS], "forkBoard">;
