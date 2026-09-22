/* Renders the 31 October board in both themes.
 *
 * Renders, does not draw. It boots the real Vite DEV server, navigates to the
 * real app, and then replaces the play surface with this board — so the tile CSS,
 * the sprites, the theme tokens and the fonts are all the product's own, and the
 * Halloween theme is applied by the app's own registry rather than by copied hex
 * values. Never `vite preview`: that rebuilds dist/ and overwrites the deployed
 * bundle (docs/runbook.md section 7, AGENTS.md).
 *
 * Every check below is written to redden if the render is wrong rather than
 * merely to confirm the page loaded. A mockup that cannot fail proves nothing.
 *
 * Playwright is a devDependency of apps/web, so resolve it from there — mockups/
 * has no node_modules of its own.
 */
/* The identifiers in the eslint directive below are NOT Node globals. They appear
 * inside callbacks handed to Playwright's evaluate, which serializes the function
 * and runs it in the PAGE, so they resolve against the browser at runtime. */
/* global document, getComputedStyle */
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { chromium } = require(
  path.resolve(__dirname, '../../apps/web/node_modules/@playwright/test'),
);

const DIR = __dirname;
const WEB = path.resolve(DIR, '../../apps/web');
const PORT = 4188;
const ORIGIN = `http://localhost:${PORT}`;

const board = JSON.parse(fs.readFileSync(path.join(DIR, 'board.json'), 'utf8'));

/** Deterministic per-cell rolls, so both themes resolve variants from the SAME
 * fractions — which is what the shipped board does, and what makes the two
 * renders comparable rather than two different random lawns. A fixed generator
 * also means re-running this script reproduces the images byte-for-byte. */
function rolls(rows, cols) {
  let seed = 0x9e3779b9;
  const out = [];
  for (let r = 0; r < rows; r += 1) {
    const row = [];
    for (let c = 0; c < cols; c += 1) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      row.push(seed / 0x100000000);
    }
    out.push(row);
  }
  return out;
}

/* Four renders, not two. Each theme ships a light and a dark palette and the
 * viewer's OS setting picks between them, so a single screenshot per theme would
 * show half of what actually reaches players — and for Halloween the DARK one is
 * the variant the mockups settled on. */
const THEMES = [
  { id: 'ph', scheme: 'light', file: '01-ph-light', label: 'PH — light' },
  { id: 'ph', scheme: 'dark', file: '02-ph-dark', label: 'PH — dark' },
  { id: 'halloween', scheme: 'light', file: '03-halloween-light', label: 'Halloween — light' },
  { id: 'halloween', scheme: 'dark', file: '04-halloween-dark', label: 'Halloween — dark' },
];

async function waitForServer(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`dev server did not answer at ${url}`);
}

(async () => {
  const problems = [];
  const measurements = {};

  const server = spawn('pnpm', ['exec', 'vite', '--port', String(PORT), '--strictPort'], {
    cwd: WEB,
    stdio: 'ignore',
    shell: true,
  });

  let browser;
  try {
    await waitForServer(ORIGIN, 60_000);
    browser = await chromium.launch();

    for (const theme of THEMES) {
      // A real phone viewport: this board is played on a phone, and a 12x12 lawn
      // there is the case worth looking at.
      const page = await browser.newPage({
        viewport: { width: 412, height: 915 },
        colorScheme: theme.scheme,
      });
      await page.goto(ORIGIN, { waitUntil: 'load' });
      // The registry populates at import; wait until the theme actually exists
      // before asking for it, or the attribute would apply with no CSS behind it.
      await page.waitForFunction(
        () => document.querySelector("style[data-theme-css='halloween']") !== null,
        undefined,
        { timeout: 20_000 },
      );

      const result = await page.evaluate(
        ({ lvl, themeId, rollGrid }) => {
          // Apply the theme the way the app does: one attribute on the root.
          if (themeId === 'ph') document.documentElement.removeAttribute('data-theme');
          else document.documentElement.setAttribute('data-theme', themeId);

          /* The ACTIVE theme's own variant counts — the U1 contract, read from the
           * CSS rather than hardcoded so this render cannot claim a count the
           * theme does not actually provide.
           *
           * Scoped to the theme, which is the whole point and was wrong on the
           * first attempt: scanning every stylesheet finds tiles.css's
           * `.tile--mowed-4` whatever theme is active, so Halloween reported four
           * mowed drawings instead of three. The default theme IS the unscoped
           * rules; every other theme declares only what it provides, inside its
           * own `[data-theme='id']` block. */
          const selectorsInSheets = () => {
            const out = [];
            for (const sheet of document.styleSheets) {
              let rules;
              try {
                rules = sheet.cssRules;
              } catch {
                continue;
              }
              for (const rule of rules) {
                if (rule.selectorText) out.push(rule.selectorText);
              }
            }
            return out;
          };
          /* Quote-normalised: the CSSOM re-serialises `[data-theme='halloween']`
           * with double quotes, so comparing against the source spelling finds
           * nothing and silently reports one variant. */
          const norm = (sel) => sel.replace(/["']/g, '').replace(/\s+/g, ' ').trim();
          const selectors = selectorsInSheets().flatMap((sel) => sel.split(',').map(norm));
          const scope = themeId === 'ph' ? '' : `[data-theme=${themeId}] `;
          const declares = (cls) => selectors.includes(norm(`${scope}${cls}`));

          const counts = {};
          for (const state of ['mowed', 'grass', 'tallgrass', 'rock']) {
            let n = 1;
            while (declares(`.tile--${state}-${n + 1}`)) n += 1;
            counts[state] = n;
          }

          const CSS_STATE = { Rock: 'rock', Mowed: 'mowed', Grass: 'grass', TallGrass: 'tallgrass' };

          /* Replace only the CONTENT region, keeping the app's shell.
           *
           * The lawn's width is derived from its own container's HEIGHT
           * (board.css, 100cqh), and that only resolves when the shell is pinned
           * to the viewport — which shell.css does via
           * `.shell:has(.attempt__active, …)`. Emptying #root instead removes the
           * shell, leaves the 1fr row indefinite, and the lawn collapses to
           * nothing. So the board goes inside a section carrying the real
           * playing-surface class, which is also what makes the two flex rules in
           * shell.css apply exactly as they do in the app. */
          const content = document.querySelector('main.content');
          content.innerHTML = '';
          const surface = document.createElement('div');
          const section = document.createElement('section');
          section.className = 'attempt attempt__active';
          const play = document.createElement('div');
          play.className = 'board-play';

          const frame = document.createElement('div');
          frame.className = 'board-frame';
          const lawn = document.createElement('div');
          lawn.className = 'board';
          lawn.style.setProperty('--rows', String(lvl.size.rows));
          lawn.style.setProperty('--cols', String(lvl.size.cols));

          lvl.grid.forEach((gridRow, r) => {
            const rowEl = document.createElement('div');
            rowEl.className = 'board__row';
            gridRow.forEach((tile, c) => {
              const cell = document.createElement('div');
              cell.className = 'board__cell';
              const state = CSS_STATE[tile];
              const variant = 1 + Math.floor(rollGrid[r][c] * counts[state]);
              const tileEl = document.createElement('div');
              tileEl.className =
                variant > 1 ? `tile tile--${state} tile--${state}-${variant}` : `tile tile--${state}`;
              cell.appendChild(tileEl);
              rowEl.appendChild(cell);
            });
            lawn.appendChild(rowEl);
          });

          // Fences: a pair of half-sprites meeting on the shared grid line, the
          // way Board.tsx renders them.
          for (const [a, b] of lvl.fences) {
            const horizontal = a.col === b.col;
            const place = (cellRef, side) => {
              const el = document.createElement('div');
              el.className = `board__fence board__fence--${side}`;
              el.style.top = `${(cellRef.row / lvl.size.rows) * 100}%`;
              el.style.left = `${(cellRef.col / lvl.size.cols) * 100}%`;
              lawn.appendChild(el);
            };
            place(a, horizontal ? 'bottom' : 'right');
            place(b, horizontal ? 'top' : 'left');
          }

          const player = document.createElement('div');
          player.className = 'board__player board__player--d';
          player.style.transform = `translate(${lvl.start.col * 100}%, ${lvl.start.row * 100}%)`;
          lawn.appendChild(player);

          frame.appendChild(lawn);
          play.appendChild(frame);
          section.appendChild(play);
          surface.appendChild(section);
          content.appendChild(surface);

          const rect = lawn.getBoundingClientRect();
          const tileRect = lawn.querySelector('.tile').getBoundingClientRect();
          const styles = getComputedStyle(document.documentElement);
          return {
            counts,
            lawn: { w: Math.round(rect.width), h: Math.round(rect.height) },
            tile: { w: +tileRect.width.toFixed(1), h: +tileRect.height.toFixed(1) },
            tokens: {
              bg: styles.getPropertyValue('--color-bg').trim(),
              accent: styles.getPropertyValue('--color-accent').trim(),
              tileBase: styles.getPropertyValue('--tile-base').trim(),
            },
            /* Kept so a count mismatch is debuggable from the failure output
             * rather than needing another render run. */
            sawMowedSelectors: selectors.filter((sel) => sel.includes('.tile--mowed')).slice(0, 8),
            rockSprite: getComputedStyle(lawn.querySelector('.tile--rock')).backgroundImage,
            tallSprite: getComputedStyle(lawn.querySelector('.tile--tallgrass')).backgroundImage,
          };
        },
        { lvl: board.level, themeId: theme.id, rollGrid: rolls(board.level.size.rows, board.level.size.cols) },
      );

      measurements[theme.file] = result;

      // Falsifiable checks: each of these reddens if the render is wrong.
      const wantsHalloweenArt = theme.id === 'halloween';
      if (result.rockSprite.includes('/tiles/halloween/') !== wantsHalloweenArt) {
        problems.push(`${theme.file}: rock sprite is ${result.rockSprite}, wrong theme's art`);
      }
      if (result.tallSprite.includes('/tiles/halloween/') !== wantsHalloweenArt) {
        problems.push(`${theme.file}: tall grass sprite is ${result.tallSprite}`);
      }
      const expectedMowed = wantsHalloweenArt ? 3 : 4;
      if (result.counts.mowed !== expectedMowed) {
        problems.push(
          `${theme.file}: read ${result.counts.mowed} mowed variants, expected ${expectedMowed}` +
            ` (selectors seen: ${JSON.stringify(result.sawMowedSelectors)})`,
        );
      }
      if (result.lawn.w < 200) {
        problems.push(`${theme.file}: lawn collapsed to ${result.lawn.w}px wide`);
      }

      await page.locator('.board').screenshot({ path: path.join(DIR, `${theme.file}.png`) });
      await page.close();
    }

    // Contact sheet: the two lawns side by side at the same scale, which is the
    // only way to judge whether the face reads as well in one as the other.
    const sheet = await browser.newPage({ viewport: { width: 900, height: 980 } });
    /* The images are embedded as data URIs rather than referenced by filename.
     * `setContent` gives the document no URL, so a relative `src` resolves
     * against nothing and every panel renders blank — which is exactly what the
     * first version of this sheet produced. */
    const embed = (file) =>
      'data:image/png;base64,' +
      fs.readFileSync(path.join(DIR, file + '.png')).toString('base64');
    await sheet.setContent(
      `<body style="margin:0;display:grid;grid-template-columns:1fr 1fr;gap:16px;padding:16px;background:#777;font:12px system-ui">
         ${THEMES.map(
           (t) =>
             `<figure style="margin:0;text-align:center;color:#fff">
                <img src="${embed(t.file)}" style="width:100%;image-rendering:pixelated">
                <figcaption style="padding-top:8px">${t.label}</figcaption>
              </figure>`,
         ).join('')}
       </body>`,
    );
    await sheet.screenshot({ path: path.join(DIR, 'contact-sheet.png'), fullPage: true });
    await sheet.close();

    fs.writeFileSync(
      path.join(DIR, 'measurements.json'),
      JSON.stringify(measurements, null, 2) + '\n',
    );
  } finally {
    if (browser) await browser.close();
    server.kill();
  }

  if (problems.length) {
    console.error('RENDER PROBLEMS:');
    for (const p of problems) console.error('  - ' + p);
    process.exit(1);
  }
  console.log('rendered both themes; measurements in measurements.json');
  for (const [id, m] of Object.entries(measurements)) {
    console.log(
      `  ${id.padEnd(10)} lawn ${m.lawn.w}x${m.lawn.h}  tile ${m.tile.w}px  ` +
        `variants mowed=${m.counts.mowed} rock=${m.counts.rock}  bg ${m.tokens.bg}`,
    );
  }
})();
