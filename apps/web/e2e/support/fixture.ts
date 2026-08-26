/* Fixture accessors for the e2e specs (written by global-setup.ts). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Level } from '@mowkoban/game-core/engine';
import { currentPuzzleDate } from '../../src/attempt/date';

export interface Fixture {
  level: Level;
  /** The known optimal solution the specs replay. Also what the mocked
   * GET /solution serves once a date has a recorded result, matching the
   * server: the same route the bank stored is the one revealed. */
  directions: ('U' | 'D' | 'L' | 'R')[];
  optimalMoves: number;
}

const here = path.dirname(fileURLToPath(import.meta.url));

let cached: Fixture | undefined;

export function loadFixture(): Fixture {
  cached ??= JSON.parse(
    readFileSync(path.join(here, '..', '.generated', 'fixture.json'), 'utf8'),
  ) as Fixture;
  return cached;
}

/** The current puzzle date — the app's own currentPuzzleDate(), reused, so
 * the mock layer serves whatever the app actually asks for. */
export { currentPuzzleDate };

/** The ISO date `days` before the current puzzle date (DST-safe via UTC math). */
export function localDaysAgo(days: number): string {
  const [y, m, d] = currentPuzzleDate().split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - days)).toISOString().slice(0, 10);
}
