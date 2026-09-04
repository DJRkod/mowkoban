/* Global setup for the U18 e2e suite: generates the fixture level with a
 * FIXED seed via @mowkoban/game-core and writes it to
 * e2e/.generated/fixture.json — the stripped Level for the /puzzles mock,
 * plus the known solution the specs replay. The solution never travels over
 * the mocked network (the hidden-par rule holds even in tests).
 *
 * The production build itself runs in the webServer command (see
 * playwright.config.ts): Playwright launches the webServer before globalSetup.
 */
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateLevel } from '@mowkoban/game-core/generate';
import { SHORT_VIEWPORT_SPECS } from '../playwright.shared';

const here = path.dirname(fileURLToPath(import.meta.url));

/** Fixed seed: same fixture level (and solution) on every run. */
export const FIXTURE_SEED = 20260814;

/**
 * Every short-viewport glob must still match a spec.
 *
 * A glob survives a suffix rename where an exact filename did not, which is
 * why `SHORT_VIEWPORT_SPECS` holds globs — but it does not survive renaming
 * the spec outright, and Playwright errors only when a whole RUN finds no
 * tests, never when one PROJECT finds none. So dropping all four
 * short-viewport projects to zero tests still exits 0, and the layout guards
 * vanish with nothing to say so. That failure has happened here before; this
 * is the assertion that makes it loud.
 */
function assertShortViewportGlobsMatch(): void {
  const specs = readdirSync(here).filter((f) => f.endsWith('.spec.ts'));
  for (const glob of SHORT_VIEWPORT_SPECS) {
    const stem = glob.replace('**/', '').replace('*.spec.ts', '');
    if (!specs.some((f) => f.startsWith(stem))) {
      throw new Error(
        `short-viewport glob "${glob}" matched no spec in e2e/ — the four short-viewport ` +
          'projects would run zero tests and the suite would still exit 0. Update ' +
          'SHORT_VIEWPORT_SPECS in playwright.shared.ts, or restore the spec.',
      );
    }
  }
}

export default function globalSetup(): void {
  assertShortViewportGlobsMatch();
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
