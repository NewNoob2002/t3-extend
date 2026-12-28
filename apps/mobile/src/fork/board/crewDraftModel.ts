// fork: a crew's owner model on a draft, and the draft's own model back when the crew goes.
import type { ForkCrew, ModelSelection } from "@t3tools/contracts";
import { resolveCrewOwnerModel } from "@t3tools/shared/forkCrew";
import { normalizeSelectionOptions } from "@t3tools/shared/model";
import * as Equal from "effect/Equal";

import type { ModelOption } from "../../lib/modelOptions";
import {
  getComposerDraftSnapshot,
  updateComposerDraftSettings,
} from "../../state/use-composer-drafts";

export interface CrewDraftModel {
  readonly before: ModelSelection | undefined;
  readonly applied: ModelSelection;
}

/** The crew owner's model as the draft's computer offers it; null when unset or not offered there. */
export function findCrewOwnerSelection(
  crew: Pick<ForkCrew, "roles">,
  modelOptions: ReadonlyArray<ModelOption>,
): ModelSelection | null {
  const ownerModel = resolveCrewOwnerModel(crew);
  if (ownerModel === null) return null;
  const option = modelOptions.find(
    ({ selection }) =>
      selection.instanceId === ownerModel.instanceId && selection.model === ownerModel.model,
  );
  if (!option) return null;
  return normalizeSelectionOptions(
    ownerModel.options ? { ...option.selection, options: ownerModel.options } : option.selection,
    option.providerDriver,
    option.capabilities,
  );
}

/**
 * Applies a crew's model to this draft only, or null for a crew without one or no crew.
 * Returns what the next change needs to undo it. A model the user picked since is kept.
 */
export function changeCrewDraftModel(
  draftKey: string,
  previous: CrewDraftModel | null,
  next: ModelSelection | null,
): CrewDraftModel | null {
  const current = getComposerDraftSnapshot(draftKey).modelSelection;
  const untouched = previous !== null && Equal.equals(current, previous.applied);
  const before = untouched ? previous.before : current;
  if (next === null) {
    if (untouched) updateComposerDraftSettings(draftKey, { modelSelection: before });
    return null;
  }
  updateComposerDraftSettings(draftKey, { modelSelection: next });
  return { before, applied: next };
}
