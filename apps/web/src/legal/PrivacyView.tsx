/* U18 / R31: the privacy policy — plain language, matching exactly what the
 * system stores and does. Every commitment here traces to a shipped
 * mechanism: minimal collection (KTD5), 90-day anonymous TTL, claim-on-sign-in
 * (U12), self-service deletion (U11), first-party counters (U17/KTD11), and
 * no third-party trackers or ads (R23). Keep this page in lockstep with those
 * mechanisms — it is a launch dependency, not marketing copy.
 *
 * The ads sentence dropped its "at launch" qualifier, so it now reads as an
 * unconditional promise. R23 is config-gated rather than permanent (see
 * config.ts): the day ads are switched on, this sentence is the one that has
 * to change with them. */
import type { Component } from 'solid-js';

export const PrivacyView: Component = () => (
  <section data-testid="view-privacy" class="privacy">
    <h2>Privacy</h2>

    <h3>What we collect</h3>
    <p>
      If you sign in with Google, we store your stable Google account ID and an editable
      display name. That is all. No email address, no profile picture, no contacts.
    </p>

    <h3>Anonymous play</h3>
    <p>
      You can play without signing in. Anonymous play data is kept for 90 days and deleted
      shortly thereafter.
    </p>

    <h3>Claiming your results</h3>
    <p>
      When you sign in, the results already stored in this browser are claimed onto your
      account, so your history and streak carry over.
    </p>

    <h3>Deleting your data</h3>
    <p>
      You can delete your account yourself from the Account page. Deletion removes your
      identity, your friend connections, and your play history.
    </p>

    <h3>Counters, not tracking</h3>
    <p>
      We count a few daily totals ourselves: visits, returns, and share-link taps.
      No identifiers are attached. There are no third-party trackers and no ads.
    </p>
  </section>
);
