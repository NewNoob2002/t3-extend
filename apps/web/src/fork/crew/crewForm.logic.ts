// fork: pure crew form state, validation and model availability.
import type {
  ForkCrew,
  ForkCrewSaveInput,
  ModelSelection,
  ServerProvider,
} from "@t3tools/contracts";

export const CREW_MAX_ROLES = 6;
export const CREW_NAME_MAX = 80;
export const CREW_CONVENTIONS_MAX = 12_000;
export const CREW_INSTRUCTIONS_MAX = 8_000;
const HANDLE_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

export interface CrewFormRole {
  /** React key only; never saved. */
  readonly key: number;
  readonly handle: string;
  readonly instructions: string;
  readonly modelSelection: ModelSelection | null;
}

export interface CrewForm {
  /** Absent creates a crew. */
  readonly id: string | undefined;
  readonly name: string;
  readonly conventions: string;
  readonly roles: ReadonlyArray<CrewFormRole>;
}

export type HandleError = "required" | "format" | "duplicate";

let nextRoleKey = 0;

export function emptyCrewRole(handle = ""): CrewFormRole {
  return { key: nextRoleKey++, handle, instructions: "", modelSelection: null };
}

export function newCrewForm(): CrewForm {
  return { id: undefined, name: "", conventions: "", roles: [emptyCrewRole("lead")] };
}

export function crewToForm(crew: ForkCrew): CrewForm {
  return {
    id: crew.id,
    name: crew.name,
    conventions: crew.conventions,
    roles: crew.roles.map((role) => ({ ...role, key: nextRoleKey++ })),
  };
}

export function duplicateCrewForm(crew: ForkCrew, name: string): CrewForm {
  return { ...crewToForm(crew), id: undefined, name: name.slice(0, CREW_NAME_MAX) };
}

export function moveCrewRole(
  roles: ReadonlyArray<CrewFormRole>,
  index: number,
  offset: -1 | 1,
): ReadonlyArray<CrewFormRole> {
  const target = index + offset;
  const moved = roles[index];
  const other = roles[target];
  if (moved === undefined || other === undefined) return roles;
  return roles.map((role, position) =>
    position === index ? other : position === target ? moved : role,
  );
}

export function crewHandleErrors(form: CrewForm): ReadonlyArray<HandleError | null> {
  const handles = form.roles.map((role) => role.handle.trim());
  return handles.map((handle, index) => {
    if (handle === "") return "required";
    if (!HANDLE_PATTERN.test(handle)) return "format";
    return handles.indexOf(handle) === index ? null : "duplicate";
  });
}

export function toCrewSaveInput(form: CrewForm): ForkCrewSaveInput {
  return {
    ...(form.id === undefined ? {} : { id: form.id }),
    name: form.name.trim(),
    conventions: form.conventions,
    roles: form.roles.map((role) => ({
      handle: role.handle.trim(),
      instructions: role.instructions,
      modelSelection: role.modelSelection,
    })),
  };
}

export function isCrewFormValid(form: CrewForm): boolean {
  return (
    form.name.trim() !== "" &&
    form.roles.length >= 1 &&
    form.roles.length <= CREW_MAX_ROLES &&
    crewHandleErrors(form).every((error) => error === null)
  );
}

export function isCrewFormDirty(initial: CrewForm, form: CrewForm): boolean {
  return JSON.stringify(toCrewSaveInput(initial)) !== JSON.stringify(toCrewSaveInput(form));
}

/** The provider and model behind a saved selection, when this host can run it. */
export function findCrewModel(providers: ReadonlyArray<ServerProvider>, selection: ModelSelection) {
  const provider = providers.find(
    (candidate) =>
      candidate.instanceId === selection.instanceId && candidate.enabled && candidate.installed,
  );
  const model = provider?.models.find((candidate) => candidate.slug === selection.model);
  return provider && model ? { provider, model } : null;
}
