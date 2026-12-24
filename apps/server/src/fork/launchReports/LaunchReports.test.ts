import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EnvironmentId,
  EventId,
  MessageId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as ProviderReplayHarness from "../../../testkit/ProviderReplayHarness.ts";
import { ServerEnvironment } from "../../environment/ServerEnvironment.ts";
import { CodexProviderCapabilities } from "../../orchestration-v2/Adapters/CodexAdapterSupport.ts";
import * as EventSink from "../../orchestration-v2/EventSink.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ProviderAdapterRegistry from "../../orchestration-v2/ProviderAdapterRegistry.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as PeerForwarding from "../../peer/PeerForwarding.ts";
import * as SqlitePersistence from "../../persistence/Sqlite.ts";
import * as LaunchReports from "./LaunchReports.ts";

const instanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId, model: "gpt-5.1-codex" };
const adapter = {
  instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilities),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("No provider process needed"),
} as ProviderAdapter.ProviderAdapter["Service"];

const layerDatabase = SqlitePersistence.layerMemory;
const layerTest = Layer.mergeAll(
  layerDatabase,
  Layer.succeed(ServerEnvironment, {
    getEnvironmentId: Effect.succeed(EnvironmentId.make("environment:here")),
  } as ServerEnvironment["Service"]),
  // Every thread here is on this machine, so nothing is forwarded.
  Layer.succeed(
    PeerForwarding.PeerForwarding,
    {} as unknown as PeerForwarding.PeerForwarding["Service"],
  ),
  ProviderReplayHarness.layerWithRegistry(
    { name: "launch-reports" },
    ProviderAdapterRegistry.layerFromAdapters([adapter]),
    { databaseLayer: layerDatabase, runEffectWorker: false },
  ),
);

it.effect("reports questions, the end of a run across a restart, and a follow-up, once each", () =>
  Effect.gen(function* () {
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const threads = yield* ThreadManagement.ThreadManagementService;
    const eventSink = yield* EventSink.EventSinkV2;
    const sql = yield* SqlClient.SqlClient;
    const callerId = ThreadId.make("thread:launcher");
    const threadId = ThreadId.make("thread:launched");
    const projectId = ProjectId.make("project:launched");

    // The launcher works in another project, as the Bot does.
    for (const [id, project] of [
      [callerId, ProjectId.make("project:bot")],
      [threadId, projectId],
    ] as const) {
      yield* orchestrator.dispatch({
        type: "thread.create",
        commandId: CommandId.make(`create:${id}`),
        threadId: id,
        projectId: project,
        title: id,
        modelSelection,
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdBy: "user",
        creationSource: "web",
      });
    }
    const send = Effect.fnUntraced(function* (name: string) {
      yield* orchestrator.dispatch({
        type: "message.dispatch",
        commandId: CommandId.make(`send:${name}`),
        threadId,
        messageId: MessageId.make(`message:${name}`),
        text: name,
        attachments: [],
        dispatchMode: { type: "start_immediately" },
        createdBy: "agent",
        creationSource: "mcp",
      });
      const { runs } = yield* threads.getThreadRecords(threadId, ["runs"]);
      return runs.find((run) => run.userMessageId === MessageId.make(`message:${name}`))!;
    });
    const complete = Effect.fnUntraced(function* (run: OrchestrationV2Run) {
      const now = yield* DateTime.now;
      yield* eventSink.write({
        events: [
          {
            id: EventId.make(`completed:${run.id}`),
            type: "run.updated",
            threadId,
            runId: run.id,
            occurredAt: now,
            payload: { ...run, status: "completed", completedAt: now },
          },
        ],
      });
    });
    const question = Effect.fnUntraced(function* (
      run: OrchestrationV2Run,
      status: "pending" | "resolved",
    ) {
      const now = yield* DateTime.now;
      yield* eventSink.write({
        events: [
          {
            id: EventId.make(`question:${status}`),
            type: "runtime-request.updated",
            threadId,
            runId: run.id,
            occurredAt: now,
            payload: {
              id: RuntimeRequestId.make("request:question"),
              nodeId: run.rootNodeId!,
              providerTurnId: null,
              nativeRequestRef: null,
              kind: "user_input",
              status,
              responseCapability: {
                type: "live",
                providerSessionId: ProviderSessionId.make("session:question"),
              },
              createdAt: now,
              resolvedAt: status === "resolved" ? now : null,
            },
          } satisfies OrchestrationV2DomainEvent,
        ],
      });
    });
    const awaitWake = (text: string) =>
      orchestrator.streamStoredEventsFrom({ threadId: callerId, afterSequence: 0 }).pipe(
        Stream.filter(
          ({ event }) => event.type === "message.updated" && event.payload.text.includes(text),
        ),
        Stream.runHead,
      );
    const startReports = Effect.gen(function* () {
      const scope = yield* Scope.make();
      const reports = Context.get(
        yield* Layer.buildWithScope(LaunchReports.layer, scope),
        LaunchReports.LaunchReports,
      );
      yield* reports.start().pipe(Scope.provide(scope));
      return { reports, stop: Scope.close(scope, Exit.void) };
    });

    const before = yield* startReports;
    const first = yield* send("first");
    yield* before.reports.follow({
      callerId,
      environmentId: undefined,
      threadId,
      projectId,
      runId: first.id,
      link: undefined,
    });
    yield* question(first, "pending");
    yield* awaitWake("requestId request:question");

    yield* before.stop;
    yield* question(first, "resolved");
    yield* complete(first);
    const after = yield* startReports;
    yield* awaitWake("ended: completed");

    const second = yield* send("second");
    yield* after.reports.followUp({
      callerId: ThreadId.make("thread:not-following"),
      environmentId: undefined,
      threadId,
      runId: second.id,
    });
    yield* after.reports.followUp({
      callerId,
      environmentId: undefined,
      threadId,
      runId: second.id,
    });
    yield* complete(second);
    yield* orchestrator.streamStoredEventsFrom({ threadId: callerId, afterSequence: 0 }).pipe(
      Stream.filter(
        ({ event }) =>
          event.type === "message.updated" && event.payload.text.includes("ended: completed"),
      ),
      Stream.take(2),
      Stream.runDrain,
    );

    const { messages } = yield* threads.getThreadRecords(callerId, ["messages"]);
    assert.deepEqual(messages.map((message) => message.notification?.summary).toSorted(), [
      "Launched thread completed",
      "Launched thread completed",
      "Launched thread has a question",
    ]);
    const rows = yield* sql<{ readonly caller_id: string }>`
      SELECT caller_id FROM fork_launch_reports
    `;
    assert.deepEqual(
      rows.map((row) => row.caller_id),
      [callerId, callerId],
    );
    yield* after.stop;
  }).pipe(Effect.provide(layerTest)),
);
