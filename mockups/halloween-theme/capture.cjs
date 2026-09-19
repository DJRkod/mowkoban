/* Renders the four theme-reach variants and asserts each one actually differs
 * in the way its label claims. A mockup that cannot fail proves nothing, so
 * every check below is written to redden if the variant is wrong — not merely
 * to confirm the page loaded.
 *
 * Playwright is a devDependency of apps/web, so resolve it from there rather
 * than from this directory (mockups/ has no node_modules). */
/* The identifiers named in the eslint directive below are NOT Node globals.
 * They appear inside callbacks handed to Playwright's evaluate and $$eval,
 * which serialize the function and run it in the PAGE, so they resolve
 * against the browser at runtime. The shared mockups cjs lint override gives
 * this file Node globals only, which is correct for everything outside those
 * callbacks, so they are declared here rather than widened into the shared
 * config where they would hide real Node mistakes in sibling scripts. */
/* global document, window, getComputedStyle */
const { chromium } = require(require('node:path').resolve(
  __dirname, '../../apps/web/node_modules/@playwright/test',
));
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const fs = require('node:fs');

const DIR = __dirname;
const url = (f, q) => pathToFileURL(path.join(DIR, f)).href + (q ? '?' + q : '');

const VARIANTS = [
  { v: 0, name: '00-current',       halloween: false, canvas: false, accent: false },
  { v: 1, name: '01-tiles-only',    halloween: true,  canvas: false, accent: false },
  { v: 2, name: '02-tiles-tints',   halloween: true,  canvas: true,  accent: false },
  { v: 3, name: '03-full-chrome',   halloween: true,  canvas: true,  accent: true  },
];

const token = (page, name) => page.evaluate(
  (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(),
  name,
);

(async () => {
  const browser = await chromium.launch({ args: ['--allow-file-access-from-files'] });
  const problems = [];
  const baseline = {};

  const ctx = await browser.newContext({
    viewport: { width: 430, height: 880 },
    deviceScaleFactor: 2,
    colorScheme: 'light',
  });
  const p = await ctx.newPage();
  p.on('console', (m) => { if (m.type() === 'error') problems.push(`console error: ${m.text()}`); });
  p.on('requestfailed', (r) => problems.push(`failed request: ${r.url().split('/').slice(-2).join('/')}`));

  for (const spec of VARIANTS) {
    await p.goto(url('variant.html', `v=${spec.v}`));
    await p.waitForSelector('.board__player');

    const tag = `v${spec.v}`;

    // --- the picker is present and reflects exactly one active theme --------
    const buttons = await p.locator('.topbar__themes button').count();
    if (buttons !== 2) problems.push(`${tag}: picker has ${buttons} buttons, expected 2`);
    const pressed = await p.locator('.topbar__themes button[aria-pressed="true"]').count();
    if (pressed !== 1) problems.push(`${tag}: ${pressed} themes marked active, expected exactly 1`);
    const activeLabel = await p.locator('.topbar__themes button[aria-pressed="true"]')
      .getAttribute('aria-label');
    const wantActive = spec.halloween ? 'Halloween' : 'PH Theme';
    if (activeLabel !== wantActive) problems.push(`${tag}: active theme is "${activeLabel}", expected "${wantActive}"`);

    // --- art actually comes from the right theme ---------------------------
    const arts = await p.$$eval('.tile, .board__player, .board__fence', (els) =>
      els.map((e) => getComputedStyle(e).backgroundImage));
    if (arts.some((a) => !a || a === 'none')) {
      problems.push(`${tag}: ${arts.filter((a) => !a || a === 'none').length} element(s) rendered no sprite`);
    }
    const fromHalloween = arts.filter((a) => a.includes('/halloween-theme/art/')).length;
    const fromPh = arts.filter((a) => a.includes('/public/tiles/')).length;
    if (spec.halloween && fromPh > 0) problems.push(`${tag}: ${fromPh} sprite(s) still loaded from PH's art`);
    if (!spec.halloween && fromHalloween > 0) problems.push(`${tag}: ${fromHalloween} sprite(s) loaded Halloween art on the reference variant`);

    // --- variant counts respect the theme, not a global -------------------
    // The whole contract change is that a theme declares its own counts. If a
    // global leaked back in, the Halloween board would ask for mowed4/rock2.
    const used = await p.$$eval('.tile', (els) => els.map((e) => ({
      state: e.dataset.state, n: Number(e.dataset.variant),
    })));
    const maxMowed = Math.max(...used.filter((u) => u.state === 'mowed').map((u) => u.n));
    const maxRock = Math.max(...used.filter((u) => u.state === 'rock').map((u) => u.n));
    const wantMowed = spec.halloween ? 3 : 4;
    const wantRock = spec.halloween ? 1 : 2;
    if (maxMowed > wantMowed) problems.push(`${tag}: rolled mowed${maxMowed}, but this theme provides ${wantMowed}`);
    if (maxRock > wantRock) problems.push(`${tag}: rolled rock${maxRock}, but this theme provides ${wantRock}`);

    // --- the palette differs exactly as the variant's label claims --------
    const bg = await token(p, '--color-bg');
    const accent = await token(p, '--color-accent');
    const tileBase = await token(p, '--tile-base');
    if (spec.v === 0) {
      Object.assign(baseline, { bg, accent, tileBase });
    } else {
      const bgMoved = bg !== baseline.bg;
      const accentMoved = accent !== baseline.accent;
      if (spec.canvas !== bgMoved) {
        problems.push(`${tag}: --color-bg ${bgMoved ? 'changed' : 'unchanged'}, expected ${spec.canvas ? 'changed' : 'unchanged'}`);
      }
      if (spec.accent !== accentMoved) {
        problems.push(`${tag}: --color-accent ${accentMoved ? 'changed' : 'unchanged'}, expected ${spec.accent ? 'changed' : 'unchanged'}`);
      }
      // v1 must be art-only: if tile-base moved too, the variants aren't separable.
      if (!spec.canvas && tileBase !== baseline.tileBase) {
        problems.push(`${tag}: --tile-base changed on an art-only variant`);
      }
    }

    // --- the fence stand-in is declared, not silent -----------------------
    const standIns = await p.locator('.board__fence[data-stand-in="true"]').count();
    if (spec.halloween && standIns !== 2) {
      problems.push(`${tag}: ${standIns} fence stand-ins, expected 2 until #62 lands`);
    }
    if (!spec.halloween && standIns !== 0) {
      problems.push(`${tag}: reference variant used ${standIns} stand-in fence(s)`);
    }

    await p.screenshot({ path: path.join(DIR, `${spec.name}.png`), fullPage: true });
  }
  await ctx.close();

  // --- contact sheets, light and dark -----------------------------------
  for (const scheme of ['light', 'dark']) {
    const c = await browser.newContext({
      viewport: { width: 1840, height: 1120 },
      deviceScaleFactor: 1,
      colorScheme: scheme,
    });
    const cp = await c.newPage();
    await cp.goto(url('index.html'));
    await cp.waitForTimeout(1200);
    const frames = cp.frames().filter((f) => f !== cp.mainFrame());
    if (frames.length !== 4) problems.push(`contact sheet (${scheme}): ${frames.length} frames, expected 4`);
    for (const f of frames) {
      const tiles = await f.locator('.tile').count().catch(() => 0);
      if (tiles !== 64) problems.push(`contact sheet (${scheme}): a frame rendered ${tiles} tiles, expected 64`);
      /* The controls are where v2 and v3 differ, so a pane that clips them
       * answers nothing. Assert the primary button is inside the frame. */
      const btn = await f.locator('.pill--primary').boundingBox().catch(() => null);
      const frameH = await f.evaluate(() => window.innerHeight).catch(() => 0);
      if (!btn) problems.push(`contact sheet (${scheme}): a frame has no primary control`);
      else if (btn.y + btn.height > frameH) {
        problems.push(`contact sheet (${scheme}): controls clipped — button ends at ${Math.round(btn.y + btn.height)}px in a ${frameH}px frame`);
      }
    }
    await cp.screenshot({
      path: path.join(DIR, scheme === 'light' ? 'contact-sheet.png' : 'contact-sheet-dark.png'),
      fullPage: true,
    });
    await c.close();
  }

  await browser.close();
  const written = fs.readdirSync(DIR).filter((f) => f.endsWith('.png')).sort();
  console.log('PNGs written:\n  ' + written.join('\n  '));
  console.log(problems.length ? '\nFAILED CHECKS:\n  ' + problems.join('\n  ') : '\nAll state checks passed.');
  process.exit(problems.length ? 1 : 0);
})();
