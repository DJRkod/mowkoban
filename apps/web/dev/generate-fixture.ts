/* Regenerates dev/fixture.json (the dev-mock lawn). Run with tsx, e.g.:
 *   pnpm --filter @mowkoban/pipeline exec tsx <repo>/apps/web/dev/generate-fixture.ts
 * Change the seed or shape here for a different dev layout. */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateLevel } from '../../../packages/game-core/src/generate/index.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const generated = generateLevel(6, 6, 0.7, 3, { seed: 20260814 });
mkdirSync(here, { recursive: true });
writeFileSync(
  path.join(here, 'fixture.json'),
  JSON.stringify(
    {
      level: generated.level,
      optimalMoves: generated.optimalMoves,
      /* Dev-mock only: lets the mock /solution endpoint serve the optimal
       * route for ARCHIVED dates (production never ships this to clients
       * for days that are still submittable). */
      directions: generated.solution.directions,
    },
    null,
    2,
  ),
);
console.log(`fixture.json written: ${generated.level.size.rows}x${generated.level.size.cols}, optimal ${generated.optimalMoves}, fences ${generated.level.fences.length}`);
