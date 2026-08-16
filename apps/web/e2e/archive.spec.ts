/* U14 archive: the list shows a played past date with its deviation and late
 * tag (from the mocked results listing) and an unplayed one whose day mode
 * mounts the Ready screen behind the unofficial banner. */
import { expect, test } from '@playwright/test';
// Relative source import (Playwright's TS loader skips node_modules — see
// support/mocks.ts): the banner text is date-dependent across the Open Beta
// boundary, so the expectation must follow the same rule as the app.
import { isBetaDate } from '../../../packages/api-contract/src/beta';
import { loadFixture, localDaysAgo } from './support/fixture';
import { installMocks } from './support/mocks';

const fixture = loadFixture();

test('archive lists played (+N, late) and unplayed (Ready screen) past dates', async ({
  page,
}) => {
  const playedDate = localDaysAgo(1);
  const unplayedDate = localDaysAgo(2);
  await installMocks(page, fixture, {
    resultsList: [
      {
        date: playedDate,
        moves: fixture.optimalMoves + 2,
        optimalMoves: fixture.optimalMoves,
        late: true,
      },
    ],
  });

  await page.goto('/#/archive');
  const list = page.getByTestId('archive-list');
  await expect(list).toBeVisible();

  // Played row: deviation +2 with the late tag; no play affordance.
  const playedRow = list.locator(`[data-date="${playedDate}"]`);
  await expect(playedRow.locator('.archive__result')).toContainText('+2');
  await expect(playedRow.locator('.archive__late')).toHaveText('late');

  // Unplayed row: play affordance; opening it mounts the Ready screen behind
  // the unofficial-archive banner (an existing result would skip to recap).
  const unplayedRow = list.locator(`[data-date="${unplayedDate}"]`);
  await expect(unplayedRow.locator('.archive__play')).toHaveText('Play');
  await unplayedRow.getByRole('link').click();

  // Beta dates get the honest Open-Beta banner instead of the records-late
  // claim (ArchiveView derives this from the date alone).
  await expect(
    page.getByText(
      isBetaDate(unplayedDate)
        ? "Open Beta date — results don't count toward streaks or history."
        : 'Archive play — results record as late and never count as official.',
    ),
  ).toBeVisible();
  await expect(page.getByTestId('attempt-ready')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
});
