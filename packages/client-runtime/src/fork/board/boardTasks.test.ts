import { EnvironmentId, FORK_BOT_PROJECT_ID_PREFIX, ProjectId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { EnvironmentProject } from "../../state/models.ts";
import type { ProjectGroupingSettings } from "../../state/projectGrouping.ts";
import {
  collectExcludedBotProjects,
  formatBoardTaskMessage,
  groupBoardProjects,
  resolveBoardTaskProject,
} from "./boardTasks.ts";

const laptop = EnvironmentId.make("laptop");
const desktop = EnvironmentId.make("desktop");
const groupingSettings: ProjectGroupingSettings = {
  sidebarProjectGroupingMode: "repository",
  sidebarProjectGroupingOverrides: {},
};
const project = (environmentId: EnvironmentId, id: string) =>
  ({
    environmentId,
    id: ProjectId.make(id),
    title: "t3-extend",
    workspaceRoot: `/home/${environmentId}/t3-extend`,
    repositoryIdentity: { canonicalKey: "github.com/newnoob2002/t3-extend" },
  }) as EnvironmentProject;
const rawProjects = [project(desktop, "on-desktop"), project(laptop, "on-laptop")];

describe("board projects", () => {
  it("groups one repository's checkouts and leaves the bot's workspace out", () => {
    const bot = { ...project(laptop, `${FORK_BOT_PROJECT_ID_PREFIX}primary`), title: "Bot" };
    const all = [...rawProjects, bot];
    const groups = groupBoardProjects({
      masterEnvironmentId: laptop,
      rawProjects: all,
      excludedBotProjects: collectExcludedBotProjects({
        masterEnvironmentId: laptop,
        bots: [],
        rawProjects: all,
      }),
      groupingSettings,
    });
    expect(groups.map((group) => group.members.map((member) => member.id))).toEqual([
      ["on-laptop", "on-desktop"],
    ]);
  });

  it("starts a card's chat on a connected machine even when the card prefers another", () => {
    const [group] = groupBoardProjects({
      masterEnvironmentId: laptop,
      rawProjects,
      excludedBotProjects: new Set(),
      groupingSettings,
    });
    const resolve = (connected: ReadonlyArray<EnvironmentId>) =>
      resolveBoardTaskProject({
        task: { projectKey: group!.projectKey, preferredEnvironmentId: desktop },
        masterEnvironmentId: laptop,
        connectedEnvironmentIds: new Set(connected),
        rawProjects,
        groupingSettings,
      })?.environmentId;
    expect(resolve([laptop, desktop])).toBe(desktop);
    expect(resolve([laptop])).toBe(laptop);
  });
});

it("puts a crew brief before the task and leaves the message alone without one", () => {
  const task = {
    code: "TE-1",
    title: "Ship it",
    description: "",
    rawInput: "",
    confirmedScope: "",
    constraints: "",
    acceptance: [],
    taskKind: null,
  };
  const crew = {
    name: "Solo",
    conventions: "",
    roles: [{ handle: "coder", instructions: "", modelSelection: null }],
  };
  expect(formatBoardTaskMessage(task, "Go", crew)).toMatch(/^# Crew brief[\s\S]+Go[\s\S]+TE-1/);
  expect(formatBoardTaskMessage(task, "Go", null)).toBe("Go\n\n---\n### TE-1 · Ship it");
});
