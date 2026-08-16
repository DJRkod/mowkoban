/* U5 about page (R1/R2): a topbar nav entry labeled "About" placed immediately
 * to the right of Account, mounting a page that credits the art/code and
 * links the inspiration source. */
import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup } from '@solidjs/testing-library';
import { App } from '../src/app';
import { AboutView } from '../src/about/AboutView';

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

describe('about page', () => {
  it('credits the art and code and links the inspiration source', () => {
    const { getByTestId } = render(() => <AboutView />);
    const view = getByTestId('view-about');
    const text = view.textContent ?? '';
    expect(text).toContain('Art and code by Roger Burt and Raymond Burt.');
    expect(text).toContain('Inspired by');
    const link = view.querySelector('a[href="https://pudding.cool/2026/06/mow/"]');
    expect(link).toBeTruthy();
    expect(link?.textContent).toBe('https://pudding.cool/2026/06/mow/');
  });

  it('mounts at the #/about route', () => {
    window.location.hash = '#/about';
    const { getByTestId } = render(() => <App />);
    expect(getByTestId('view-about')).toBeTruthy();
    expect(getByTestId('view-about').querySelector('h2')?.textContent).toBe('About');
  });

  it('is reachable from a topbar nav entry immediately after Account', () => {
    const { getByRole } = render(() => <App />);
    const link = getByRole('link', { name: 'About' });
    expect(link.getAttribute('href')).toBe('#/about');
    const nav = link.closest('nav');
    const labels = Array.from(nav?.querySelectorAll('a') ?? []).map((a) => a.textContent);
    const accountIndex = labels.indexOf('Account');
    const aboutIndex = labels.indexOf('About');
    expect(accountIndex).toBeGreaterThanOrEqual(0);
    expect(aboutIndex).toBe(accountIndex + 1);
  });
});
