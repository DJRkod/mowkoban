/* Words for the board's polite live region, shared by every surface that
 * drives a Board (the daily attempt, Replay, and the tutorial) so the three
 * cannot drift into announcing the same event three different ways. */
import type { Direction, IllegalReason } from '@mowkoban/game-core/engine';

/** Compass word for a legal move, e.g. "moved north". */
export const DIRECTION_WORD: Record<Direction, string> = {
  U: 'north',
  D: 'south',
  L: 'west',
  R: 'east',
};

/** What to say when the engine rejects a step. */
export const REJECT_WORD: Record<IllegalReason, string> = {
  'invalid direction': 'blocked',
  'leaves the board': 'blocked by edge',
  'enters a rock': 'blocked by rock',
  'crosses a fence': 'blocked by fence',
};
