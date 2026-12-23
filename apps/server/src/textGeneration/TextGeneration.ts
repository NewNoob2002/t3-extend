import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result"; // fork: runtime fallback & stale snapshot refresh
import type {
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ServerSettings as ServerSettingsContract, // fork: runtime fallback & stale snapshot refresh
} from "@t3tools/contracts";
import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  resolveProjectProviderInstanceEnabled,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import { fallbackTextGenerationModelSelection } from "@t3tools/shared/serverSettings";
import * as ServerSettings from "../serverSettings.ts";
import type { ProviderTextGeneration } from "@t3tools/provider-core/server/textGeneration";
import { TextGenerationError } from "@t3tools/contracts";

import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as ThreadTitleLinks from "./ThreadTitleLinks.ts";

export type {
  BranchNameGenerationInput,
  BranchNameGenerationResult,
  CommitMessageGenerationInput,
  CommitMessageGenerationResult,
  PrContentGenerationInput,
  PrContentGenerationResult,
  ReviewGuideGenerationInput,
  ReviewGuideGenerationResult,
  ThreadTitleGenerationInput,
  ThreadTitleGenerationResult,
  TranscriptionPostProcessingInput,
  TranscriptionPostProcessingResult,
} from "@t3tools/provider-core/server/textGeneration";

export class TextGeneration extends Context.Service<TextGeneration, ProviderTextGeneration>()(
  "t3/textGeneration/TextGeneration",
) {}

type TextGenerationOp =
  | "generateCommitMessage"
  | "generatePrContent"
  | "generateBranchName"
  | "generateThreadTitle"
  | "generateReviewGuide"
  | "generateTranscriptionPostProcessing";

// fork: runtime fallback cap and stale-snapshot detection for missing or unspawnable provider CLIs.
const MAX_RUNTIME_FALLBACK_ATTEMPTS = 2;
const STALE_SNAPSHOT_REFRESH_COOLDOWN_MS = 60_000;
const STALE_PROVIDER_ERROR_PATTERN =
  /\bENOENT\b|Failed to spawn|Command not found|not available on PATH|codex mcp list failed|could not list its MCP servers|ProviderCommandNotFoundError|\bspawn\s+\S+.*\b(?:ENOENT|not found)\b/iu;

function isLikelyStaleProviderError(error: TextGenerationError): boolean {
  const seen = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current !== undefined && current !== null; depth += 1) {
    if (seen.has(current)) break;
    seen.add(current);
    if (typeof current === "string") {
      if (STALE_PROVIDER_ERROR_PATTERN.test(current)) return true;
      break;
    }
    if (typeof current !== "object") break;
    const record = current as {
      readonly _tag?: unknown;
      readonly code?: unknown;
      readonly detail?: unknown;
      readonly message?: unknown;
      readonly reason?: unknown;
      readonly cause?: unknown;
    };
    if (record.code === "ENOENT" || record._tag === "ProviderCommandNotFoundError") return true;
    if (
      record.reason === "NotFound" ||
      (typeof record.reason === "object" &&
        record.reason !== null &&
        (record.reason as { readonly _tag?: unknown })._tag === "NotFound")
    ) {
      return true;
    }
    for (const field of [record.detail, record.message]) {
      if (typeof field === "string" && STALE_PROVIDER_ERROR_PATTERN.test(field)) {
        return true;
      }
    }
    current = record.cause;
  }
  return false;
}

const resolveInstance = (
  registry: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"],
  operation: TextGenerationOp,
  instanceId: ProviderInstanceId,
): Effect.Effect<ProviderInstance["textGeneration"], TextGenerationError> =>
  registry.getInstance(instanceId).pipe(
    Effect.flatMap((instance) =>
      instance
        ? Effect.succeed(instance.textGeneration)
        : Effect.fail(
            new TextGenerationError({
              operation,
              detail: `No provider instance registered for id '${instanceId}'.`,
            }),
          ),
    ),
  );

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const sourceControl = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const installationGate = yield* ProviderInstallationGate.ProviderInstallationGate;
  const lastStaleRefreshAt = new Map<ProviderInstanceId, number>(); // fork: cooldown per instance
  const generate = Effect.fn("TextGeneration.generate")(function* <A>(
    operation: TextGenerationOp,
    selection: ModelSelection,
    projectId: ProjectId | null | undefined,
    invoke: (
      service: ProviderTextGeneration,
      modelSelection: ModelSelection,
    ) => Effect.Effect<A, TextGenerationError>,
  ) {
    const rejectedId = selection.instanceId;
    const instances = yield* registry.listInstances;
    const snapshots = yield* Effect.forEach(instances, (instance) => instance.snapshot.getSnapshot);
    const investigates = (instanceId: string) =>
      instances.some(
        (instance) => instance.instanceId === instanceId && instance.investigatesCheckout === true,
      );
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const selected = snapshots.find((provider) => provider.instanceId === selection.instanceId);
    const selectedDisabled = selected?.enabled === false;
    const cannotInvestigate =
      operation === "generateReviewGuide" && !investigates(selection.instanceId);
    let cachedSettings: ServerSettingsContract | undefined; // fork: share settings load across preflight & runtime fallback
    const loadSettings = () =>
      cachedSettings !== undefined
        ? Effect.succeed(cachedSettings)
        : serverSettings.getSettings.pipe(
            Effect.tap((loaded) =>
              Effect.sync(() => {
                cachedSettings = loaded;
              }),
            ),
            Effect.mapError(
              (cause) =>
                new TextGenerationError({
                  operation,
                  detail: "Could not read fallback model settings.",
                  cause,
                }),
            ),
          );
    // fork: shared candidate lookup for both preflight and runtime cross-instance fallback.
    const findFallbackSelection = (
      settings: ServerSettingsContract,
      triedInstanceIds: ReadonlySet<ProviderInstanceId>,
      sameInstanceSelection?: ModelSelection,
    ): ModelSelection | null => {
      const fallbackWhere = (sameInstance: boolean) =>
        fallbackTextGenerationModelSelection(
          settings.providerInstances,
          (instanceId, _driver, model) => {
            const provider = snapshots.find((candidate) => candidate.instanceId === instanceId);
            return (
              (sameInstance
                ? sameInstanceSelection !== undefined &&
                  instanceId === sameInstanceSelection.instanceId &&
                  model !== sameInstanceSelection.model
                : !triedInstanceIds.has(instanceId)) &&
              provider?.enabled === true &&
              resolveProjectProviderInstanceEnabled(settings, projectId ?? null, instanceId) &&
              provider.installed &&
              provider.auth.status !== "unauthenticated" &&
              provider.status !== "error" &&
              isProviderAvailable(provider) &&
              isProviderTextGenerationCapable(provider) &&
              provider.models.find((candidate) => candidate.slug === model)
                ?.supportsTextGeneration !== false &&
              (operation !== "generateReviewGuide" || investigates(instanceId)) &&
              !exhaustedUsageWindow(provider, now, model)
            );
          },
          { defaultModelSelection: settings.defaultModelSelection },
        );
      // Another instance first; the rejected instance's other models only when none qualifies.
      return (
        fallbackWhere(false) ?? (sameInstanceSelection !== undefined ? fallbackWhere(true) : null)
      );
    };
    // Only a failed probe counts: a pending one is also not installed yet.
    const unusable =
      cannotInvestigate ||
      selectedDisabled ||
      (selected?.enabled === true &&
        (!isProviderTextGenerationCapable(selected) ||
          selected.models.find((model) => model.slug === selection.model)
            ?.supportsTextGeneration === false ||
          (selected.status === "error" &&
            (!selected.installed || selected.auth.status === "unauthenticated"))));
    if (unusable || exhaustedUsageWindow(selected, now, selection.model)) {
      const settings = yield* loadSettings();
      selection =
        findFallbackSelection(settings, new Set([selection.instanceId]), selection) ?? selection;
    }
    if (cannotInvestigate && selection.instanceId === rejectedId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "Review guides need a coding agent that can read the checkout. None is ready. Pick Codex or Claude as the review guide model in Settings → Source control & issues.",
      });
    }
    if (selectedDisabled && selection.instanceId === selected.instanceId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "No text generation provider is available. Enable a provider that can generate text in Settings → Providers.",
      });
    }
    const executeSelection = (target: ModelSelection) =>
      installationGate.execute(
        target.instanceId,
        resolveInstance(registry, operation, target.instanceId).pipe(
          Effect.flatMap((service) => invoke(service, target)),
        ),
      );
    // fork: non-blocking snapshot refresh covered by the enclosing TextGeneration.generate span.
    const triggerStaleRefresh = Effect.fnUntraced(function* (instanceId: ProviderInstanceId) {
      const refreshNow = DateTime.toEpochMillis(yield* DateTime.now);
      const lastAt = lastStaleRefreshAt.get(instanceId);
      if (lastAt !== undefined && refreshNow - lastAt < STALE_SNAPSHOT_REFRESH_COOLDOWN_MS) {
        return;
      }
      const instance = instances.find((candidate) => candidate.instanceId === instanceId);
      if (instance === undefined) return;
      lastStaleRefreshAt.set(instanceId, refreshNow);
      yield* instance.snapshot.refresh.pipe(Effect.ignoreCause, Effect.forkDetach, Effect.asVoid);
    });
    // fork: fall back across healthy providers on runtime errors and self-heal stale snapshots.
    const triedInstanceIds = new Set<ProviderInstanceId>([rejectedId, selection.instanceId]);
    let currentSelection = selection;
    let primaryError: TextGenerationError | null = null;
    for (let attempt = 0; ; attempt += 1) {
      const outcome = yield* Effect.result(executeSelection(currentSelection));
      if (Result.isSuccess(outcome)) {
        return outcome.success;
      }
      const error = outcome.failure;
      primaryError ??= error;
      if (isLikelyStaleProviderError(error)) {
        yield* triggerStaleRefresh(currentSelection.instanceId);
      }
      if (attempt >= MAX_RUNTIME_FALLBACK_ATTEMPTS) {
        return yield* primaryError;
      }
      const settings = yield* loadSettings().pipe(Effect.orElseSucceed(() => null));
      if (settings === null) {
        return yield* primaryError;
      }
      const fallback = findFallbackSelection(settings, triedInstanceIds);
      if (fallback === null) {
        return yield* primaryError;
      }
      triedInstanceIds.add(fallback.instanceId);
      yield* Effect.logWarning("text generation failed; falling back to another provider", {
        operation,
        failedInstanceId: currentSelection.instanceId,
        fallbackInstanceId: fallback.instanceId,
        detail: error.detail.slice(0, 200),
      });
      currentSelection = fallback;
    }
  });
  return TextGeneration.of({
    generateCommitMessage: Effect.fn("TextGeneration.generateCommitMessage")(function (input) {
      return generate(
        "generateCommitMessage",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateCommitMessage({ ...input, modelSelection }),
      );
    }),
    generatePrContent: Effect.fn("TextGeneration.generatePrContent")(function (input) {
      return generate(
        "generatePrContent",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generatePrContent({ ...input, modelSelection }),
      );
    }),
    generateBranchName: Effect.fn("TextGeneration.generateBranchName")(function (input) {
      return generate(
        "generateBranchName",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateBranchName({ ...input, modelSelection }),
      );
    }),
    generateReviewGuide: Effect.fn("TextGeneration.generateReviewGuide")(function (input) {
      return generate(
        "generateReviewGuide",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateReviewGuide({ ...input, modelSelection }),
      );
    }),
    generateTranscriptionPostProcessing: Effect.fn(
      "TextGeneration.generateTranscriptionPostProcessing",
    )(function (input) {
      return generate(
        "generateTranscriptionPostProcessing",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.generateTranscriptionPostProcessing({ ...input, modelSelection }),
      );
    }),
    generateThreadTitle: Effect.fn("TextGeneration.generateThreadTitle")(function (input) {
      return generate(
        "generateThreadTitle",
        input.modelSelection,
        input.projectId,
        (textGeneration, modelSelection) =>
          Effect.gen(function* () {
            const linkedContext =
              input.linkedContext ??
              (yield* ThreadTitleLinks.resolveThreadTitleLinks(input).pipe(
                Effect.provideService(
                  SourceControlProviderRegistry.SourceControlProviderRegistry,
                  sourceControl,
                ),
              ));
            return yield* textGeneration.generateThreadTitle({
              ...input,
              linkedContext,
              modelSelection,
            });
          }),
      );
    }),
  });
});

export const layer = Layer.effect(TextGeneration, make);
