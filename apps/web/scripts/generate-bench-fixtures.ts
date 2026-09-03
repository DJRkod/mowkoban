/* Regenerates src/bench/fixtures.generated.json — the boards the admin bench
 * can summon. Run with tsx, e.g.:
 *   pnpm --filter @mowkoban/pipeline exec tsx <repo>/apps/web/scripts/generate-bench-fixtures.ts
 *
 * WHY A BUILD-TIME SCRIPT AND NOT A GENERATOR IN THE BROWSER.
 * scripts/bundle-guard.mjs fails any build whose output contains generateLevel,
 * attachLoops, splitmix32 or levelSignature, or whose source maps reach into
 * game-core's generate/, difficulty/, signature or validate modules. That guard
 * defends the cardinal rule that no solution data ships to a client, and the
 * bench's files are publicly fetchable, so the bench is a client. Baking the
 * boards here keeps the generator out of both bundles while still giving the
 * bench every size the calendar can serve — including the 16x16 that production
 * will not serve until a fifth Sunday.
 *
 * The emitted boards carry their own optimal move counts and routes. That is
 * harmless: these are not calendar puzzles, so there is no dated result for
 * anyone to spoil. The bench's fake backend still hands the app only the
 * stripped level, exactly as the dev mock does.
 *
 * Seeds are fixed, so a regeneration produces a reviewable diff rather than
 * noise. Change SEED_BASE only when you actually want different boards.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateLevel } from '../../../packages/game-core/src/generate/index.ts';

/** 6x6 through 16x16 — every size sizeForDate can produce. Monday..Saturday
 * are weekday+6, and Sundays run 12x12..16x16 by which Sunday of the month the
 * date is; a month has at most five, so 16 is the ceiling by construction. */
const SIZES = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] as const;

/* Deliberately NOT one of production's four PROFILE_VARIANTS
 * (services/pipeline/src/generate.ts: 0.85/2, 0.7/4, 0.9/6, 0.75/8). The
 * numbers sit between them so a bench board looks like a plausible board while
 * never coinciding with a banked one -- these ship publicly with their optimal
 * routes, and a bench board that happened to match a real one would hand over
 * a real puzzle's solution. */
const DENSITY = 0.85;
const TALL_GRASS = 4;

const SEED_BASE = 20260901;

const here = path.dirname(fileURLToPath(import.meta.url));
const outFile = path.join(here, '..', 'src', 'bench', 'fixtures.generated.json');

const boards: Record<string, unknown> = {};
for (const size of SIZES) {
  const seed = SEED_BASE + size;
  const generated = generateLevel(size, size, DENSITY, TALL_GRASS, { seed });
  boards[String(size)] = {
    seed,
    level: generated.level,
    optimalMoves: generated.optimalMoves,
    /* Kept so the bench can draw an optimal route on a finished board, the
     * same affordance a real archived date has. Never handed to the app as
     * part of a puzzle payload. */
    directions: generated.solution.directions,
  };
}

mkdirSync(path.dirname(outFile), { recursive: true });
writeFileSync(outFile, `${JSON.stringify({ seedBase: SEED_BASE, density: DENSITY, tallGrass: TALL_GRASS, boards }, null, 2)}\n`);

for (const size of SIZES) {
  const board = boards[String(size)] as { optimalMoves: number; level: { fences: unknown[] } };
  console.log(`bench fixture ${size}x${size}: optimal ${board.optimalMoves}, fences ${board.level.fences.length}`);
}
console.log(`written: ${path.relative(process.cwd(), outFile)}`);
