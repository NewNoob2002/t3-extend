// fork: changing even a single reference can discard an attachment on mobile.
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it } from "@effect/vitest";
import { ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import {
  fromRunner,
  decodeJsonReply,
} from "@t3tools/provider-core/server/textGenerationOperations";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { expect } from "vite-plus/test";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as DraftEnhancement from "./DraftEnhancement.ts";

it.effect("honors the project model in an isolated directory and rejects lost references", () =>
  Effect.gen(function* () {
    const projectId = ProjectId.make("demo");
    const model = { instanceId: ProviderInstanceId.make("codex"), model: "project-model" };
    const link = "![screen](t3-context://v1/image/screen)";
    const input = { text: "look at " + link, projectId };
    let transcription = "Review " + link;
    let directory = "";
    const layer = DraftEnhancement.layer.pipe(
      Layer.provide(
        ServerSettings.layerTest({
          projectSettingsOverrides: { [projectId]: { textGenerationModelSelection: model } },
        }),
      ),
      Layer.provide(
        Layer.succeed(
          TextGeneration.TextGeneration,
          fromRunner("test", (request) => {
            expect(request.modelSelection).toMatchObject(model);
            expect(request.prompt).toContain(JSON.stringify(input.text));
            expect(request.attachments).toBeUndefined();
            directory = request.cwd;
            return decodeJsonReply(request, "test", JSON.stringify({ transcription }));
          }),
        ),
      ),
    );
    const service = yield* DraftEnhancement.DraftEnhancement.pipe(Effect.provide(layer));
    const fs = yield* FileSystem.FileSystem;
    expect(yield* service.enhance(input)).toEqual({ text: transcription });
    expect(yield* fs.exists(directory)).toBe(false);
    for (const invalid of ["Review", "Review " + link.replace("/screen)", "/other)"), "  "]) {
      transcription = invalid;
      expect((yield* Effect.flip(service.enhance(input)))._tag).toBe("TextGeneratorError");
    }
  }).pipe(Effect.provide(NodeServices.layer)),
);
