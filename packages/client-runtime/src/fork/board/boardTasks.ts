// fork: board rules web and mobile share: which projects it groups, and how a card becomes a chat.
import {
  FORK_BOT_PROJECT_ID_PREFIX,
  type EnvironmentId,
  type ForkBoardTask,
  type ForkBotRecord,
  type ProjectId,
  type ScopedProjectRef,
} from "@t3tools/contracts";
import { buildCrewBrief, type ForkCrewBriefInput } from "@t3tools/shared/forkCrew";

import { scopeProjectRef } from "../../environment/scoped.ts";
import type { EnvironmentProject } from "../../state/models.ts";
import {
  deriveLogicalProjectKeyFromSettings,
  type ProjectGroupingSettings,
} from "../../state/projectGrouping.ts";
import { boardProjectMemberKey, type BoardProjectInfo } from "./boardProjection.ts";

/** The bots' own workspaces, which are not projects a card can belong to. */
export function collectExcludedBotProjects(input: {
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly bots: ReadonlyArray<ForkBotRecord>;
  readonly rawProjects: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly id: ProjectId;
  }>;
}): ReadonlySet<string> {
  const excluded = new Set<string>();
  if (input.masterEnvironmentId !== null) {
    for (const bot of input.bots) {
      if (bot.projectId !== null) {
        excluded.add(boardProjectMemberKey(input.masterEnvironmentId, bot.projectId));
      }
    }
  }
  for (const project of input.rawProjects) {
    if (project.id.startsWith(FORK_BOT_PROJECT_ID_PREFIX)) {
      excluded.add(boardProjectMemberKey(project.environmentId, project.id));
    }
  }
  return excluded;
}

export interface BoardProjectWithMembers extends BoardProjectInfo {
  /** Every checkout of the project, the board's own machine first. */
  readonly members: ReadonlyArray<EnvironmentProject>;
}

/** One entry per logical project, however many machines have it. */
export function groupBoardProjects(input: {
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly rawProjects: ReadonlyArray<EnvironmentProject>;
  readonly excludedBotProjects: ReadonlySet<string>;
  readonly groupingSettings: ProjectGroupingSettings;
}): ReadonlyArray<BoardProjectWithMembers> {
  const membersByKey = new Map<string, Array<EnvironmentProject>>();
  for (const project of input.rawProjects) {
    if (input.excludedBotProjects.has(boardProjectMemberKey(project.environmentId, project.id))) {
      continue;
    }
    const key = deriveLogicalProjectKeyFromSettings(project, input.groupingSettings);
    const members = membersByKey.get(key);
    if (members) members.push(project);
    else membersByKey.set(key, [project]);
  }
  const onMaster = (project: EnvironmentProject) =>
    project.environmentId === input.masterEnvironmentId ? 1 : 0;
  return [...membersByKey].map(([projectKey, members]) => ({
    projectKey,
    label: members[0]!.title,
    memberKeys: new Set(
      members.map((member) => boardProjectMemberKey(member.environmentId, member.id)),
    ),
    projectIds: new Set(members.map((member) => member.id)),
    members: [...members].sort((left, right) => onMaster(right) - onMaster(left)),
  }));
}

/** Where a card's chat starts: a connected machine first, then the card's, then the board's. */
export function resolveBoardTaskProject(input: {
  readonly task: Pick<ForkBoardTask, "projectKey" | "preferredEnvironmentId">;
  readonly masterEnvironmentId: EnvironmentId | null;
  readonly connectedEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly rawProjects: ReadonlyArray<EnvironmentProject>;
  readonly groupingSettings: ProjectGroupingSettings;
}): ScopedProjectRef | null {
  const { projectKey, preferredEnvironmentId } = input.task;
  if (!projectKey) return null;
  const score = ({ environmentId }: EnvironmentProject): number =>
    (input.connectedEnvironmentIds.has(environmentId) ? 10 : 0) +
    (environmentId === preferredEnvironmentId ? 5 : 0) +
    (environmentId === input.masterEnvironmentId ? 2 : 0);
  const best = input.rawProjects
    .filter(
      (project) =>
        !project.id.startsWith(FORK_BOT_PROJECT_ID_PREFIX) &&
        (project.id === projectKey ||
          deriveLogicalProjectKeyFromSettings(project, input.groupingSettings) === projectKey),
    )
    .sort((left, right) => score(right) - score(left))[0];
  return best ? scopeProjectRef(best.environmentId, best.id) : null;
}

export type BoardTaskBrief = Pick<
  ForkBoardTask,
  "code" | "title" | "description" | "rawInput" | "confirmedScope" | "constraints" | "acceptance"
> & { readonly taskKind: NonNullable<ForkBoardTask["taskKind"]> | null };

export function buildBoardTaskBriefMarkdown(task: BoardTaskBrief): string {
  const kindPrefix = task.taskKind ? `[${task.taskKind}] ` : "";
  const sections: Array<string> = [`### ${task.code} · ${kindPrefix}${task.title}`];
  const summary = task.description.trim();
  if (summary.length > 0) {
    sections.push(summary);
  }
  const confirmed = task.confirmedScope.trim();
  if (confirmed.length > 0) {
    sections.push(`**已确认范围**\n${confirmed}`);
  }
  const raw = task.rawInput.trim();
  if (raw.length > 0 && raw !== summary && raw !== task.title.trim()) {
    sections.push(`**原始想法**\n${raw}`);
  }
  const constraints = task.constraints.trim();
  if (constraints.length > 0) {
    sections.push(`**约束与待定**\n${constraints}`);
  }
  if (task.acceptance.length > 0) {
    sections.push(
      `**验收标准**\n${task.acceptance.map((item) => `- [${item.done ? "x" : " "}] ${item.text}`).join("\n")}`,
    );
  }
  return sections.join("\n\n");
}

/** What the agent gets: the crew brief if one was picked, then the card after what the user wrote. */
export function formatBoardTaskMessage(
  task: BoardTaskBrief,
  userMessageText: string,
  crew?: ForkCrewBriefInput | null,
): string {
  const brief = buildBoardTaskBriefMarkdown(task);
  const trimmedUser = userMessageText.trim();
  const job =
    trimmedUser.length === 0
      ? `${brief}\n\n请基于以上任务卡内容协助推进。`
      : `${trimmedUser}\n\n---\n${brief}`;
  return crew ? `${buildCrewBrief(crew)}\n\n---\n${job}` : job;
}
