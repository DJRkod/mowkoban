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
  const mocks = await installMocks(page, fixture, {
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
  /* A missed mock is otherwise silent: the client swallows the 404 and the run
   * stays green while the behaviour under test never happens. U5 shipped with
   * no POST /routes handler in the dev mock for exactly that reason. */
  expect(mocks.unmocked, 'a request escaped the mock surface').toEqual([]);
});

test('post-launch: unplayed official dates list with Play and no lateness banner; the range floors at 2026-08-17', async ({
  page,
}) => {
  const today = '2026-08-20';
  await page.clock.setFixedTime(new Date(`${today}T15:00:00`));
  const mocks = await installMocks(page, fixture, {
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
  expect(mocks.unmocked, 'a request escaped the mock surface').toEqual([]);
});

/* The readable archived result: the lawn as it was set, both routes drawn on
 * it, each independently switchable.
 *
 * The own route is driven through a real play-then-revisit rather than by
 * seeding localStorage. Seeding would prove the renderer and skip KTD1 -- WHEN
 * the route is written -- which is the part most likely to be wrong. That
 * discipline holds for the DEVICE's copy in every case below; the SERVER's is
 * a different thing and comes from the mock, which is where a server's answer
 * has to come from in a suite with no server.
 *
 * SIGNED OUT, and explicitly so. `installMocks` defaults to signed out, so
 * this case read the same before routes followed accounts -- but its closing
 * assertion is now true only for a viewer the server holds nothing for. An
 * anonymous row stores no route (score/routes.ts), so deleting the local key
 * really does leave the route nowhere. The signed-in half is the next test.
 */
test('archived result, signed out: the original lawn carries both routes, independently switchable', async ({
  page,
}) => {
  const today = '2026-08-20';
  const played = '2026-08-18';
  await page.clock.setFixedTime(new Date(`${today}T15:00:00`));
  const mocks = await installMocks(page, fixture, { today, signedIn: false });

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

  // AE2: the same result with no route on THIS device and none on an account
  // either -- every result recorded before this shipped, and every one
  // recorded in another browser. The affordance is absent rather than present
  // and inert.
  await page.evaluate((date) => localStorage.removeItem(`mowkoban:route:${date}`), played);
  await page.reload();
  await expect(page.getByTestId('attempt-recap')).toBeVisible();
  await expect(page.locator('.board__path--optimal')).toHaveCount(1);
  await expect(page.locator('.board__path--own')).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Your route' })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: 'Optimal route' })).toHaveCount(1);
  // R16: no line is offered to a viewer with no account to look it up on --
  // there is nothing to tell them to do.
  await expect(page.getByTestId('own-route-hint')).toHaveCount(0);
  expect(mocks.unmocked, 'a request escaped the mock surface').toEqual([]);
});

/* R10/AE3: the account's route, on a device that never held it.
 *
 * The device's copy is deleted between the play and the revisit, so the line
 * that draws afterwards can ONLY be the one the server kept -- the whole point
 * of routes following the account. The play is still real: it is what puts the
 * route on the server in the first place, exactly as a signed-in submit does.
 *
 * Dates sit above LOCAL_ROUTE_STORAGE_START (2026-08-26) and inside the
 * recovery window, so the absence case below shares them and lands on the
 * recoverable line rather than the never-stored one.
 */
const SIGNED_IN_TODAY = '2026-09-05';
const SIGNED_IN_PLAYED = '2026-09-03';

test('archived result, signed in: the route the account holds draws on a device that lost its copy', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(`${SIGNED_IN_TODAY}T15:00:00`));
  const mocks = await installMocks(page, fixture, {
    today: SIGNED_IN_TODAY,
    signedIn: true,
  });

  await page.goto(`/#/archive/${SIGNED_IN_PLAYED}`);
  await page.getByRole('button', { name: 'Start' }).click();
  await playMoves(page, fixture, 'keyboard');
  await expect(page.getByTestId('attempt-result')).toBeVisible();

  // The submit is what recorded the route against the account (KTD1). Assert
  // it landed there, so a later failure separates "the server never got it"
  // from "the board would not draw it".
  expect(mocks.serverRoutes.get(SIGNED_IN_PLAYED)).toEqual(fixture.directions);

  // Now be a different device: the account is the same, the local copy is not
  // there. Removing it BEFORE the revisit is what makes the assertion below
  // about the server's answer and not about a fallback that happened to agree.
  await page.evaluate((date) => localStorage.removeItem(`mowkoban:route:${date}`), SIGNED_IN_PLAYED);
  await page.goto('/#/archive');
  await expect(page.getByTestId('archive-list')).toBeVisible();
  await page.goto(`/#/archive/${SIGNED_IN_PLAYED}`);
  await expect(page.getByTestId('attempt-recap')).toBeVisible();

  // Role query, not a text match: two of the three absence lines also begin
  // "Your route", so a substring check cannot tell the toggle from the hint.
  await expect(page.getByRole('checkbox', { name: 'Your route' })).toHaveCount(1);
  await expect(page.locator('.board__path--own')).toHaveCount(1);
  await expect(page.locator('.board__path--optimal')).toHaveCount(1);
  // Never both (R15): a drawn route means no absence line.
  await expect(page.getByTestId('own-route-hint')).toHaveCount(0);
  expect(mocks.unmocked, 'a request escaped the mock surface').toEqual([]);
});

/* R5: the recovery round trip, which is the only case here that reaches
 * POST /routes at all.
 *
 * It is also what makes the `unmocked` assertion in these tests worth
 * anything: U5 shipped with no POST /routes handler in the dev mock and the
 * suite stayed green, because the client swallows the failure. A run that
 * makes the offer is the one that can notice the handler missing.
 */
test('archived result, signed in: a route this device still holds is offered to the account, then drawn from it', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(`${SIGNED_IN_TODAY}T15:00:00`));
  const mocks = await installMocks(page, fixture, {
    today: SIGNED_IN_TODAY,
    signedIn: true,
    // The account holds the RESULT for the date. Whether it holds the route is
    // read from the mock's route store, so it answers false until one lands —
    // which is the condition recovery keys on (R19).
    resultsList: [
      {
        date: SIGNED_IN_PLAYED,
        moves: fixture.optimalMoves,
        optimalMoves: fixture.optimalMoves,
        late: true,
      },
    ],
  });

  await page.goto(`/#/archive/${SIGNED_IN_PLAYED}`);
  await page.getByRole('button', { name: 'Start' }).click();
  await playMoves(page, fixture, 'keyboard');
  await expect(page.getByTestId('attempt-result')).toBeVisible();

  /* Be the device recovery exists for: it played, so it holds the route, but
   * the account never received one — every result recorded before routes
   * followed accounts is in this state. Dropping the server's copy is how a
   * suite with no history reaches it. */
  mocks.serverRoutes.delete(SIGNED_IN_PLAYED);

  // Opening the Archive is the whole trigger — the player is never asked and
  // never told (R9). Fire-and-forget, so the proof is on the server's side.
  await page.goto('/#/archive');
  await expect(page.getByTestId('archive-list')).toBeVisible();
  await expect
    .poll(() => mocks.serverRoutes.get(SIGNED_IN_PLAYED), {
      message: 'the Archive mount never offered this device’s route',
    })
    .toEqual(fixture.directions);

  // And from there it belongs to the account: the device's copy goes, and the
  // recap still draws the line.
  await page.evaluate((date) => localStorage.removeItem(`mowkoban:route:${date}`), SIGNED_IN_PLAYED);
  await page.goto(`/#/archive/${SIGNED_IN_PLAYED}`);
  await expect(page.getByTestId('attempt-recap')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: 'Your route' })).toHaveCount(1);
  await expect(page.locator('.board__path--own')).toHaveCount(1);
  expect(mocks.unmocked, 'a request escaped the mock surface').toEqual([]);
});

/* R15/AE4: signed in, and the route exists NOWHERE -- not on this device, not
 * on the account. The recap says where it would be rather than offering a
 * toggle that draws nothing.
 *
 * The server's copy is dropped from the mock rather than never created,
 * because for a signed-in player the play is what creates it: this state
 * belongs to a result recorded on a device that never uploaded, which no
 * amount of playing HERE can reach.
 */
test('archived result, signed in with no route anywhere: the absence line stands in for the toggle', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(`${SIGNED_IN_TODAY}T15:00:00`));
  const mocks = await installMocks(page, fixture, {
    today: SIGNED_IN_TODAY,
    signedIn: true,
  });

  await page.goto(`/#/archive/${SIGNED_IN_PLAYED}`);
  await page.getByRole('button', { name: 'Start' }).click();
  await playMoves(page, fixture, 'keyboard');
  await expect(page.getByTestId('attempt-result')).toBeVisible();

  // Neither side holds it now.
  await page.evaluate((date) => localStorage.removeItem(`mowkoban:route:${date}`), SIGNED_IN_PLAYED);
  mocks.serverRoutes.delete(SIGNED_IN_PLAYED);

  await page.goto('/#/archive');
  await expect(page.getByTestId('archive-list')).toBeVisible();
  await page.goto(`/#/archive/${SIGNED_IN_PLAYED}`);
  await expect(page.getByTestId('attempt-recap')).toBeVisible();

  // The recoverable line: the date is above LOCAL_ROUTE_STORAGE_START and the
  // window is open, so there is somewhere to send the player.
  await expect(page.getByTestId('own-route-hint')).toHaveText(
    'Your route is saved on the device you played on. Open the Archive there while signed in to bring it across.',
  );
  await expect(page.getByRole('checkbox', { name: 'Your route' })).toHaveCount(0);
  await expect(page.locator('.board__path--own')).toHaveCount(0);
  // R8: the optimal route is unaffected -- the absence is about one line.
  await expect(page.locator('.board__path--optimal')).toHaveCount(1);
  await expect(page.getByRole('checkbox', { name: 'Optimal route' })).toHaveCount(1);
  expect(mocks.unmocked, 'a request escaped the mock surface').toEqual([]);
});
