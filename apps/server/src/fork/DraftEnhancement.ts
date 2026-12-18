// fork: on-demand edits use the configured generator, never the conversation or its workspace.
import {
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  type ProjectId,
  DraftEnhancementError,
} from "@t3tools/contracts";
import {
  collectComposerContextReferences,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { draftEnhancementPrompt } from "./draftEnhancementPrompt.ts";

interface DraftInput {
  readonly text: string;
  readonly projectId: ProjectId | null;
}

export class DraftEnhancement extends Context.Service<
  DraftEnhancement,
  {
    readonly enhance: (
      input: DraftInput,
    ) => Effect.Effect<{ readonly text: string }, DraftEnhancementError>;
  }
>()("t3/fork/DraftEnhancement") {}

const isDraftEnhancementError = Schema.is(DraftEnhancementError);

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const generator = yield* TextGeneration.TextGeneration;
  const fs = yield* FileSystem.FileSystem;

  const enhance = Effect.fn("DraftEnhancement.enhance")(
    function* ({ text, projectId }: DraftInput) {
      if (!replaceComposerContextReferences(text, () => "").trim()) {
        return yield* new DraftEnhancementError({ detail: "Enter a draft to enhance." });
      }
      const resolved = resolveProjectSettings(yield* settings.getSettings, projectId);
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-draft-" });
      // The existing plain-text edit operation takes a complete prompt and returns one string.
      const { transcription: revised } = yield* generator.generateTranscriptionPostProcessing({
        cwd,
        projectId,
        modelSelection: resolved.settings.textGenerationModelSelection,
        prompt: draftEnhancementPrompt(text),
      });
      if (
        revised.length > PROVIDER_SEND_TURN_MAX_INPUT_CHARS ||
        !replaceComposerContextReferences(revised, () => "").trim()
      ) {
        return yield* new DraftEnhancementError({ detail: "Invalid draft length." });
      }
      const before = collectComposerContextReferences(text);
      const after = collectComposerContextReferences(revised);
      if (
        before.length !== after.length ||
        before.some((ref, i) => ref.source !== after[i]?.source)
      ) {
        return yield* new DraftEnhancementError({
          detail: "The revision changed an attached reference.",
        });
      }
      return { text: revised };
    },
    Effect.scoped,
    Effect.mapError((error) =>
      isDraftEnhancementError(error)
        ? error
        : new DraftEnhancementError({ detail: "Could not enhance this draft." }),
    ),
  );
  return DraftEnhancement.of({ enhance });
});

export const layer = Layer.effect(DraftEnhancement, make);
