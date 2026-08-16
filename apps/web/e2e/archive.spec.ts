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

const cases = [
  {
    name: 'beta-era dates show the Open Beta banner',
    today: '2026-08-16',
    playedDate: '2026-08-15',
    unplayedDate: '2026-08-14',
    banner: "Open Beta date — results don't count toward streaks or history.",
    betaTag: true,
  },
  {
    name: 'post-launch dates show the records-late banner',
    today: '2026-08-20',
    playedDate: '2026-08-19',
    unplayedDate: '2026-08-18',
    banner: 'Archive play — results record as late and never count as official.',
    betaTag: false,
  },
] as const;

for (const c of cases) {
  test(`archive lists played (+N, late) and unplayed (Ready screen) past dates — ${c.name}`, async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date(`${c.today}T15:00:00`));
    await installMocks(page, fixture, {
      today: c.today,
      resultsList: [
        {
          date: c.playedDate,
          moves: fixture.optimalMoves + 2,
          optimalMoves: fixture.optimalMoves,
          late: true,
        },
      ],
    });

    await page.goto('/#/archive');
    const list = page.getByTestId('archive-list');
    await expect(list).toBeVisible();

    // Played row: deviation +2 with the late tag; no play affordance. Beta
    // rows additionally carry the beta tag (the mock derives it per-date,
    // matching the server's always-explicit boolean).
    const playedRow = list.locator(`[data-date="${c.playedDate}"]`);
    await expect(playedRow.locator('.archive__result')).toContainText('+2');
    await expect(playedRow.locator('.archive__late')).toHaveText('late');
    if (c.betaTag) {
      await expect(playedRow.locator('.archive__beta')).toHaveText('beta');
    } else {
      await expect(playedRow.locator('.archive__beta')).toHaveCount(0);
    }

    // Unplayed row: play affordance; opening it mounts the Ready screen behind
    // the unofficial-archive banner (an existing result would skip to recap).
    const unplayedRow = list.locator(`[data-date="${c.unplayedDate}"]`);
    await expect(unplayedRow.locator('.archive__play')).toHaveText('Play');
    await unplayedRow.getByRole('link').click();

    // Beta dates get the honest Open-Beta banner instead of the records-late
    // claim (ArchiveView derives this from the date alone).
    await expect(page.getByText(c.banner)).toBeVisible();
    await expect(page.getByTestId('attempt-ready')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start' })).toBeVisible();
  });
}
