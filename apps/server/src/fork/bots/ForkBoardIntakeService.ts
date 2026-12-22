// fork: quick-capture background enrichment, manual thread extract/split, and two-gate zero-waste auto-extract worker.
import {
  FORK_BOT_PROJECT_ID_PREFIX,
  ForkBoardError,
  isListedThreadLineage,
  type EnvironmentId,
  type ForkBoardExtractFromThreadInput,
  type ForkBoardExtractFromThreadResult,
  type ForkBoardKnownProjectOption,
  type ForkBoardQuickCaptureInput,
  type ForkBoardTask,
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
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../../environment/ServerEnvironment.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import { forkParked } from "../../serverActivation.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import * as ForkBoardService from "./ForkBoardService.ts";
import {
  buildQuickCapturePrompt,
  buildThreadExtractPrompt,
  deriveImmediateCaptureTitle,
  hasFollowUpTodoSignal,
  isSuggestionDuplicateOfTask,
  normalizeSuggestionTitleKey,
  parseExtractedCandidatesJson,
  parseQuickCaptureJson,
  type ForkBoardExistingItemContext,
} from "./forkBoardIntakeLogic.ts";

const AUTO_SCAN_MAX_CHARS = 2_600;
const MANUAL_EXTRACT_MAX_CHARS = 10_000;
const AUTO_SCAN_MAX_ITEMS = 3;
const MANUAL_TODOS_MAX_ITEMS = 6;
const MANUAL_SPLIT_MAX_ITEMS = 6;

interface QuickCaptureEnrichJob {
  readonly taskId: string;
  readonly rawText: string;
  readonly explicitProjectKey: string | null;
  readonly knownProjects: ReadonlyArray<ForkBoardKnownProjectOption>;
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

function selectLatestTurnMessages(
  messages: ReadonlyArray<OrchestrationV2ConversationMessage>,
  runId: string,
): ReadonlyArray<OrchestrationV2ConversationMessage> {
  const completed = messages.filter(
    (message) => !message.streaming && message.text.trim().length > 0,
  );
  const runIndexes: Array<number> = [];
  for (let index = 0; index < completed.length; index += 1) {
    if (completed[index]!.runId === runId) {
      runIndexes.push(index);
    }
  }
  if (runIndexes.length === 0) {
    return completed.slice(-2);
  }
  const firstRunIdx = runIndexes[0]!;
  const startIdx =
    firstRunIdx > 0 && completed[firstRunIdx - 1]!.role === "user" ? firstRunIdx - 1 : firstRunIdx;
  const lastRunIdx = runIndexes[runIndexes.length - 1]!;
  return completed.slice(startIdx, lastRunIdx + 1);
}

export class ForkBoardIntakeService extends Context.Service<
  ForkBoardIntakeService,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly quickCapture: (
      input: ForkBoardQuickCaptureInput,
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

  const enrichQuickCapture = Effect.fn("ForkBoardIntakeService.enrichQuickCapture")(function* (
    job: QuickCaptureEnrichJob,
  ) {
    const localProjectsSnapshot = yield* projects.snapshot.pipe(
      Effect.orElseSucceed(() => ({ projects: [] })),
    );
    const mergedProjects = new Map<string, ForkBoardKnownProjectOption>();
    for (const option of job.knownProjects) {
      mergedProjects.set(option.projectKey, option);
    }
    for (const project of localProjectsSnapshot.projects) {
      if (project.deletedAt !== null) continue;
      if (project.id.startsWith(FORK_BOT_PROJECT_ID_PREFIX)) continue;
      if (!mergedProjects.has(project.id)) {
        mergedProjects.set(project.id, { projectKey: project.id, label: project.title });
      }
    }
    const projectList = [...mergedProjects.values()];
    const prompt = buildQuickCapturePrompt(job.rawText, projectList);
    const rawResponse = yield* runHelperPrompt(prompt, "t3-board-capture-");
    const parsed = parseQuickCaptureJson(rawResponse, projectList, `qc-${job.taskId.slice(-6)}`);
    if (parsed === null) return;

    yield* board.updateTask({
      taskId: job.taskId,
      title: parsed.title,
      description: parsed.description,
      priority: parsed.priority,
      ...(job.explicitProjectKey === null && parsed.projectKey !== null
        ? { projectKey: parsed.projectKey, projectLabel: parsed.projectLabel }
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
          : Effect.logWarning("board quick-capture enrichment skipped", {
              taskId: job.taskId,
              cause: Cause.pretty(cause),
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

  const loadThreadDedupeContext = Effect.fn("ForkBoardIntakeService.loadThreadDedupeContext")(
    function* (input: {
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly projectId: ProjectId;
      readonly project: Option.Option<Project>;
      readonly includeThreadSuggestions: boolean;
    }) {
      const projectLabel = Option.isSome(input.project) ? input.project.value.title : null;
      const projectAliasKeys = collectProjectAliasKeys(input.projectId, input.project);
      const aliasSet = new Set(projectAliasKeys);
      const normalizedProjectLabel = projectLabel?.trim().toLowerCase() ?? null;

      const [snapshot, threadSuggestions] = yield* Effect.all([
        board.snapshot,
        input.includeThreadSuggestions
          ? board.listThreadSuggestions(input.environmentId, input.threadId)
          : Effect.succeed([]),
      ]);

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

      const existingItems: Array<ForkBoardExistingItemContext> = [];
      const seenKeys = new Set<string>();
      const pushTask = (task: ForkBoardTask, sameThread: boolean) => {
        const key = normalizeSuggestionTitleKey(task.title);
        if (key) seenKeys.add(key);
        existingItems.push({
          kind: "task",
          code: task.code,
          title: task.title,
          status: task.stage,
          sameThread,
        });
      };

      for (const task of sameThreadTasks) pushTask(task, true);
      for (const task of sameProjectTasks) pushTask(task, false);
      for (const suggestion of threadSuggestions) {
        const key = normalizeSuggestionTitleKey(suggestion.title);
        if (key && seenKeys.has(key)) continue;
        if (key) seenKeys.add(key);
        existingItems.push({
          kind: "suggestion",
          title: suggestion.title,
          status: suggestion.status,
          sameThread: true,
        });
      }

      return {
        projectLabel,
        projectAliasKeys,
        existingItems,
        activeTasks: snapshot.tasks.filter((task) => task.stage !== "archived"),
      };
    },
  );

  const evaluateThreadAutoExtract = Effect.fn("ForkBoardIntakeService.evaluateThreadAutoExtract")(
    function* (threadId: ThreadId) {
      const intakeSettings = yield* board.getIntakeSettings;
      if (!intakeSettings.autoExtractEnabled) return;

      const shell = yield* threads.getThreadShell(threadId);
      if (shell === null) return;
      if (shell.deletedAt !== null || shell.archivedAt !== null) return;
      if (!isListedThreadLineage(shell.lineage)) return;
      if (shell.projectId.startsWith(FORK_BOT_PROJECT_ID_PREFIX)) return;
      if (shell.status !== "completed" || shell.activeRunId !== null) return;
      const runId = shell.latestRunId;
      if (!runId) return;

      const alreadyScanned = yield* board.hasScannedRun(threadId, runId);
      if (alreadyScanned) return;
      yield* board.markRunScanned(threadId, runId);

      const records = yield* threads
        .getThreadRecords(threadId, ["messages"], {
          messageRoles: ["user", "assistant"],
        })
        .pipe(Effect.option);
      if (Option.isNone(records)) return;

      const turnMessages = selectLatestTurnMessages(records.value.messages, runId);
      const transcript = formatBoundedTranscript(turnMessages, AUTO_SCAN_MAX_CHARS);
      // Gate 1 (0 tokens): skip ordinary runs that contain no deferral or follow-up signal.
      if (!hasFollowUpTodoSignal(transcript)) return;

      const projectOption = yield* projects.getById(shell.projectId).pipe(Effect.option);
      const project = Option.flatten(projectOption);
      const environmentId = yield* serverEnvironment.getEnvironmentId;
      const dedupeContext = yield* loadThreadDedupeContext({
        environmentId,
        threadId,
        projectId: shell.projectId,
        project,
        includeThreadSuggestions: true,
      });

      // Gate 2: invoke lightweight helper model on the short turn excerpt only.
      const prompt = buildThreadExtractPrompt({
        mode: "todos",
        threadTitle: shell.title,
        projectLabel: dedupeContext.projectLabel,
        transcript,
        maxItems: AUTO_SCAN_MAX_ITEMS,
        existingItems: dedupeContext.existingItems,
      });
      const rawResponse = yield* runHelperPrompt(prompt, "t3-board-auto-extract-");
      const candidates = parseExtractedCandidatesJson(
        rawResponse,
        AUTO_SCAN_MAX_ITEMS,
        `sg-${runId.slice(-6)}`,
      );
      for (const candidate of candidates) {
        yield* board.createSuggestion({
          title: candidate.title,
          description: candidate.description,
          projectKey: shell.projectId,
          projectLabel: dedupeContext.projectLabel,
          projectAliasKeys: dedupeContext.projectAliasKeys,
          priority: candidate.priority,
          rawInput: candidate.rawInput,
          confirmedScope: candidate.confirmedScope,
          constraints: candidate.constraints,
          acceptance: candidate.acceptance,
          sourceEnvironmentId: environmentId,
          sourceThreadId: threadId,
          sourceThreadTitle: shell.title,
          sourceRunId: runId,
        });
      }
    },
  );

  const autoExtractWorker = yield* makeDrainableWorker((threadId: ThreadId) =>
    evaluateThreadAutoExtract(threadId).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.void
          : Effect.logWarning("board auto-extract evaluation skipped", {
              threadId,
              cause: Cause.pretty(cause),
            }),
      ),
    ),
  );

  const quickCapture: ForkBoardIntakeService["Service"]["quickCapture"] = Effect.fn(
    "ForkBoardIntakeService.quickCapture",
  )(function* (input) {
    const rawText = input.rawText.trim();
    if (!rawText) {
      return yield* new ForkBoardError({
        reason: "invalid_input",
        message: "Quick capture text cannot be empty.",
      });
    }
    const created = yield* board.createTask({
      title: deriveImmediateCaptureTitle(rawText),
      description: "",
      stage: "todo",
      ...(input.projectKey !== undefined ? { projectKey: input.projectKey } : {}),
      ...(input.projectLabel !== undefined ? { projectLabel: input.projectLabel } : {}),
      ...(input.preferredEnvironmentId !== undefined
        ? { preferredEnvironmentId: input.preferredEnvironmentId }
        : {}),
      rawInput: rawText,
    });
    yield* enrichmentWorker.enqueue({
      taskId: created.id,
      rawText,
      explicitProjectKey: input.projectKey ?? null,
      knownProjects: input.knownProjects ?? [],
    });
    return created;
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
        ? yield* loadThreadDedupeContext({
            environmentId,
            threadId: input.threadId,
            projectId: shell.projectId,
            project,
            includeThreadSuggestions: false,
          })
        : null;
    const prompt = buildThreadExtractPrompt({
      mode: input.mode,
      threadTitle: shell.title,
      projectLabel,
      transcript,
      maxItems,
      existingItems: dedupeContext?.existingItems,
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
                isSuggestionDuplicateOfTask(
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

  const start: ForkBoardIntakeService["Service"]["start"] = Effect.fn(
    "ForkBoardIntakeService.start",
  )(function* () {
    yield* forkParked(
      Stream.runForEach(threads.streamDomainEvents, (event) =>
        event.type === "run.updated" ? autoExtractWorker.enqueue(event.threadId) : Effect.void,
      ),
    );
  });

  return ForkBoardIntakeService.of({
    start,
    quickCapture,
    extractFromThread,
    drain: enrichmentWorker.drain.pipe(Effect.andThen(autoExtractWorker.drain)),
  });
});

export const layer = Layer.effect(ForkBoardIntakeService, make);
