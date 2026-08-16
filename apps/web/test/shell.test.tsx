/* U7 shell tests: written before implementation (red-first). */
import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup } from '@solidjs/testing-library';
import { App } from '../src/app';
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
