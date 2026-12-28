// fork: saved crews. A crew is a stored template that compiles to the text put before a job.
import type { ForkCrew, ForkCrewRole, ModelSelection } from "@t3tools/contracts";

export type ForkCrewBriefInput = Pick<ForkCrew, "name" | "conventions" | "roles">;

/** The model the owner's thread launches with; null leaves the default. */
export function resolveCrewOwnerModel(crew: Pick<ForkCrew, "roles">): ModelSelection | null {
  return crew.roles[0]?.modelSelection ?? null;
}

/** The crew with one role on another model; the saved crew is unchanged. */
export function withCrewRoleModel(
  crew: ForkCrew,
  handle: string,
  modelSelection: ModelSelection | null,
): ForkCrew {
  return {
    ...crew,
    roles: crew.roles.map((role) => (role.handle === handle ? { ...role, modelSelection } : role)),
  };
}

function memberTarget(selection: ModelSelection | null): string {
  if (selection === null) {
    return "a different provider than yours if `orchestrator_capabilities` shows one that can run child tasks, preferring Codex, else yours";
  }
  const target = {
    providerInstanceId: selection.instanceId,
    model: selection.model,
    ...(selection.options === undefined ? {} : { options: selection.options }),
  };
  return `\`target\` = \`${JSON.stringify(target)}\``;
}

function memberSection(member: ForkCrewRole): string {
  return [
    `### \`${member.handle}\``,
    `Start with \`delegate_task\`: ${memberTarget(member.modelSelection)}.`,
    member.instructions.trim(),
  ]
    .filter((line) => line.length > 0)
    .join("\n");
}

export function buildCrewBrief(crew: ForkCrewBriefInput): string {
  const [owner, ...members] = crew.roles;
  const sections = [
    `# Crew brief\nYou are \`${owner?.handle}\`, the owner of crew "${crew.name}". This job is yours until it is finished; end with one summary.`,
  ];
  const instructions = owner?.instructions.trim();
  if (instructions) sections.push(`## Your instructions\n${instructions}`);
  const conventions = crew.conventions.trim();
  if (conventions) sections.push(`## Team rules\n${conventions}`);
  if (members.length > 0) {
    sections.push(
      `## Members\n${[
        "- Bring a member in only when their part is due.",
        "- In `task`, give the job, their instructions and the relevant team rules: a child sees no history.",
        "- Do not poll. For later rounds, continue the same member with `t3_thread_send`.",
        "- If a member cannot run, say so instead of skipping them silently.",
      ].join("\n")}`,
      ...members.map(memberSection),
    );
  }
  return sections.join("\n\n");
}
