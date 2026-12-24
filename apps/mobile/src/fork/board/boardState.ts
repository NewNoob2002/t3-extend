// fork: the project board on the phone. The rules are shared with web; this file only reads and sends.
import { useAtomValue } from "@effect/atom-react";
import {
  type BoardCard,
  type BoardDoneWindow,
  projectBoard,
  shortenEnvironmentLabel,
} from "@t3tools/client-runtime/fork/board/boardProjection";
import {
  collectExcludedBotProjects,
  groupBoardProjects,
} from "@t3tools/client-runtime/fork/board/boardTasks";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  FORK_BOARD_WS_METHODS,
  type ForkBoardSnapshot,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../../connection/runtime";
import { useNowMinuteMs } from "../../lib/clock";
import { appAtomRegistry } from "../../state/atom-registry";
import { useProjects, useThreadShells } from "../../state/entities";
import { useEnvironments } from "../../state/environments";
import { useMobileProjectGroupingSettings } from "../../state/project-grouping";
import { useEnvironmentScope } from "../../state/session";

const DONE_WINDOW: BoardDoneWindow = "7d";

const boardSnapshotAtom = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  label: "environment-data:fork-board:subscribe",
  tag: FORK_BOARD_WS_METHODS.boardSubscribe,
  idleTtlMs: 60_000,
});
const EMPTY_SNAPSHOT_ATOM = Atom.make<AsyncResult.AsyncResult<ForkBoardSnapshot, never>>(
  AsyncResult.initial(false),
);

const serial = {
  mode: "serial" as const,
  key: ({ environmentId }: { readonly environmentId: string }) => environmentId,
};

export const boardCommands = {
  quickCapture: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:quick-capture",
    tag: FORK_BOARD_WS_METHODS.boardQuickCapture,
    concurrency: serial,
  }),
  moveStage: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:move-stage",
    tag: FORK_BOARD_WS_METHODS.boardMoveStage,
    concurrency: serial,
  }),
  linkThread: createEnvironmentRpcCommand(connectionAtomRuntime, {
    label: "environment-data:fork-board:link-thread",
    tag: FORK_BOARD_WS_METHODS.boardLinkThread,
    concurrency: serial,
  }),
};

/** The machine whose board is open. Null follows the first connected one. */
const chosenBoardEnvironmentAtom = Atom.make<EnvironmentId | null>(null).pipe(Atom.keepAlive);

export function chooseBoardEnvironment(environmentId: EnvironmentId): void {
  appAtomRegistry.set(chosenBoardEnvironmentAtom, environmentId);
}

export function useBoard(projectKey: string | null) {
  const { environments: rawEnvironments } = useEnvironments();
  const environments = rawEnvironments.map((environment) => ({
    environmentId: environment.environmentId,
    label: environment.label,
    shortLabel: shortenEnvironmentLabel(environment.label) || environment.label,
    connected: environment.connection.phase === "connected",
  }));
  const chosen = useAtomValue(chosenBoardEnvironmentAtom);
  const environmentId =
    (
      environments.find((environment) => environment.environmentId === chosen) ??
      environments.find((environment) => environment.connected) ??
      environments[0]
    )?.environmentId ?? null;

  const result = useAtomValue(
    environmentId === null ? EMPTY_SNAPSHOT_ATOM : boardSnapshotAtom({ environmentId, input: {} }),
  );
  const snapshot = Option.getOrNull(AsyncResult.value(result));
  const rawProjects = useProjects();
  const threads = useThreadShells();
  const nowMs = useNowMinuteMs();
  const groupingSettings = useMobileProjectGroupingSettings();
  const canOperate = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);

  const excludedBotProjects = collectExcludedBotProjects({
    masterEnvironmentId: environmentId,
    bots: snapshot?.bots ?? [],
    rawProjects,
  });
  const projects = groupBoardProjects({
    masterEnvironmentId: environmentId,
    rawProjects,
    excludedBotProjects,
    groupingSettings,
  });
  const projection = projectBoard({
    tasks: snapshot?.tasks ?? [],
    enrichmentStatuses: snapshot?.enrichmentStatuses,
    threads,
    environments,
    projects,
    excludedBotProjects,
    nowMs,
    filters: {
      projectKey,
      environmentId: null,
      includeOrdinaryThreads: false,
      doneWindow: DONE_WINDOW,
    },
  });
  return {
    environmentId,
    environments,
    projects,
    projection,
    canOperate,
    // Absent on hosts older than saved crews.
    crews: snapshot?.crews ?? [],
    status:
      snapshot !== null
        ? ("ready" as const)
        : environmentId === null || AsyncResult.isFailure(result)
          ? ("unavailable" as const)
          : ("loading" as const),
  };
}

export function findBoardCard(
  projection: ReturnType<typeof useBoard>["projection"],
  taskId: string,
): BoardCard | null {
  const cards = [
    ...Object.values(projection.lanes).flat(),
    ...projection.olderDone,
    ...projection.archived,
  ];
  return cards.find((card) => card.task?.id === taskId) ?? null;
}
