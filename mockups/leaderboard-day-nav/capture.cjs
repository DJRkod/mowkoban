/* Playwright is a devDependency of apps/web, so resolve it from there
 * rather than from this directory (mockups/ has no node_modules). */
const { chromium } = require(require('node:path').resolve(
  __dirname, '../../apps/web/node_modules/@playwright/test',
));
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');

const DIR = __dirname;
const url = (f, q) => pathToFileURL(path.join(DIR, f)).href + (q ? '?' + q : '');

const VARIANTS = [
  '01-header-rail', '02-destination-pills', '03-edge-chevrons',
  '04-bottom-action-row', '05-breadcrumb-strip', '06-segmented-stepper',
];

const PAST = '2026-09-04';   // a day you played: both controls present
const NOW  = '2026-09-05';   // the current puzzle: Next absent
const GAP  = '2026-09-03';   // a day you skipped: gated board

(async () => {
  const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
  const problems = [];

  // --- per-variant phone captures -----------------------------------------
  const phone = await browser.newContext({
    viewport: { width: 390, height: 760 },
    deviceScaleFactor: 2,
    colorScheme: 'light',
  });
  const p = await phone.newPage();

  for (let i = 0; i < VARIANTS.length; i++) {
    for (const [date, suffix] of [[PAST, ''], [NOW, '-current']]) {
      await p.goto(url('variant.html', `v=${i + 1}&d=${date}`));
      await p.waitForSelector('.friends__list');
      const nextCount = await p.locator('[data-nav="next"]').count();
      if (date === NOW && nextCount > 0) problems.push(`v${i + 1}: Next control still present on the current puzzle`);
      if (date === PAST && nextCount === 0) problems.push(`v${i + 1}: Next control missing on a past day`);
      await p.screenshot({ path: path.join(DIR, `${VARIANTS[i]}${suffix}.png`), fullPage: true });
    }
  }

  // the gated board, identical across variants — captured once
  await p.goto(url('variant.html', `v=1&d=${GAP}`));
  await p.waitForSelector('[data-testid="gated-notice"]');
  const leaked = await p.locator('.friends__result, .friends__late, .friends__unplayed').count();
  if (leaked > 0) problems.push(`gated board leaked ${leaked} board field(s)`);
  await p.screenshot({ path: path.join(DIR, 'gated-board.png'), fullPage: true });

  // the floor: Prev must be gone
  await p.goto(url('variant.html', 'v=1&d=2026-08-17'));
  await p.waitForSelector('.friends__list');
  if (await p.locator('[data-nav="prev"]').count() > 0) problems.push('v1: Prev control still present at the archive floor');
  await p.screenshot({ path: path.join(DIR, 'archive-floor.png'), fullPage: true });
  await phone.close();

  // --- contact sheets ------------------------------------------------------
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({
      viewport: { width: 1400, height: 1200 },
      deviceScaleFactor: 1,
      colorScheme: scheme,
    });
    const cp = await ctx.newPage();
    await cp.goto(url('index.html'));
    await cp.waitForTimeout(1200);
    const frames = cp.frames().filter((f) => f !== cp.mainFrame());
    if (frames.length !== 6) problems.push(`contact sheet (${scheme}): ${frames.length} frames, expected 6`);
    for (const f of frames) {
      const n = await f.locator('.friends__row').count().catch(() => 0);
      if (n === 0) problems.push(`contact sheet (${scheme}): a frame rendered no rows`);
    }
    await cp.screenshot({
      path: path.join(DIR, scheme === 'light' ? 'contact-sheet.png' : 'contact-sheet-dark.png'),
      fullPage: true,
    });
    await ctx.close();
  }

  await browser.close();
  const written = fs.readdirSync(DIR).filter((f) => f.endsWith('.png')).sort();
  console.log('PNGs written:\n  ' + written.join('\n  '));
  console.log(problems.length ? '\nFAILED CHECKS:\n  ' + problems.join('\n  ') : '\nAll state checks passed.');
  process.exit(problems.length ? 1 : 0);
})();
