import { ProviderInstanceId, type ModelSelection } from "@t3tools/contracts";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { changeCrewDraftModel } from "./crewDraftModel";

const draftId = DraftId.make("crew-draft");
const model = (instanceId: string, name: string): ModelSelection => ({
  instanceId: ProviderInstanceId.make(instanceId),
  model: name,
});
const own = model("claudeAgent", "own");
const activeModel = () => {
  const draft = useComposerDraftStore.getState().draftsByThreadKey[draftId];
  return draft?.activeProvider ? draft.modelSelectionByProvider[draft.activeProvider]?.model : null;
};

describe("crew draft model", () => {
  beforeEach(() => {
    useComposerDraftStore.setState({ draftsByThreadKey: {} });
    useComposerDraftStore.getState().setPrompt(draftId, "hello");
    useComposerDraftStore.getState().setModelSelection(draftId, own);
  });

  it("returns to the draft's own model after several crews, keeping the text", () => {
    const first = changeCrewDraftModel(draftId, null, model("codex", "a"));
    const second = changeCrewDraftModel(draftId, first, model("claudeAgent", "b"));
    expect(activeModel()).toBe("b");
    expect(changeCrewDraftModel(draftId, second, null)).toBeNull();
    expect(activeModel()).toBe("own");
    const draft = useComposerDraftStore.getState().draftsByThreadKey[draftId];
    expect(draft?.prompt).toBe("hello");
    expect(draft?.modelSelectionExplicit).toBeUndefined();
  });

  it("keeps a model picked by hand after the crew", () => {
    const applied = changeCrewDraftModel(draftId, null, model("codex", "a"));
    useComposerDraftStore
      .getState()
      .setModelSelection(draftId, model("codex", "mine"), { explicit: true });
    changeCrewDraftModel(draftId, applied, null);
    expect(activeModel()).toBe("mine");
  });
});
