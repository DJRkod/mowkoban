/* On-screen arrow pad (mockups/arrow-pad variant 07).
 *
 * These assertions are all about LAYOUT, so they only exist here: jsdom has no
 * layout engine, reports every box as 0x0, and would pass every one of them
 * vacuously. The unit suite (test/arrowpad.test.tsx) covers the behavioural
 * half — that a press routes through the same legality check as a key or swipe.
 *
 * The specific defect this guards was found by driving the real UI: the pad
 * overflowed a flex container that had been allowed to shrink below its own
 * content, so the action row painted on top of it and `Restart` swallowed the
 * down-arrow press. Nothing short of hit testing a rendered page catches that.
 */
import { expect, test, type Page } from '@playwright/test';
import { loadFixture } from './support/fixture';
import { installMocks } from './support/mocks';
import { MIN_TARGET_PX, expectNoSidewaysScroll } from './support/layout';

const fixture = loadFixture();

const KEYS = ['Move up', 'Move down', 'Move left', 'Move right'] as const;

/** The app's minimum hit area, held everywhere else in the UI (shell.css). */

/** The largest board a daily puzzle can serve (fifth Sundays -- see issue #23). */
const MAX_BOARD_COLS = 16;

/**
 * Smallest tile the largest board may render, in CSS px.
 *
 * Asserting lawn WIDTH cannot see playability. Every board is square and the
 * lawn is sized by its container rather than its column count, so `.board`
 * measures identically at 5x5 and 16x16 -- and this suite's fixture is 5x5. A
 * 140px lawn passes a width threshold while rendering 8.75px tiles on a
 * fifth-Sunday board. Dividing by the largest column count asks the question
 * that decides whether the hardest day is playable, using the only lawn these
 * tests can actually measure.
 */
const MIN_TILE_PX_AT_MAX_BOARD = 12;

/** Asserts the lawn is large enough for the biggest board it may have to show. */
async function expectPlayableLawn(page: Page) {
  const lawn = await page.evaluate(() => {
    const b = document.querySelector('.board');
    return b ? b.getBoundingClientRect().width : 0;
  });
  expect(
    lawn / MAX_BOARD_COLS,
    `the lawn must render at least ${MIN_TILE_PX_AT_MAX_BOARD}px tiles on a ${MAX_BOARD_COLS}x${MAX_BOARD_COLS} board`,
  ).toBeGreaterThanOrEqual(MIN_TILE_PX_AT_MAX_BOARD);
}

/**
 * Asserts that a real tap anywhere on each key's face would reach that key.
 *
 * `toBeVisible()` is not enough and neither is a bounding-box comparison
 * against one known neighbour: both stay green while some other element is
 * painted over the pad. Hit testing asks the question the player asks.
 *
 * Five points, not one. A centre-only probe passes while an overlay covers
 * part of a key — the degraded form of the very defect this file exists for,
 * where `Restart` painted over the down arrow. Playwright's own `.click()`
 * also targets the centre, so it would not catch it either. The corners are
 * inset 8% so they test the key's face rather than its exact border pixel.
 */
async function expectEveryKeyReachable(page: Page) {
  /* Count first. Mapping over an empty NodeList and filtering to failures
   * yields [], which passes -- so a pad that rendered no buttons at all would
   * have satisfied the assertion this helper exists to make. */
  const keyCount = await page.evaluate(() => document.querySelectorAll('.arrowpad button').length);
  expect(keyCount, 'the pad must render four keys before they can be reachable').toBe(4);

  const blocked = await page.evaluate(() => {
    const PROBES: [number, number][] = [
      [0.5, 0.5],
      [0.08, 0.08],
      [0.92, 0.08],
      [0.08, 0.92],
      [0.92, 0.92],
    ];
    return [...document.querySelectorAll<HTMLElement>('.arrowpad button')]
      .map((btn) => {
        const r = btn.getBoundingClientRect();
        for (const [fx, fy] of PROBES) {
          const top = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
          if (top === btn || btn.contains(top)) continue;
          return {
            key: btn.getAttribute('aria-label'),
            ok: false,
            at: `${Math.round(fx * 100)}%,${Math.round(fy * 100)}%`,
            blockedBy: top ? `${top.tagName}.${top.className}` : 'nothing (off-screen)',
          };
        }
        return { key: btn.getAttribute('aria-label'), ok: true, at: '', blockedBy: '' };
      })
      .filter((k) => !k.ok);
  });
  expect(blocked, 'every arrow key must receive its own tap, at every corner').toEqual([]);
}

/**
 * Asserts the play column has nothing to scroll.
 *
 * This one assertion covers the whole regression class the flex chain guards:
 * if the column overflows, the pad is below the fold, and the lawn's
 * `touch-action: none` turns the drag that would reach it into a scored move.
 * It only means something on a viewport short enough to overflow — hence the
 * `mobile-short` and `mobile-landscape` projects.
 */
async function expectNoColumnOverflow(page: Page) {
  const overflow = await page.evaluate(() => {
    const c = document.querySelector('.content')!;
    return c.scrollHeight - c.clientHeight;
  });
  expect(overflow, 'the play column must have nothing to scroll').toBeLessThanOrEqual(1);
}

/**
 * Asserts the page does not scroll sideways, and that the layout viewport is
 * the one the project configured.
 *
 * Both halves matter. Horizontal overflow is a defect on its own, but under
 * `isMobile` Chromium also answers it by widening the initial containing
 * block -- so `innerWidth` starts reporting the inflated width and every box
 * measurement in this file quietly changes units. A compact topbar forced to
 * one row did exactly that: 119px of overflow at a 375px viewport, reported
 * as `innerWidth` 494. Without this check the other assertions kept passing
 * while measuring the wrong thing.
 */
async function expectGenerousTargets(page: Page) {
  const targets = await page.evaluate(() =>
    [...document.querySelectorAll('.arrowpad button')].map((btn) => {
      const r = btn.getBoundingClientRect();
      return Math.min(Math.round(r.width), Math.round(r.height));
    }),
  );
  expect(targets).toHaveLength(4);
  for (const t of targets) expect(t).toBeGreaterThanOrEqual(MIN_TARGET_PX);
}

/* Which minute of the day this file measures.
 *
 * The daily surface grows an extra element in the last five minutes of a
 * puzzle's window -- ClosingSoonNotice, CLOSING_SOON_MS -- so an unpinned clock
 * decides which of two layouts these assertions describe. Unpinned, every guard
 * here passed all day and failed between 04:55Z and 05:00Z: the layout was only
 * ever measured without the notice, and the five minutes it is up were the five
 * minutes nobody looked at. archive.spec.ts and beta.spec.ts pin for the same
 * reason. Both states are asserted explicitly now, rather than left to whenever
 * CI happens to run. */
const QUIET = { at: '2026-09-03T15:00:00Z', today: '2026-09-03' };
const CLOSING = { at: '2026-09-03T04:57:00Z', today: '2026-09-02' };

async function startDailyAttempt(page: Page, when: { at: string; today: string }) {
  await page.clock.setFixedTime(new Date(when.at));
  await installMocks(page, fixture, { today: when.today });
  await page.goto('/');
  await page.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('grid')).toBeVisible();
}

test.describe('arrow pad', () => {
  test('is usable on the daily puzzle: reachable, generous, and it moves the mower', async ({
    page,
  }) => {
    await startDailyAttempt(page, QUIET);

    const pad = page.getByRole('group', { name: 'Direction controls' });
    await expect(pad).toBeVisible();
    for (const key of KEYS) await expect(page.getByRole('button', { name: key })).toBeVisible();

    await expectNoSidewaysScroll(page);
    await expectEveryKeyReachable(page);
    await expectGenerousTargets(page);
    await expectNoColumnOverflow(page);

    // The whole pad sits within the viewport: a control the player has to
    // scroll to find is not a control they will use mid-puzzle.
    const inViewport = await page.evaluate(() => {
      const r = document.querySelector('.arrowpad')!.getBoundingClientRect();
      return r.bottom <= window.innerHeight && r.top >= 0;
    });
    expect(inViewport, 'the pad must be fully on screen').toBe(true);

    // And it actually plays: the move counter is the app's own record of a
    // legal move, so this cannot pass on a press that was merely received.
    await expect(page.getByTestId('attempt-moves')).toHaveText('0 moves');
    const before = await page.locator('.board__player').getAttribute('style');
    for (const key of KEYS) {
      await page.getByRole('button', { name: key }).click();
    }
    await expect(page.getByTestId('attempt-moves')).not.toHaveText('0 moves');
    expect(await page.locator('.board__player').getAttribute('style')).not.toBe(before);
  });

  test('the lawn stays square and visible once the pad has taken its space', async ({ page }) => {
    // Making room for the controls must not collapse or distort the board —
    // an earlier revision of this layout shrank it to 0x0 while every other
    // check still passed.
    await startDailyAttempt(page, QUIET);

    const board = await page.evaluate(() => {
      const r = document.querySelector('.board')!.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    });
    await expectPlayableLawn(page);
    expect(Math.abs(board.w - board.h)).toBeLessThanOrEqual(2); // fixture is square
  });

  test('the tutorial pad is reachable, with the action row clear of it', async ({ page }) => {
    // The regression that motivated this file: on the tutorial the pad spilled
    // out of its container and `Restart` intercepted the down arrow.
    await page.goto('/#/tutorial');
    await expect(page.getByRole('grid')).toBeVisible();
    await expectNoSidewaysScroll(page);
    await expectEveryKeyReachable(page);
    await expectGenerousTargets(page);

    /* Pad-on-screen rather than zero-overflow, the same rule Replay gets and
     * for the same reason. The overflow assertion exists because a failed
     * scroll on the lawn is read as a swipe and spends a scored move; the
     * tutorial is unscored, so that harm is absent. Measured: the pad is on
     * screen at every configured viewport and it is the Undo/Restart/Back row
     * below it that lands past the fold (actions bottom 930 against a 915px
     * viewport, 1003 against 844). Real but minor on a practice surface, and
     * the same trade already recorded for Replay -- applying the scored-surface
     * rule here would assert something whose reason does not hold. */
    const padOnScreen = await page.evaluate(() => {
      const r = document.querySelector('.arrowpad')!.getBoundingClientRect();
      return r.bottom <= window.innerHeight && r.top >= 0 && r.right <= window.innerWidth;
    });
    expect(padOnScreen, "the tutorial's pad must be fully on screen").toBe(true);

    await page.getByRole('button', { name: 'Move down' }).click();
    await expect(page.locator('.tutorial__hud')).toContainText('1 move');
  });

  test('the finished board is a display surface and has no pad', async ({ page }) => {
    await startDailyAttempt(page, QUIET);

    for (const d of fixture.directions) {
      await page.getByRole('button', { name: DIRECTION_LABEL[d] }).click();
    }

    await expect(page.getByTestId('attempt-result')).toBeVisible();
    // Exactly zero: the recap board is not playable, so offering controls on it
    // would be a lie about what a press can do.
    await expect(page.locator('.arrowpad')).toHaveCount(0);
  });
});

const DIRECTION_LABEL: Record<'U' | 'D' | 'L' | 'R', string> = {
  U: 'Move up',
  D: 'Move down',
  L: 'Move left',
  R: 'Move right',
};

/* Landscape. These run on every project, but only `mobile-landscape` is
 * actually in landscape — on the taller portrait projects the media query does
 * not apply and the assertions describe the stacked layout instead, which is
 * still true. The point of running everywhere is that a rule leaking out of
 * the landscape query would break a portrait project too. */
test.describe('landscape', () => {
  test('the lawn and the pad sit side by side with nothing to scroll', async ({ page }) => {
    await startDailyAttempt(page, QUIET);

    await expectNoSidewaysScroll(page);
    await expectEveryKeyReachable(page);
    await expectNoColumnOverflow(page);

    const m = await page.evaluate(() => {
      const frame = document.querySelector('.board-frame')!.getBoundingClientRect();
      const pad = document.querySelector('.arrowpad')!.getBoundingClientRect();
      const board = document.querySelector('.board')!.getBoundingClientRect();
      return {
        landscape: window.matchMedia('(orientation: landscape) and (max-height: 700px)').matches,
        // Side by side means the lawn's right edge is at or left of the pad's
        // left edge -- they share a row rather than stacking.
        sideBySide: frame.right <= pad.left + 1,
        padOnScreen: pad.bottom <= window.innerHeight && pad.top >= 0 && pad.right <= window.innerWidth,
        lawn: Math.round(board.width),
        square: Math.abs(board.width - board.height) <= 2,
      };
    });

    expect(m.padOnScreen, 'the pad must be fully on screen').toBe(true);
    expect(m.square, 'the lawn must stay square').toBe(true);
    /* R11: the landscape query trades the lawn's min-height floor for this.
     * Without it, any future height regression is absorbed by a silently
     * smaller board and the overflow assertion above can never fail. Keyed to
     * the largest board rather than a lawn width, because the two are not the
     * same question -- see MIN_TILE_PX_AT_MAX_BOARD. */
    await expectPlayableLawn(page);
    /* The gate is asserted, not assumed. If the media query regresses --
     * a typo, a breakpoint drift -- `landscape` goes false on every project and
     * the side-by-side check would silently stop running with nothing failing.
     * Naming the project that must match it closes that hole. */
    const project = test.info().project.name;
    if (project === 'mobile-landscape') {
      expect(m.landscape, 'the landscape project must match the landscape query').toBe(true);
    }
    if (m.landscape) {
      expect(m.sideBySide, 'in landscape the pad must sit beside the lawn').toBe(true);
    }
  });

  test('the topbar is one row and still clears the 44px hit area', async ({ page }) => {
    await startDailyAttempt(page, QUIET);

    const m = await page.evaluate(() => {
      const bar = document.querySelector('.topbar')!.getBoundingClientRect();
      const btns = [...document.querySelectorAll('.topbar__themes button')];
      return {
        landscape: window.matchMedia('(orientation: landscape) and (max-height: 700px)').matches,
        compact: window.matchMedia('(max-height: 820px) and (max-width: 1000px)').matches,
        height: Math.round(bar.height),
        buttonCount: btns.length,
        minButton: btns.length
          ? Math.min(...btns.map((b) => Math.min(b.getBoundingClientRect().width, b.getBoundingClientRect().height)))
          // Not 44. Defaulting a measured minimum to its own pass threshold
          // makes the assertion below unfailable when the selector breaks.
          : 0,
      };
    });

    // Shrinking these below the app's own floor on the shortest devices would
    // undo what the pad is for, so the compact topbar trims padding and icons
    // only. Asserted on every project -- the floor is not landscape-specific.
    /* The theme switcher is hidden in production until a second theme
     * registers (AGENTS.md), and these specs run the production build -- so
     * there are usually no theme buttons here to measure. The earlier version
     * of this defaulted the measured minimum to 44, its own pass threshold,
     * which meant it reported success on an empty set. Now it measures when
     * the controls exist and says plainly that it did not when they do not;
     * the 44px floor itself is exercised by the dev harness, where the
     * switcher is forced visible. */
    if (m.buttonCount > 0) {
      expect(m.minButton, 'topbar buttons keep the 44px minimum hit area').toBeGreaterThanOrEqual(44);
    }

    /* Gated on the CHROME query, not orientation. shell.css compacts on a short
     * AND narrow viewport, so 375x667 portrait gets the one-row topbar too --
     * gating this on landscape would have skipped the portrait case the rule's
     * own comment names. And the gate is asserted rather than assumed: if the
     * query regresses, `compact` goes false everywhere and this silently stops
     * running instead of failing. */
    /* The claim is that compaction REDUCES the topbar, not that it forces one
     * row. Forcing one row is what broke the X axis: at 375px wide the bar's
     * contents need ~539px, so `flex-wrap: nowrap` overflowed the page and
     * Chromium widened the ICB in response. It wraps here and is simply
     * shorter -- 81px at 375x667 and 50px at 667x375, against 99px
     * uncompacted. 90 is below the uncompacted height and above the widest
     * compacted one. */
    if (m.compact) {
      expect(m.height, 'the compact topbar must be shorter than the full one').toBeLessThan(90);
    } else {
      expect(m.landscape, 'a landscape project must match the chrome query').toBe(false);
    }
  });

  test('a non-playing view keeps its contentinfo landmark', async ({ page }) => {
    // The landscape chrome hides the footer, which is the contentinfo landmark
    // and the only in-app link to the privacy policy. It is scoped to surfaces
    // that render a board; a11y-smoke.spec.ts does not run on the landscape
    // project, so this is what holds that scoping honest.
    await installMocks(page, fixture);
    await page.goto('/#/about');
    await expect(page.getByRole('contentinfo')).toBeVisible();
  });
});

test('the lawn survives the finish transition, on every viewport', async ({ page }) => {
  /* The board is deliberately allowed to resize when a run finishes -- the pad
   * goes away and the countdown arrives, so the leftover space changes, and it
   * moves in both directions depending on viewport (measured 388->388 at
   * 412x915, 307->441 at 375x667, 231->149 at 667x375). See the comment above
   * the finished-day Match in AttemptFlow.tsx.
   *
   * So this does NOT assert a stable width -- that would pin a falsehood. It
   * pins what the player actually needs: the lawn is still on screen, still
   * square, and still big enough to read, and the recap has no pad. */
  await startDailyAttempt(page, QUIET);

  const playing = await page.evaluate(() => {
    const r = document.querySelector('.board')!.getBoundingClientRect();
    return { w: Math.round(r.width), square: Math.abs(r.width - r.height) <= 2 };
  });
  expect(playing.square).toBe(true);

  for (const d of fixture.directions) {
    await page.getByRole('button', { name: DIRECTION_LABEL[d] }).click();
  }
  await expect(page.getByTestId('attempt-result')).toBeVisible();

  const finished = await page.evaluate(() => {
    const b = document.querySelector('.board');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return {
      w: Math.round(r.width),
      square: Math.abs(r.width - r.height) <= 2,
      pads: document.querySelectorAll('.arrowpad').length,
    };
  });

  expect(finished, 'the lawn must still be on screen after the run').not.toBeNull();
  expect(finished!.square, 'the lawn must stay square across the transition').toBe(true);

  /* The recap gets the floor, not the 16x16 tile bar the playing surfaces get.
   * That bar needs a 192px lawn, and a 375px-tall landscape viewport cannot
   * geometrically supply one on a surface that also carries the date, HUD and
   * next-puzzle countdown -- asserting it here would pin something unreachable.
   *
   * What is checkable is that the floor the CSS promises actually reaches this
   * surface. It did not before: the landscape rule dropped `min-height` for
   * every board, including the padless recap, and the lawn fell to 114px --
   * 7px tiles on a fifth-Sunday board, on the one screen whose job is
   * reviewing the route you just drew. Reviewing a 16x16 in landscape stays
   * cramped; that is issue #23's territory, not this assertion's. */
  const floorHonoured = await page.evaluate(() => {
    const b = document.querySelector('.board')!.getBoundingClientRect();
    const floor = Math.min(0.4 * window.innerHeight, 320);
    return { lawn: Math.round(b.width), floor: Math.round(floor) };
  });
  expect(
    floorHonoured.lawn,
    `the recap lawn must honour the frame's floor (${floorHonoured.floor}px here)`,
  ).toBeGreaterThanOrEqual(floorHonoured.floor - 1);
  expect(finished!.pads, 'the recap is a display surface and has no pad').toBe(0);
});

test('the lawn paints its own base colour, so a sub-pixel gap is not a hairline', async ({
  page,
}) => {
  /* The lawn snaps to whole pixels so that tiles butt flush, and that snap
   * deliberately stands aside in two cases: where rounding down would cross
   * the frame floor (the smallest viewports, which is why this lives in the
   * short-viewport suite), and on an engine without `round()`. In both the
   * tiles stay fractional, and whatever is behind them shows through the
   * sub-pixel slivers.
   *
   * So this does not assert that the gaps are gone -- board.css says plainly
   * that they are not always. It asserts the other half: that what shows
   * through one is lawn rather than the page. Which case this run measured is
   * in the failure message rather than assumed by the assertion, because the
   * geometry depends on the fixture and the project.
   *
   * Computed style, not the stylesheet text: a declaration that lost the
   * cascade, or a token that stopped resolving, would still be in the source.
   */
  await startDailyAttempt(page, QUIET);

  const paint = await page.evaluate(() => {
    const isClear = (c: string) => c === 'transparent' || /rgba\(0, 0, 0, 0\)/.test(c);
    const board = document.querySelector('.board') as HTMLElement;
    const tile = document.querySelector('.board__cell > .tile') as HTMLElement;
    /* The nearest ancestor that actually paints: what a sliver would have
     * shown before the lawn painted itself. */
    let behind = '';
    for (let el = board.parentElement; el; el = el.parentElement) {
      const c = getComputedStyle(el).backgroundColor;
      if (!isClear(c)) {
        behind = c;
        break;
      }
    }
    const cell = document.querySelector('.board__cell')!.getBoundingClientRect();
    return {
      boardClear: isClear(getComputedStyle(board).backgroundColor),
      board: getComputedStyle(board).backgroundColor,
      tile: getComputedStyle(tile).backgroundColor,
      behind,
      fractional: !Number.isInteger(cell.width),
    };
  });

  expect(
    paint.boardClear,
    `the lawn must paint a base colour of its own (tiles are ${
      paint.fractional ? 'fractional' : 'whole-pixel'
    } here, and ${paint.behind} is behind them)`,
  ).toBe(false);
  expect(paint.board, 'the lawn and its tiles must share one base colour').toBe(paint.tile);

  /* The premise, stated as an assertion so it cannot quietly stop holding: if
   * the page behind the lawn were already the lawn colour, none of the above
   * would be protecting anything. */
  expect(paint.behind, 'nothing is behind the lawn to show through a gap').not.toBe('');
  expect(
    paint.behind,
    'the page behind the lawn is already lawn-coloured; this guard has stopped meaning anything',
  ).not.toBe(paint.tile);
});

test.describe('replay', () => {
  /* Replay is one of the three surfaces that opted into the pad and the only
   * one with no coverage at all: the unit suite mounts a bare <Board>, and no
   * spec in this directory enters Replay. Its disabled source is also distinct
   * -- `cardShown()` rather than the daily board's `submitting` or the
   * tutorial's `complete()` -- so nothing was checking that derivation against
   * a rendered pad. */
  async function enterReplay(page: Page) {
    await startDailyAttempt(page, QUIET);
    for (const d of fixture.directions) {
      await page.getByRole('button', { name: DIRECTION_LABEL[d] }).click();
    }
    await expect(page.getByTestId('attempt-result')).toBeVisible();
    await page.getByRole('button', { name: 'Replay' }).click();
    await expect(page.getByTestId('attempt-replay')).toBeVisible();
  }

  test('the pad is present, reachable, and moves the mower', async ({ page }) => {
    await enterReplay(page);

    const pad = page.getByRole('group', { name: 'Direction controls' });
    await expect(pad).toBeVisible();
    await expectEveryKeyReachable(page);
    await expectGenerousTargets(page);

    /* Deliberately not expectNoColumnOverflow here. Replay's column does
     * overflow -- measured 81px at 412x915 and 69px at 375x667 -- because it
     * carries an Undo/Restart/Back row the daily board does not, and that row
     * is what lands below the fold. The pad itself is on screen at every
     * viewport, which is what this asserts instead.
     *
     * The overflow assertion exists because a failed scroll on the lawn is
     * classified as a swipe and spends a scored move. Replay is explicitly not
     * scored, so that harm does not apply here -- asserting zero overflow
     * would be borrowing a rule from a surface with different stakes. The
     * action row being reachable only by scrolling is a real if minor issue,
     * reported rather than absorbed. */
    const padOnScreen = await page.evaluate(() => {
      const r = document.querySelector('.arrowpad')!.getBoundingClientRect();
      return r.bottom <= window.innerHeight && r.top >= 0 && r.right <= window.innerWidth;
    });
    expect(padOnScreen, "Replay's pad must be fully on screen").toBe(true);

    // The mower's position is Replay's own record of a legal move, so this
    // cannot pass on a press that was merely received.
    const before = await page.locator('.board__player').getAttribute('style');
    for (const key of KEYS) {
      await page.getByRole('button', { name: key }).click();
    }
    expect(
      await page.locator('.board__player').getAttribute('style'),
      'a pad press in Replay must move the mower',
    ).not.toBe(before);
  });

  test('the pad is disabled while the score card is up, and live once dismissed', async ({
    page,
  }) => {
    await enterReplay(page);

    // Finish the replay to raise its score card; `cardShown()` then disables
    // the pad. This is the derivation no other test reaches.
    for (const d of fixture.directions) {
      await page.getByRole('button', { name: DIRECTION_LABEL[d] }).click();
    }
    await expect(page.getByTestId('replay-complete')).toBeVisible();

    for (const key of KEYS) {
      await expect(page.getByRole('button', { name: key })).toBeDisabled();
    }

    // Dismissing the card hands the controls back.
    await page.getByRole('button', { name: 'View board' }).click();
    await expect(page.getByTestId('replay-complete')).toBeHidden();
    for (const key of KEYS) {
      await expect(page.getByRole('button', { name: key })).toBeEnabled();
    }
  });
});

/* The last five minutes of a puzzle's window.
 *
 * The closing-soon notice is the only element that joins the play column after
 * the layout has already been solved, and it arrives daily on the surface with
 * the least room to give. Unguarded it cost a 320x568 phone 57px of scroll and
 * put the pad 39px below the fold, and took a 568x320 one from 12.3px tiles to
 * 10.2px on a 16x16 board -- under the floor the lawn's min-height exists to
 * hold.
 *
 * These assert the property rather than the proxy. `expectNoColumnOverflow`
 * stands in for "nothing the player needs is below the fold", and on the
 * smallest portrait phone with the notice up the two genuinely part company:
 * 9px of scroll remains beneath a fully visible pad. Buying those 9px back
 * costs about 40px of lawn, which puts the largest board under the playability
 * floor -- a worse trade than a short scroll. So reachability and playability
 * are asserted directly here, on every viewport, instead. */
test.describe('closing window', () => {
  test('the pad stays reachable and the lawn stays playable while the notice is up', async ({
    page,
  }) => {
    await startDailyAttempt(page, CLOSING);

    /* First, because everything below it passes vacuously on a page that never
     * rendered the notice -- which is exactly how this state went unmeasured. */
    await expect(page.getByTestId('closing-soon')).toBeVisible();

    await expectNoSidewaysScroll(page);
    await expectEveryKeyReachable(page);
    await expectGenerousTargets(page);
    await expectPlayableLawn(page);

    const padOnScreen = await page.evaluate(() => {
      const r = document.querySelector('.arrowpad')!.getBoundingClientRect();
      return r.bottom <= window.innerHeight && r.top >= 0 && r.right <= window.innerWidth;
    });
    expect(padOnScreen, 'the pad must stay on screen while the notice is up').toBe(true);
  });
});
