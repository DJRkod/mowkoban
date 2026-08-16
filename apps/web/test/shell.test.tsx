/* U7 shell tests: written before implementation (red-first). */
import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup } from '@solidjs/testing-library';
import { App, BetaBadge } from '../src/app';
import { adsEnabled } from '../src/config';

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

describe('app shell', () => {
  it('renders the game title in the top bar', () => {
    const { getByRole } = render(() => <App />);
    expect(getByRole('heading', { name: 'Mowkoban' })).toBeTruthy();
  });

  it('renders nav placeholders for Stats, Archive, Friends, Account', () => {
    const { getByRole } = render(() => <App />);
    for (const name of ['Stats', 'Archive', 'Friends', 'Account', 'About']) {
      expect(getByRole('link', { name })).toBeTruthy();
    }
  });

  it('renders a date slot in the top bar', () => {
    const { container } = render(() => <App />);
    expect(container.querySelector('[data-slot="date"]')).toBeTruthy();
  });
});

describe('Open Beta topbar badge (client-date derived)', () => {
  it('renders an Open Beta link to #/about on a beta date', () => {
    const { getByRole } = render(() => <BetaBadge today="2026-08-16" />);
    const link = getByRole('link', { name: /open beta/i });
    expect(link.getAttribute('href')).toBe('#/about');
  });

  it('renders nothing at all from the first official date on', () => {
    const { container } = render(() => <BetaBadge today="2026-08-17" />);
    expect(container.querySelector('.topbar__beta')).toBeNull();
    const later = render(() => <BetaBadge today="2026-09-01" />);
    expect(later.container.querySelector('.topbar__beta')).toBeNull();
  });

  it('lives beside the mode slot in the shell, never inside it (AE5)', () => {
    const { container, getByRole } = render(() => <App today="2026-08-16" />);
    expect(getByRole('link', { name: /open beta/i })).toBeTruthy();
    // NOT inside the mode span — Replay's imperative writes clear that slot.
    expect(container.querySelector('[data-slot="mode"] .topbar__beta')).toBeNull();
    expect(container.querySelector('.topbar .topbar__beta')).toBeTruthy();
  });
});

describe('ad slot (R23)', () => {
  it('is disabled by config at launch', () => {
    expect(adsEnabled).toBe(false);
  });

  it('renders nothing at all when adsEnabled is false', () => {
    const { container } = render(() => <App />);
    expect(container.querySelector('[data-region="ad-slot"]')).toBeNull();
  });
});

describe('view switcher', () => {
  it('shows the Today view by default', () => {
    const { getByTestId } = render(() => <App />);
    expect(getByTestId('view-today')).toBeTruthy();
  });

  it('swaps views when the hash changes', async () => {
    const { findByTestId, queryByTestId } = render(() => <App />);
    window.location.hash = '#/stats';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(await findByTestId('view-stats')).toBeTruthy();
    expect(queryByTestId('view-today')).toBeNull();

    window.location.hash = '#/archive';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(await findByTestId('view-archive')).toBeTruthy();
  });

  it('falls back to the Today view for unknown hashes', async () => {
    const { findByTestId } = render(() => <App />);
    window.location.hash = '#/nonsense';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(await findByTestId('view-today')).toBeTruthy();
  });
});
