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
 * to change with them.
 *
 * "That is all" is gone from the collection paragraph, and its removal is the
 * point rather than a tidy-up: routes are now stored server-side against a
 * signed-in identity (plan 2026-09-08-001, R1), so the sentence had become
 * false. The three explicit negatives that followed it carry the commitment on
 * their own and are untouched. The recovery paragraph beside it discloses an
 * upload the player never authorises per-run (R9), which is precisely why it
 * has to be stated here, with the date it ends.
 *
 * No em-dashes in either paragraph, and that is a rule rather than a habit:
 * the product voice dropped them from rendered text (commit `copy: drop the
 * avatar's name and the em-dashes`). Where one wants to interrupt a sentence,
 * reorder the sentence.
 *
 * The recovery sentence describes the DEVICE's stored routes, not "routes you
 * finished before signing in", because that is what the code sends. The scan
 * (attempt/storage.ts `scanOwnRoutes`) enumerates every `mowkoban:route:` key
 * the browser holds regardless of who produced it, and nothing clears that
 * prefix at sign-out, so on a shared browser one person's route can reach
 * another person's account. The narrower sentence claimed a scoping the code
 * does not perform. Clearing the prefix at sign-out would make the old wording
 * true and is the wrong fix: a signed-out player's own route comes from that
 * same device copy, so wiping it would destroy their route history and break
 * the fallback for exactly the players with no account copy. The disclosure
 * moves to meet the code, not the other way round.
 *
 * Both paragraphs are line-broken so that no phrase a test asserts on straddles
 * a break: textContent keeps the source newline and indentation the browser
 * collapses, so a `toContain` across one goes red on a page that renders
 * perfectly (user-facing-copy-is-a-tested-contract.md). Reflow with that in
 * mind, not just the print width. */
import type { Component } from 'solid-js';
import { ROUTE_RECOVERY_END_DATE } from '@mowkoban/api-contract';

/* The recovery cut-off, in the page's own voice, DERIVED from the constant the
 * client and the API both enforce (routeRecovery.ts). Written out rather than
 * imported as prose because a date typed into this paragraph is a date that can
 * disagree with the one the code stops on, and nothing would catch it: a policy
 * page promising the wrong day is exactly the failure this page cannot have. */
const RECOVERY_END_WORDS = new Date(`${ROUTE_RECOVERY_END_DATE}T00:00:00Z`).toLocaleDateString(
  'en-GB',
  { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' },
);

export const PrivacyView: Component = () => (
  <section data-testid="view-privacy" class="privacy">
    <h2>Privacy</h2>

    <h3>What we collect</h3>
    <p>
      If you sign in with Google, we store your stable Google account ID,
      an editable display name, and the route you took on each puzzle you finish.
      No email address, no profile picture, no contacts.
    </p>
    <p>
      Routes you finish are stored on the device you played on.
      While we're moving routes across to accounts, opening Mowkoban on a device
      sends us the routes it has stored for puzzles your account has already finished,
      so your other devices can show them too.
      This happens without asking, and stops for good on {RECOVERY_END_WORDS}.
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
