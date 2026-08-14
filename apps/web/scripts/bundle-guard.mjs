/* U18 bundle guard — run after `pnpm --filter @mowkoban/web build`:
 *
 *   (a) Performance budget: the total gzipped size of the INITIAL JS the shell
 *       loads (every script src / modulepreload in dist/index.html) must stay
 *       under 50 KB (plan: "shell < 50KB gzipped JS").
 *   (b) KTD1 bundle-analysis assertion: no generator or signature code ships
 *       to the client. Checked two ways:
 *         - the dist JS contains none of the generator/signature identifiers
 *           ('generateLevel', 'attachLoops', 'splitmix32', 'levelSignature'),
 *         - no source map's `sources` reaches into game-core's generate/,
 *           difficulty/, or signature module (robust against minification
 *           renaming the identifiers away).
 *
 * Exit code 0 when every assertion holds; 1 with a report otherwise.
 */
/* global console, process */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const here = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(here, '..', 'dist');

const GZIP_BUDGET_BYTES = 50 * 1024;

/** Identifiers exported by game-core's generator/signature source (KTD1). */
const FORBIDDEN_IDENTIFIERS = ['generateLevel', 'attachLoops', 'splitmix32', 'levelSignature'];

/** Source-map paths that must never appear in client bundles. */
const FORBIDDEN_SOURCE_PATTERNS = [
  /game-core\/src\/generate\//,
  /game-core\/src\/difficulty\//,
  /game-core\/src\/signature\.ts$/,
  /game-core\/src\/validate\.ts$/,
];

const failures = [];

if (!existsSync(path.join(dist, 'index.html'))) {
  console.error('bundle-guard: dist/index.html not found — run the build first.');
  process.exit(1);
}

// ---- (a) initial-entry gzip budget ----------------------------------------
const html = readFileSync(path.join(dist, 'index.html'), 'utf8');
const initialJs = [
  ...html.matchAll(/<script[^>]+src="\/?([^"]+\.js)"/g),
  ...html.matchAll(/<link[^>]+rel="modulepreload"[^>]+href="\/?([^"]+\.js)"/g),
].map((m) => m[1]);

if (initialJs.length === 0) failures.push('no initial JS entries found in dist/index.html');

let totalGzip = 0;
for (const rel of new Set(initialJs)) {
  const bytes = readFileSync(path.join(dist, rel));
  const gz = gzipSync(bytes, { level: 9 }).length;
  totalGzip += gz;
  console.log(`bundle-guard: ${rel}  ${bytes.length} B raw, ${gz} B gzip`);
}
console.log(
  `bundle-guard: initial JS total ${totalGzip} B gzip (budget ${GZIP_BUDGET_BYTES} B)`,
);
if (totalGzip >= GZIP_BUDGET_BYTES) {
  failures.push(
    `initial JS gzip total ${totalGzip} B is not under the ${GZIP_BUDGET_BYTES} B budget`,
  );
}

// ---- (b) generator/signature code must not ship ---------------------------
const allJs = [];
for (const entry of readdirSync(dist, { recursive: true })) {
  const rel = String(entry);
  if (rel.endsWith('.js')) allJs.push(rel);
}

for (const rel of allJs) {
  const code = readFileSync(path.join(dist, rel), 'utf8');
  for (const identifier of FORBIDDEN_IDENTIFIERS) {
    if (code.includes(identifier)) {
      failures.push(`forbidden identifier '${identifier}' found in dist/${rel}`);
    }
  }
  const mapPath = path.join(dist, `${rel}.map`);
  if (existsSync(mapPath)) {
    const map = JSON.parse(readFileSync(mapPath, 'utf8'));
    for (const source of map.sources ?? []) {
      const normalized = String(source).replace(/\\/g, '/');
      for (const pattern of FORBIDDEN_SOURCE_PATTERNS) {
        if (pattern.test(normalized)) {
          failures.push(`generator/signature source '${source}' bundled into dist/${rel}`);
        }
      }
    }
  }
}
console.log(`bundle-guard: scanned ${allJs.length} JS file(s) for generator/signature code`);

// ---- verdict ---------------------------------------------------------------
if (failures.length > 0) {
  console.error('\nbundle-guard FAILED:');
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}
console.log('bundle-guard: OK');
