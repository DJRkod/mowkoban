/* U6: the Archive row's standings panel, in a real browser.
 *
 * The jsdom suite (test/archive.test.tsx) already covers the behaviour —
 * which rows get a control, what the panel renders, that the board is fetched
 * once. None of that needs a browser. What needs one is GEOMETRY: jsdom
 * performs no layout and reports every box as 0x0, so a 44px hit floor and a
 * clipped panel both pass there vacuously. This file exists for the questions
 * only a rendered page can answer.
 *
 * The panel is an element that EXPANDS IN PLACE inside a column that is
 * already tight on a short phone, and `.archive__list` sets
 * `overflow: hidden` — the one CSS property that turns "the panel got taller"
 * into "the panel got silently cut off" with nothing thrown and nothing
 * logged. That is why this spec joins the four short-viewport projects
 * (playwright.shared.ts): on the two default portrait projects the column is
 * tall enough that the assertions below could never fail.
 *
 * Vertical page scroll at those viewports is EXPECTED, not a defect. Seventeen
 * archive rows overflow 320x568 before any panel opens, so "no part of the
 * panel is off screen" would be asserting a falsehood about the list rather
 * than anything about the panel. The claims here are instead: nothing scrolls
 * SIDEWAYS, and the panel is rendered at its full height inside its clipping
 * ancestor rather than trimmed by it.
 *
 * The clock is pinned on BOTH sides — page.clock.setFixedTime for the browser
 * and `today` for the wire mock — because the archive's contents, and the
 * `late` flag on every row in it, are functions of the current puzzle date.
 * Left unpinned they are sampled from whenever CI happens to run; see
 * docs/solutions/best-practices/a-suite-that-does-not-pin-a-variable-is-sampling-it.md.
 */
import { expect, test, type Page } from '@playwright/test';
import type { LeaderboardEntry } from '@mowkoban/api-contract';
import { loadFixture } from './support/fixture';
import { installMocks } from './support/mocks';
import { MIN_TARGET_PX, expectNoSidewaysScroll } from './support/layout';

const fixture = loadFixture();

/** The app's minimum hit area, held everywhere else in the UI (shell.css). */

/* 15:00Z is the middle of the puzzle day: the rollover is midnight US Central
 * (05:00Z in September), so nothing here sits near a boundary where the
 * browser and the wire mock could land on different dates.
 *
 * Late in the month, deliberately. The archive pages a month at a time and
 * opens on the newest one, so the four fixture dates below have to share that
 * page — none of the claims here is about paging, and reaching a fixture by
 * stepping the pager would make a pager regression fail all of them. Pinned to
 * the 18th, the September page holds 09-17 down to 09-01: seventeen rows, the
 * same number the unpaged list used to put on screen, so the vertical-overflow
 * premise above is unchanged. */
const AT = '2026-09-18T15:00:00Z';
const TODAY = '2026-09-18';

/* Three played OFFICIAL dates and one unplayed, all on the newest month's page
 * and above the first official date, so the list offers every one of them.
 * Each played date is given its own board, which is what makes "this row
 * fetched its own date" falsifiable. */
const RANKED = '2026-09-17';
const OTHER_RANKED = '2026-09-16';
const UNRANKED = '2026-09-15';
const UNPLAYED = '2026-09-14';

/** The viewer's own row. Present on every board — the server always returns
 * it, so a board without one is a shape no server produces. */
const YOU: LeaderboardEntry = {
  displayName: 'You',
  you: true,
  result: { moves: 26, optimalMoves: 20, timeMs: 74_000 },
  late: false,
};

function friend(displayName: string, moves: number): LeaderboardEntry {
  return {
    displayName,
    you: false,
    friendId: `friend-${displayName.toLowerCase()}`,
    result: { moves, optimalMoves: 20, timeMs: 61_000 },
    late: false,
  };
}

const BOARDS: Record<string, LeaderboardEntry[]> = {
  [RANKED]: [friend('Wallace', 22), YOU],
  [OTHER_RANKED]: [friend('Gromit', 21), YOU],
  /* R14's case: the viewer played, nobody they play with recorded an on-time
   * result for the day. The viewer's row alone is not a ranking. */
  [UNRANKED]: [YOU],
};

async function openArchive(page: Page) {
  await page.clock.setFixedTime(new Date(AT));
  await installMocks(page, fixture, {
    today: TODAY,
    // Without this the control never renders at all: it gates on a live
    // session, and every assertion below would pass vacuously on its absence.
    signedIn: true,
    resultsList: [RANKED, OTHER_RANKED, UNRANKED].map((date) => ({
      date,
      moves: 26,
      optimalMoves: 20,
      late: false,
    })),
    leaderboardByDate: BOARDS,
  });
  await page.goto('/#/archive');
  await expect(page.getByTestId('archive-list')).toBeVisible();
}

/** That row's disclosure control, addressed the way a screen reader or voice
 * user would — by the accessible name that carries the date (R7). */
function control(page: Page, date: string) {
  return page.getByRole('button', { name: `Leaderboard for ${date}` });
}

function panel(page: Page, date: string) {
  return page.locator(`#archive-standings-${date}`);
}

/**
 * Asserts the page does not scroll sideways, and that the layout viewport is
 * the one the project configured.
 *
 * The second half is not redundant. Under `isMobile` Chromium answers
 * horizontal overflow by widening the initial containing block, so
 * `innerWidth` starts reporting the inflated width and every box measurement
 * in this file quietly changes units — the overflow is absorbed instead of
 * reported. Borrowed from arrow-pad.spec.ts, where a compact topbar did
 * exactly that.
 */
/**
 * Asserts the expanded panel is rendered whole, not trimmed by the list.
 *
 * `.archive__list` sets `overflow: hidden` (it has to: the rows' hover tint
 * and the first/last row must stay inside the list's rounded corners). A
 * clipping ancestor is the specific way this panel can fail without erroring:
 * every element still exists, `hidden` is still off, `toBeVisible()` is still
 * true, and the standings are simply not on the screen. So the assertions are
 * about BOXES — the panel has real height, its rows have real height, and
 * every one of them lies inside the box that would do the clipping.
 *
 * An earlier version of this helper asserted the panel's box lay inside the
 * list's box, and that `list.scrollHeight === list.clientHeight`. Both were
 * unfalsifiable: `.archive__list` sets no height, so it GROWS to fit whatever
 * it contains — the panel is inside it and its scroll height equals its client
 * height for every possible layout, including a broken one. Those assertions
 * could not distinguish a working panel from `expect(true).toBe(true)`.
 *
 * What replaces them are two claims the layout can actually violate:
 *
 *   1. The list must GROW by the panel's height when the panel opens. A list
 *      that had acquired a max-height would clip instead of growing, which is
 *      the failure the old vertical assertions were reaching for and could not
 *      see.
 *   2. Nothing may overflow the list HORIZONTALLY. This is the axis
 *      `overflow: hidden` can genuinely swallow on a list with no height cap,
 *      and it is invisible to both sideways-scroll checks this spec already
 *      runs — the document and `.content` both stay clean while content is
 *      cut off inside the list.
 */
/** The archive list's rendered height, read before a panel opens so the
 * assertion below has something to compare against. */
function listHeight(page: Page): Promise<number> {
  return page.evaluate(() =>
    Math.round(document.querySelector<HTMLElement>('.archive__list')!.getBoundingClientRect().height),
  );
}

async function expectPanelRenderedWhole(
  page: Page,
  date: string,
  expectedRows: number,
  heightBefore: number,
) {
  const m = await page.evaluate((panelId) => {
    const listEl = document.querySelector<HTMLElement>('.archive__list')!;
    const list = listEl.getBoundingClientRect();
    const panelEl = document.getElementById(panelId)!;
    const p = panelEl.getBoundingClientRect();
    const rows = [...panelEl.querySelectorAll('[data-testid="friend-item"]')].map((r) =>
      r.getBoundingClientRect(),
    );
    return {
      panelHeight: Math.round(p.height),
      listHeightNow: Math.round(list.height),
      /* The axis overflow:hidden can actually swallow here. The list has no
         height cap, so it grows vertically forever; width is fixed by the
         column, so anything wider than it is silently cut. */
      hiddenSideways: listEl.scrollWidth - listEl.clientWidth,
      rowCount: rows.length,
      /* Not defaulted to a passing value: a selector that matched nothing
         would otherwise report the healthiest possible number. */
      shortestRow: rows.length ? Math.min(...rows.map((r) => Math.round(r.height))) : 0,
      rowsOutsideList: rows.filter((r) => r.right > list.right + 1 || r.left < list.left - 1)
        .length,
      widestRowOverhang: rows.length
        ? Math.max(...rows.map((r) => Math.round(r.right - list.right)))
        : 0,
    };
  }, `archive-standings-${date}`);

  expect(m.rowCount, 'the panel must render the board it was given').toBe(expectedRows);
  expect(m.shortestRow, 'every standings row must have real height').toBeGreaterThan(0);
  expect(m.panelHeight, 'the expanded panel must have real height').toBeGreaterThan(0);
  /* The falsifiable form of "the list did not clip the panel": a list that had
     acquired a height cap would stay the same size instead of growing. */
  expect(
    m.listHeightNow - heightBefore,
    'the list must grow to fit the opened panel rather than clipping it',
  ).toBeGreaterThanOrEqual(m.panelHeight - 1);
  expect(
    m.hiddenSideways,
    "the list's overflow:hidden must not be swallowing content sideways",
  ).toBeLessThanOrEqual(1);
  expect(m.rowsOutsideList, 'every standings row must lie within the list horizontally').toBe(0);
  expect(m.widestRowOverhang, 'no standings row may extend past the list').toBeLessThanOrEqual(1);
}

test('a played row discloses that day\'s standings; an unplayed row offers nothing to disclose', async ({
  page,
}) => {
  await openArchive(page);

  // R5/R6: the control is there, collapsed, and its panel is not showing.
  const disclose = control(page, RANKED);
  await expect(disclose).toBeVisible();
  await expect(disclose).toHaveAttribute('aria-expanded', 'false');
  await expect(panel(page, RANKED)).toBeHidden();

  await disclose.click();

  await expect(disclose).toHaveAttribute('aria-expanded', 'true');
  await expect(panel(page, RANKED)).toBeVisible();
  await expect(panel(page, RANKED).getByTestId('friend-name')).toHaveText(['Wallace', 'You']);
  // The board fields arrived ungated, so the panel is standings rather than a
  // roster of names.
  await expect(panel(page, RANKED)).toContainText('22 moves');

  // The row's own date and result stay above the standings (R10) rather than
  // being replaced by them.
  const row = page.locator(`[data-date="${RANKED}"]`);
  await expect(row.locator('.archive__date')).toBeVisible();
  await expect(row.locator('.archive__result')).toBeVisible();

  // AE2: an unplayed row has no control at all — absent, not present and
  // inert. The board is gated on the viewer holding a result, so a control
  // here would open a panel with nothing it is allowed to show.
  const unplayed = page.locator(`[data-date="${UNPLAYED}"]`);
  await expect(unplayed.locator('.archive__play')).toHaveText('Play');
  await expect(control(page, UNPLAYED)).toHaveCount(0);
});

test('two rows expand to their own boards, and both stay open', async ({ page }) => {
  await openArchive(page);

  await control(page, RANKED).click();
  await expect(panel(page, RANKED).getByTestId('friend-name')).toHaveText(['Wallace', 'You']);

  await control(page, OTHER_RANKED).click();
  await expect(panel(page, OTHER_RANKED).getByTestId('friend-name')).toHaveText(['Gromit', 'You']);

  /* The mock keys its response off the requested date, so two different boards
     on screen is the proof that each row's request carried its OWN date — a
     single board served to both would put Wallace in the second panel. And
     rows are independent by construction: opening the second must not close
     the first. */
  await expect(panel(page, RANKED).getByTestId('friend-name')).toHaveText(['Wallace', 'You']);
  await expect(control(page, RANKED)).toHaveAttribute('aria-expanded', 'true');
  await expect(control(page, OTHER_RANKED)).toHaveAttribute('aria-expanded', 'true');
});

test('R14: a day nobody ranked says so in past-tense terms, not the invite copy', async ({
  page,
}) => {
  await openArchive(page);

  await control(page, UNRANKED).click();
  const shown = panel(page, UNRANKED);
  await expect(shown).toBeVisible();
  await expect(shown.locator('.archive__panel-note')).toHaveText(
    'Nobody you play with recorded an on-time result for this day.',
  );

  /* The current-day board's onboarding line points at an invite link that is
     not on this screen, and reads as an invitation to start something rather
     than a statement about a day that is already over. Asserted absent on the
     whole page, not just in the panel: the wrong copy appearing anywhere on
     the archive would be the same mistake. */
  await expect(page.getByText('No friends yet.')).toHaveCount(0);
  // A list of one is not a ranking, so no rows either (KTD6).
  await expect(shown.getByTestId('friend-item')).toHaveCount(0);
});

test('R10: an expanded panel keeps the column intact and is not clipped by the list', async ({
  page,
}) => {
  await openArchive(page);

  // Measured before, so a failure after can be attributed to the panel rather
  // than to something the archive was already doing.
  await expectNoSidewaysScroll(page, { column: '.content' });

  /* Each panel is measured against the list height taken immediately before
     ITS OWN click: the assertion is that the list grew by that panel, and a
     stale baseline would let the second panel's growth vouch for the first. */
  const beforeFirst = await listHeight(page);
  await control(page, RANKED).click();
  await expect(panel(page, RANKED)).toBeVisible();
  await expect(panel(page, RANKED).getByTestId('friend-item')).toHaveCount(2);

  await expectNoSidewaysScroll(page, { column: '.content' });
  await expectPanelRenderedWhole(page, RANKED, 2, beforeFirst);

  // Two open at once is the taller case, and the one a player actually
  // produces while comparing days.
  const beforeSecond = await listHeight(page);
  await control(page, OTHER_RANKED).click();
  await expect(panel(page, OTHER_RANKED).getByTestId('friend-item')).toHaveCount(2);
  await expectNoSidewaysScroll(page, { column: '.content' });
  await expectPanelRenderedWhole(page, OTHER_RANKED, 2, beforeSecond);
});

test('the disclosure control clears the 44px hit floor', async ({ page }) => {
  /* Asserted on every project rather than only the narrow ones: the floor is
     not viewport-specific, and the narrowest viewport this file runs on
     (mobile-tiny, 320px) is where a label-plus-caret control is most likely to
     be squeezed under it. This is the assertion the jsdom suite deliberately
     does NOT make — it has no layout engine, so every box there is 0x0 and
     this would pass on a control of no size at all. */
  await openArchive(page);
  await expect(control(page, RANKED)).toBeVisible();

  const box = await page.evaluate(() => {
    const btn = document.querySelector('.archive__disclose')!.getBoundingClientRect();
    return { w: Math.round(btn.width), h: Math.round(btn.height) };
  });

  expect(box.w, 'the control must be at least 44px wide').toBeGreaterThanOrEqual(MIN_TARGET_PX);
  expect(box.h, 'the control must be at least 44px tall').toBeGreaterThanOrEqual(MIN_TARGET_PX);
});
