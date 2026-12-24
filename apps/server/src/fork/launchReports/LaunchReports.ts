// fork: launch reports. A launched thread tells its launcher when it ends or asks a question.
import {
  canonicalJsonDigest,
  CommandId,
  EnvironmentId,
  MessageId,
  type OrchestrationV2RunStatus,
  ProjectId,
  RunId,
  type RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import type * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import { runOutcome } from "../../orchestration-v2/RestartBackgroundNote.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerForwarding from "../../peer/PeerForwarding.ts";
import { forkParked, withoutParentSpan } from "../../serverActivation.ts";

const LOCAL_WAIT_MS = 24 * 60 * 60 * 1_000;
const REMOTE_WAIT_MS = 45_000;
const GIVE_UP_AFTER_MS = 7 * 24 * 60 * 60 * 1_000;

const retryWaits = Schedule.exponential(Duration.seconds(2)).pipe(
  Schedule.modifyDelay(({ duration }) =>
    Effect.succeed(Duration.min(duration, Duration.minutes(5))),
  ),
);

export interface FollowedRun {
  readonly callerId: ThreadId;
  /** Undefined for a thread on this machine. */
  readonly environmentId: EnvironmentId | undefined;
  readonly threadId: ThreadId;
  readonly runId: RunId;
}

interface ReportRow {
  readonly caller_id: string;
  readonly environment_id: string;
  readonly thread_id: string;
  readonly run_id: string;
  readonly project_id: string;
  readonly link: string | null;
  readonly created_at_ms: number;
}

interface WaitResult {
  /** Questions now open there, only when they changed since the last look. */
  readonly questions: ReadonlyArray<RuntimeRequestId> | undefined;
  /** How the run ended, or undefined while it goes on. */
  readonly ended: OrchestrationV2RunStatus | "idle" | undefined;
}

export class LaunchReports extends Context.Service<
  LaunchReports,
  {
    /** Reports a launched thread's first run to the thread that launched it. */
    readonly follow: (
      input: FollowedRun & { readonly projectId: ProjectId; readonly link: string | undefined },
    ) => Effect.Effect<void>;
    /** Reports a later run too, when the thread that starts it already follows that thread. */
    readonly followUp: (input: FollowedRun) => Effect.Effect<void>;
    /** Picks up the reports a restart cut short. */
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
  }
>()("t3/fork/launchReports/LaunchReports") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const forwarding = yield* PeerForwarding.PeerForwarding;
  const hereId = yield* ServerEnvironment.pipe(
    Effect.flatMap((environment) => environment.getEnvironmentId),
  );
  // Followers live as long as this service, so shutting down stops them and keeps their rows.
  const followers = yield* Effect.scope;

  // An empty environment_id is this machine: SQLite treats NULL keys as distinct.
  yield* sql`CREATE TABLE IF NOT EXISTS fork_launch_reports (
    caller_id TEXT NOT NULL,
    environment_id TEXT NOT NULL DEFAULT '',
    thread_id TEXT NOT NULL,
    run_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    link TEXT,
    created_at_ms INTEGER NOT NULL,
    reported INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (caller_id, environment_id, thread_id, run_id)
  )`;

  const environmentOf = (row: ReportRow) =>
    row.environment_id === "" ? undefined : EnvironmentId.make(row.environment_id);

  const launcher = (row: ReportRow) =>
    threads
      .getThreadShell(ThreadId.make(row.caller_id))
      .pipe(
        Effect.map((shell) =>
          shell === null || shell.deletedAt !== null || shell.archivedAt !== null
            ? undefined
            : shell,
        ),
      );

  const waitOnce = Effect.fnUntraced(function* (
    row: ReportRow,
    providerInstanceId: McpInvocationContext.McpThreadCaller["providerInstanceId"],
    known: ReadonlyArray<RuntimeRequestId>,
  ) {
    const environmentId = environmentOf(row);
    const cursor = canonicalJsonDigest([...known].toSorted());
    const target = {
      threadId: ThreadId.make(row.thread_id),
      runId: RunId.make(row.run_id),
      untilDelegatedWorkSettled: true,
    } as const;
    if (environmentId === undefined) {
      const waited = yield* threads.waitForThread({
        ...target,
        projectId: ProjectId.make(row.project_id),
        timeoutMs: LOCAL_WAIT_MS,
        questionCursor: cursor,
      });
      const run = waited.resultRun ?? waited.run;
      return {
        questions: waited.pendingQuestionRequestIds,
        ended:
          waited.timedOut || waited.pendingQuestionRequestIds !== undefined || run === null
            ? undefined
            : runOutcome(run),
      } satisfies WaitResult;
    }
    const waited = yield* forwarding.waitForThread(
      {
        environmentId: hereId,
        requestNamespace: `launch-report:${row.caller_id}`,
        thread: {
          threadId: ThreadId.make(row.caller_id),
          providerSessionId: `launch-report:${row.thread_id}`,
          providerInstanceId,
        },
        client: undefined,
        capabilities: new Set(["orchestration"]),
        issuedAt: 0,
      },
      environmentId,
      { ...target, timeoutMs: REMOTE_WAIT_MS },
      cursor,
    );
    return {
      questions: waited.pendingQuestionRequestIds,
      ended:
        waited.timedOut || waited.pendingQuestionRequestIds !== undefined
          ? undefined
          : (waited.resultRun?.status ?? waited.status),
    } satisfies WaitResult;
  });

  /** One message to the launcher. A stable `key` makes a repeat after a restart a replay. */
  const wake = (
    row: ReportRow,
    key: string,
    report: {
      readonly text: string;
      readonly summary: string;
      readonly outcome: "completed" | "failed" | "cancelled" | "unknown" | "updated";
    },
  ) =>
    threads
      .dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`server:${key}`),
        threadId: ThreadId.make(row.caller_id),
        messageId: MessageId.make(`message:${key}`),
        text: report.text,
        notification: {
          source: { kind: "system", launchedThreadId: ThreadId.make(row.thread_id) },
          outcome: report.outcome,
          summary: report.summary,
        },
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
        createdBy: "agent",
        creationSource: "server",
      })
      .pipe(Effect.retry({ times: 3, schedule: Schedule.spaced("1 second") }));

  const followRow = Effect.fn("LaunchReports.followRow")(function* (row: ReportRow) {
    const where = row.environment_id === "" ? "" : ` environmentId ${row.environment_id}`;
    const name = row.link ?? row.thread_id;
    const place = row.environment_id === "" ? "here" : row.environment_id;
    let known: ReadonlyArray<RuntimeRequestId> = [];
    for (;;) {
      const caller = yield* launcher(row);
      if (caller === undefined) return;
      const waited = yield* waitOnce(row, caller.modelSelection.instanceId, known);
      // The launcher may have been archived during a long wait.
      if ((yield* launcher(row)) === undefined) return;
      if (waited.questions !== undefined) {
        for (const requestId of waited.questions) {
          if (known.includes(requestId)) continue;
          yield* wake(row, `launch-question:${place}:${row.thread_id}:${requestId}`, {
            text: `The thread you launched, ${name}, is waiting on a question. Read it with t3_pending_request action read, threadId ${row.thread_id},${where === "" ? "" : `${where},`} and requestId ${requestId}. Answer it with action respond when the answer follows from the user's instructions; otherwise ask the user, then answer it. If it is no longer pending, it was answered or dismissed.`,
            summary: "Launched thread has a question",
            outcome: "updated",
          });
        }
        known = waited.questions;
        continue;
      }
      if (waited.ended === undefined) continue;
      const status = waited.ended;
      yield* wake(row, `launch-notice:${place}:${row.thread_id}:${row.run_id}`, {
        text: `The thread you launched, ${name}, ended: ${status}. Read it with t3_thread_read threadId ${row.thread_id}${where}.`,
        summary: `Launched thread ${status}`,
        outcome:
          status === "completed" || status === "failed"
            ? status
            : status === "cancelled" || status === "interrupted"
              ? "cancelled"
              : "unknown",
      });
      return;
    }
  });

  const markReported = (row: ReportRow) => sql`
    UPDATE fork_launch_reports SET reported = 1
    WHERE caller_id = ${row.caller_id} AND environment_id = ${row.environment_id}
      AND thread_id = ${row.thread_id} AND run_id = ${row.run_id}
  `;

  const isGone = (error: { readonly _tag: string; readonly code?: string }) =>
    error._tag === "ThreadManagementThreadNotFoundError" ||
    error._tag === "ThreadManagementRunNotFoundError" ||
    error.code === "thread_not_found";

  // `start` can pick up a row that was just recorded. Both followers then send the same ids,
  // so the launcher still hears once.
  const followInBackground = Effect.fnUntraced(function* (row: ReportRow) {
    const age = (yield* Clock.currentTimeMillis) - row.created_at_ms;
    yield* followRow(row).pipe(
      Effect.catchIf(isGone, () => Effect.void),
      Effect.retry(retryWaits),
      Effect.timeoutOption(Math.max(0, GIVE_UP_AFTER_MS - age)),
      Effect.ignoreCause({ log: true }),
      Effect.andThen(markReported(row)),
      Effect.ignoreCause({ log: true }),
      withoutParentSpan,
      Effect.forkIn(followers),
    );
  });

  const record = Effect.fn("LaunchReports.record")(function* (
    input: FollowedRun & { readonly projectId: string; readonly link: string | null },
  ) {
    const row: ReportRow = {
      caller_id: input.callerId,
      environment_id: input.environmentId ?? "",
      thread_id: input.threadId,
      run_id: input.runId,
      project_id: input.projectId,
      link: input.link,
      created_at_ms: yield* Clock.currentTimeMillis,
    };
    const added = yield* sql`
      INSERT INTO fork_launch_reports ${sql.insert({ ...row })}
      ON CONFLICT DO NOTHING RETURNING run_id
    `;
    if (added.length > 0) yield* followInBackground(row);
  });

  return LaunchReports.of({
    // The thread already launched, so a report that cannot be recorded must not fail the call.
    follow: Effect.fn("LaunchReports.follow")(
      (input) => record({ ...input, link: input.link ?? null }),
      Effect.ignoreCause({ log: true }),
    ),
    followUp: Effect.fn("LaunchReports.followUp")(
      function* (input) {
        const [followed] = yield* sql<Pick<ReportRow, "project_id" | "link">>`
          SELECT project_id, link FROM fork_launch_reports
          WHERE caller_id = ${input.callerId} AND environment_id = ${input.environmentId ?? ""}
            AND thread_id = ${input.threadId}
          LIMIT 1
        `;
        if (followed === undefined) return;
        yield* record({ ...input, projectId: followed.project_id, link: followed.link });
      },
      Effect.ignoreCause({ log: true }),
    ),
    start: Effect.fn("LaunchReports.start")(function* () {
      yield* forkParked(
        sql<ReportRow>`SELECT * FROM fork_launch_reports WHERE reported = 0`.pipe(
          Effect.flatMap(Effect.forEach(followInBackground, { discard: true })),
          Effect.ignoreCause({ log: true }),
        ),
      );
    }),
  });
});

export const layer = Layer.effect(LaunchReports, make);
