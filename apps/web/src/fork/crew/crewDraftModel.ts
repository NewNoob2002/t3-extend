// fork: a crew's owner model on a draft, and the draft's own model back when the crew goes.
import type { ModelSelection } from "@t3tools/contracts";
import * as Equal from "effect/Equal";

import { cancelHeldComposerSend } from "../../components/chat/preparingComposerImages";
import {
  composerTargetKey,
  useComposerDraftStore,
  type ComposerThreadDraftState,
  type DraftId,
} from "../../composerDraftStore";

type DraftModel = Pick<
  ComposerThreadDraftState,
  "modelSelectionByProvider" | "activeProvider" | "modelSelectionExplicit"
>;

export interface CrewDraftModel {
  readonly before: DraftModel;
  readonly applied: DraftModel;
}

function readDraftModel(draftId: DraftId): DraftModel {
  const draft = useComposerDraftStore.getState().draftsByThreadKey[composerTargetKey(draftId)];
  return {
    modelSelectionByProvider: draft?.modelSelectionByProvider ?? {},
    activeProvider: draft?.activeProvider ?? null,
    ...(draft?.modelSelectionExplicit ? { modelSelectionExplicit: true as const } : {}),
  };
}

function writeDraftModel(draftId: DraftId, model: DraftModel): void {
  const key = composerTargetKey(draftId);
  useComposerDraftStore.setState((state) => {
    const draft = state.draftsByThreadKey[key];
    if (!draft) return state;
    const { modelSelectionExplicit: _explicit, ...rest } = draft;
    return { draftsByThreadKey: { ...state.draftsByThreadKey, [key]: { ...rest, ...model } } };
  });
}

/**
 * Applies the picked crew's model to this draft only, or null for a crew without one or no crew.
 * Returns what the next change needs to undo it. A model the user picked since is kept.
 */
export function changeCrewDraftModel(
  draftId: DraftId,
  previous: CrewDraftModel | null,
  next: ModelSelection | null,
): CrewDraftModel | null {
  const current = readDraftModel(draftId);
  const untouched = previous !== null && Equal.equals(current, previous.applied);
  if (next === null && !untouched) return null;
  cancelHeldComposerSend(composerTargetKey(draftId));
  const before = untouched ? previous.before : current;
  if (untouched) writeDraftModel(draftId, before);
  if (next === null) return null;
  useComposerDraftStore
    .getState()
    .setModelSelection(draftId, next, { explicit: true, replaceOptions: true });
  return { before, applied: readDraftModel(draftId) };
}
