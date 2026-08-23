/* U18 privacy policy (R31): the page states the plan's commitments verbatim
 * in plain language, the '#/privacy' route mounts it, and the shell footer
 * links to it. */
import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup } from '@solidjs/testing-library';
import { App } from '../src/app';
import { PrivacyView } from '../src/legal/PrivacyView';

afterEach(() => {
  cleanup();
  window.location.hash = '';
});

describe('privacy policy page', () => {
  it('states every commitment: minimal collection, retention, claim, deletion, counters', () => {
    const { getByTestId } = render(() => <PrivacyView />);
    const text = getByTestId('view-privacy').textContent ?? '';
    // Data collected: Google stable ID + editable display name, no email.
    expect(text).toContain('stable Google account ID');
    expect(text).toContain('editable display name');
    // Case-insensitive: the commitment is what matters, not whether the copy
    // happens to start a sentence with it.
    expect(text).toMatch(/no email address/i);
    // Anonymous retention: 90 days, deleted shortly thereafter.
    expect(text).toContain('kept for 90 days and deleted shortly thereafter');
    // Claim-on-sign-in.
    expect(text).toContain('claimed onto your account');
    // Self-service deletion removes identity, friends, history.
    expect(text).toContain(
      'Deletion removes your identity, your friend connections, and your play history',
    );
    // First-party counters with no identifiers; no trackers, no ads.
    expect(text).toContain('No identifiers are attached');
    // Two commitments, checked separately and without the time qualifier the
    // copy used to carry: whether the page says "at launch" is wording, but
    // whether it still disclaims trackers and ads is the promise.
    expect(text).toMatch(/no third-party trackers/i);
    expect(text).toMatch(/no ads/i);
  });

  it('mounts at the #/privacy route', () => {
    window.location.hash = '#/privacy';
    const { getByTestId } = render(() => <App />);
    expect(getByTestId('view-privacy')).toBeTruthy();
    expect(getByTestId('view-privacy').querySelector('h2')?.textContent).toBe('Privacy');
  });

  it('is linked from the shell footer', () => {
    const { getByRole } = render(() => <App />);
    const link = getByRole('link', { name: 'Privacy' });
    expect(link.getAttribute('href')).toBe('#/privacy');
  });
});
