import {
  ChatAttachmentId,
  EnvironmentId,
  FORK_BOARD_MAX_ATTACHMENTS,
  FORK_BOARD_TASK_KINDS,
  FORK_PRIMARY_BOT_ID,
  ForkBoardAcceptanceItem,
  ForkBoardAttachment,
  ForkBoardError,
  ForkCrew,
  ForkCrewRoles,
  inferForkBoardTaskKind,
  isProviderSendTurnSupportedImageMimeType,
  ModelSelection,
  ProjectId,
  ThreadId,
  type ForkBoardCreateTaskInput,
  type ForkBoardEnrichmentStatus,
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
  type ForkBoardTask,
  type ForkBoardTaskKind,
  type ForkBoardTaskLink,
  type ForkBoardUnlinkThreadInput,
  type ForkBoardUpdateIntakeSettingsInput,
  type ForkBoardUpdateTaskInput,
  type ForkBotKind,
  type ForkBotRecord,
  type ForkCrewSaveInput,
} from "@t3tools/contracts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import { isSvgAttachment } from "@t3tools/shared/image";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as SqlClient from "effect/sql/SqlClient";

import { extractedTextPath } from "../../attachmentPaths.ts";
import {
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  planAttachmentClaim,
  removeAttachmentFiles,
  resolveAttachmentPath,
  resolveAttachmentPathById,
  toSafeThreadAttachmentSegment,
} from "../../attachmentStore.ts";
import * as ServerConfig from "../../config.ts";
import {
  DEFAULT_PRIMARY_BOT_DESCRIPTION,
  DEFAULT_PRIMARY_BOT_NAME,
  DEFAULT_PRIMARY_BOT_PROMPT,
  deriveProjectCodePrefix,
  ensureForkBoardTables,
  slugifyBotId,
} from "./schema.ts";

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
  readonly task_kind: string | null;
  readonly raw_input: string;
  readonly confirmed_scope: string;
  readonly constraints: string;
  readonly acceptance_json: string;
  readonly attachments_json: string;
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

interface IntakeSettingsRow {
  readonly id: string;
  readonly helper_model_selection_json: string | null;
  readonly updated_at: string;
}

interface CrewRow {
  readonly id: string;
  readonly name: string;
  readonly conventions: string;
  readonly roles_json: string;
  readonly created_at: string;
  readonly updated_at: string;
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
const AttachmentsListJson = Schema.fromJsonString(Schema.Array(ForkBoardAttachment));
const ModelSelectionJson = Schema.fromJsonString(ModelSelection);
const EventPayloadJson = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

const decodeAcceptanceListJson = Schema.decodeUnknownOption(AcceptanceListJson);
const encodeAcceptanceListJson = Schema.encodeUnknownEffect(AcceptanceListJson);
const decodeAttachmentsListJson = Schema.decodeUnknownOption(AttachmentsListJson);
const encodeAttachmentsListJson = Schema.encodeUnknownEffect(AttachmentsListJson);
const decodeModelSelectionJson = Schema.decodeUnknownOption(ModelSelectionJson);
const encodeModelSelectionJson = Schema.encodeUnknownEffect(ModelSelectionJson);
const encodeEventPayloadJson = Schema.encodeUnknownEffect(EventPayloadJson);

const CrewRolesJson = Schema.fromJsonString(ForkCrewRoles);
const decodeCrewRolesJson = Schema.decodeUnknownOption(CrewRolesJson);
const encodeCrewRolesJson = Schema.encodeUnknownEffect(CrewRolesJson);
const decodeCrew = Schema.decodeUnknownOption(ForkCrew);

const VALID_TASK_KINDS = new Set<string>(FORK_BOARD_TASK_KINDS);

function parseAcceptance(raw: string): ReadonlyArray<ForkBoardAcceptanceItem> {
  const decoded = decodeAcceptanceListJson(raw);
  return decoded._tag === "Some" ? decoded.value : [];
}

function parseAttachments(raw: string | null | undefined): ReadonlyArray<ForkBoardAttachment> {
  if (!raw) return [];
  const decoded = decodeAttachmentsListJson(raw);
  return decoded._tag === "Some" ? decoded.value : [];
}

function normalizeTaskKind(value: string | null | undefined): ForkBoardTaskKind | null {
  if (typeof value === "string" && VALID_TASK_KINDS.has(value)) {
    return value as ForkBoardTaskKind;
  }
  return null;
}

function boardAttachmentOwnerKey(taskId: string): string {
  return `board-${taskId}`;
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
    taskKind: normalizeTaskKind(row.task_kind),
    rawInput: row.raw_input,
    confirmedScope: row.confirmed_scope,
    constraints: row.constraints,
    acceptance: parseAcceptance(row.acceptance_json),
    attachments: parseAttachments(row.attachments_json),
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
    readonly saveCrew: (input: ForkCrewSaveInput) => Effect.Effect<ForkCrew, ForkBoardError>;
    readonly deleteCrew: (crewId: string) => Effect.Effect<void, ForkBoardError>;
    readonly getIntakeSettings: Effect.Effect<ForkBoardIntakeSettings, ForkBoardError>;
    readonly updateIntakeSettings: (
      input: ForkBoardUpdateIntakeSettingsInput,
    ) => Effect.Effect<ForkBoardIntakeSettings, ForkBoardError>;
    readonly setEnrichmentStatus: (
      taskId: string,
      status: {
        readonly state: ForkBoardEnrichmentStatus["state"];
        readonly error?: string | null | undefined;
        readonly updatedAt?: string | undefined;
      } | null,
    ) => Effect.Effect<void, ForkBoardError>;
    readonly updateTask: (
      input: ForkBoardUpdateTaskInput,
      actorBotId?: string,
      options?: { readonly preserveEnrichmentStatus?: boolean | undefined },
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
    const fileSystem = yield* FileSystem.FileSystem;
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
    const enrichmentStatuses = new Map<string, ForkBoardEnrichmentStatus>();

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

    const readIntakeSettings = Effect.fn("ForkBoardService.readIntakeSettings")(function* () {
      const rows = yield* sql<IntakeSettingsRow>`
        SELECT id, helper_model_selection_json, updated_at
        FROM fork_board_intake_settings WHERE id = 'default' LIMIT 1
      `.pipe(Effect.mapError((error) => storageError("read intake settings", error)));
      if (rows.length === 0) {
        return {
          helperModelSelection: null,
        } satisfies ForkBoardIntakeSettings;
      }
      const row = rows[0]!;
      return {
        helperModelSelection: parseModelSelection(row.helper_model_selection_json),
      } satisfies ForkBoardIntakeSettings;
    });

    const readAllCrews = Effect.fn("ForkBoardService.readAllCrews")(function* () {
      const rows = yield* sql<CrewRow>`
        SELECT * FROM fork_crews ORDER BY created_at ASC, rowid ASC
      `.pipe(Effect.mapError((error) => storageError("read crews", error)));
      const crews: Array<ForkCrew> = [];
      for (const row of rows) {
        const crew = decodeCrew({
          id: row.id,
          name: row.name,
          conventions: row.conventions,
          roles: Option.getOrUndefined(decodeCrewRolesJson(row.roles_json)),
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        });
        if (Option.isSome(crew)) crews.push(crew.value);
        else yield* Effect.logWarning("Skipping an unreadable crew row", { crewId: row.id });
      }
      return crews;
    });

    const readSnapshot = Effect.fn("ForkBoardService.readSnapshot")(function* (
      targetRevision: number,
    ) {
      const [tasks, bots, intakeSettings, crews] = yield* Effect.all([
        readAllTasks(),
        readAllBots(),
        readIntakeSettings(),
        readAllCrews(),
      ]);
      return {
        revision: targetRevision,
        tasks,
        bots,
        intakeSettings,
        enrichmentStatuses: [...enrichmentStatuses.values()],
        crews,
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

    const releaseClaimedPaths = Effect.fn("ForkBoardService.releaseClaimedPaths")(function* (
      claimedPaths: ReadonlyArray<string>,
    ) {
      if (claimedPaths.length === 0) return;
      yield* Effect.forEach(
        claimedPaths,
        (filePath) => removeAttachmentFiles(fileSystem, filePath).pipe(Effect.ignore),
        { concurrency: 1, discard: true },
      ).pipe(Effect.uninterruptible);
    });

    const cleanupOwnedAttachments = Effect.fn("ForkBoardService.cleanupOwnedAttachments")(
      function* (taskId: string, attachments: ReadonlyArray<ForkBoardAttachment>) {
        if (attachments.length === 0) return;
        const ownerSegment = toSafeThreadAttachmentSegment(boardAttachmentOwnerKey(taskId));
        if (!ownerSegment) return;
        yield* Effect.forEach(
          attachments,
          (attachment) => {
            if (parseThreadSegmentFromAttachmentId(attachment.id) !== ownerSegment) {
              return Effect.void;
            }
            const storedPath = resolveAttachmentPathById({
              attachmentsDir: config.attachmentsDir,
              attachmentId: attachment.id,
            });
            return storedPath === null
              ? Effect.void
              : removeAttachmentFiles(fileSystem, storedPath).pipe(Effect.ignore);
          },
          { concurrency: 1, discard: true },
        );
      },
    );

    const claimTaskAttachments = Effect.fn("ForkBoardService.claimTaskAttachments")(function* (
      taskId: string,
      requested: ReadonlyArray<ForkBoardAttachment>,
      existingAttachments: ReadonlyArray<ForkBoardAttachment>,
    ) {
      if (requested.length > FORK_BOARD_MAX_ATTACHMENTS) {
        return yield* new ForkBoardError({
          reason: "invalid_input",
          message: `Board tasks support at most ${FORK_BOARD_MAX_ATTACHMENTS} attachments.`,
        });
      }
      if (new Set(requested.map((item) => item.id)).size !== requested.length) {
        return yield* new ForkBoardError({
          reason: "invalid_input",
          message: "Duplicate attachment ids are not allowed.",
        });
      }
      const existingById = new Map(existingAttachments.map((item) => [item.id, item]));
      const ownerKey = boardAttachmentOwnerKey(taskId);
      const claimedPaths: Array<string> = [];

      const attachments = yield* Effect.forEach(
        requested,
        (attachment) =>
          Effect.gen(function* () {
            const existing = existingById.get(attachment.id);
            if (existing !== undefined) {
              return existing;
            }
            if (
              parseThreadSegmentFromAttachmentId(attachment.id) !==
              PENDING_ATTACHMENT_THREAD_SEGMENT
            ) {
              return yield* new ForkBoardError({
                reason: "invalid_input",
                message: `Attachment '${attachment.name}' must be a pending upload.`,
              });
            }
            if (
              attachment.type === "image" &&
              !isProviderSendTurnSupportedImageMimeType(attachment.mimeType)
            ) {
              return yield* new ForkBoardError({
                reason: "invalid_input",
                message: `Attachment '${attachment.name}' uses an unsupported image type.`,
              });
            }
            const claim = planAttachmentClaim({
              attachmentsDir: config.attachmentsDir,
              threadId: ownerKey,
              attachmentId: attachment.id,
            });
            if (!claim.ok) {
              return yield* new ForkBoardError({
                reason: "invalid_input",
                message: `Attachment '${attachment.name}' cannot be saved: ${claim.reason}.`,
              });
            }
            const info = yield* fileSystem.stat(claim.currentPath).pipe(
              Effect.tapError((cause) =>
                Effect.logWarning("board attachment missing on disk", {
                  attachmentId: attachment.id,
                  cause,
                }),
              ),
              Effect.mapError(
                () =>
                  new ForkBoardError({
                    reason: "invalid_input",
                    message: `Attachment '${attachment.name}' was not found on disk.`,
                  }),
              ),
            );
            if (Number(info.size) !== attachment.sizeBytes) {
              return yield* new ForkBoardError({
                reason: "invalid_input",
                message: `Attachment '${attachment.name}' size does not match uploaded bytes.`,
              });
            }
            const normalized: ForkBoardAttachment =
              attachment.type === "image"
                ? {
                    type: "image",
                    id: ChatAttachmentId.make(claim.finalId),
                    name: attachment.name,
                    mimeType: attachment.mimeType.toLowerCase(),
                    sizeBytes: attachment.sizeBytes,
                  }
                : {
                    type: "file",
                    id: ChatAttachmentId.make(claim.finalId),
                    name:
                      isSvgAttachment(attachment) && !/\.svg$/i.test(attachment.name)
                        ? `${attachment.name}.svg`
                        : attachment.name,
                    mimeType: attachment.mimeType.toLowerCase(),
                    sizeBytes: attachment.sizeBytes,
                  };
            const expectedPath = resolveAttachmentPath({
              attachmentsDir: config.attachmentsDir,
              attachment: normalized,
            });
            if (expectedPath !== claim.finalPath) {
              return yield* new ForkBoardError({
                reason: "invalid_input",
                message: `Attachment '${attachment.name}' type does not match the uploaded file.`,
              });
            }
            yield* fileSystem.copyFile(claim.currentPath, claim.finalPath).pipe(
              Effect.mapError((cause) => storageError("claim attachment", cause)),
              Effect.andThen(Effect.sync(() => claimedPaths.push(claim.finalPath))),
              Effect.uninterruptible,
            );
            const sidecar = extractedTextPath(claim.currentPath);
            if (yield* fileSystem.exists(sidecar).pipe(Effect.orElseSucceed(() => false))) {
              const finalSidecar = extractedTextPath(claim.finalPath);
              yield* fileSystem.copyFile(sidecar, finalSidecar).pipe(
                Effect.andThen(Effect.sync(() => claimedPaths.push(finalSidecar))),
                Effect.onError(() =>
                  fileSystem.remove(finalSidecar, { force: true }).pipe(Effect.ignore),
                ),
                Effect.uninterruptible,
                Effect.ignore,
              );
            }
            return normalized;
          }),
        { concurrency: 1 },
      ).pipe(Effect.onError(() => releaseClaimedPaths(claimedPaths)));

      return { attachments, claimedPaths } as const;
    });

    const createTaskSql = Effect.fn("ForkBoardService.createTaskSql")(function* (
      input: ForkBoardCreateTaskInput,
      actorBotId?: string,
      claimedPathsSink?: Array<string>,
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
      const claimed =
        input.attachments && input.attachments.length > 0
          ? yield* claimTaskAttachments(id, input.attachments, [])
          : { attachments: [] as ReadonlyArray<ForkBoardAttachment>, claimedPaths: [] as string[] };
      if (claimedPathsSink && claimed.claimedPaths.length > 0) {
        claimedPathsSink.push(...claimed.claimedPaths);
      }
      const attachmentsJson = yield* encodeAttachmentsListJson(claimed.attachments).pipe(
        Effect.mapError((error) => storageError("encode attachments", error)),
      );
      const taskKind =
        input.taskKind !== undefined
          ? input.taskKind
          : inferForkBoardTaskKind(
              [input.title, input.description ?? "", input.rawInput ?? ""].join("\n"),
            );

      const manualNeedsYou = stage === "done" ? false : input.manualNeedsYou === true;
      const manualNeedsYouReason = manualNeedsYou ? (input.manualNeedsYouReason ?? null) : null;
      const completedAt = stage === "done" ? now : null;

      yield* sql`
        INSERT INTO fork_board_tasks (
          id, code, title, description, stage, project_key, project_label,
          primary_bot_id, preferred_environment_id, priority, task_kind,
          raw_input, confirmed_scope, constraints, acceptance_json, attachments_json,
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
          ${taskKind},
          ${input.rawInput ?? ""},
          ${input.confirmedScope ?? ""},
          ${input.constraints ?? ""},
          ${acceptanceJson},
          ${attachmentsJson},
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
      return yield* readTaskById(id);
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
            const claimedPaths: Array<string> = [];
            const task = yield* inTransaction(
              "create task",
              createTaskSql(input, actorBotId, claimedPaths),
            ).pipe(Effect.onError(() => releaseClaimedPaths(claimedPaths)));
            yield* publishSnapshot();
            return task;
          }),
        );
      }),
      batchCreateTasks: Effect.fn("ForkBoardService.batchCreateTasks")(
        function* (inputs, actorBotId) {
          return yield* writeLock.withPermits(1)(
            Effect.gen(function* () {
              const claimedPaths: Array<string> = [];
              const tasks = yield* inTransaction(
                "batch create tasks",
                Effect.forEach(inputs, (item) => createTaskSql(item, actorBotId, claimedPaths)),
              ).pipe(Effect.onError(() => releaseClaimedPaths(claimedPaths)));
              yield* publishSnapshot();
              return tasks;
            }),
          );
        },
      ),
      saveCrew: Effect.fn("ForkBoardService.saveCrew")(function* (input) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const saved = yield* inTransaction(
              "save crew",
              Effect.gen(function* () {
                const now = yield* nowIso();
                const id = input.id ?? `crew:${yield* randomUuidV4}`;
                let createdAt = now;
                if (input.id !== undefined) {
                  const rows = yield* sql<CrewRow>`
                    SELECT * FROM fork_crews WHERE id = ${id} LIMIT 1
                  `.pipe(Effect.mapError((error) => storageError("read crew", error)));
                  if (rows.length === 0) {
                    return yield* new ForkBoardError({
                      reason: "not_found",
                      message: `Crew ${id} was not found.`,
                    });
                  }
                  createdAt = rows[0]!.created_at;
                }
                const rolesJson = yield* encodeCrewRolesJson(input.roles).pipe(
                  Effect.mapError((error) => storageError("encode crew roles", error)),
                );
                yield* sql`
                  INSERT INTO fork_crews (id, name, conventions, roles_json, created_at, updated_at)
                  VALUES (
                    ${id}, ${input.name}, ${input.conventions}, ${rolesJson}, ${createdAt}, ${now}
                  )
                  ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    conventions = excluded.conventions,
                    roles_json = excluded.roles_json,
                    updated_at = excluded.updated_at
                `.pipe(Effect.mapError((error) => storageError("save crew", error)));
                return {
                  id,
                  name: input.name,
                  conventions: input.conventions,
                  roles: input.roles,
                  createdAt,
                  updatedAt: now,
                } satisfies ForkCrew;
              }),
            );
            yield* publishSnapshot();
            return saved;
          }),
        );
      }),
      deleteCrew: Effect.fn("ForkBoardService.deleteCrew")(function* (crewId) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            yield* inTransaction(
              "delete crew",
              Effect.gen(function* () {
                const rows = yield* sql`
                  DELETE FROM fork_crews WHERE id = ${crewId} RETURNING id
                `.pipe(Effect.mapError((error) => storageError("delete crew", error)));
                if (rows.length === 0) {
                  return yield* new ForkBoardError({
                    reason: "not_found",
                    message: `Crew ${crewId} was not found.`,
                  });
                }
              }),
            );
            yield* publishSnapshot();
          }),
        );
      }),
      getIntakeSettings: readIntakeSettings(),
      updateIntakeSettings: Effect.fn("ForkBoardService.updateIntakeSettings")(function* (input) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const updated = yield* inTransaction(
              "update intake settings",
              Effect.gen(function* () {
                const current = yield* readIntakeSettings();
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
                    'default', 0, ${modelJson}, ${now}
                  )
                  ON CONFLICT(id) DO UPDATE SET
                    auto_extract_enabled = 0,
                    helper_model_selection_json = excluded.helper_model_selection_json,
                    updated_at = excluded.updated_at
                `.pipe(Effect.mapError((error) => storageError("save intake settings", error)));
                return {
                  helperModelSelection,
                } satisfies ForkBoardIntakeSettings;
              }),
            );
            yield* publishSnapshot();
            return updated;
          }),
        );
      }),
      setEnrichmentStatus: Effect.fn("ForkBoardService.setEnrichmentStatus")(
        function* (taskId, status) {
          return yield* writeLock.withPermits(1)(
            Effect.gen(function* () {
              if (status === null) {
                if (!enrichmentStatuses.delete(taskId)) return;
              } else {
                const updatedAt = status.updatedAt ?? (yield* nowIso());
                enrichmentStatuses.set(taskId, {
                  taskId,
                  state: status.state,
                  error: status.error ?? null,
                  updatedAt,
                });
              }
              yield* publishSnapshot();
            }),
          );
        },
      ),
      updateTask: Effect.fn("ForkBoardService.updateTask")(function* (input, actorBotId, options) {
        return yield* writeLock.withPermits(1)(
          Effect.gen(function* () {
            const claimedPaths: Array<string> = [];
            const outcome = yield* inTransaction(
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
                const taskKind =
                  input.taskKind === undefined ? (existing.taskKind ?? null) : input.taskKind;
                const rawInput = input.rawInput ?? existing.rawInput;
                const confirmedScope = input.confirmedScope ?? existing.confirmedScope;
                const constraints = input.constraints ?? existing.constraints;
                const acceptance = input.acceptance ?? existing.acceptance;
                const acceptanceJson = yield* encodeAcceptanceListJson(acceptance).pipe(
                  Effect.mapError((error) => storageError("encode acceptance", error)),
                );
                const previousAttachments = existing.attachments ?? [];
                const nextAttachments =
                  input.attachments === undefined
                    ? previousAttachments
                    : yield* claimTaskAttachments(
                        existing.id,
                        input.attachments,
                        previousAttachments,
                      ).pipe(
                        Effect.map((claimed) => {
                          claimedPaths.push(...claimed.claimedPaths);
                          return claimed.attachments;
                        }),
                      );
                const attachmentsJson = yield* encodeAttachmentsListJson(nextAttachments).pipe(
                  Effect.mapError((error) => storageError("encode attachments", error)),
                );
                const keptIds = new Set(nextAttachments.map((item) => item.id));
                const removedAttachments = previousAttachments.filter(
                  (item) => !keptIds.has(item.id),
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
                      task_kind = ${taskKind},
                      raw_input = ${rawInput},
                      confirmed_scope = ${confirmedScope},
                      constraints = ${constraints},
                      acceptance_json = ${acceptanceJson},
                      attachments_json = ${attachmentsJson},
                      manual_needs_you = ${manualNeedsYou ? 1 : 0},
                      manual_needs_you_reason = ${manualNeedsYouReason},
                      updated_at = ${now}
                  WHERE id = ${input.taskId}
                `.pipe(Effect.mapError((error) => storageError("update task", error)));

                yield* recordEvent(input.taskId, "task.updated", { title }, actorBotId);
                return {
                  task: yield* readTaskById(input.taskId),
                  removedAttachments,
                } as const;
              }),
            ).pipe(Effect.onError(() => releaseClaimedPaths(claimedPaths)));
            yield* cleanupOwnedAttachments(outcome.task.id, outcome.removedAttachments);
            if (options?.preserveEnrichmentStatus !== true) {
              enrichmentStatuses.delete(input.taskId);
            }
            yield* publishSnapshot();
            return outcome.task;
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
            enrichmentStatuses.delete(taskId);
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
            const removed = yield* inTransaction(
              "delete task",
              Effect.gen(function* () {
                const existing = yield* readTaskById(taskId);
                yield* sql`DELETE FROM fork_board_task_threads WHERE task_id = ${taskId}`.pipe(
                  Effect.mapError((error) => storageError("delete task links", error)),
                );
                yield* sql`DELETE FROM fork_board_tasks WHERE id = ${taskId}`.pipe(
                  Effect.mapError((error) => storageError("delete task", error)),
                );
                yield* recordEvent(taskId, "task.deleted", {}, actorBotId);
                return existing;
              }),
            );
            yield* cleanupOwnedAttachments(removed.id, removed.attachments ?? []);
            enrichmentStatuses.delete(taskId);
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
