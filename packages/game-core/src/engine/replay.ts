/** Full-sequence replay: the validator the server later trusts verbatim. */
import type { Level } from '../level.js';
import { createBoardState, fenceSet, isComplete } from './board.js';
import { applyMove, type Direction } from './step.js';

export interface ReplayResult {
  /** True when every move in the sequence was legal. */
  legal: boolean;
  /** On the first illegal move: which move failed and why. */
  illegalReason?: string;
  /** Number of moves successfully applied (all of them when legal). */
  moves: number;
  /** How many of those moves stepped onto an already-Mowed tile. */
  wasted: number;
  /** True when no Grass or TallGrass remains after the applied moves. */
  complete: boolean;
}

/**
 * Replay a full move sequence against a level from its start state.
 * `moves` are directions ('U' | 'D' | 'L' | 'R'); see `directionsToPath` /
 * `pathToDirections` for converting to and from explicit cell paths.
 * Replay stops at the first illegal move: `moves`/`wasted`/`complete` then
 * describe the state reached just before it, and `illegalReason` names the
 * offending move (1-based) and why it was rejected.
 */
export function replay(level: Level, moves: readonly Direction[]): ReplayResult {
  const fences = fenceSet(level);
  let state = createBoardState(level);
  let wasted = 0;
  for (let i = 0; i < moves.length; i++) {
    const result = applyMove(level, state, moves[i]!, fences);
    if (!result.legal) {
      return {
        legal: false,
        illegalReason: `move ${i + 1} (${String(moves[i])}) ${result.reason}`,
        moves: i,
        wasted,
        complete: isComplete(state.grid),
      };
    }
    state = result.state;
    if (result.wasted) wasted++;
  }
  return {
    legal: true,
    moves: moves.length,
    wasted,
    complete: isComplete(state.grid),
  };
}
