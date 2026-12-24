import { ProviderInstanceId, type ForkCrew } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  crewHandleErrors,
  crewToForm,
  duplicateCrewForm,
  isCrewFormDirty,
  isCrewFormValid,
  moveCrewRole,
  toCrewSaveInput,
} from "./crewForm.logic";

const crew: ForkCrew = {
  id: "crew-1",
  name: "Ship",
  conventions: "Small diffs.",
  roles: [
    { handle: "lead", instructions: "Plan.", modelSelection: null },
    {
      handle: "review",
      instructions: "",
      modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt" },
    },
  ],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("crew form", () => {
  it("round-trips a crew, and a duplicate creates instead of overwriting", () => {
    const { createdAt: _c, updatedAt: _u, ...saved } = crew;
    expect(toCrewSaveInput(crewToForm(crew))).toEqual(saved);
    expect(toCrewSaveInput(duplicateCrewForm(crew, "Ship copy"))).not.toHaveProperty("id");
    expect(isCrewFormDirty(crewToForm(crew), crewToForm(crew))).toBe(false);
  });

  it("rejects bad and repeated handles, and reordering changes the owner", () => {
    const form = crewToForm(crew);
    const broken = {
      ...form,
      roles: form.roles.map((role) => ({ ...role, handle: "Lead!" })),
    };
    expect(crewHandleErrors(broken)).toEqual(["format", "format"]);
    const repeated = { ...form, roles: form.roles.map((role) => ({ ...role, handle: "a" })) };
    expect(crewHandleErrors(repeated)).toEqual([null, "duplicate"]);
    expect(isCrewFormValid(repeated)).toBe(false);

    const moved = { ...form, roles: moveCrewRole(form.roles, 1, -1) };
    expect(toCrewSaveInput(moved).roles[0]?.handle).toBe("review");
    expect(isCrewFormDirty(form, moved)).toBe(true);
  });
});
