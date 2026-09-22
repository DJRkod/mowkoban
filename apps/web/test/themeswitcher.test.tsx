/* U3 ThemeSwitcher tests: written before implementation (red-first). */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, cleanup, fireEvent } from '@solidjs/testing-library';
import { ThemeSwitcher } from '../src/layout/ThemeSwitcher';
import { registerTheme, resetThemesForTest, type Theme } from '../src/styles/themes';
import { noteFinishedDates, resetUnlockForTest } from '../src/styles/unlock';
import { releaseInstantMs } from '../src/attempt/date';
import { createSignal } from 'solid-js';

/** A complete theme reusing PH's real sprite URLs, with PH's variant counts. */
function makeSecondTheme(id: string): Theme {
  const sprites = {
    mowed1: '/tiles/mowed1.png',
    mowed2: '/tiles/mowed2.png',
    mowed3: '/tiles/mowed3.png',
    mowed4: '/tiles/mowed4.png',
    grass1: '/tiles/grass1.png',
    tallgrass1: '/tiles/tallgrass1.png',
    rock1: '/tiles/rock1.png',
    rock2: '/tiles/rock2.png',
    mowrioU: '/tiles/mowrio-u.png',
    mowrioD: '/tiles/mowrio-d.png',
    mowrioL: '/tiles/mowrio-l.png',
    mowrioR: '/tiles/mowrio-r.png',
    fenceLeft: '/tiles/fence-left.png',
    fenceRight: '/tiles/fence-right.png',
    fenceTop: '/tiles/fence-top.png',
    fenceBottom: '/tiles/fence-bottom.png',
  };
  return {
    id,
    name: id.toUpperCase(),
    thumbnail: sprites.mowrioD,
    variants: { rock: 2, mowed: 4, grass: 1, tallgrass: 1 },
    sprites,
  };
}

beforeEach(() => {
  resetThemesForTest();
});

afterEach(() => {
  cleanup();
  resetThemesForTest();
  resetUnlockForTest();
  localStorage.clear();
});

/** A seasonal second theme: takes over every 31 October, listable from 2026. */
function seasonalTheme(id = 'spooky'): Theme {
  return {
    ...makeSecondTheme(id),
    season: { activation: '10-31', firstListed: '2026-10-31', policy: 'override' },
  };
}

function during(date: string): number {
  return releaseInstantMs(date) + 60 * 60 * 1000;
}

describe('ThemeSwitcher visibility', () => {
  it('AE1: one registered theme + devMode false renders nothing at all', () => {
    const { container, queryByRole } = render(() => <ThemeSwitcher devMode={false} />);
    expect(queryByRole('group', { name: 'Theme' })).toBeNull();
    expect(container.innerHTML).toBe('');
  });

  it('AE2 (surface): two registered themes show two labelled buttons, even outside dev', () => {
    registerTheme(makeSecondTheme('night'));
    const { getByRole, getAllByRole } = render(() => <ThemeSwitcher devMode={false} />);
    expect(getByRole('group', { name: 'Theme' })).toBeTruthy();
    const buttons = getAllByRole('button');
    expect(buttons).toHaveLength(2);
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual(['PH', 'NIGHT']);
  });

  it('dev mode forces the switcher visible with only PH registered', () => {
    const { getByRole, getAllByRole } = render(() => <ThemeSwitcher devMode={true} />);
    expect(getByRole('group', { name: 'Theme' })).toBeTruthy();
    expect(getAllByRole('button')).toHaveLength(1);
    expect(getAllByRole('button')[0]?.getAttribute('aria-label')).toBe('PH');
  });
});

describe('ThemeSwitcher switching', () => {
  it('clicking an inactive theme activates it: aria-pressed and root attribute', async () => {
    registerTheme(makeSecondTheme('night'));
    const { getByRole } = render(() => <ThemeSwitcher devMode={false} />);
    const ph = getByRole('button', { name: 'PH' });
    const night = getByRole('button', { name: 'NIGHT' });
    expect(ph.getAttribute('aria-pressed')).toBe('true');
    expect(night.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(night);
    await Promise.resolve();
    expect(night.getAttribute('aria-pressed')).toBe('true');
    expect(ph.getAttribute('aria-pressed')).toBe('false');
    expect(document.documentElement.getAttribute('data-theme')).toBe('night');
  });

  it('re-clicking the active theme changes nothing on screen', async () => {
    registerTheme(makeSecondTheme('night'));
    const { getByRole } = render(() => <ThemeSwitcher devMode={false} />);
    const ph = getByRole('button', { name: 'PH' });
    expect(() => fireEvent.click(ph)).not.toThrow();
    await Promise.resolve();
    expect(ph.getAttribute('aria-pressed')).toBe('true');
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });

  it('switching keeps both buttons present and only touches the root attribute', async () => {
    registerTheme(makeSecondTheme('night'));
    const { getByRole, getAllByRole } = render(() => <ThemeSwitcher devMode={false} />);
    fireEvent.click(getByRole('button', { name: 'NIGHT' }));
    await Promise.resolve();
    expect(getAllByRole('button')).toHaveLength(2);
    expect(document.documentElement.getAttribute('data-theme')).toBe('night');
    fireEvent.click(getByRole('button', { name: 'PH' }));
    await Promise.resolve();
    expect(getAllByRole('button')).toHaveLength(2);
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false);
  });
});

describe('ThemeSwitcher accessibility', () => {
  it('uses real <button type="button"> elements (native Enter/Space activation)', () => {
    registerTheme(makeSecondTheme('night'));
    const { getAllByRole } = render(() => <ThemeSwitcher devMode={false} />);
    for (const button of getAllByRole('button')) {
      expect(button.tagName).toBe('BUTTON');
      expect(button.getAttribute('type')).toBe('button');
    }
  });

  it('each button carries a decorative thumbnail img and a title tooltip', () => {
    registerTheme(makeSecondTheme('night'));
    const { getByRole } = render(() => <ThemeSwitcher devMode={false} />);
    const night = getByRole('button', { name: 'NIGHT' });
    expect(night.getAttribute('title')).toBe('NIGHT');
    const img = night.querySelector('img');
    expect(img).toBeTruthy();
    expect(img?.getAttribute('alt')).toBe('');
    expect(img?.getAttribute('src')).toBe('/tiles/mowrio-d.png');
  });
});

describe('the picker offers only what this player may pick (U3)', () => {
  it('AE4: a registered but unlisted seasonal theme is not offered', () => {
    registerTheme(seasonalTheme());
    const { queryByRole } = render(() => (
      <ThemeSwitcher devMode={false} nowMs={during('2026-10-20')} />
    ));
    // One listed theme, so the control is absent entirely rather than showing a
    // single pointless button.
    expect(queryByRole('group', { name: 'Theme' })).toBeNull();
  });

  it('R25: on the activation day it is offered without having been earned', () => {
    registerTheme(seasonalTheme());
    const { getAllByRole } = render(() => (
      <ThemeSwitcher devMode={false} nowMs={during('2026-10-31')} />
    ));
    expect(getAllByRole('button').map((b) => b.getAttribute('aria-label'))).toEqual([
      'PH',
      'SPOOKY',
    ]);
  });

  it('R8: the day after, it is offered only once earned', () => {
    registerTheme(seasonalTheme());
    const after = during('2026-11-05');
    const { queryByRole, unmount } = render(() => (
      <ThemeSwitcher devMode={false} nowMs={after} />
    ));
    expect(queryByRole('group', { name: 'Theme' })).toBeNull();
    unmount();

    noteFinishedDates([{ date: '2026-10-31' }], ['10-31']);
    const earned = render(() => <ThemeSwitcher devMode={false} nowMs={after} />);
    expect(earned.getAllByRole('button')).toHaveLength(2);
  });

  it('appears across the activation instant without a reload', () => {
    // The picker must arrive with the theme, for a session already open at
    // midnight. That is why the clock is a prop rather than a read inside.
    registerTheme(seasonalTheme());
    const [now, setNow] = createSignal(releaseInstantMs('2026-10-31') - 1000);
    const { queryByRole, getAllByRole } = render(() => (
      <ThemeSwitcher devMode={false} nowMs={now()} />
    ));
    expect(queryByRole('group', { name: 'Theme' })).toBeNull();

    setNow(releaseInstantMs('2026-10-31') + 1000);
    expect(getAllByRole('button')).toHaveLength(2);
  });

  it('appears when the theme is earned mid-session, without a reload', () => {
    // Finishing the puzzle is the moment the theme is earned, and the player is
    // looking at the screen when it happens.
    registerTheme(seasonalTheme());
    const after = during('2026-11-05');
    const { queryByRole, getAllByRole } = render(() => (
      <ThemeSwitcher devMode={false} nowMs={after} />
    ));
    expect(queryByRole('group', { name: 'Theme' })).toBeNull();

    noteFinishedDates([{ date: '2026-10-31' }], ['10-31']);
    expect(getAllByRole('button')).toHaveLength(2);
  });
});
