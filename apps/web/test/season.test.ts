/* U4 seasonal activation tests: the boundary test written first.
 *
 * This unit's whole value sits at two instants a year, and both are unobservable
 * in ordinary use — so every instant here is built from `releaseInstantMs` for a
 * named date, never by adding hours to another instant. That is not fussiness:
 * the November transition date is 25 hours long, so `activation + 24h` lands an
 * hour BEFORE the date stops being current, and an implementation shaped that way
 * looks correct against every test that only checks the deactivation instant.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { releaseInstantMs } from '@mowkoban/api-contract';
import {
  activeThemeId,
  registerTheme,
  resetThemesForTest,
  setTheme,
  paintTheme,
  type Theme,
  type ThemeSeason,
} from '../src/styles/themes';
import { bootTheme, resolveTheme, themeIdFor, resetSeasonForTest } from '../src/styles/season';
import { publishRunActive, resetRunPhaseForTest } from '../src/attempt/runPhase';
import { noteFinishedDates, resetUnlockForTest } from '../src/styles/unlock';
import { localCalendarDate } from '../src/attempt/date';

const HALLOWEEN_SEASON: ThemeSeason = {
  activation: '10-31',
  firstListed: '2026-10-31',
  policy: 'override',
};

function makeTheme(id: string, overrides: Partial<Theme> = {}): Theme {
  const sprites = {
    mowed1: `/tiles/${id}/mowed1.png`,
    grass1: `/tiles/${id}/grass1.png`,
    tallgrass1: `/tiles/${id}/tallgrass1.png`,
    rock1: `/tiles/${id}/rock1.png`,
    mowrioU: `/tiles/${id}/mowrio-u.png`,
    mowrioD: `/tiles/${id}/mowrio-d.png`,
    mowrioL: `/tiles/${id}/mowrio-l.png`,
    mowrioR: `/tiles/${id}/mowrio-r.png`,
    fenceLeft: `/tiles/${id}/fence-left.png`,
    fenceRight: `/tiles/${id}/fence-right.png`,
    fenceTop: `/tiles/${id}/fence-top.png`,
    fenceBottom: `/tiles/${id}/fence-bottom.png`,
  };
  return {
    id,
    name: id.toUpperCase(),
    thumbnail: sprites.mowrioD,
    variants: { rock: 1, mowed: 1, grass: 1, tallgrass: 1 },
    sprites,
    ...overrides,
  };
}

/** The seasonal theme, registered and earned, which is the steady state from
 * 1 November onward for a player who finished the puzzle. */
function registerSpookyEarned(): Theme {
  const theme = makeTheme('spooky', { season: HALLOWEEN_SEASON });
  registerTheme(theme);
  noteFinishedDates([{ date: '2026-10-31' }], ['10-31']);
  return theme;
}

function during(date: string): number {
  return releaseInstantMs(date) + 60 * 60 * 1000;
}

afterEach(() => {
  resetThemesForTest();
  resetUnlockForTest();
  resetRunPhaseForTest();
  resetSeasonForTest();
  localStorage.clear();
});

describe('the boundary (U4, R1/R2)', () => {
  it('flips at the release instant, asserted on BOTH sides in one test', () => {
    // Paired deliberately. Two tests drift apart; one of them gets updated and
    // the other keeps passing against the old behaviour. See
    // docs/solutions/best-practices/paired-boundaries-need-an-invariant-test.md.
    registerTheme(makeTheme('spooky', { season: HALLOWEEN_SEASON }));
    const boundary = releaseInstantMs('2026-10-31');

    resolveTheme(boundary - 1000);
    expect(activeThemeId(), 'one second before').toBe('ph');

    resolveTheme(boundary + 1000);
    expect(activeThemeId(), 'one second after').toBe('spooky');
  });

  it('AE1: keys on the puzzle date, not the viewer calendar date', () => {
    // The suite pins TZ two hours behind Central, so just after the Halloween
    // release the viewer's own calendar still reads 30 October. Keying on the
    // device date would deliver the Halloween board in ordinary art, and the
    // Halloween art over the following day's board.
    registerTheme(makeTheme('spooky', { season: HALLOWEEN_SEASON }));
    const justAfter = releaseInstantMs('2026-10-31') + 1000;
    expect(localCalendarDate(new Date(justAfter))).toBe('2026-10-30');
    resolveTheme(justAfter);
    expect(activeThemeId()).toBe('spooky');
  });

  it('stands down on 1 November with nothing restored', () => {
    registerSpookyEarned();
    resolveTheme(during('2026-10-31'));
    expect(activeThemeId()).toBe('spooky');
    resolveTheme(during('2026-11-01'));
    expect(activeThemeId()).toBe('ph');
  });

  it('survives the 25-hour day: still active deep inside it, inactive the next day', () => {
    // THE falsifiability check for this unit. A fixture activating on 1 November
    // — the 2026 fall-back date, 25 hours long. An implementation written as
    // `now < activationInstant + 24h` reports INACTIVE at the +24h30m instant
    // below while the puzzle date is still 2026-11-01, and reports inactive at
    // the next release just like the correct one. So only the first assertion
    // can tell them apart; the second alone proves nothing.
    //
    // The instants are hardcoded to 2026 on purpose: 1 November is the fall-back
    // date only in that year, so re-deriving them from the current year would
    // silently make this guard vacuous.
    registerTheme(
      makeTheme('fallback', {
        season: { activation: '11-01', firstListed: '2026-11-01', policy: 'override' },
      }),
    );
    const deepInside = releaseInstantMs('2026-11-01') + 24 * 60 * 60 * 1000 + 30 * 60 * 1000;
    const nextRelease = releaseInstantMs('2026-11-02');
    expect(nextRelease - releaseInstantMs('2026-11-01'), 'the day really is 25h').toBe(
      25 * 60 * 60 * 1000,
    );

    resolveTheme(deepInside);
    expect(activeThemeId(), 'inside the 25th hour').toBe('fallback');

    resolveTheme(nextRelease + 1000);
    expect(activeThemeId(), 'after the next release').toBe('ph');
  });

  it('gives the same answer regardless of the machine timezone', () => {
    // A pure function of an instant; the string it returns must not depend on
    // where the process thinks it is.
    const themes = [makeTheme('spooky', { season: HALLOWEEN_SEASON })];
    noteFinishedDates([{ date: '2026-10-31' }], ['10-31']);
    for (const ms of [releaseInstantMs('2026-10-31') + 1000, during('2026-10-31')]) {
      expect(themeIdFor(ms, themes, null)).toBe('spooky');
    }
    expect(themeIdFor(during('2026-11-01'), themes, null)).toBe('ph');
  });
});

describe('the hold while a run is being played (U4, R4)', () => {
  it('AE9: a run in progress keeps its art across the boundary, then repaints', () => {
    registerTheme(makeTheme('spooky', { season: HALLOWEEN_SEASON }));
    resolveTheme(releaseInstantMs('2026-10-31') - 1000);
    expect(activeThemeId()).toBe('ph');

    publishRunActive(true);
    resolveTheme(releaseInstantMs('2026-10-31') + 1000);
    expect(activeThemeId(), 'held while playing').toBe('ph');

    publishRunActive(false);
    resolveTheme(releaseInstantMs('2026-10-31') + 2000);
    expect(activeThemeId(), 'released when play stops').toBe('spooky');
  });

  it('AE12: a submission retrying against a dead network does not hold the change', () => {
    // The published predicate is `active`, not `active || submitting`. trySubmit
    // retries without a ceiling, so borrowing the wider predicate would strand a
    // player on the wrong skin for the entire session.
    registerTheme(makeTheme('spooky', { season: HALLOWEEN_SEASON }));
    publishRunActive(true);
    resolveTheme(releaseInstantMs('2026-10-31') + 1000);
    expect(activeThemeId()).toBe('ph');

    // Play stops; the submission is still going. AttemptFlow's phase is
    // 'submitting', which publishes active=false.
    publishRunActive(false);
    resolveTheme(releaseInstantMs('2026-10-31') + 2000);
    expect(activeThemeId()).toBe('spooky');
  });

  it('AE11: a choice made mid-run paints at once and survives the run ending', () => {
    // The player's own tap never passes through the hold, and re-resolving at run
    // end must not undo it — their tap is the more recent instruction, and
    // reverting it would be an action with no event they could attribute it to.
    registerSpookyEarned();
    resolveTheme(during('2026-10-31'));
    expect(activeThemeId()).toBe('spooky');

    publishRunActive(true);
    setTheme('ph', during('2026-10-31'));
    expect(activeThemeId(), 'paints immediately, mid-run').toBe('ph');

    publishRunActive(false);
    resolveTheme(during('2026-10-31') + 1000);
    expect(activeThemeId(), 'the tap survives the run ending').toBe('ph');
  });

  it('a tick during a run on an unchanged date changes nothing', () => {
    registerSpookyEarned();
    paintTheme('spooky');
    publishRunActive(true);
    for (const offset of [0, 1000, 2000]) {
      resolveTheme(during('2026-10-31') + offset);
      expect(activeThemeId()).toBe('spooky');
    }
  });
});

describe('a stored choice across the season (U4, R5/R6)', () => {
  it('AE2: an older choice is active on 3 November and was never rewritten', () => {
    // This test was originally written asserting only that the stored bytes were
    // unchanged, which passed whether or not the choice was ever READ — and it
    // duly passed while boot resolved against a null choice and every player lost
    // their theme on reload. The browser suite caught that; this assertion is what
    // should have. Assert the paint first, then the bytes.
    const stored = JSON.stringify({ id: 'night', day: '2026-10-02' });
    registerTheme(makeTheme('night'));
    localStorage.setItem('mowkoban:theme', stored);

    // The player does not open the app between 30 October and 3 November.
    bootTheme(during('2026-11-03'));
    expect(activeThemeId(), 'their own choice is active').toBe('night');
    // And the override computed rather than wrote: the bytes are untouched.
    expect(localStorage.getItem('mowkoban:theme')).toBe(stored);
  });

  it('boot applies a stored choice on an ordinary day', () => {
    // The plainest case, and the one whose absence let the defect through.
    registerTheme(makeTheme('night'));
    localStorage.setItem('mowkoban:theme', JSON.stringify({ id: 'night', day: '2026-10-02' }));
    bootTheme(during('2026-06-01'));
    expect(activeThemeId()).toBe('night');
  });

  it('boot lets the calendar override a stored choice on the activation day', () => {
    registerSpookyEarned();
    registerTheme(makeTheme('night'));
    localStorage.setItem('mowkoban:theme', JSON.stringify({ id: 'night', day: '2026-10-02' }));
    bootTheme(during('2026-10-31'));
    expect(activeThemeId()).toBe('spooky');
  });

  it('R1: the override beats an older choice on the activation day', () => {
    const themes = [makeTheme('spooky', { season: HALLOWEEN_SEASON }), makeTheme('night')];
    noteFinishedDates([{ date: '2026-10-31' }], ['10-31']);
    const older = { id: 'night', day: '2026-10-02' };
    expect(themeIdFor(during('2026-10-31'), themes, older)).toBe('spooky');
    // ...and hands it back the next day.
    expect(themeIdFor(during('2026-11-01'), themes, older)).toBe('night');
  });

  it('R9: a choice made TODAY beats the override for the rest of today', () => {
    const themes = [makeTheme('spooky', { season: HALLOWEEN_SEASON }), makeTheme('night')];
    const today = { id: 'night', day: '2026-10-31' };
    expect(themeIdFor(during('2026-10-31'), themes, today)).toBe('night');
  });

  it('R27: a choice naming a theme the player has not earned is not painted', () => {
    const themes = [makeTheme('spooky', { season: HALLOWEEN_SEASON })];
    const choice = { id: 'spooky', day: '2026-10-31' };
    // Unearned, and the day is past: falls back to the default rather than
    // wearing a theme they never finished for.
    expect(themeIdFor(during('2026-11-05'), themes, choice)).toBe('ph');
    noteFinishedDates([{ date: '2026-10-31' }], ['10-31']);
    expect(themeIdFor(during('2026-11-05'), themes, choice)).toBe('spooky');
  });

  it('a choice naming a theme this build no longer carries falls back', () => {
    expect(themeIdFor(during('2026-11-05'), [], { id: 'gone', day: null })).toBe('ph');
  });

  it("a 'when-unchosen' season yields to any valid choice, on its own day", () => {
    // The policy exists so a later seasonal theme that should defer to an
    // explicit preference is a value rather than a resolver change.
    const themes = [
      makeTheme('april', {
        season: { activation: '04-01', firstListed: '2027-04-01', policy: 'when-unchosen' },
      }),
      makeTheme('night'),
    ];
    noteFinishedDates([{ date: '2027-04-01' }], ['04-01']);
    const older = { id: 'night', day: '2026-10-02' };
    expect(themeIdFor(during('2027-04-01'), themes, older)).toBe('night');
    expect(themeIdFor(during('2027-04-01'), themes, null)).toBe('april');
  });
});
