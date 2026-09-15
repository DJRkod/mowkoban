/* U18 privacy policy (R31): the page states the plan's commitments verbatim
 * in plain language, the '#/privacy' route mounts it, and the shell footer
 * links to it. */
import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup } from '@solidjs/testing-library';
import { ROUTE_RECOVERY_END_DATE } from '@mowkoban/api-contract';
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

  /* U7 of plan 2026-09-08-001. Every assertion in the case above uses
     `toContain` on wording this change does not touch, so all of them stay
     green whether or not routes are disclosed at all - the page could go on
     saying "That is all" and nothing here would notice. That is precisely the
     vacuity `docs/solutions/best-practices/falsifiable-verification-guards.md`
     names, and it is why these are pinned rather than left to the sweep. */
  describe('own routes (plan 2026-09-08-001: R1, R9, R17)', () => {
    function privacyText() {
      const { getByTestId } = render(() => <PrivacyView />);
      return getByTestId('view-privacy').textContent ?? '';
    }

    it('says the route of every finished puzzle is stored, and drops "that is all"', () => {
      const text = privacyText();
      expect(text).toMatch(/on each puzzle you finish/i);
      expect(text).toContain('the route you took');
      // R1 made this sentence false: routes are a fourth stored thing.
      expect(text, 'the collection list still claims to be complete').not.toMatch(/that is all/i);
      // Loosened only on case, tightened nowhere: the no-PII promise stands.
      expect(text).toMatch(/no email address/i);
      /* The product voice has no em-dashes in rendered text. Scoped to this
         page's own copy rather than asserted repo-wide, which is a bigger
         change than this unit owns - but the page that gained two paragraphs
         is the one that could have reintroduced them. */
      expect(text, 'an em-dash reached rendered copy').not.toContain('—');
    });

    it('discloses the unprompted upload from the device that played', () => {
      const text = privacyText();
      expect(text).toContain('stored on the device you played on');
      /* The wording the page is held to is the wording that matches the scan.
         `scanOwnRoutes` enumerates every route key the BROWSER holds, for any
         puzzle the account has finished - it does not, and cannot, select the
         ones this person played before signing in. The narrower claim is
         pinned as absent so it cannot come back as a tidy-up. */
      expect(text).toContain(
        'sends us the routes it has stored for puzzles your account has already finished',
      );
      expect(
        text,
        'the page claims a per-player scoping the scan does not perform',
      ).not.toContain('saved only on the device that played them');
      expect(text).toContain('so your other devices can show them too');
      // R9: the player is never asked, so the page has to say so.
      expect(text).toContain('This happens without asking');
    });

    it('states the end of the recovery window as the date the code actually stops on', () => {
      const text = privacyText();
      /* Derived from ROUTE_RECOVERY_END_DATE by a route the page does not use
         (a month table, against the page's toLocaleDateString), so this fails
         if the constant moves without the copy, if the copy is typed by hand,
         or if the formatting degrades to an ISO string or an Invalid Date. */
      const MONTHS = [
        'January', 'February', 'March', 'April', 'May', 'June',
        'July', 'August', 'September', 'October', 'November', 'December',
      ];
      const [year, month, day] = ROUTE_RECOVERY_END_DATE.split('-').map(Number);
      expect(text).toContain(
        `stops for good on ${day} ${MONTHS[month! - 1]} ${year}`,
      );
      expect(text, 'a machine date leaked into the prose').not.toContain(ROUTE_RECOVERY_END_DATE);
    });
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
