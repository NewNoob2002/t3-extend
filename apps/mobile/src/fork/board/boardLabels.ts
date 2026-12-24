// fork: board wording, as the web board has it.
import type {
  BoardCardRunStatus,
  BoardLaneId,
} from "@t3tools/client-runtime/fork/board/boardProjection";
import type { Translator } from "@t3tools/client-runtime/i18n";
import type { ForkBoardTaskKind } from "@t3tools/contracts";

export function boardLaneLabel(t: Translator, lane: BoardLaneId): string {
  switch (lane) {
    case "todo":
      return t("To do", undefined, "board");
    case "doing":
      return t("Doing", undefined, "board");
    case "review":
      return t("Needs review", undefined, "board");
    case "done":
      return t("Done", undefined, "board");
  }
}

export function boardTaskKindLabel(t: Translator, kind: ForkBoardTaskKind): string {
  switch (kind) {
    case "feature":
      return t("Feature", undefined, "board kind");
    case "bug":
      return t("Bug", undefined, "board kind");
    case "improvement":
      return t("Improvement", undefined, "board kind");
    case "chore":
      return t("Chore", undefined, "board kind");
    case "research":
      return t("Research", undefined, "board kind");
  }
}

export function boardRunStatusLabel(t: Translator, status: BoardCardRunStatus): string | null {
  switch (status) {
    case "needs_approval":
      return t("Waiting for approval");
    case "needs_input":
      return t("Waiting for your answer");
    case "plan_ready":
      return t("Plan ready");
    case "needs_decision":
      return t("Waiting for your decision");
    case "unseen_failed":
      return t("Unread failure");
    case "unseen_done":
      return t("Unread completion");
    case "ready_for_review":
      return t("Awaiting confirmation");
    case "working":
      return t("Working");
    case "waiting_bg":
      return t("Waiting in background");
    case "failed":
      return t("Failed");
    case "done":
      return t("Completed");
    case "unstarted":
      return null;
  }
}
