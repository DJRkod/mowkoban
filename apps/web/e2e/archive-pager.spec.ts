/* U4: the Archive's month pager, in a real browser.
 *
 * The jsdom suite (test/archive.test.tsx) already covers everything about the
 * pager that is structure or behaviour — which month renders, which control is
 * absent at each end, the accessible names, the focus move, the single
 * /results call. None of that needs a browser. What needs one is GEOMETRY:
 * jsdom performs no layout and reports every box as 0x0, so a 44px hit floor
 * passes there on a control of no size at all.
 *
 * This file therefore exists for three claims only a rendered page can settle:
 * the step controls are big enough to hit, the pager does not widen the page
 * at the narrowest viewport a real player has, and the pager really is OUTSIDE
 * `.archive__list` (KTD6) — that list sets `overflow: hidden`, so a pager
 * inside it would be clipped silently, with every element still present and
 * `toBeVisible()` still true.
 *
 * Its glob is in `SHORT_VIEWPORT_SPECS` (playwright.shared.ts) so the four
 * short projects run it. It is a NEW file rather than an addition to
 * archive.spec.ts on purpose: that spec is deliberately excluded from the
 * short-viewport list over the pre-existing issue #43, so a geometry assertion
 * placed there would run only at the two tall viewports and pass vacuously.
 *
 * The clock is pinned on BOTH sides — page.clock.setFixedTime for the browser,
 * `today` for the wire mock — because which months exist at all is a function
 * of the current puzzle date. Left unpinned they are sampled from whenever CI
 * happens to run; see
 * docs/solutions/best-practices/a-suite-that-does-not-pin-a-variable-is-sampling-it.md.
 */
import { expect, test, type Page } from '@playwright/test';
import { loadFixture } from './support/fixture';
import { installMocks, type MockHandle } from './support/mocks';
import { MIN_TARGET_PX, expectNoSidewaysScroll } from './support/layout';

const fixture = loadFixture();

/* 15:00Z is the middle of the puzzle day (rollover is midnight US Central,
 * 05:00Z in October), so the browser and the wire mock cannot land on
 * different dates. The date itself is chosen to put THREE months in range —
 * October, September and August 2026, the last floored by the first official
 * puzzle — which is the shape the assertions need: a month with one control, a
 * month with both, and a month with the other one missing. */
const AT = '2026-10-05T15:00:00Z';
const TODAY = '2026-10-05';

/** One played official date on the opening month, so the page under
 * measurement carries a row disclosure control as well as the pager: the two
 * coexist on a real month page, and at 320px they compete for the same row. */
const PLAYED = '2026-10-02';

async function openArchive(page: Page): Promise<MockHandle> {
  await page.clock.setFixedTime(new Date(AT));
  const mocks = await installMocks(page, fixture, {
    today: TODAY,
    // Without this the row's Leaderboard control never renders, and the
    // crowded-row case below would be measuring an easier layout than the one
    // a signed-in player sees.
    signedIn: true,
    resultsList: [{ date: PLAYED, moves: 26, optimalMoves: 20, late: false }],
  });
  await page.goto('/#/archive');
  await expect(page.getByTestId('archive-list')).toBeVisible();
  return mocks;
}

/** A step control, addressed the way a screen-reader or voice user reaches it:
 * by the accessible name that states its direction and its target month. */
function step(page: Page, name: string) {
  return page.getByRole('button', { name });
}

function month(page: Page) {
  return page.getByTestId('archive-month');
}

test('both step controls clear the 44px hit floor without widening the page', async ({ page }) => {
  const mocks = await openArchive(page);
  await expect(month(page)).toHaveText('October 2026');
  await expectNoSidewaysScroll(page, { column: '.content' });

  /* Measured on SEPTEMBER, the month that renders both controls: on the
     opening month the newer one is absent (R5), so a measurement there could
     only ever cover half the pager. */
  await step(page, 'Older month: September 2026').click();
  await expect(month(page)).toHaveText('September 2026');

  const boxes = await page.evaluate(() =>
    [...document.querySelectorAll('.archive__step')].map((el) => {
      const b = el.getBoundingClientRect();
      return { w: Math.round(b.width), h: Math.round(b.height) };
    }),
  );

  /* Not defaulted to a passing shape: a selector that matched nothing would
     otherwise satisfy every assertion in the loop below. */
  expect(boxes, 'September must render both step controls').toHaveLength(2);
  for (const box of boxes) {
    expect(box.w, 'a step control must be at least 44px wide').toBeGreaterThanOrEqual(
      MIN_TARGET_PX,
    );
    expect(box.h, 'a step control must be at least 44px tall').toBeGreaterThanOrEqual(
      MIN_TARGET_PX,
    );
  }

  await expectNoSidewaysScroll(page, { column: '.content' });
  expect(mocks.unmocked, 'a request escaped the mock surface').toEqual([]);
});

test('KTD6: the pager is rendered above the list, outside the box that clips it', async ({
  page,
}) => {
  await openArchive(page);

  const m = await page.evaluate(() => {
    const nav = document.querySelector<HTMLElement>('.archive__pager')!;
    const list = document.querySelector<HTMLElement>('.archive__list')!;
    return {
      insideTheList: list.contains(nav),
      /* The property that makes containment matter rather than merely being
         untidy: read off the live element instead of trusted from the
         stylesheet, so a change to either is caught here. */
      listOverflow: getComputedStyle(list).overflowY,
      navBottom: Math.round(nav.getBoundingClientRect().bottom),
      listTop: Math.round(list.getBoundingClientRect().top),
      navWidth: Math.round(nav.getBoundingClientRect().width),
      listWidth: Math.round(list.getBoundingClientRect().width),
    };
  });

  expect(m.listOverflow, 'the list still clips its content, so containment matters').toBe('hidden');
  expect(m.insideTheList, 'the pager must not be inside the clipping list').toBe(false);
  expect(m.navBottom, 'the pager must sit above the list').toBeLessThanOrEqual(m.listTop + 1);
  // Same column, so the pager cannot be the thing that widens the page.
  expect(m.navWidth, 'the pager must not be wider than the list').toBeLessThanOrEqual(
    m.listWidth + 1,
  );
});

test('R5/AE2: at the oldest month the older control is gone from the page, not greyed out', async ({
  page,
}) => {
  await openArchive(page);

  await step(page, 'Older month: September 2026').click();
  await expect(month(page)).toHaveText('September 2026');
  await step(page, 'Older month: August 2026').click();
  await expect(month(page)).toHaveText('August 2026');

  /* The rows really did change with the month, so the assertions below are
     about the end of the range and not about a pager that stopped working. */
  await expect(page.locator('[data-date="2026-08-17"]')).toHaveCount(1);
  await expect(page.locator('[data-date="2026-09-30"]')).toHaveCount(0);

  // Absent, not disabled (KTD4): no element at all, and nothing inert left
  // behind anywhere on the page.
  await expect(page.getByRole('button', { name: /^Older month:/ })).toHaveCount(0);
  await expect(page.locator('.archive__step--older')).toHaveCount(0);
  await expect(page.locator('button[disabled]')).toHaveCount(0);
  // The other side survives, so the zero above is the range ending rather than
  // the pager disappearing.
  await expect(page.getByRole('button', { name: 'Newer month: September 2026' })).toHaveCount(1);

  // The column holds up with one control missing: the label is still centred
  // by its own grid track rather than sliding into the empty one.
  await expectNoSidewaysScroll(page, { column: '.content' });
});
