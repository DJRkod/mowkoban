/* U8 input classification: pure helpers that turn raw inputs (keys, taps,
 * swipes) into game-core Directions. All Board inputs converge on one
 * onMove(direction) callback; these helpers only classify, they never judge
 * legality — that is game-core's job (checkStep), applied in Board.tsx.
 */
import type { Cell, Direction } from '@mowkoban/game-core/engine';

/** Minimum pointer displacement (px) for a gesture to count as a swipe. */
export const SWIPE_THRESHOLD_PX = 24;

const KEY_DIRECTIONS: Record<string, Direction> = {
  ArrowUp: 'U',
  ArrowDown: 'D',
  ArrowLeft: 'L',
  ArrowRight: 'R',
  w: 'U',
  W: 'U',
  a: 'L',
  A: 'L',
  s: 'D',
  S: 'D',
  d: 'R',
  D: 'R',
};

/** Direction for an Arrow/WASD key, or null for any other key. */
export function directionFromKey(key: string): Direction | null {
  return KEY_DIRECTIONS[key] ?? null;
}

/**
 * Direction from `from` to an orthogonally-adjacent `to`, or null when the
 * two cells are not exactly one orthogonal step apart (tap on a far tile,
 * or on the player's own tile, is not a move).
 */
export function directionBetween(from: Cell, to: Cell): Direction | null {
  const dr = to.row - from.row;
  const dc = to.col - from.col;
  if (dr === -1 && dc === 0) return 'U';
  if (dr === 1 && dc === 0) return 'D';
  if (dr === 0 && dc === -1) return 'L';
  if (dr === 0 && dc === 1) return 'R';
  return null;
}

/**
 * Dominant direction of a pointer displacement, or null when it is under the
 * swipe threshold (i.e. the gesture is a tap, not a swipe). Screen y grows
 * downwards, so a negative dy is 'U'.
 */
export function directionFromSwipe(
  dx: number,
  dy: number,
  threshold: number = SWIPE_THRESHOLD_PX,
): Direction | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) return null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < threshold) return null;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? 'R' : 'L';
  return dy > 0 ? 'D' : 'U';
}
