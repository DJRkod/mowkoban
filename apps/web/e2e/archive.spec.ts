/* U14 archive: the list shows a played past date with its deviation and late
 * tag (from the mocked results listing) and an unplayed one whose day mode
 * mounts the Ready screen, plus the readable result screen an archived date
 * shows once it has been played.
 *
 * The day banner is date-dependent across the Open Beta boundary
 * (OPEN_BETA_END_DATE 2026-08-17): a beta date still announces itself, and an
 * official one now says nothing at all (R1). BOTH branches are asserted via
 * explicitly pinned cases — browser clock (page.clock.setFixedTime) and the
 * mock's wire-side `today` agree in each — instead of letting the real
 * calendar pick one branch and leave the other dead. */
import { expect, test } from '@playwright/test';
import { loadFixture } from './support/fixture';
import { installMocks } from './support/mocks';
import { playMoves } from './support/play';

const fixture = loadFixture();

test('beta era: only the played beta date is listed (tagged); no pre-launch rows are offered', async ({
  page,
}) => {
  const today = '2026-08-16';
  await page.clock.setFixedTime(new Date(`${today}T15:00:00`));
  await installMocks(page, fixture, {
    today,
    resultsList: [
      {
        date: '2026-08-15',
        moves: fixture.optimalMoves + 2,
        optimalMoves: fixture.optimalMoves,
        late: true,
      },
    ],
  });

  await page.goto('/#/archive');
  const list = page.getByTestId('archive-list');
  await expect(list).toBeVisible();

  // The played beta row stays listed (R20/AE7) with +N, late and beta tags.
  const playedRow = list.locator('[data-date="2026-08-15"]');
  await expect(playedRow.locator('.archive__result')).toContainText('+2');
  await expect(playedRow.locator('.archive__late')).toHaveText('late');
  await expect(playedRow.locator('.archive__beta')).toHaveText('beta');

  // No unplayed pre-launch dates appear — those puzzles don't exist, and the
  // first official date (2026-08-17) is still in the future here, so the
  // played row is the only row.
  await expect(list.locator('[data-date]')).toHaveCount(1);

  // A deep link to an unplayed beta date still shows the honest banner
  // (unlisted, but reachable by URL; the mock serves any date's puzzle).
  await page.goto('/#/archive/2026-08-14');
  await expect(
    page.getByText("Open Beta date. Results don't count toward streaks or history."),
  ).toBeVisible();
  await expect(page.getByTestId('attempt-ready')).toBeVisible();
});

test('post-launch: unplayed official dates list with Play and no lateness banner; the range floors at 2026-08-17', async ({
  page,
}) => {
  const today = '2026-08-20';
  await page.clock.setFixedTime(new Date(`${today}T15:00:00`));
  await installMocks(page, fixture, {
    today,
    resultsList: [
      {
        date: '2026-08-19',
        moves: fixture.optimalMoves + 2,
        optimalMoves: fixture.optimalMoves,
        late: true,
      },
    ],
  });

  await page.goto('/#/archive');
  const list = page.getByTestId('archive-list');
  await expect(list).toBeVisible();

  // Played row: deviation +2 with the late tag, no beta tag post-launch.
  const playedRow = list.locator('[data-date="2026-08-19"]');
  await expect(playedRow.locator('.archive__result')).toContainText('+2');
  await expect(playedRow.locator('.archive__late')).toHaveText('late');
  await expect(playedRow.locator('.archive__beta')).toHaveCount(0);

  // The list floors at the first official date: 2026-08-17 is offered,
  // nothing earlier (those puzzle files don't exist).
  await expect(list.locator('[data-date="2026-08-17"]')).toHaveCount(1);
  await expect(list.locator('[data-date="2026-08-16"]')).toHaveCount(0);
  await expect(list.locator('[data-date="2026-08-15"]')).toHaveCount(0);

  // Unplayed official row: play affordance; opening it mounts the Ready
  // screen with no lateness banner ahead of it (R1). The row's own late tag
  // above is where that claim still lives.
  const unplayedRow = list.locator('[data-date="2026-08-18"]');
  await expect(unplayedRow.locator('.archive__play')).toHaveText('Play');
  await unplayedRow.getByRole('link').click();
  await expect(page.locator('.archive__unofficial')).toHaveCount(0);
  await expect(page.getByTestId('attempt-ready')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
});

/* The readable archived result: the lawn as it was set, both routes drawn on
 * it, each independently switchable.
 *
 * The own route is driven through a real play-then-revisit rather than by
 * seeding localStorage. Seeding would prove the renderer and skip KTD1 -- WHEN
 * the route is written -- which is the part most likely to be wrong.
 */
test('archived result: the original lawn carries both routes, independently switchable', async ({
  page,
}) => {
  const today = '2026-08-20';
  const played = '2026-08-18';
  await page.clock.setFixedTime(new Date(`${today}T15:00:00`));
  await installMocks(page, fixture, { today });

  // Play it here, so this device ends up holding the route. Archive dates are
  // already past their reveal boundary, so no clock manipulation is needed to
  // make the optimal route available afterwards.
  await page.goto(`/#/archive/${played}`);
  await page.getByRole('button', { name: 'Start' }).click();
  await playMoves(page, fixture, 'keyboard');
  await expect(page.getByTestId('attempt-result')).toBeVisible();

  // Revisit it the way a player would, days later.
  await page.goto('/#/archive');
  await expect(page.getByTestId('archive-list')).toBeVisible();
  await page.goto(`/#/archive/${played}`);
  await expect(page.getByTestId('attempt-recap')).toBeVisible();

  // R5: the lawn is the one the puzzle set, not a flat mowed rectangle. The
  // fixture has both grass and a tall-grass tile, and neither survives a
  // completed board rendered the old way.
  await expect(page.locator('.tile--grass').first()).toBeVisible();
  await expect(page.locator('.tile--tallgrass')).toHaveCount(1);

  // Both routes drawn (R11 defaults them on).
  const optimal = page.locator('.board__path--optimal');
  const own = page.locator('.board__path--own');
  await expect(optimal).toHaveCount(1);
  await expect(own).toHaveCount(1);

  // R10: the toggles move independently.
  const optimalToggle = page.getByRole('checkbox', { name: 'Optimal route' });
  await optimalToggle.uncheck();
  await expect(optimal).toHaveCount(0);
  await expect(own, 'switching one route off took the other with it').toHaveCount(1);
  await optimalToggle.check();
  await expect(optimal).toHaveCount(1);

  // AE2: the same result with no route on THIS device -- every result
  // recorded before this shipped, and every one recorded in another browser.
  // The affordance is absent rather than present and inert.
  await page.evaluate((date) => localStorage.removeItem(`mowkoban:route:${date}`), played);
  await page.reload();
  await expect(page.getByTestId('attempt-recap')).toBeVisible();
  await expect(page.locator('.board__path--optimal')).toHaveCount(1);
  await expect(page.locator('.board__path--own')).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Your route' })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Optimal route' })).toHaveCount(1);
});
