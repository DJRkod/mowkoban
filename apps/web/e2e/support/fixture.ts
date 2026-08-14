/* Fixture accessors for the e2e specs (written by global-setup.ts). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Level } from '@mowkoban/game-core/engine';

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

/** The client-local ISO date, matching the app's dateForToday(). */
export function localToday(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** The ISO date `days` before the client-local today (DST-safe via UTC math). */
export function localDaysAgo(days: number): string {
  const [y, m, d] = localToday().split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! - days)).toISOString().slice(0, 10);
}
