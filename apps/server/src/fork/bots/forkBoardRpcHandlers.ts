import {
  FORK_BOARD_WS_METHODS,
  type ForkBoardBatchCreateTasksInput,
  type ForkBoardCreateTaskInput,
  type ForkBoardExtractFromThreadInput,
  type ForkBoardLinkThreadInput,
  type ForkBoardMoveStageInput,
  type ForkBoardPromoteThreadInput,
  type ForkBoardQuickCaptureInput,
  type ForkBoardRestoreTaskInput,
  type ForkBoardSetManualNeedsYouInput,
  type ForkBoardSuggestionIdInput,
  type ForkBoardTaskIdInput,
  type ForkBoardUnlinkThreadInput,
  type ForkBoardUpdateIntakeSettingsInput,
  type ForkBoardUpdateTaskInput,
  type ForkBotGetStateInput,
  type ForkBotNewTopicInput,
  type ForkBotUpdateProfileInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ForkBoardIntakeService from "./ForkBoardIntakeService.ts";
import * as ForkBoardService from "./ForkBoardService.ts";
import * as ForkBotService from "./ForkBotService.ts";

export const makeForkBoardRpcHandlers = Effect.fn("makeForkBoardRpcHandlers")(function* () {
  const board = yield* ForkBoardService.ForkBoardService;
  const bots = yield* ForkBotService.ForkBotService;
  const intake = yield* ForkBoardIntakeService.ForkBoardIntakeService;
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
    [M.boardBatchCreateTasks]: (input: ForkBoardBatchCreateTasksInput) =>
      board.batchCreateTasks(input.tasks).pipe(Effect.map((tasks) => ({ tasks: [...tasks] }))),
    [M.boardQuickCapture]: (input: ForkBoardQuickCaptureInput) => intake.quickCapture(input),
    [M.boardAcceptSuggestion]: (input: ForkBoardSuggestionIdInput) =>
      board.acceptSuggestion(input.suggestionId),
    [M.boardDismissSuggestion]: (input: ForkBoardSuggestionIdInput) =>
      board.dismissSuggestion(input.suggestionId).pipe(Effect.as({})),
    [M.boardDismissAllSuggestions]: () => board.dismissAllSuggestions.pipe(Effect.as({})),
    [M.boardExtractFromThread]: (input: ForkBoardExtractFromThreadInput) =>
      intake.extractFromThread(input),
    [M.boardUpdateIntakeSettings]: (input: ForkBoardUpdateIntakeSettingsInput) =>
      board.updateIntakeSettings(input),
  };
});
