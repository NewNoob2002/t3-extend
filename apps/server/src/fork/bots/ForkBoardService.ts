import {
  EnvironmentId,
  FORK_PRIMARY_BOT_ID,
  ForkBoardAcceptanceItem,
  ForkBoardError,
  ModelSelection,
  ProjectId,
  ThreadId,
  type ForkBoardCreateTaskInput,
  type ForkBoardIntakeSettings,
  type ForkBoardLinkRole,
  type ForkBoardLinkThreadInput,
  type ForkBoardMoveStageInput,
  type ForkBoardPriority,
  type ForkBoardPromoteThreadInput,
  type ForkBoardRestoreTaskInput,
  type ForkBoardSetManualNeedsYouInput,
  type ForkBoardSnapshot,
  type ForkBoardStage,
  type ForkBoardSuggestion,
  type ForkBoardSuggestionStatus,
  type ForkBoardTask,
  type ForkBoardTaskLink,
  type ForkBoardUnlinkThreadInput,
  type ForkBoardUpdateIntakeSettingsInput,
  type ForkBoardUpdateTaskInput,
  type ForkBotKind,
  type ForkBotRecord,
} from "@t3tools/contracts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../../config.ts";
import {
  DEFAULT_PRIMARY_BOT_DESCRIPTION,
  DEFAULT_PRIMARY_BOT_NAME,
  DEFAULT_PRIMARY_BOT_PROMPT,
  deriveProjectCodePrefix,
  ensureForkBoardTables,
  slugifyBotId,
} from "./schema.ts";
import {
  buildSuggestionFingerprint,
  isSuggestionDuplicateOfSuggestion,
  isSuggestionDuplicateOfTask,
} from "./forkBoardIntakeLogic.ts";

interface BotRow {
  readonly id: string;
  readonly kind: string;
  readonly name: string;
  readonly description: string;
  readonly system_prompt: string;
  readonly model_selection_json: string | null;
  readonly workspace_path: string;
  readonly project_id: string | null;
  readonly active_thread_id: string | null;
  readonly enabled: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface TaskRow {
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly description: string;
  readonly stage: string;
  readonly project_key: string | null;
  readonly project_label: string | null;
  readonly primary_bot_id: string;
  readonly preferred_environment_id: string | null;
  readonly priority: string;
  readonly raw_input: string;
  readonly confirmed_scope: string;
  readonly constraints: string;
  readonly acceptance_json: string;
  readonly manual_needs_you: number;
  readonly manual_needs_you_reason: string | null;
  readonly sort_order: number;
  readonly created_at: string;
  readonly updated_at: string;
  readonly completed_at: string | null;
  readonly archived_at: string | null;
  readonly source_environment_id: string | null;
  readonly source_thread_id: string | null;
}

interface TaskLinkRow {
  readonly task_id: string;
  readonly environment_id: string;
  readonly thread_id: string;
  readonly role: string;
  readonly created_at: string;
}

interface SuggestionRow {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly project_key: string | null;
  readonly project_label: string | null;
  readonly priority: string;
  readonly raw_input: string;
  readonly confirmed_scope: string;
  readonly constraints: string;
  readonly acceptance_json: string;
  readonly source_environment_id: string;
  readonly source_thread_id: string;
  readonly source_thread_title: string;
  readonly source_run_id: string | null;
  readonly fingerprint: string;
  readonly status: string;
  readonly created_at: string;
  readonly updated_at: string;
}

interface IntakeSettingsRow {
  readonly id: string;
  readonly auto_extract_enabled: number;
  readonly helper_model_selection_json: string | null;
  readonly updated_at: string;
}

export interface CreateBoardSuggestionInput {
  readonly title: string;
  readonly description?: string | undefined;
  readonly projectKey?: string | null | undefined;
  readonly projectLabel?: string | null | undefined;
  readonly projectAliasKeys?: ReadonlyArray<string> | undefined;
  readonly priority?: ForkBoardPriority | undefined;
  readonly rawInput?: string | undefined;
  readonly confirmedScope?: string | undefined;
  readonly constraints?: string | undefined;
  readonly acceptance?: ReadonlyArray<ForkBoardAcceptanceItem> | undefined;
  readonly sourceEnvironmentId: EnvironmentId;
  readonly sourceThreadId: ThreadId;
  readonly sourceThreadTitle?: string | undefined;
  readonly sourceRunId?: string | null | undefined;
}

export interface BotRowPatch {
  readonly name?: string | undefined;
  readonly description?: string | undefined;
  readonly systemPrompt?: string | undefined;
  readonly modelSelection?: ModelSelection | null | undefined;
  readonly workspacePath?: string | undefined;
  readonly projectId?: ProjectId | null | undefined;
  readonly activeThreadId?: ThreadId | null | undefined;
  readonly enabled?: boolean | undefined;
}

const AcceptanceListJson = Schema.fromJsonString(Schema.Array(ForkBoardAcceptanceItem));
const ModelSelectionJson = Schema.fromJsonString(ModelSelection);
const EventPayloadJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

const decodeAcceptanceListJson = Schema.decodeUnknownOption(AcceptanceListJson);
const encodeAcceptanceListJson = Schema.encodeUnknownEffect(AcceptanceListJson);
const decodeModelSelectionJson = Schema.decodeUnknownOption(ModelSelectionJson);
const encodeModelSelectionJson = Schema.encodeUnknownEffect(ModelSelectionJson);
const encodeEventPayloadJson = Schema.encodeUnknownEffect(EventPayloadJson);

function parseAcceptance(raw: string): ReadonlyArray<ForkBoardAcceptanceItem> {
  const decoded = decodeAcceptanceListJson(raw);
  return decoded._tag === "Some" ? decoded.value : [];
}

function parseModelSelection(raw: string | null): ModelSelection | null {
  if (!raw) return null;
  const decoded = decodeModelSelectionJson(raw);
  return decoded._tag === "Some" ? decoded.value : null;
}

function normalizeActiveStage(value: string): "todo" | "doing" | "done" {
  if (value === "doing" || value === "done") return value;
  return "todo";
}

function normalizeStage(value: string): ForkBoardStage {
  if (value === "todo" || value === "doing" || value === "done" || value === "archived") {
    return value;
  }
  return "todo";
}

function normalizePriority(value: string): ForkBoardPriority {
  if (value === "low" || value === "medium" || value === "high") return value;
  return "medium";
}

function normalizeBotKind(value: string): ForkBotKind {
  if (value === "primary" || value === "staff" || value === "specialist") return value;
  return "primary";
}

function normalizeLinkRole(value: string): ForkBoardLinkRole {
  if (value === "primary" || value === "subtask" || value === "review") return value;
  return "primary";
}

function normalizeSuggestionStatus(value: string): ForkBoardSuggestionStatus {
  if (value === "accepted" || value === "dismissed") return value;
  return "pending";
}

function mapSuggestionRow(row: SuggestionRow): ForkBoardSuggestion {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    projectKey: row.project_key,
    projectLabel: row.project_label,
    priority: normalizePriority(row.priority),
    rawInput: row.raw_input,
    confirmedScope: row.confirmed_scope,
    constraints: row.constraints,
    acceptance: parseAcceptance(row.acceptance_json),
    sourceEnvironmentId: EnvironmentId.make(row.source_environment_id),
    sourceThreadId: ThreadId.make(row.source_thread_id),
    sourceThreadTitle: row.source_thread_title,
    status: normalizeSuggestionStatus(row.status),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapBotRow(row: BotRow, workspacePath: string): ForkBotRecord {
  return {
    id: row.id,
    kind: normalizeBotKind(row.kind),
    name: row.name,
    description: row.description,
    systemPrompt: row.system_prompt,
    modelSelection: parseModelSelection(row.model_selection_json),
    workspacePath,
    projectId: row.project_id ? ProjectId.make(row.project_id) : null,
    activeThreadId: row.active_thread_id ? ThreadId.make(row.active_thread_id) : null,
    enabled: row.enabled !== 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapLinkRow(row: TaskLinkRow): ForkBoardTaskLink {
  return {
    taskId: row.task_id,
    environmentId: EnvironmentId.make(row.environment_id),
    threadId: ThreadId.make(row.thread_id),
    role: normalizeLinkRole(row.role),
    createdAt: row.created_at,
  };
}

function mapTaskRow(row: TaskRow, links: ReadonlyArray<ForkBoardTaskLink>): ForkBoardTask {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    description: row.description,
    stage: normalizeStage(row.stage),
    projectKey: row.project_key,
    projectLabel: row.project_label,
    primaryBotId: row.primary_bot_id,
    preferredEnvironmentId: row.preferred_environment_id
      ? EnvironmentId.make(row.preferred_environment_id)
      : null,
    priority: normalizePriority(row.priority),
    rawInput: row.raw_input,
    confirmedScope: row.confirmed_scope,
    constraints: row.constraints,
    acceptance: parseAcceptance(row.acceptance_json),
    manualNeedsYou: row.manual_needs_you !== 0,
    manualNeedsYouReason: row.manual_needs_you_reason,
    sortOrder: Number(row.sort_order),
    links,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    completedAt: row.completed_at,
    archivedAt: row.archived_at,
    sourceEnvironmentId: row.source_environment_id
      ? EnvironmentId.make(row.source_environment_id)
      : null,
    sourceThreadId: row.source_thread_id ? ThreadId.make(row.source_thread_id) : null,
  };
}

const storageError = (operation: string, cause: unknown) =>
  new ForkBoardError({
    reason: "storage",
    message: `Board ${operation} failed: ${cause instanceof Error ? cause.message : String(cause)}`,
  });

export class ForkBoardService extends Context.Service<
  ForkBoardService,
  {
    readonly snapshot: Effect.Effect<ForkBoardSnapshot, ForkBoardError>;
    readonly subscribe: Stream.Stream<ForkBoardSnapshot, ForkBoardError>;
    readonly getTask: (taskId: string) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly listTasks: (options?: {
      readonly stage?: ForkBoardStage | undefined;
      readonly projectKey?: string | undefined;
      readonly includeArchived?: boolean | undefined;
    }) => Effect.Effect<ReadonlyArray<ForkBoardTask>, ForkBoardError>;
    readonly createTask: (
      input: ForkBoardCreateTaskInput,
      actorBotId?: string,
    ) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly batchCreateTasks: (
      inputs: ReadonlyArray<ForkBoardCreateTaskInput>,
      actorBotId?: string,
    ) => Effect.Effect<ReadonlyArray<ForkBoardTask>, ForkBoardError>;
    readonly createSuggestion: (
      input: CreateBoardSuggestionInput,
    ) => Effect.Effect<ForkBoardSuggestion | null, ForkBoardError>;
    readonly listThreadSuggestions: (
      sourceEnvironmentId: EnvironmentId,
      sourceThreadId: ThreadId,
    ) => Effect.Effect<ReadonlyArray<ForkBoardSuggestion>, ForkBoardError>;
    readonly acceptSuggestion: (
      suggestionId: string,
      actorBotId?: string,
    ) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly dismissSuggestion: (suggestionId: string) => Effect.Effect<void, ForkBoardError>;
    readonly dismissAllSuggestions: Effect.Effect<void, ForkBoardError>;
    readonly getIntakeSettings: Effect.Effect<ForkBoardIntakeSettings, ForkBoardError>;
    readonly updateIntakeSettings: (
      input: ForkBoardUpdateIntakeSettingsInput,
    ) => Effect.Effect<ForkBoardIntakeSettings, ForkBoardError>;
    readonly hasScannedRun: (
      threadId: ThreadId,
      runId: string,
    ) => Effect.Effect<boolean, ForkBoardError>;
    readonly markRunScanned: (
      threadId: ThreadId,
      runId: string,
    ) => Effect.Effect<void, ForkBoardError>;
    readonly updateTask: (
      input: ForkBoardUpdateTaskInput,
      actorBotId?: string,
    ) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly moveStage: (
      input: ForkBoardMoveStageInput,
      actorBotId?: string,
    ) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly archiveTask: (
      taskId: string,
      actorBotId?: string,
    ) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly restoreTask: (
      input: ForkBoardRestoreTaskInput,
      actorBotId?: string,
    ) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly deleteTask: (
      taskId: string,
      actorBotId?: string,
    ) => Effect.Effect<void, ForkBoardError>;
    readonly linkThread: (
      input: ForkBoardLinkThreadInput,
      actorBotId?: string,
    ) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly unlinkThread: (
      input: ForkBoardUnlinkThreadInput,
      actorBotId?: string,
    ) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly promoteThread: (
      input: ForkBoardPromoteThreadInput,
      actorBotId?: string,
    ) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly setManualNeedsYou: (
      input: ForkBoardSetManualNeedsYouInput,
      actorBotId?: string,
    ) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly getBot: (botId?: string) => Effect.Effect<ForkBotRecord, ForkBoardError>;
    readonly updateBotRecord: (
      botId: string,
      patch: BotRowPatch,
    ) => Effect.Effect<ForkBotRecord, ForkBoardError>;
  }
>()("t3/fork/bots/ForkBoardService") {}

export const layer = Layer.effect(
  ForkBoardService,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const config = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    const writeLock = Semaphore.makeUnsafe(1);

    const nowIso = () => Effect.map(DateTime.now, DateTime.formatIso);
    // Always anchor managed bot workspaces to the running server's baseDir so copied DBs never touch live dirs.
    const managedBotWorkspacePath = (botId: string) =>
      path.resolve(config.baseDir, "bots", slugifyBotId(botId));
    const toBotRecord = (row: BotRow) => mapBotRow(row, managedBotWorkspacePath(row.id));
    const primaryWorkspacePath = managedBotWorkspacePath(FORK_PRIMARY_BOT_ID);

    const isForkBoardError = Schema.is(ForkBoardError);
    const inTransaction = <A>(operation: string, effect: Effect.Effect<A, ForkBoardError>) =>
      sql
        .withTransaction(effect)
        .pipe(
          Effect.mapError((error) =>
            isForkBoardError(error) ? error : storageError(operation, error),
          ),
        );

    const ensurePrimaryBotSeeded = Effect.fn("ForkBoardService.ensurePrimaryBotSeeded")(
      function* () {
        const existing = yield* sql<BotRow>`
          SELECT * FROM fork_bots WHERE id = ${FORK_PRIMARY_BOT_ID} LIMIT 1
        `.pipe(Effect.mapError((error) => storageError("seed primary bot", error)));
        if (existing.length > 0) return toBotRecord(existing[0]!);
        const now = yield* nowIso();
        yield* sql`
          INSERT OR IGNORE INTO fork_bots (
            id, kind, name, description, system_prompt, model_selection_json,
            workspace_path, project_id, active_thread_id, enabled, created_at, updated_at
          ) VALUES (
            ${FORK_PRIMARY_BOT_ID},
            ${"primary"},
            ${DEFAULT_PRIMARY_BOT_NAME},
            ${DEFAULT_PRIMARY_BOT_DESCRIPTION},
            ${DEFAULT_PRIMARY_BOT_PROMPT},
            ${null},
            ${primaryWorkspacePath},
            ${null},
            ${null},
            ${1},
            ${now},
            ${now}
          )
        `.pipe(Effect.mapError((error) => storageError("insert primary bot", error)));
        const seeded = yield* sql<BotRow>`
          SELECT * FROM fork_bots WHERE id = ${FORK_PRIMARY_BOT_ID} LIMIT 1
        `.pipe(Effect.mapError((error) => storageError("read seeded primary bot", error)));
        if (seeded.length === 0) {
          return yield* new ForkBoardError({
            reason: "storage",
            message: "Primary bot row could not be created.",
          });
        }
        return toBotRecord(seeded[0]!);
      },
    );

    yield* ensureForkBoardTables().pipe(
      Effect.mapError((error) => storageError("ensure tables", error)),
    );
    yield* ensurePrimaryBotSeeded();

    let revision = 1;

    const readAllTasks = Effect.fn("ForkBoardService.readAllTasks")(function* () {
      const [taskRows, linkRows] = yield* Effect.all([
        sql<TaskRow>`
          SELECT * FROM fork_board_tasks
          ORDER BY sort_order ASC, updated_at DESC
        `,
        sql<TaskLinkRow>`
          SELECT * FROM fork_board_task_threads
          ORDER BY CASE WHEN role = 'primary' THEN 0 ELSE 1 END, created_at ASC, rowid ASC
        `,
      ]).pipe(Effect.mapError((error) => storageError("read tasks", error)));

      const linksByTask = new Map<string, Array<ForkBoardTaskLink>>();
      for (const linkRow of linkRows) {
        const list = linksByTask.get(linkRow.task_id) ?? [];
        list.push(mapLinkRow(linkRow));
        linksByTask.set(linkRow.task_id, list);
      }
      return taskRows.map((row) => mapTaskRow(row, linksByTask.get(row.id) ?? []));
    });

    const readAllBots = Effect.fn("ForkBoardService.readAllBots")(function* () {
      const rows = yield* sql<BotRow>`
        SELECT * FROM fork_bots ORDER BY CASE WHEN kind = 'primary' THEN 0 ELSE 1 END, created_at ASC
      `.pipe(Effect.mapError((error) => storageError("read bots", error)));
      return rows.map(toBotRecord);
    });

    const readPendingSuggestions = Effect.fn("ForkBoardService.readPendingSuggestions")(
      function* () {
        const rows = yield* sql<SuggestionRow>`
          SELECT * FROM fork_board_suggestions
          WHERE status = 'pending'
          ORDER BY created_at DESC
          LIMIT 50
        `.pipe(Effect.mapError((error) => storageError("read suggestions", error)));
        return rows.map(mapSuggestionRow);
      },
    );

    const readThreadSuggestions = Effect.fn("ForkBoardService.readThreadSuggestions")(function* (
      sourceEnvironmentId: EnvironmentId,
      sourceThreadId: ThreadId,
    ) {
      const rows = yield* sql<SuggestionRow>`
        SELECT * FROM fork_board_suggestions
        WHERE source_environment_id = ${sourceEnvironmentId}
          AND source_thread_id = ${sourceThreadId}
        ORDER BY updated_at DESC
        LIMIT 50
      `.pipe(Effect.mapError((error) => storageError("read thread suggestions", error)));
      return rows.map(mapSuggestionRow);
    });

    const readIntakeSettings = Effect.fn("ForkBoardService.readIntakeSettings")(function* () {
      const rows = yield* sql<IntakeSettingsRow>`
        SELECT * FROM fork_board_intake_settings WHERE id = 'default' LIMIT 1
      `.pipe(Effect.mapError((error) => storageError("read intake settings", error)));
      if (rows.length === 0) {
        return {
          autoExtractEnabled: true,
          helperModelSelection: null,
        } satisfies ForkBoardIntakeSettings;
      }
      const row = rows[0]!;
      return {
        autoExtractEnabled: row.auto_extract_enabled !== 0,
        helperModelSelection: parseModelSelection(row.helper_model_selection_json),
      } satisfies ForkBoardIntakeSettings;
    });

    const readSnapshot = Effect.fn("ForkBoardService.readSnapshot")(function* (
      targetRevision: number,
    ) {
      const [tasks, bots, suggestions, intakeSettings] = yield* Effect.all([
        readAllTasks(),
        readAllBots(),
        readPendingSuggestions(),
        readIntakeSettings(),
      ]);
      return {
        revision: targetRevision,
        tasks,
        bots,
        suggestions,
        intakeSettings,
      } satisfies ForkBoardSnapshot;
    });

    const initialSnapshot = yield* readSnapshot(revision);
    const snapshotRef = yield* SubscriptionRef.make<ForkBoardSnapshot>(initialSnapshot);

    const publishSnapshot = Effect.fn("ForkBoardService.publishSnapshot")(function* () {
      const nextRevision = revision + 1;
      const next = yield* readSnapshot(nextRevision);
      revision = nextRevision;
      yield* SubscriptionRef.set(snapshotRef, next);
      return next;
    });

    const recordEvent = Effect.fn("ForkBoardService.recordEvent")(function* (
      taskId: string | null,
      eventType: string,
      payload: Readonly<Record<string, unknown>>,
      actorBotId?: string,
    ) {
      const now = yield* nowIso();
      const payloadJson = yield* encodeEventPayloadJson(payload).pipe(
        Effect.orElseSucceed(() => "{}"),
      );
      yield* sql`
        INSERT INTO fork_board_events (task_id, actor_bot_id, event_type, payload_json, created_at)
        VALUES (${taskId}, ${actorBotId ?? null}, ${eventType}, ${payloadJson}, ${now})
      `.pipe(Effect.mapError((error) => storageError("record event", error)));
    });

    const nextCode = Effect.fn("ForkBoardService.nextCode")(function* (
      projectLabel: string | null | undefined,
      projectKey: string | null | undefined,
    ) {
      const prefix = deriveProjectCodePrefix(projectLabel, projectKey);
      const rows = yield* sql<{ readonly next_seq: number }>`
        INSERT INTO fork_board_counters (prefix, next_seq)
        VALUES (${prefix}, 1)
        ON CONFLICT(prefix) DO UPDATE SET next_seq = next_seq + 1
        RETURNING next_seq
      `.pipe(Effect.mapError((error) => storageError("allocate code", error)));
      const seq = rows[0]?.next_seq ?? 1;
      return `${prefix}-${seq}`;
    });

    const nextSortOrder = Effect.fn("ForkBoardService.nextSortOrder")(function* (
      stage: ForkBoardStage,
    ) {
      const rows = yield* sql<{ readonly max_order: number | null }>`
        SELECT MAX(sort_order) AS max_order FROM fork_board_tasks WHERE stage = ${stage}
      `.pipe(Effect.mapError((error) => storageError("read sort order", error)));
      return (rows[0]?.max_order ?? 0) + 100;
    });

    const readTaskById = Effect.fn("ForkBoardService.readTaskById")(function* (taskId: string) {
      const rows = yield* sql<TaskRow>`
        SELECT * FROM fork_board_tasks WHERE id = ${taskId} LIMIT 1
      `.pipe(Effect.mapError((error) => storageError("read task", error)));
      if (rows.length === 0) {
        return yield* new ForkBoardError({
          reason: "not_found",
          message: `Board task ${taskId} was not found.`,
        });
      }
      const linkRows = yield* sql<TaskLinkRow>`
        SELECT * FROM fork_board_task_threads
        WHERE task_id = ${taskId}
        ORDER BY CASE WHEN role = 'primary' THEN 0 ELSE 1 END, created_at ASC, rowid ASC
      `.pipe(Effect.mapError((error) => storageError("read task links", error)));
      return mapTaskRow(rows[0]!, linkRows.map(mapLinkRow));
    });

    const createTaskSql = Effect.fn("ForkBoardService.createTaskSql")(function* (
      input: ForkBoardCreateTaskInput,
      actorBotId?: string,
    ) {
      const now = yield* nowIso();
      const stage = normalizeActiveStage(input.stage ?? "todo");
      const projectKey = input.projectKey ?? null;
      const projectLabel = input.projectLabel ?? null;
      const id = `task:${yield* randomUuidV4}`;
      const code = yield* nextCode(projectLabel, projectKey);
      const sortOrder = yield* nextSortOrder(stage);
      const acceptanceJson = yield* encodeAcceptanceListJson(input.acceptance ?? []).pipe(
        Effect.mapError((error) => storageError("encode acceptance", error)),
      );

      const manualNeedsYou = stage === "done" ? false : input.manualNeedsYou === true;
      const manualNeedsYouReason = manualNeedsYou ? (input.manualNeedsYouReason ?? null) : null;
      const completedAt = stage === "done" ? now : null;

      yield* sql`
        INSERT INTO fork_board_tasks (
          id, code, title, description, stage, project_key, project_label,
          primary_bot_id, preferred_environment_id, priority,
          raw_input, confirmed_scope, constraints, acceptance_json,
          manual_needs_you, manual_needs_you_reason, sort_order,
          created_at, updated_at, completed_at, archived_at,
          source_environment_id, source_thread_id
        ) VALUES (
          ${id},
          ${code},
          ${input.title},
          ${input.description ?? ""},
          ${stage},
          ${projectKey},
          ${projectLabel},
          ${input.primaryBotId ?? FORK_PRIMARY_BOT_ID},
          ${input.preferredEnvironmentId ?? null},
          ${input.priority ?? "medium"},
          ${input.rawInput ?? ""},
          ${input.confirmedScope ?? ""},
          ${input.constraints ?? ""},
          ${acceptanceJson},
          ${manualNeedsYou ? 1 : 0},
          ${manualNeedsYouReason},
          ${sortOrder},
          ${now},
          ${now},
          ${completedAt},
          ${null},
          ${input.sourceEnvironmentId ?? null},
          ${input.sourceThreadId ?? null}
        )
      `.pipe(Effect.mapError((error) => storageError("create task", error)));

      yield* recordEvent(id, "task.created", { code, stage, title: input.title }, actorBotId);
      const created = yield* readTaskById(id);

      // Settle matching pending suggestions from the same thread when a task card is created directly.
      const createdSourceThreadId = created.sourceThreadId ?? null;
      const createdSourceEnvironmentId = created.sourceEnvironmentId ?? null;
      if (createdSourceThreadId !== null) {
        const pendingRows = yield* (
          createdSourceEnvironmentId !== null
            ? sql<SuggestionRow>`
                SELECT * FROM fork_board_suggestions
                WHERE status = 'pending'
                  AND source_environment_id = ${createdSourceEnvironmentId}
                  AND source_thread_id = ${createdSourceThreadId}
              `
            : sql<SuggestionRow>`
                SELECT * FROM fork_board_suggestions
                WHERE status = 'pending'
                  AND source_thread_id = ${createdSourceThreadId}
              `
        ).pipe(Effect.mapError((error) => storageError("read thread pending suggestions", error)));

        for (const row of pendingRows) {
          const pending = mapSuggestionRow(row);
          if (
            isSuggestionDuplicateOfTask(
              {
                title: pending.title,
                description: pending.description,
                confirmedScope: pending.confirmedScope,
                rawInput: pending.rawInput,
                projectKey: pending.projectKey,
                projectLabel: pending.projectLabel,
                sourceEnvironmentId: pending.sourceEnvironmentId,
                sourceThreadId: pending.sourceThreadId,
              },
              created,
            )
          ) {
            yield* sql`
              UPDATE fork_board_suggestions
              SET status = 'accepted', updated_at = ${now}
              WHERE id = ${pending.id}
            `.pipe(
              Effect.mapError((error) => storageError("settle matching pending suggestion", error)),
            );
          }
        }
      }

      return created;
    });

    const linkThreadSql = Effect.fn("ForkBoardService.linkThreadSql")(function* (
      input: ForkBoardLinkThreadInput,
      actorBotId?: string,
    ) {
      yield* readTaskById(input.taskId);
      const now = yield* nowIso();
      const role = input.role ?? "primary";
      yield* sql`
        INSERT INTO fork_board_task_threads (task_id, environment_id, thread_id, role, created_at)
        VALUES (${input.taskId}, ${input.environmentId}, ${input.threadId}, ${role}, ${now})
        ON CONFLICT(task_id, environment_id, thread_id) DO UPDATE SET role = excluded.role
      `.pipe(Effect.mapError((error) => storageError("link thread", error)));

      yield* sql`
        UPDATE fork_board_tasks SET updated_at = ${now} WHERE id = ${input.taskId}
      `.pipe(Effect.mapError((error) => storageError("touch task on link", error)));

      yield* recordEvent(
        input.taskId,
        "thread.linked",
        { environmentId: input.environmentId, threadId: input.threadId, role },
        actorBotId,
      );
      return yield* readTaskById(input.taskId);
    });

    return ForkBoardService.of({
      snapshot: SubscriptionRef.get(snapshotRef),
      subscribe: SubscriptionRef.changes(snapshotRef),
      getTask: Effect.fn("ForkBoardService.getTask")(function* (taskId) {
        return yield* readTaskById(taskId);
      }),
      listTasks: Effect.fn("ForkBoardService.listTasks")(function* (options) {
        const snapshot = yield* SubscriptionRef.get(snapshotRef);
        const targetStage =
          options?.stage === undefined
            ? undefined
            : options.stage === "idea"
              ? "todo"
              : options.stage;
        return snapshot.tasks.filter((task) => {
          if (
            !options?.includeArchived &&
            targetStage !== "archived" &&
            task.stage === "archived"
          ) {
            return false;
          }
          if (targetStage !== undefined && task.stage !== targetStage) return false;
          if (options?.projectKey !== undefined && task.projectKey !== options.projectKey) {
            return false;
          }
          return true;
        });
      }),
      createTask: Effect.fn("ForkBoardService.createTask")(function* (input, actorBotId) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const task = yield* inTransaction("create task", createTaskSql(input, actorBotId));
            yield* publishSnapshot();
            return task;
          }),
        );
      }),
      batchCreateTasks: Effect.fn("ForkBoardService.batchCreateTasks")(
        function* (inputs, actorBotId) {
          return yield* writeLock.withPermits(1)(
            Effect.gen(function* () {
              const tasks = yield* inTransaction(
                "batch create tasks",
                Effect.forEach(inputs, (item) => createTaskSql(item, actorBotId)),
              );
              yield* publishSnapshot();
              return tasks;
            }),
          );
        },
      ),
      listThreadSuggestions: Effect.fn("ForkBoardService.listThreadSuggestions")(
        function* (sourceEnvironmentId, sourceThreadId) {
          return yield* readThreadSuggestions(sourceEnvironmentId, sourceThreadId);
        },
      ),
      createSuggestion: Effect.fn("ForkBoardService.createSuggestion")(function* (input) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const title = input.title.trim();
            if (!title) return null;
            const currentSnapshot = yield* SubscriptionRef.get(snapshotRef);
            const candidate = {
              title,
              description: input.description,
              confirmedScope: input.confirmedScope,
              rawInput: input.rawInput,
              projectKey: input.projectKey,
              projectLabel: input.projectLabel,
              projectAliasKeys: input.projectAliasKeys,
              sourceEnvironmentId: input.sourceEnvironmentId,
              sourceThreadId: input.sourceThreadId,
            };
            if (
              currentSnapshot.tasks.some((task) => isSuggestionDuplicateOfTask(candidate, task))
            ) {
              return null;
            }
            const fingerprint = buildSuggestionFingerprint(
              input.sourceEnvironmentId,
              input.sourceThreadId,
              title,
            );
            const created = yield* inTransaction(
              "create suggestion",
              Effect.gen(function* () {
                const existing = yield* sql<{ readonly id: string }>`
                  SELECT id FROM fork_board_suggestions WHERE fingerprint = ${fingerprint} LIMIT 1
                `.pipe(
                  Effect.mapError((error) => storageError("check suggestion fingerprint", error)),
                );
                if (existing.length > 0) return null;

                const priorThreadSuggestions = yield* readThreadSuggestions(
                  input.sourceEnvironmentId,
                  input.sourceThreadId,
                );
                if (
                  priorThreadSuggestions.some((suggestion) =>
                    isSuggestionDuplicateOfSuggestion(candidate, suggestion),
                  )
                ) {
                  return null;
                }

                const now = yield* nowIso();
                const id = `suggestion:${yield* randomUuidV4}`;
                const acceptanceJson = yield* encodeAcceptanceListJson(input.acceptance ?? []).pipe(
                  Effect.mapError((error) => storageError("encode suggestion acceptance", error)),
                );
                yield* sql`
                  INSERT INTO fork_board_suggestions (
                    id, title, description, project_key, project_label, priority,
                    raw_input, confirmed_scope, constraints, acceptance_json,
                    source_environment_id, source_thread_id, source_thread_title,
                    source_run_id, fingerprint, status, created_at, updated_at
                  ) VALUES (
                    ${id},
                    ${title},
                    ${input.description ?? ""},
                    ${input.projectKey ?? null},
                    ${input.projectLabel ?? null},
                    ${input.priority ?? "medium"},
                    ${input.rawInput ?? ""},
                    ${input.confirmedScope ?? ""},
                    ${input.constraints ?? ""},
                    ${acceptanceJson},
                    ${input.sourceEnvironmentId},
                    ${input.sourceThreadId},
                    ${input.sourceThreadTitle ?? ""},
                    ${input.sourceRunId ?? null},
                    ${fingerprint},
                    ${"pending"},
                    ${now},
                    ${now}
                  )
                `.pipe(Effect.mapError((error) => storageError("insert suggestion", error)));

                const rows = yield* sql<SuggestionRow>`
                  SELECT * FROM fork_board_suggestions WHERE id = ${id} LIMIT 1
                `.pipe(Effect.mapError((error) => storageError("read created suggestion", error)));
                return rows[0] ? mapSuggestionRow(rows[0]) : null;
              }),
            );
            if (created !== null) {
              yield* publishSnapshot();
            }
            return created;
          }),
        );
      }),
      acceptSuggestion: Effect.fn("ForkBoardService.acceptSuggestion")(
        function* (suggestionId, actorBotId) {
          return yield* writeLock.withPermits(1)(
            Effect.gen(function* () {
              const task = yield* inTransaction(
                "accept suggestion",
                Effect.gen(function* () {
                  const rows = yield* sql<SuggestionRow>`
                    SELECT * FROM fork_board_suggestions WHERE id = ${suggestionId} LIMIT 1
                  `.pipe(Effect.mapError((error) => storageError("read suggestion", error)));
                  if (rows.length === 0) {
                    return yield* new ForkBoardError({
                      reason: "not_found",
                      message: `Board suggestion ${suggestionId} was not found.`,
                    });
                  }
                  const suggestion = mapSuggestionRow(rows[0]!);
                  const created = yield* createTaskSql(
                    {
                      title: suggestion.title,
                      description: suggestion.description,
                      stage: "todo",
                      projectKey: suggestion.projectKey,
                      projectLabel: suggestion.projectLabel,
                      preferredEnvironmentId: suggestion.sourceEnvironmentId,
                      priority: suggestion.priority,
                      rawInput: suggestion.rawInput,
                      confirmedScope: suggestion.confirmedScope,
                      constraints: suggestion.constraints,
                      acceptance: suggestion.acceptance,
                      sourceEnvironmentId: suggestion.sourceEnvironmentId,
                      sourceThreadId: suggestion.sourceThreadId,
                    },
                    actorBotId,
                  );
                  const now = yield* nowIso();
                  yield* sql`
                    UPDATE fork_board_suggestions
                    SET status = 'accepted', updated_at = ${now}
                    WHERE id = ${suggestionId}
                  `.pipe(
                    Effect.mapError((error) => storageError("accept suggestion status", error)),
                  );
                  return created;
                }),
              );
              yield* publishSnapshot();
              return task;
            }),
          );
        },
      ),
      dismissSuggestion: Effect.fn("ForkBoardService.dismissSuggestion")(function* (suggestionId) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            yield* inTransaction(
              "dismiss suggestion",
              Effect.gen(function* () {
                const now = yield* nowIso();
                yield* sql`
                  UPDATE fork_board_suggestions
                  SET status = 'dismissed', updated_at = ${now}
                  WHERE id = ${suggestionId}
                `.pipe(Effect.mapError((error) => storageError("dismiss suggestion", error)));
              }),
            );
            yield* publishSnapshot();
          }),
        );
      }),
      dismissAllSuggestions: writeLock
        .withPermits(1)(
          Effect.gen(function* () {
            yield* inTransaction(
              "dismiss all suggestions",
              Effect.gen(function* () {
                const now = yield* nowIso();
                yield* sql`
                  UPDATE fork_board_suggestions
                  SET status = 'dismissed', updated_at = ${now}
                  WHERE status = 'pending'
                `.pipe(Effect.mapError((error) => storageError("dismiss all suggestions", error)));
              }),
            );
            yield* publishSnapshot();
          }),
        )
        .pipe(Effect.withSpan("ForkBoardService.dismissAllSuggestions")),
      getIntakeSettings: readIntakeSettings(),
      updateIntakeSettings: Effect.fn("ForkBoardService.updateIntakeSettings")(function* (input) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const updated = yield* inTransaction(
              "update intake settings",
              Effect.gen(function* () {
                const current = yield* readIntakeSettings();
                const autoExtractEnabled =
                  input.autoExtractEnabled === undefined
                    ? current.autoExtractEnabled
                    : input.autoExtractEnabled;
                const helperModelSelection =
                  input.helperModelSelection === undefined
                    ? current.helperModelSelection
                    : input.helperModelSelection;
                const modelJson =
                  helperModelSelection === null
                    ? null
                    : yield* encodeModelSelectionJson(helperModelSelection).pipe(
                        Effect.mapError((error) => storageError("encode helper model", error)),
                      );
                const now = yield* nowIso();
                yield* sql`
                  INSERT INTO fork_board_intake_settings (
                    id, auto_extract_enabled, helper_model_selection_json, updated_at
                  ) VALUES (
                    'default', ${autoExtractEnabled ? 1 : 0}, ${modelJson}, ${now}
                  )
                  ON CONFLICT(id) DO UPDATE SET
                    auto_extract_enabled = excluded.auto_extract_enabled,
                    helper_model_selection_json = excluded.helper_model_selection_json,
                    updated_at = excluded.updated_at
                `.pipe(Effect.mapError((error) => storageError("save intake settings", error)));
                return {
                  autoExtractEnabled,
                  helperModelSelection,
                } satisfies ForkBoardIntakeSettings;
              }),
            );
            yield* publishSnapshot();
            return updated;
          }),
        );
      }),
      hasScannedRun: Effect.fn("ForkBoardService.hasScannedRun")(function* (threadId, runId) {
        const rows = yield* sql<{ readonly last_run_id: string }>`
          SELECT last_run_id FROM fork_board_scanned_runs WHERE thread_id = ${threadId} LIMIT 1
        `.pipe(Effect.mapError((error) => storageError("check scanned run", error)));
        return rows[0]?.last_run_id === runId;
      }),
      markRunScanned: Effect.fn("ForkBoardService.markRunScanned")(function* (threadId, runId) {
        const now = yield* nowIso();
        yield* sql`
          INSERT INTO fork_board_scanned_runs (thread_id, last_run_id, scanned_at)
          VALUES (${threadId}, ${runId}, ${now})
          ON CONFLICT(thread_id) DO UPDATE SET
            last_run_id = excluded.last_run_id,
            scanned_at = excluded.scanned_at
        `.pipe(Effect.mapError((error) => storageError("mark run scanned", error)));
      }),
      updateTask: Effect.fn("ForkBoardService.updateTask")(function* (input, actorBotId) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const task = yield* inTransaction(
              "update task",
              Effect.gen(function* () {
                const existing = yield* readTaskById(input.taskId);
                if (existing.stage === "archived" && input.manualNeedsYou === true) {
                  return yield* new ForkBoardError({
                    reason: "invalid_input",
                    message: "Cannot flag an archived task as Needs You.",
                  });
                }
                const now = yield* nowIso();
                const title = input.title ?? existing.title;
                const description = input.description ?? existing.description;
                const projectKey =
                  input.projectKey === undefined ? existing.projectKey : input.projectKey;
                const projectLabel =
                  input.projectLabel === undefined ? existing.projectLabel : input.projectLabel;
                const preferredEnvironmentId =
                  input.preferredEnvironmentId === undefined
                    ? existing.preferredEnvironmentId
                    : input.preferredEnvironmentId;
                const priority = input.priority ?? existing.priority;
                const rawInput = input.rawInput ?? existing.rawInput;
                const confirmedScope = input.confirmedScope ?? existing.confirmedScope;
                const constraints = input.constraints ?? existing.constraints;
                const acceptance = input.acceptance ?? existing.acceptance;
                const acceptanceJson = yield* encodeAcceptanceListJson(acceptance).pipe(
                  Effect.mapError((error) => storageError("encode acceptance", error)),
                );
                const manualNeedsYou =
                  existing.stage === "archived"
                    ? false
                    : (input.manualNeedsYou ?? existing.manualNeedsYou);
                const manualNeedsYouReason = !manualNeedsYou
                  ? null
                  : input.manualNeedsYouReason === undefined
                    ? existing.manualNeedsYouReason
                    : input.manualNeedsYouReason;

                yield* sql`
                  UPDATE fork_board_tasks
                  SET title = ${title},
                      description = ${description},
                      project_key = ${projectKey},
                      project_label = ${projectLabel},
                      preferred_environment_id = ${preferredEnvironmentId},
                      priority = ${priority},
                      raw_input = ${rawInput},
                      confirmed_scope = ${confirmedScope},
                      constraints = ${constraints},
                      acceptance_json = ${acceptanceJson},
                      manual_needs_you = ${manualNeedsYou ? 1 : 0},
                      manual_needs_you_reason = ${manualNeedsYouReason},
                      updated_at = ${now}
                  WHERE id = ${input.taskId}
                `.pipe(Effect.mapError((error) => storageError("update task", error)));

                yield* recordEvent(input.taskId, "task.updated", { title }, actorBotId);
                return yield* readTaskById(input.taskId);
              }),
            );
            yield* publishSnapshot();
            return task;
          }),
        );
      }),
      moveStage: Effect.fn("ForkBoardService.moveStage")(function* (input, actorBotId) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const task = yield* inTransaction(
              "move stage",
              Effect.gen(function* () {
                const existing = yield* readTaskById(input.taskId);
                const now = yield* nowIso();
                const targetStage = normalizeActiveStage(input.stage);
                const sortOrder =
                  input.sortOrder !== undefined
                    ? input.sortOrder
                    : existing.stage === targetStage
                      ? existing.sortOrder
                      : yield* nextSortOrder(targetStage);
                const completedAt = targetStage === "done" ? (existing.completedAt ?? now) : null;
                const clearManual = targetStage === "done";

                yield* sql`
                  UPDATE fork_board_tasks
                  SET stage = ${targetStage},
                      sort_order = ${sortOrder},
                      manual_needs_you = ${clearManual ? 0 : existing.manualNeedsYou ? 1 : 0},
                      manual_needs_you_reason = ${clearManual ? null : existing.manualNeedsYouReason},
                      completed_at = ${completedAt},
                      archived_at = ${null},
                      updated_at = ${now}
                  WHERE id = ${input.taskId}
                `.pipe(Effect.mapError((error) => storageError("move stage", error)));

                yield* recordEvent(
                  input.taskId,
                  "task.stage_moved",
                  { from: existing.stage, to: targetStage },
                  actorBotId,
                );
                return yield* readTaskById(input.taskId);
              }),
            );
            yield* publishSnapshot();
            return task;
          }),
        );
      }),
      archiveTask: Effect.fn("ForkBoardService.archiveTask")(function* (taskId, actorBotId) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const task = yield* inTransaction(
              "archive task",
              Effect.gen(function* () {
                const existing = yield* readTaskById(taskId);
                const now = yield* nowIso();
                yield* sql`
                  UPDATE fork_board_tasks
                  SET stage = ${"archived"},
                      manual_needs_you = ${0},
                      manual_needs_you_reason = ${null},
                      archived_at = ${now},
                      updated_at = ${now}
                  WHERE id = ${taskId}
                `.pipe(Effect.mapError((error) => storageError("archive task", error)));

                yield* recordEvent(taskId, "task.archived", { from: existing.stage }, actorBotId);
                return yield* readTaskById(taskId);
              }),
            );
            yield* publishSnapshot();
            return task;
          }),
        );
      }),
      restoreTask: Effect.fn("ForkBoardService.restoreTask")(function* (input, actorBotId) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const task = yield* inTransaction(
              "restore task",
              Effect.gen(function* () {
                const existing = yield* readTaskById(input.taskId);
                const now = yield* nowIso();
                const targetStage = normalizeActiveStage(input.stage ?? "todo");
                const sortOrder = yield* nextSortOrder(targetStage);
                const completedAt = targetStage === "done" ? (existing.completedAt ?? now) : null;
                yield* sql`
                  UPDATE fork_board_tasks
                  SET stage = ${targetStage},
                      sort_order = ${sortOrder},
                      completed_at = ${completedAt},
                      archived_at = ${null},
                      updated_at = ${now}
                  WHERE id = ${input.taskId}
                `.pipe(Effect.mapError((error) => storageError("restore task", error)));

                yield* recordEvent(
                  input.taskId,
                  "task.restored",
                  { stage: targetStage },
                  actorBotId,
                );
                return yield* readTaskById(input.taskId);
              }),
            );
            yield* publishSnapshot();
            return task;
          }),
        );
      }),
      deleteTask: Effect.fn("ForkBoardService.deleteTask")(function* (taskId, actorBotId) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            yield* inTransaction(
              "delete task",
              Effect.gen(function* () {
                yield* readTaskById(taskId);
                yield* sql`DELETE FROM fork_board_task_threads WHERE task_id = ${taskId}`.pipe(
                  Effect.mapError((error) => storageError("delete task links", error)),
                );
                yield* sql`DELETE FROM fork_board_tasks WHERE id = ${taskId}`.pipe(
                  Effect.mapError((error) => storageError("delete task", error)),
                );
                yield* recordEvent(taskId, "task.deleted", {}, actorBotId);
              }),
            );
            yield* publishSnapshot();
          }),
        );
      }),
      linkThread: Effect.fn("ForkBoardService.linkThread")(function* (input, actorBotId) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const task = yield* inTransaction("link thread", linkThreadSql(input, actorBotId));
            yield* publishSnapshot();
            return task;
          }),
        );
      }),
      unlinkThread: Effect.fn("ForkBoardService.unlinkThread")(function* (input, actorBotId) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const task = yield* inTransaction(
              "unlink thread",
              Effect.gen(function* () {
                yield* readTaskById(input.taskId);
                const now = yield* nowIso();
                yield* sql`
                  DELETE FROM fork_board_task_threads
                  WHERE task_id = ${input.taskId}
                    AND environment_id = ${input.environmentId}
                    AND thread_id = ${input.threadId}
                `.pipe(Effect.mapError((error) => storageError("unlink thread", error)));

                yield* sql`
                  UPDATE fork_board_tasks SET updated_at = ${now} WHERE id = ${input.taskId}
                `.pipe(Effect.mapError((error) => storageError("touch task on unlink", error)));

                yield* recordEvent(
                  input.taskId,
                  "thread.unlinked",
                  { environmentId: input.environmentId, threadId: input.threadId },
                  actorBotId,
                );
                return yield* readTaskById(input.taskId);
              }),
            );
            yield* publishSnapshot();
            return task;
          }),
        );
      }),
      promoteThread: Effect.fn("ForkBoardService.promoteThread")(function* (input, actorBotId) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const outcome = yield* inTransaction(
              "promote thread",
              Effect.gen(function* () {
                const existingLink = yield* sql<{ readonly task_id: string }>`
                  SELECT t.id AS task_id
                  FROM fork_board_task_threads l
                  INNER JOIN fork_board_tasks t ON t.id = l.task_id
                  WHERE l.environment_id = ${input.environmentId} AND l.thread_id = ${input.threadId}
                  ORDER BY CASE WHEN t.stage = 'archived' THEN 1 ELSE 0 END, t.updated_at DESC, l.rowid ASC
                  LIMIT 1
                `.pipe(Effect.mapError((error) => storageError("check existing link", error)));
                if (existingLink.length > 0) {
                  const linkedTask = yield* readTaskById(existingLink[0]!.task_id);
                  if (linkedTask.stage !== "archived") {
                    return { task: linkedTask, mutated: false } as const;
                  }
                  const now = yield* nowIso();
                  const targetStage = normalizeActiveStage(input.stage ?? "doing");
                  const sortOrder = yield* nextSortOrder(targetStage);
                  const completedAt = targetStage === "done" ? now : null;
                  yield* sql`
                    UPDATE fork_board_tasks
                    SET stage = ${targetStage},
                        sort_order = ${sortOrder},
                        completed_at = ${completedAt},
                        archived_at = ${null},
                        updated_at = ${now}
                    WHERE id = ${linkedTask.id}
                  `.pipe(Effect.mapError((error) => storageError("restore promoted task", error)));
                  yield* recordEvent(
                    linkedTask.id,
                    "task.restored",
                    { stage: targetStage, via: "promote" },
                    actorBotId,
                  );
                  const restored = yield* readTaskById(linkedTask.id);
                  return { task: restored, mutated: true } as const;
                }
                const created = yield* createTaskSql(
                  {
                    title: input.title,
                    ...(input.description === undefined ? {} : { description: input.description }),
                    stage: normalizeActiveStage(input.stage ?? "doing"),
                    ...(input.projectKey === undefined ? {} : { projectKey: input.projectKey }),
                    ...(input.projectLabel === undefined
                      ? {}
                      : { projectLabel: input.projectLabel }),
                    preferredEnvironmentId: input.environmentId,
                    sourceEnvironmentId: input.environmentId,
                    sourceThreadId: input.threadId,
                  },
                  actorBotId,
                );
                const linked = yield* linkThreadSql(
                  {
                    taskId: created.id,
                    environmentId: input.environmentId,
                    threadId: input.threadId,
                    role: "primary",
                  },
                  actorBotId,
                );
                return { task: linked, mutated: true } as const;
              }),
            );
            if (outcome.mutated) {
              yield* publishSnapshot();
            }
            return outcome.task;
          }),
        );
      }),
      setManualNeedsYou: Effect.fn("ForkBoardService.setManualNeedsYou")(
        function* (input, actorBotId) {
          return yield* writeLock.withPermits(1)(
            Effect.gen(function* () {
              const task = yield* inTransaction(
                "set manual needs-you",
                Effect.gen(function* () {
                  const existing = yield* readTaskById(input.taskId);
                  if (existing.stage === "archived" && input.manualNeedsYou) {
                    return yield* new ForkBoardError({
                      reason: "invalid_input",
                      message: "Cannot flag an archived task as Needs You.",
                    });
                  }
                  const now = yield* nowIso();
                  const reason = input.manualNeedsYou ? (input.reason ?? null) : null;
                  yield* sql`
                    UPDATE fork_board_tasks
                    SET manual_needs_you = ${input.manualNeedsYou ? 1 : 0},
                        manual_needs_you_reason = ${reason},
                        updated_at = ${now}
                    WHERE id = ${input.taskId}
                  `.pipe(Effect.mapError((error) => storageError("set manual needs-you", error)));

                  yield* recordEvent(
                    input.taskId,
                    "task.manual_needs_you",
                    { manualNeedsYou: input.manualNeedsYou, reason },
                    actorBotId,
                  );
                  return yield* readTaskById(input.taskId);
                }),
              );
              yield* publishSnapshot();
              return task;
            }),
          );
        },
      ),
      getBot: Effect.fn("ForkBoardService.getBot")(function* (botId = FORK_PRIMARY_BOT_ID) {
        const rows = yield* sql<BotRow>`
          SELECT * FROM fork_bots WHERE id = ${botId} LIMIT 1
        `.pipe(Effect.mapError((error) => storageError("get bot", error)));
        if (rows.length > 0) return toBotRecord(rows[0]!);
        if (botId === FORK_PRIMARY_BOT_ID) return yield* ensurePrimaryBotSeeded();
        return yield* new ForkBoardError({
          reason: "not_found",
          message: `Bot ${botId} was not found.`,
        });
      }),
      updateBotRecord: Effect.fn("ForkBoardService.updateBotRecord")(function* (botId, patch) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const updated = yield* inTransaction(
              "update bot",
              Effect.gen(function* () {
                const rows = yield* sql<BotRow>`
                  SELECT * FROM fork_bots WHERE id = ${botId} LIMIT 1
                `.pipe(Effect.mapError((error) => storageError("read bot for update", error)));
                const current =
                  rows.length > 0
                    ? toBotRecord(rows[0]!)
                    : botId === FORK_PRIMARY_BOT_ID
                      ? yield* ensurePrimaryBotSeeded()
                      : yield* new ForkBoardError({
                          reason: "not_found",
                          message: `Bot ${botId} was not found.`,
                        });
                const now = yield* nowIso();
                const name = patch.name ?? current.name;
                const description = patch.description ?? current.description;
                const systemPrompt = patch.systemPrompt ?? current.systemPrompt;
                const modelSelection =
                  patch.modelSelection === undefined
                    ? current.modelSelection
                    : patch.modelSelection;
                const modelSelectionJson =
                  modelSelection === null
                    ? null
                    : yield* encodeModelSelectionJson(modelSelection).pipe(
                        Effect.mapError((error) => storageError("encode model selection", error)),
                      );
                const workspacePath = patch.workspacePath ?? managedBotWorkspacePath(botId);
                const projectId =
                  patch.projectId === undefined ? current.projectId : patch.projectId;
                const activeThreadId =
                  patch.activeThreadId === undefined
                    ? current.activeThreadId
                    : patch.activeThreadId;
                const enabled = patch.enabled ?? current.enabled;

                yield* sql`
                  UPDATE fork_bots
                  SET name = ${name},
                      description = ${description},
                      system_prompt = ${systemPrompt},
                      model_selection_json = ${modelSelectionJson},
                      workspace_path = ${workspacePath},
                      project_id = ${projectId},
                      active_thread_id = ${activeThreadId},
                      enabled = ${enabled ? 1 : 0},
                      updated_at = ${now}
                  WHERE id = ${botId}
                `.pipe(Effect.mapError((error) => storageError("update bot", error)));

                const updatedRows = yield* sql<BotRow>`
                  SELECT * FROM fork_bots WHERE id = ${botId} LIMIT 1
                `.pipe(Effect.mapError((error) => storageError("read updated bot", error)));
                return toBotRecord(updatedRows[0]!);
              }),
            );
            yield* publishSnapshot();
            return updated;
          }),
        );
      }),
    });
  }),
);
