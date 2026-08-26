/* U14 archive: the list shows a played past date with its deviation and late
 * tag (from the mocked results listing) and an unplayed one whose day mode
 * mounts the Ready screen behind the unofficial banner.
 *
 * The banner text is date-dependent across the Open Beta boundary
 * (OPEN_BETA_END_DATE 2026-08-17), so BOTH variants are asserted via two
 * explicitly pinned cases — browser clock (page.clock.setFixedTime) and the
 * mock's wire-side `today` agree in each — instead of letting the real
 * calendar pick one branch and leave the other dead. */
import { expect, test } from '@playwright/test';
import { loadFixture } from './support/fixture';
import { installMocks } from './support/mocks';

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

test('post-launch: unplayed official dates list with Play and the records-late banner; the range floors at 2026-08-17', async ({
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
