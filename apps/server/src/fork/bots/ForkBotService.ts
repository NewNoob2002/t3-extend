import {
  CommandId,
  FORK_PRIMARY_BOT_ID,
  ForkBoardError,
  MessageId,
  ProjectId,
  ThreadId,
  type ForkBotGetStateInput,
  type ForkBotNewTopicInput,
  type ForkBotRecord,
  type ForkBotState,
  type ForkBotUpdateProfileInput,
  type ModelSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import { randomUuidV4 } from "@t3tools/provider-core/server/randomUuid";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../../config.ts";
import * as Orchestrator from "../../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunch from "../../orchestration-v2/ThreadLaunchService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ProviderRegistry from "../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as ForkBoardService from "./ForkBoardService.ts";

function slugifyBotId(botId: string): string {
  const cleaned = botId.replace(/^bot:/u, "").replace(/[^a-zA-Z0-9_-]+/gu, "-");
  return cleaned.length > 0 ? cleaned : "primary";
}

function pickFallbackModelSelection(
  providers: ReadonlyArray<ServerProvider>,
  preferred: ModelSelection | null,
): ModelSelection | null {
  if (preferred !== null) {
    const provider = providers.find((entry) => entry.instanceId === preferred.instanceId);
    if (provider && provider.enabled && provider.installed) {
      return preferred;
    }
  }
  const available = providers.find(
    (entry) =>
      entry.enabled &&
      entry.installed &&
      entry.status === "ready" &&
      entry.auth.status !== "unauthenticated" &&
      entry.models.length > 0,
  );
  if (available) {
    const model = available.models.find((entry) => entry.slug)?.slug ?? available.models[0]!.slug;
    return { instanceId: available.instanceId, model };
  }
  const anyWithModel = providers.find((entry) => entry.models.length > 0);
  if (anyWithModel) {
    return { instanceId: anyWithModel.instanceId, model: anyWithModel.models[0]!.slug };
  }
  return preferred;
}

export class ForkBotService extends Context.Service<
  ForkBotService,
  {
    readonly getState: (
      input?: ForkBotGetStateInput,
    ) => Effect.Effect<ForkBotState, ForkBoardError>;
    readonly updateProfile: (
      input: ForkBotUpdateProfileInput,
    ) => Effect.Effect<ForkBotState, ForkBoardError>;
    readonly newTopic: (
      input?: ForkBotNewTopicInput,
    ) => Effect.Effect<ForkBotState, ForkBoardError>;
  }
>()("t3/fork/bots/ForkBotService") {}

export const layer = Layer.effect(
  ForkBotService,
  Effect.gen(function* () {
    const board = yield* ForkBoardService.ForkBoardService;
    const config = yield* ServerConfig.ServerConfig;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const projects = yield* ProjectService.ProjectService;
    const launches = yield* ThreadLaunch.ThreadLaunchService;
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const providers = yield* ProviderRegistry.ProviderRegistry;
    const settingsService = yield* ServerSettings.ServerSettingsService;

    const syncWorkspaceInstructionFiles = Effect.fn("ForkBotService.syncWorkspaceInstructionFiles")(
      function* (workspacePath: string, systemPrompt: string) {
        yield* fs.makeDirectory(workspacePath, { recursive: true }).pipe(
          Effect.mapError(
            (error) =>
              new ForkBoardError({
                reason: "storage",
                message: `Could not create bot workspace ${workspacePath}: ${String(error)}`,
              }),
          ),
        );
        const content = `${systemPrompt.trim()}\n`;
        yield* fs.writeFileString(path.join(workspacePath, "AGENTS.md"), content).pipe(
          Effect.mapError(
            (error) =>
              new ForkBoardError({
                reason: "storage",
                message: `Could not write bot AGENTS.md: ${String(error)}`,
              }),
          ),
        );
        yield* fs
          .writeFileString(path.join(workspacePath, "CLAUDE.md"), content)
          .pipe(Effect.orElseSucceed(() => undefined));
      },
    );

    const ensureBotWorkspaceProject = Effect.fn("ForkBotService.ensureBotWorkspaceProject")(
      function* (bot: ForkBotRecord) {
        const workspacePath =
          bot.workspacePath.trim().length > 0
            ? bot.workspacePath
            : path.join(config.baseDir, "bots", slugifyBotId(bot.id));
        yield* syncWorkspaceInstructionFiles(workspacePath, bot.systemPrompt);

        if (bot.projectId !== null) {
          const existing = yield* projects
            .getById(bot.projectId)
            .pipe(Effect.orElseSucceed(() => Option.none()));
          if (Option.isSome(existing)) {
            if (bot.workspacePath !== workspacePath) {
              return yield* board.updateBotRecord(bot.id, { workspacePath });
            }
            return bot;
          }
        }

        const byRoot = yield* projects
          .getByWorkspaceRoot(workspacePath)
          .pipe(Effect.orElseSucceed(() => Option.none()));
        if (Option.isSome(byRoot)) {
          return yield* board.updateBotRecord(bot.id, {
            workspacePath,
            projectId: byRoot.value.id,
          });
        }

        const created = yield* projects
          .bootstrap({
            commandId: CommandId.make(`cmd:fork-bot-project:${yield* randomUuidV4}`),
            projectId: ProjectId.make(`project:fork-bot:${slugifyBotId(bot.id)}`),
            title: bot.name,
            workspaceRoot: workspacePath,
            ...(bot.modelSelection === null ? {} : { defaultModelSelection: bot.modelSelection }),
          })
          .pipe(
            Effect.mapError(
              (error) =>
                new ForkBoardError({
                  reason: "launch_failed",
                  message: `Could not register bot workspace project: ${error.message}`,
                }),
            ),
          );

        return yield* board.updateBotRecord(bot.id, {
          workspacePath,
          projectId: created.project.id,
        });
      },
    );

    const listRecentBotThreads = Effect.fn("ForkBotService.listRecentBotThreads")(function* (
      bot: ForkBotRecord,
    ) {
      if (bot.projectId === null) return [] as ReadonlyArray<ThreadId>;
      const shellSnapshot = yield* orchestrator
        .getShellSnapshot()
        .pipe(Effect.orElseSucceed(() => null));
      if (shellSnapshot === null) return [] as ReadonlyArray<ThreadId>;
      return shellSnapshot.threads
        .filter((thread) => thread.projectId === bot.projectId && thread.deletedAt === null)
        .toSorted(
          (left, right) =>
            DateTime.toEpochMillis(right.updatedAt) - DateTime.toEpochMillis(left.updatedAt),
        )
        .slice(0, 20)
        .map((thread) => thread.id);
    });

    const resolveActiveThreadId = Effect.fn("ForkBotService.resolveActiveThreadId")(function* (
      bot: ForkBotRecord,
      recentThreadIds: ReadonlyArray<ThreadId>,
    ) {
      if (bot.activeThreadId !== null) {
        const shell = yield* orchestrator
          .getThreadShell(bot.activeThreadId)
          .pipe(Effect.orElseSucceed(() => null));
        if (shell !== null && shell.deletedAt === null) return bot;
      }
      const fallback = recentThreadIds[0] ?? null;
      if (fallback !== bot.activeThreadId) {
        return yield* board.updateBotRecord(bot.id, { activeThreadId: fallback });
      }
      return bot;
    });

    const buildState = Effect.fn("ForkBotService.buildState")(function* (
      bot: ForkBotRecord,
      options?: { readonly launchedThreadId?: ThreadId | undefined },
    ) {
      const listed = yield* listRecentBotThreads(bot);
      const launchedThreadId = options?.launchedThreadId;
      if (launchedThreadId !== undefined) {
        const recentThreadIds = listed.includes(launchedThreadId)
          ? listed
          : [launchedThreadId, ...listed].slice(0, 20);
        return {
          bot,
          recentThreadIds,
        } satisfies ForkBotState;
      }
      const syncedBot = yield* resolveActiveThreadId(bot, listed);
      return {
        bot: syncedBot,
        recentThreadIds: listed,
      } satisfies ForkBotState;
    });

    return ForkBotService.of({
      getState: Effect.fn("ForkBotService.getState")(function* (input) {
        const botId = input?.botId ?? FORK_PRIMARY_BOT_ID;
        const bot = yield* board.getBot(botId);
        const ready = yield* ensureBotWorkspaceProject(bot);
        return yield* buildState(ready);
      }),
      updateProfile: Effect.fn("ForkBotService.updateProfile")(function* (input) {
        const botId = input.botId ?? FORK_PRIMARY_BOT_ID;
        const updated = yield* board.updateBotRecord(botId, {
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.description === undefined ? {} : { description: input.description }),
          ...(input.systemPrompt === undefined ? {} : { systemPrompt: input.systemPrompt }),
          ...(input.modelSelection === undefined ? {} : { modelSelection: input.modelSelection }),
        });
        const ready = yield* ensureBotWorkspaceProject(updated);
        return yield* buildState(ready);
      }),
      newTopic: Effect.fn("ForkBotService.newTopic")(function* (input) {
        const botId = input?.botId ?? FORK_PRIMARY_BOT_ID;
        const bot = yield* board.getBot(botId);
        const ready = yield* ensureBotWorkspaceProject(bot);
        if (ready.projectId === null) {
          return yield* new ForkBoardError({
            reason: "launch_failed",
            message: "Bot workspace project could not be prepared.",
          });
        }

        const [availableProviders, settings] = yield* Effect.all([
          providers.getProviders,
          settingsService.getSettings.pipe(Effect.orElseSucceed(() => null)),
        ]);
        const selection =
          input?.modelSelection ??
          pickFallbackModelSelection(
            availableProviders,
            ready.modelSelection ?? settings?.defaultModelSelection ?? null,
          );
        if (selection === null) {
          return yield* new ForkBoardError({
            reason: "launch_failed",
            message:
              "No model is available for the Master Bot. Configure a provider in Settings first.",
          });
        }

        const threadId = ThreadId.make(`thread:bot:${yield* randomUuidV4}`);
        const topicTitle = input?.title?.trim() || `${ready.name} · 新话题`;
        const initialText = input?.initialMessage?.trim();

        const launched = yield* launches
          .launch({
            commandId: CommandId.make(`cmd:fork-bot-topic:${yield* randomUuidV4}`),
            threadId,
            projectId: ready.projectId,
            title: topicTitle,
            generateTitle: initialText !== undefined && initialText.length > 0 && !input?.title,
            ...(input?.title ? { titleRenamed: true } : {}),
            modelSelection: selection,
            runtimeMode: "full-access",
            interactionMode: "default",
            workspaceStrategy: { type: "root" },
            ...(initialText && initialText.length > 0
              ? {
                  initialMessage: {
                    messageId: MessageId.make(`msg:fork-bot:${yield* randomUuidV4}`),
                    text: initialText,
                    attachments: [],
                  },
                }
              : {}),
            createdBy: "user",
            creationSource: "server",
          })
          .pipe(
            Effect.mapError(
              (error) =>
                new ForkBoardError({
                  reason: "launch_failed",
                  message: `Could not start Master Bot topic: ${error.message}`,
                }),
            ),
          );

        const updatedBot = yield* board.updateBotRecord(ready.id, {
          activeThreadId: launched.threadId,
        });
        return yield* buildState(updatedBot, { launchedThreadId: launched.threadId });
      }),
    });
  }),
);
