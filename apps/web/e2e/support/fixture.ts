/* Fixture accessors for the e2e specs (written by global-setup.ts). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Level } from '@mowkoban/game-core/engine';
import { dateForToday } from '../../src/attempt/date';

export interface Fixture {
  level: Level;
  /** The known optimal solution the specs replay (never served over mocks). */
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

/** The client-local ISO date — the app's own dateForToday(), reused. */
export { dateForToday as localToday };

/** The ISO date `days` before the client-local today (DST-safe via UTC math). */
export function localDaysAgo(days: number): string {
  const [y, m, d] = dateForToday().split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - days)).toISOString().slice(0, 10);
}
