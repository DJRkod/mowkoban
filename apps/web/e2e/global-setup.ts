/* Global setup for the U18 e2e suite: generates the fixture level with a
 * FIXED seed via @mowkoban/game-core and writes it to
 * e2e/.generated/fixture.json — the stripped Level for the /puzzles mock,
 * plus the known solution the specs replay. The solution never travels over
 * the mocked network (the hidden-par rule holds even in tests).
 *
 * The production build itself runs in the webServer command (see
 * playwright.config.ts): Playwright launches the webServer before globalSetup.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateLevel } from '@mowkoban/game-core/generate';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Fixed seed: same fixture level (and solution) on every run. */
export const FIXTURE_SEED = 20260814;

export default function globalSetup(): void {
  const generated = generateLevel(5, 5, 0.8, 1, { seed: FIXTURE_SEED });
  const out = {
    /** What /puzzles/YYYY-MM-DD.json serves: the stripped Level only. */
    level: generated.level,
    /** Test-side knowledge, never served: the optimal move sequence. */
    directions: generated.solution.directions,
    optimalMoves: generated.optimalMoves,
  };
  const dir = path.join(here, '.generated');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'fixture.json'), JSON.stringify(out, null, 2));
}
