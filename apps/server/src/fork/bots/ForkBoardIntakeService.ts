// fork: quick-capture background enrichment and manual thread extract/split helpers.
import {
  FORK_BOT_PROJECT_ID_PREFIX,
  ForkBoardError,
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
  parseExtractedCandidatesJson,
  parseQuickCaptureJson,
  type ForkBoardExistingTaskContext,
} from "./forkBoardIntakeLogic.ts";

const MANUAL_EXTRACT_MAX_CHARS = 10_000;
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

export class ForkBoardIntakeService extends Context.Service<
  ForkBoardIntakeService,
  {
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
    extractFromThread,
    drain: enrichmentWorker.drain,
  });
});

export const layer = Layer.effect(ForkBoardIntakeService, make);
