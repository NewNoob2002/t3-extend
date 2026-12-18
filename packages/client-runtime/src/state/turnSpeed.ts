import * as DateTime from "effect/DateTime";
// fork: share the decode interval calculation with historical replies.
import {
  deriveTurnSpeed,
  turnOutputTokens,
  type TurnSpeed,
  type TurnSpeedItem,
  type TurnSpeedTurn,
} from "@t3tools/shared/fork/turnSpeed";
export {
  deriveTurnSpeed,
  type TurnSpeed,
  type TurnSpeedItem,
  type TurnSpeedTurn,
} from "@t3tools/shared/fork/turnSpeed";

/**
 * The newest finished turn with a measurable speed. A running turn never changes the answer, so
 * the figure holds while the next reply streams and moves once, when that turn finishes.
 */
export function deriveLatestTurnSpeed(
  turns: ReadonlyArray<TurnSpeedTurn>,
  items: ReadonlyArray<TurnSpeedItem>,
): TurnSpeed | null {
  const finished = turns
    .filter((turn) => turn.status === "completed" && turn.completedAt !== null)
    .sort(
      (left, right) =>
        DateTime.toEpochMillis(right.completedAt!) - DateTime.toEpochMillis(left.completedAt!),
    );
  for (const turn of finished) {
    const speed = deriveTurnSpeed(turn, items);
    if (speed !== null) return speed;
  }
  return null;
}

/** Whole tokens from ten up, one decimal below, as DeepSeek Harness shows it. */
export function formatTokensPerSecond(tokensPerSecond: number): string {
  const clamped = Math.max(0, tokensPerSecond);
  return clamped >= 10 ? String(Math.round(clamped)) : String(Math.round(clamped * 10) / 10);
}

/** `1.2s` under ten seconds, `12s` to a minute, `1m 5s` after. */
export function formatTurnSeconds(ms: number): string {
  const tenths = Math.round(Math.max(0, ms) / 100);
  if (tenths < 100) return `${(tenths / 10).toFixed(1)}s`;
  const seconds = Math.round(Math.max(0, ms) / 1000);
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
}

type TurnSpeedCache = {
  readonly key: string;
  readonly rows: ReadonlyArray<unknown>;
  readonly speed: TurnSpeed | null;
};

/**
 * `deriveLatestTurnSpeed` that scans items only when a turn finishes or reports new usage, not on
 * every streamed update. A turn only takes part once it is complete and carries a usable report,
 * so the key is the list of those; with none, nothing is scanned at all.
 */
export function createLastTurnSpeedSelector() {
  let cache: TurnSpeedCache | null = null;
  return (
    turns: ReadonlyArray<TurnSpeedTurn>,
    rows: ReadonlyArray<{ readonly item: TurnSpeedItem }>,
  ): TurnSpeed | null => {
    const key = turns
      .flatMap((turn) =>
        turn.status === "completed" && turn.completedAt !== null && turnOutputTokens(turn) !== null
          ? [`${turn.id}@${DateTime.toEpochMillis(turn.completedAt)}#${turnOutputTokens(turn)}`]
          : [],
      )
      .join("|");
    if (key === "") {
      cache = null;
      return null;
    }
    // A turn with no measurable speed is judged by its items, so a miss reads them again once they change.
    if (cache !== null && cache.key === key && (cache.speed !== null || cache.rows === rows)) {
      return cache.speed;
    }
    const speed = deriveLatestTurnSpeed(
      turns,
      rows.map(({ item }) => item),
    );
    cache = { key, rows, speed };
    return speed;
  };
}
