import {
  FORK_BOARD_WS_METHODS,
  type ForkBoardCreateTaskInput,
  type ForkBoardLinkThreadInput,
  type ForkBoardMoveStageInput,
  type ForkBoardPromoteThreadInput,
  type ForkBoardRestoreTaskInput,
  type ForkBoardSetManualNeedsYouInput,
  type ForkBoardTaskIdInput,
  type ForkBoardUnlinkThreadInput,
  type ForkBoardUpdateTaskInput,
  type ForkBotGetStateInput,
  type ForkBotNewTopicInput,
  type ForkBotUpdateProfileInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ForkBoardService from "./ForkBoardService.ts";
import * as ForkBotService from "./ForkBotService.ts";

export const makeForkBoardRpcHandlers = Effect.fn("makeForkBoardRpcHandlers")(function* () {
  const board = yield* ForkBoardService.ForkBoardService;
  const bots = yield* ForkBotService.ForkBotService;
  const M = FORK_BOARD_WS_METHODS;

  return {
    [M.botGetState]: (input: ForkBotGetStateInput) => bots.getState(input),
    [M.botUpdateProfile]: (input: ForkBotUpdateProfileInput) => bots.updateProfile(input),
    [M.botNewTopic]: (input: ForkBotNewTopicInput) => bots.newTopic(input),
    [M.boardSnapshot]: () => board.snapshot,
    [M.boardSubscribe]: () => board.subscribe,
    [M.boardCreateTask]: (input: ForkBoardCreateTaskInput) => board.createTask(input),
    [M.boardUpdateTask]: (input: ForkBoardUpdateTaskInput) => board.updateTask(input),
    [M.boardMoveStage]: (input: ForkBoardMoveStageInput) => board.moveStage(input),
    [M.boardArchiveTask]: (input: ForkBoardTaskIdInput) => board.archiveTask(input.taskId),
    [M.boardRestoreTask]: (input: ForkBoardRestoreTaskInput) => board.restoreTask(input),
    [M.boardDeleteTask]: (input: ForkBoardTaskIdInput) =>
      board.deleteTask(input.taskId).pipe(Effect.as({})),
    [M.boardLinkThread]: (input: ForkBoardLinkThreadInput) => board.linkThread(input),
    [M.boardUnlinkThread]: (input: ForkBoardUnlinkThreadInput) => board.unlinkThread(input),
    [M.boardPromoteThread]: (input: ForkBoardPromoteThreadInput) => board.promoteThread(input),
    [M.boardSetManualNeedsYou]: (input: ForkBoardSetManualNeedsYouInput) =>
      board.setManualNeedsYou(input),
  };
});
