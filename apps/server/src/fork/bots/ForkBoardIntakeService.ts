// fork: quick-capture background enrichment and manual thread extract/split helpers.
import {
  FORK_BOT_PROJECT_ID_PREFIX,
  ForkBoardError,
  inferForkBoardTaskKind,
  type ForkBoardExtractFromThreadInput,
  type ForkBoardExtractFromThreadResult,
  type ForkBoardKnownProjectOption,
  type ForkBoardQuickCaptureInput,
  type ForkBoardRetryEnrichmentInput,
  type ForkBoardTask,
  type ForkBoardTaskKind,
  type OrchestrationV2ConversationMessage,
  type Project,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { makeDrainableWorker } from "@t3tools/shared/DrainableWorker";
import { resolveSpeechPostProcessingModelSelection } from "@t3tools/shared/serverSettings";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import * as ForkBoardService from "./ForkBoardService.ts";
import {
  buildQuickCapturePrompt,
  buildThreadExtractPrompt,
  deriveImmediateCaptureTitle,
  isCandidateDuplicateOfTask,
  matchKnownProjectFromText,
  parseExtractedCandidatesJson,
  parseQuickCaptureJson,
  type ForkBoardExistingTaskContext,
} from "./forkBoardIntakeLogic.ts";

const MANUAL_EXTRACT_MAX_CHARS = 10_000;
const MANUAL_TODOS_MAX_ITEMS = 6;
const MANUAL_SPLIT_MAX_ITEMS = 6;
const MAX_ENRICHMENT_ERROR_CHARS = 300;

interface QuickCaptureEnrichJob {
  readonly taskId: string;
  readonly rawText: string;
  readonly initialTitle: string;
  readonly explicitProjectKey: string | null;
  readonly explicitTaskKind: ForkBoardTaskKind | null;
  readonly attachmentNames: ReadonlyArray<string>;
  readonly knownProjects: ReadonlyArray<ForkBoardKnownProjectOption>;
}

const isForkBoardError = Schema.is(ForkBoardError);

function formatEnrichmentError(error: unknown): string {
  const raw = isForkBoardError(error)
    ? error.message
    : error instanceof Error
      ? error.message
      : String(error);
  const stripped = raw
    .replace(/^Board helper model failed:\s*/iu, "")
    .replace(/^Text generation failed in [a-zA-Z0-9_]+:\s*/iu, "");
  const singleLine = stripped.replace(/\s+/gu, " ").trim();
  if (!singleLine) return "Background organization failed.";
  if (singleLine.length <= MAX_ENRICHMENT_ERROR_CHARS) return singleLine;
  return `${singleLine.slice(0, MAX_ENRICHMENT_ERROR_CHARS - 1)}…`;
}

function formatBoundedTranscript(
  messages: ReadonlyArray<Pick<OrchestrationV2ConversationMessage, "role" | "text" | "streaming">>,
  maxChars: number,
): string {
  const chunks: Array<string> = [];
  let total = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!;
    if (message.streaming) continue;
    const text = message.text.trim();
    if (!text) continue;
    const label = message.role === "user" ? "User" : "Assistant";
    const entry = `[${label}]\n${text}`;
    if (total + entry.length > maxChars && chunks.length > 0) {
      const remaining = Math.max(0, maxChars - total);
      if (remaining > 120) {
        chunks.push(entry.slice(0, remaining));
      }
      break;
    }
    chunks.push(entry.length > maxChars ? entry.slice(-maxChars) : entry);
    total += entry.length;
    if (total >= maxChars) break;
  }
  return chunks.reverse().join("\n\n");
}

export class ForkBoardIntakeService extends Context.Service<
  ForkBoardIntakeService,
  {
    readonly quickCapture: (
      input: ForkBoardQuickCaptureInput,
    ) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly retryEnrichment: (
      input: ForkBoardRetryEnrichmentInput,
    ) => Effect.Effect<ForkBoardTask, ForkBoardError>;
    readonly extractFromThread: (
      input: ForkBoardExtractFromThreadInput,
    ) => Effect.Effect<ForkBoardExtractFromThreadResult, ForkBoardError>;
    readonly drain: Effect.Effect<void>;
  }
>()("t3/fork/bots/ForkBoardIntakeService") {}

const make = Effect.gen(function* () {
  const board = yield* ForkBoardService.ForkBoardService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const serverEnvironment = yield* ServerEnvironment.ServerEnvironment;
  const fileSystem = yield* FileSystem.FileSystem;

  const runHelperPrompt = Effect.fn("ForkBoardIntakeService.runHelperPrompt")(function* (
    prompt: string,
    prefix: string,
  ) {
    const [intakeSettings, settings, providers] = yield* Effect.all([
      board.getIntakeSettings,
      serverSettings.getSettings.pipe(
        Effect.mapError(
          (cause) =>
            new ForkBoardError({
              reason: "storage",
              message: `Could not load server settings: ${String(cause)}`,
            }),
        ),
      ),
      providerRegistry.getProviders,
    ]);
    const modelSelection =
      intakeSettings.helperModelSelection ??
      resolveSpeechPostProcessingModelSelection(settings, providers);

    return yield* Effect.scoped(
      Effect.gen(function* () {
        const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix });
        const generated = yield* textGeneration.generateTranscriptionPostProcessing({
          cwd,
          prompt,
          modelSelection,
        });
        return generated.transcription;
      }),
    ).pipe(
      Effect.mapError(
        (cause) =>
          new ForkBoardError({
            reason: "launch_failed",
            message: `Board helper model failed: ${cause instanceof Error ? cause.message : String(cause)}`,
          }),
      ),
    );
  });

  const loadMergedProjects = Effect.fn("ForkBoardIntakeService.loadMergedProjects")(function* (
    knownProjects: ReadonlyArray<ForkBoardKnownProjectOption>,
  ) {
    const [localProjectsSnapshot, environmentId] = yield* Effect.all([
      projects.snapshot.pipe(Effect.orElseSucceed(() => ({ projects: [] }))),
      serverEnvironment.getEnvironmentId.pipe(Effect.orElseSucceed(() => null)),
    ]);
    const mergedProjects = new Map<string, ForkBoardKnownProjectOption>();
    const seenKeys = new Set<string>();
    for (const option of knownProjects) {
      const projectKey = option.projectKey.trim();
      const label = option.label.trim();
      if (!projectKey || !label || seenKeys.has(projectKey)) continue;
      mergedProjects.set(projectKey, { projectKey, label });
      seenKeys.add(projectKey);
    }
    for (const project of localProjectsSnapshot.projects) {
      if (project.deletedAt !== null) continue;
      if (project.id.startsWith(FORK_BOT_PROJECT_ID_PREFIX)) continue;
      const candidateKeys = [
        project.id,
        project.repositoryIdentity?.canonicalKey,
        project.repositoryIdentity?.origin?.canonicalKey,
        ...(environmentId !== null
          ? [`${environmentId}:${project.id}`, `${environmentId}:${project.workspaceRoot}`]
          : []),
      ].filter((value): value is string => typeof value === "string" && value.trim().length > 0);
      if (candidateKeys.some((key) => seenKeys.has(key))) {
        continue;
      }
      const preferredKey =
        project.repositoryIdentity?.origin?.canonicalKey ??
        project.repositoryIdentity?.canonicalKey ??
        project.id;
      mergedProjects.set(preferredKey, { projectKey: preferredKey, label: project.title });
      for (const key of candidateKeys) {
        seenKeys.add(key);
      }
    }
    return [...mergedProjects.values()];
  });

  const readStillEligibleTask = Effect.fn("ForkBoardIntakeService.readStillEligibleTask")(
    function* (job: QuickCaptureEnrichJob) {
      const current = yield* board.getTask(job.taskId).pipe(Effect.option);
      if (Option.isNone(current)) {
        yield* board.setEnrichmentStatus(job.taskId, null).pipe(Effect.ignore);
        return null;
      }
      const task = current.value;
      if (task.stage === "archived" || task.title !== job.initialTitle) {
        yield* board.setEnrichmentStatus(job.taskId, null).pipe(Effect.ignore);
        return null;
      }
      return task;
    },
  );

  const handleEnrichmentFailure = Effect.fn("ForkBoardIntakeService.handleEnrichmentFailure")(
    function* (
      job: QuickCaptureEnrichJob,
      projectList: ReadonlyArray<ForkBoardKnownProjectOption>,
      errorSummary: string,
    ) {
      const currentTask = yield* readStillEligibleTask(job);
      if (currentTask === null) return;
      if (job.explicitProjectKey === null && currentTask.projectKey === null) {
        const matchedProject = matchKnownProjectFromText(job.rawText, projectList);
        if (matchedProject !== null) {
          yield* board
            .updateTask(
              {
                taskId: job.taskId,
                projectKey: matchedProject.projectKey,
                projectLabel: matchedProject.label,
              },
              undefined,
              { preserveEnrichmentStatus: true },
            )
            .pipe(Effect.ignore);
        }
      }
      yield* board
        .setEnrichmentStatus(job.taskId, { state: "failed", error: errorSummary })
        .pipe(Effect.ignore);
      yield* Effect.logWarning("board quick-capture enrichment failed", {
        taskId: job.taskId,
        error: errorSummary,
      });
    },
  );

  const enrichQuickCapture = Effect.fn("ForkBoardIntakeService.enrichQuickCapture")(function* (
    job: QuickCaptureEnrichJob,
  ) {
    const beforeRun = yield* readStillEligibleTask(job);
    if (beforeRun === null) return;

    const projectList = yield* loadMergedProjects(job.knownProjects);
    const prompt = buildQuickCapturePrompt(job.rawText, projectList, job.attachmentNames);
    const helperOutcome = yield* Effect.result(runHelperPrompt(prompt, "t3-board-capture-"));
    if (Result.isFailure(helperOutcome)) {
      yield* handleEnrichmentFailure(
        job,
        projectList,
        formatEnrichmentError(helperOutcome.failure),
      );
      return;
    }

    const parsed = parseQuickCaptureJson(
      helperOutcome.success,
      projectList,
      `qc-${job.taskId.slice(-6)}`,
    );
    if (parsed === null) {
      yield* handleEnrichmentFailure(
        job,
        projectList,
        "Helper model returned an invalid JSON response.",
      );
      return;
    }

    const currentTask = yield* readStillEligibleTask(job);
    if (currentTask === null) return;

    const fallbackProject =
      job.explicitProjectKey === null && parsed.projectKey === null
        ? matchKnownProjectFromText(job.rawText, projectList)
        : null;
    const resolvedProjectKey = parsed.projectKey ?? fallbackProject?.projectKey ?? null;
    const resolvedProjectLabel = parsed.projectLabel ?? fallbackProject?.label ?? null;

    yield* board.updateTask({
      taskId: job.taskId,
      title: parsed.title,
      description: parsed.description,
      priority: parsed.priority,
      ...(job.explicitTaskKind === null && parsed.taskKind !== null
        ? { taskKind: parsed.taskKind }
        : {}),
      ...(job.explicitProjectKey === null && resolvedProjectKey !== null
        ? { projectKey: resolvedProjectKey, projectLabel: resolvedProjectLabel }
        : {}),
      ...(parsed.confirmedScope ? { confirmedScope: parsed.confirmedScope } : {}),
      ...(parsed.constraints ? { constraints: parsed.constraints } : {}),
      ...(parsed.acceptance.length > 0 ? { acceptance: [...parsed.acceptance] } : {}),
    });
  });

  const enrichmentWorker = yield* makeDrainableWorker((job: QuickCaptureEnrichJob) =>
    enrichQuickCapture(job).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : Effect.gen(function* () {
              const summary = formatEnrichmentError(Cause.squash(cause));
              const current = yield* readStillEligibleTask(job).pipe(
                Effect.orElseSucceed(() => null),
              );
              if (current !== null) {
                yield* board
                  .setEnrichmentStatus(job.taskId, { state: "failed", error: summary })
                  .pipe(Effect.ignore);
              }
              yield* Effect.logWarning("board quick-capture enrichment failed unexpectedly", {
                taskId: job.taskId,
                cause: Cause.pretty(cause),
              });
            }),
      ),
    ),
  );

  const collectProjectAliasKeys = (
    projectId: ProjectId,
    project: Option.Option<Project>,
  ): ReadonlyArray<string> => {
    const keys = new Set<string>([projectId]);
    if (Option.isSome(project)) {
      const identity = project.value.repositoryIdentity;
      if (identity?.canonicalKey) {
        keys.add(identity.canonicalKey);
      }
      if (identity?.origin?.canonicalKey) {
        keys.add(identity.origin.canonicalKey);
      }
    }
    return [...keys];
  };

  const loadExistingTaskContext = Effect.fn("ForkBoardIntakeService.loadExistingTaskContext")(
    function* (input: {
      readonly threadId: ThreadId;
      readonly projectId: ProjectId;
      readonly project: Option.Option<Project>;
    }) {
      const projectLabel = Option.isSome(input.project) ? input.project.value.title : null;
      const projectAliasKeys = collectProjectAliasKeys(input.projectId, input.project);
      const aliasSet = new Set(projectAliasKeys);
      const normalizedProjectLabel = projectLabel?.trim().toLowerCase() ?? null;
      const snapshot = yield* board.snapshot;

      const sameThreadTasks: Array<ForkBoardTask> = [];
      const sameProjectTasks: Array<ForkBoardTask> = [];
      for (const task of snapshot.tasks) {
        if (task.stage === "archived") continue;
        const sameThread =
          task.sourceThreadId === input.threadId ||
          task.links.some((link) => link.threadId === input.threadId);
        if (sameThread) {
          sameThreadTasks.push(task);
          continue;
        }
        const sameProjectByKey = task.projectKey !== null && aliasSet.has(task.projectKey);
        const sameProjectByLabel =
          normalizedProjectLabel !== null &&
          task.projectLabel !== null &&
          task.projectLabel.trim().toLowerCase() === normalizedProjectLabel;
        if (sameProjectByKey || sameProjectByLabel) {
          sameProjectTasks.push(task);
        }
      }

      const existingTasks: Array<ForkBoardExistingTaskContext> = [
        ...sameThreadTasks.map((task) => ({
          code: task.code,
          title: task.title,
          status: task.stage,
          sameThread: true,
        })),
        ...sameProjectTasks.map((task) => ({
          code: task.code,
          title: task.title,
          status: task.stage,
          sameThread: false,
        })),
      ];

      return {
        projectLabel,
        projectAliasKeys,
        existingTasks,
        activeTasks: snapshot.tasks.filter((task) => task.stage !== "archived"),
      };
    },
  );

  const quickCapture: ForkBoardIntakeService["Service"]["quickCapture"] = Effect.fn(
    "ForkBoardIntakeService.quickCapture",
  )(function* (input) {
    const rawText = input.rawText.trim();
    const attachments = input.attachments ?? [];
    if (!rawText && attachments.length === 0) {
      return yield* new ForkBoardError({
        reason: "invalid_input",
        message: "Quick capture requires text or at least one attachment.",
      });
    }
    const knownProjects = input.knownProjects ?? [];
    const inferredProject =
      (input.projectKey === undefined || input.projectKey === null) && rawText.length > 0
        ? matchKnownProjectFromText(rawText, knownProjects)
        : null;
    const projectKey =
      input.projectKey !== undefined ? input.projectKey : inferredProject?.projectKey;
    const projectLabel =
      input.projectLabel !== undefined
        ? input.projectLabel
        : input.projectKey === undefined || input.projectKey === null
          ? inferredProject?.label
          : undefined;
    const initialTaskKind =
      input.taskKind !== undefined
        ? input.taskKind
        : inferForkBoardTaskKind(rawText || attachments.map((item) => item.name).join(" "));
    const attachmentNames = attachments.map((item) => item.name);
    const created = yield* board.createTask({
      title: deriveImmediateCaptureTitle(rawText, attachmentNames),
      description: "",
      stage: "todo",
      taskKind: initialTaskKind,
      ...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
      ...(projectKey !== undefined ? { projectKey } : {}),
      ...(projectLabel !== undefined ? { projectLabel } : {}),
      ...(input.preferredEnvironmentId !== undefined
        ? { preferredEnvironmentId: input.preferredEnvironmentId }
        : {}),
      rawInput: rawText,
    });
    if (rawText.length > 0) {
      yield* board.setEnrichmentStatus(created.id, { state: "pending" }).pipe(Effect.ignore);
      yield* enrichmentWorker.enqueue({
        taskId: created.id,
        rawText,
        initialTitle: created.title,
        explicitProjectKey: input.projectKey ?? null,
        explicitTaskKind: input.taskKind ?? null,
        attachmentNames,
        knownProjects,
      });
    }
    return created;
  });

  const retryEnrichment: ForkBoardIntakeService["Service"]["retryEnrichment"] = Effect.fn(
    "ForkBoardIntakeService.retryEnrichment",
  )(function* (input) {
    const task = yield* board.getTask(input.taskId);
    if (task.stage === "archived") {
      return yield* new ForkBoardError({
        reason: "invalid_input",
        message: "Cannot retry enrichment for an archived task.",
      });
    }
    const rawText = task.rawInput.trim() || task.title.trim();
    if (!rawText) {
      return yield* new ForkBoardError({
        reason: "invalid_input",
        message: "Task has no text to organize.",
      });
    }
    yield* board.setEnrichmentStatus(task.id, { state: "pending" });
    yield* enrichmentWorker.enqueue({
      taskId: task.id,
      rawText,
      initialTitle: task.title,
      explicitProjectKey: task.projectKey,
      explicitTaskKind: null,
      attachmentNames: (task.attachments ?? []).map((item) => item.name),
      knownProjects: input.knownProjects ?? [],
    });
    return task;
  });

  const extractFromThread: ForkBoardIntakeService["Service"]["extractFromThread"] = Effect.fn(
    "ForkBoardIntakeService.extractFromThread",
  )(function* (input) {
    const shell = yield* threads.getThreadShell(input.threadId).pipe(
      Effect.mapError(
        (cause) =>
          new ForkBoardError({
            reason: "storage",
            message: `Could not load thread metadata: ${String(cause)}`,
          }),
      ),
    );
    if (shell === null || shell.deletedAt !== null) {
      return yield* new ForkBoardError({
        reason: "not_found",
        message: `Thread ${input.threadId} was not found.`,
      });
    }
    const records = yield* threads
      .getThreadRecords(input.threadId, ["messages"], {
        messageRoles: ["user", "assistant"],
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new ForkBoardError({
              reason: "storage",
              message: `Could not read thread messages: ${String(cause)}`,
            }),
        ),
      );

    const transcript = formatBoundedTranscript(records.messages, MANUAL_EXTRACT_MAX_CHARS);
    const projectOption = yield* projects.getById(shell.projectId).pipe(Effect.option);
    const project = Option.flatten(projectOption);
    const projectLabel = Option.isSome(project) ? project.value.title : null;
    const environmentId = yield* serverEnvironment.getEnvironmentId;

    if (!transcript) {
      return {
        sourceEnvironmentId: environmentId,
        sourceThreadId: input.threadId,
        threadTitle: shell.title,
        projectKey: shell.projectId,
        projectLabel,
        items: [],
      } satisfies ForkBoardExtractFromThreadResult;
    }

    const maxItems = input.mode === "split" ? MANUAL_SPLIT_MAX_ITEMS : MANUAL_TODOS_MAX_ITEMS;
    const dedupeContext =
      input.mode === "todos"
        ? yield* loadExistingTaskContext({
            threadId: input.threadId,
            projectId: shell.projectId,
            project,
          })
        : null;
    const prompt = buildThreadExtractPrompt({
      mode: input.mode,
      threadTitle: shell.title,
      projectLabel,
      transcript,
      maxItems,
      existingTasks: dedupeContext?.existingTasks,
    });
    const rawResponse = yield* runHelperPrompt(prompt, `t3-board-${input.mode}-`);
    const parsedItems = parseExtractedCandidatesJson(
      rawResponse,
      maxItems,
      `ex-${input.threadId.slice(-6)}`,
    );
    const items =
      dedupeContext === null
        ? parsedItems
        : parsedItems.filter(
            (candidate) =>
              !dedupeContext.activeTasks.some((task) =>
                isCandidateDuplicateOfTask(
                  {
                    title: candidate.title,
                    description: candidate.description,
                    confirmedScope: candidate.confirmedScope,
                    rawInput: candidate.rawInput,
                    projectKey: shell.projectId,
                    projectLabel,
                    projectAliasKeys: dedupeContext.projectAliasKeys,
                    sourceEnvironmentId: environmentId,
                    sourceThreadId: input.threadId,
                  },
                  task,
                ),
              ),
          );

    return {
      sourceEnvironmentId: environmentId,
      sourceThreadId: input.threadId,
      threadTitle: shell.title,
      projectKey: shell.projectId,
      projectLabel,
      items: [...items],
    } satisfies ForkBoardExtractFromThreadResult;
  });

  return ForkBoardIntakeService.of({
    quickCapture,
    retryEnrichment,
    extractFromThread,
    drain: enrichmentWorker.drain,
  });
});

export const layer = Layer.effect(ForkBoardIntakeService, make);
