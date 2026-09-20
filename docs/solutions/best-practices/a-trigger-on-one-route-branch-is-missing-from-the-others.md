---
title: A trigger on one route branch is missing from the others
date: 2026-09-15
category: best-practices
module: apps/web routing
problem_type: best_practice
component: testing_framework
severity: high
applies_when:
  - "One route renders one of N mutually exclusive components and a side effect is attached inside one of them"
  - "Adding a feature that must fire on every surface a player can reach, rather than on one screen"
  - "A test suite reaches a nested view by navigating from its parent, and production lets a user open that view cold"
  - "Reviewing a change that adds an onMount side effect below the point where the router picks a component"
  - "Deciding that one branch of a route deliberately does NOT get a side effect the sibling branch has"
symptoms:
  - "The one view a user opens in order to see a thing was the only view that could not go and fetch it"
  - "The device that created the data rendered correctly from its local copy while every other device showed nothing"
  - "Every test covering the feature passed, because each one mounted only the sibling branch that carried the trigger"
  - "Production logs showed the child view's requests with the parent's characteristic request entirely absent"
related_components:
  - development_workflow
  - documentation
tags: [routing, solidjs, mount-lifecycle, side-effects, test-coverage, entry-points, enumeration, archive]
---

# A trigger on one route branch is missing from every other branch

## Context

PR [#48](https://github.com/DJRkod/mowkoban/pull/48) made a player's own route
follow their account across devices. Hours after it shipped, it was reported
broken from production in the most specific way possible: a route visible on the
phone that had played the puzzle, and absent on the desktop, same account, same
date. Fixed in PR [#49](https://github.com/DJRkod/mowkoban/pull/49)
(`8a903dd`, fix commit `6cbca67`).

The Archive is two components behind one route, and Solid's `Show` renders
exactly one of them (`apps/web/src/archive/ArchiveView.tsx`):

```jsx
<Show when={selected()} keyed fallback={<><h2>Archive</h2><ArchiveList /></>}>
  {(date) => <ArchiveDay date={date} />}
</Show>
```

`ArchiveList` serves `#/archive`; `ArchiveDay` serves `#/archive/<date>`. Route
recovery — the code that offers a device's locally stored routes to the server —
was called from `ArchiveList`'s `load()` and nowhere else on this route. So a day
opened **directly** never offered anything: a bookmark, a shared link, a reload
with a day already open, or a browser restoring the last URL all land on
`ArchiveDay` without `ArchiveList` ever mounting.

That produced the sharpest possible form of the defect. **The one view a player
opens in order to see their route was the only view that could not go and get
it.** The device that had played drew its own local copy and looked entirely
correct, so nothing was visibly wrong there; every other device the player owned
showed nothing, with no way to start the transfer from the screen they were
staring at.

The production logs carried an unmistakable signature, recorded in
`docs/runbook.md` under "Archive day recovery trigger": a `/me` and a `/solution`
with **no `/results`** — a day open, the list never mounted, no offer attempted.
Across the observed window every Leaderboard visit uploaded, while eight Archive
loads produced one upload between them.

The fix was four lines. `ArchiveDay` already asks `/me` whether the viewer is
signed in, so it reuses that answer rather than adding a round trip.

## Guidance

### Enumerate the branches, because the router will not

When a route renders one of N sibling components, a side effect attached inside
one sibling is absent from all the others. This is not a subtlety of any
particular framework — it is what mutual exclusion means — but it reads as safe
because the siblings share a URL prefix, a directory, and usually a file.

The discriminator is **where the effect sits relative to the route dispatch
point**, not whether a `<Show>` is involved. A survey of `apps/web/src` found eleven
`<Show>`/fallback pairs in total, of which only two sit below a route dispatch —
the one above and one more, below. The other nine (four in `AttemptFlow`, two in
`ArchiveView`'s own row rendering, and one each in `LeaderboardView`,
`LeaderboardRow` and `TutorialView`) are not instances of this hazard at all:
every one of them branches inside a view that is *already mounted*, so which
branch renders has no bearing on whether a mount-time effect ran. The dangerous
shape is specifically a side effect living *below* the point where the router
chooses a component.

At the top level that point is explicit and enumerable
(`apps/web/src/app.tsx`):

```tsx
export const DEFAULT_VIEWS: Record<ViewName, Component> = {
  today: TodayView,   stats: StatsView,     archive: ArchiveView,
  leaderboard: LeaderboardView, friends: LeaderboardView,
  account: AccountView, about: AboutView, privacy: PrivacyView,
  tutorial: TutorialView,
};
// ...
<Dynamic component={views[view()]} />
```

Nine route names over eight distinct components, and recovery is hand-placed in
two of those components, reaching three of the names (`leaderboard` and `friends`
are the same component behind a permanent alias). That is a defensible design,
but it is a set someone maintains by hand against a registry that exists in the
tree and could be walked mechanically. The drift has already
started: `routeRecovery.ts`'s own options docblock still says "Both callers have
already resolved this through `fetchSignedIn`" — there are three now.

### Write one test that enters each branch directly

Every pre-existing recovery test mounted the list branch and stopped there — each
one awaits `archive-list` and never opens a day at all — so `ArchiveList` always
fired the trigger. The suite was not weak; it was measuring an entry path
production does not require anyone to take.

That sentence is worth getting exactly right, because the loose version of it is
already in the tree: the docblock on the new test and the body of `6cbca67` both
say the old tests reached the day *through* the list, which would at least have
mounted it. They did not reach it at all. The overstatement is harmless to the
fix and is precisely the kind of claim
`docs/solutions/workflow-issues/verification-claims-must-match-what-was-falsified.md`
exists to catch — nothing you can mutate turns a false comment red.

The uncomfortable detail is that direct entry already existed in the suite.
`apps/web/test/archive.test.tsx` had a block (`archive day: sign-in resolved on
the day branch (U7)`) that set the hash before render and mounted `ArchiveDay`
cold — and asserted only on the route toggle and the absence hint, never on
`/results`. The capability was there. Nobody had pointed it at the side effect.

The new tests set the hash before render, which is the entire point:

```ts
window.location.hash = `#/archive/${YESTERDAY}`;
const r = renderArchive();
await r.findByText(/back to archive/i);
await vi.waitFor(() => expect(routeUploads).toHaveLength(1));
```

A signed-out control sits beside it asserting `routeUploads` stays empty, so the
fix cannot degenerate into "recover unconditionally" and the sign-in gate is
pinned on the new branch too.

### A deliberate omission needs an assertion, or it is indistinguishable from the bug

The same shape recurs once more in this codebase, in the same feature, and it is
still one-sided — on purpose:

```tsx
// apps/web/src/leaderboard/LeaderboardView.tsx
<Show when={inviteToken()} fallback={<FriendsHome />} keyed>
  {(token) => <InviteLanding token={token} />}
</Show>
```

`recoverOwnRoutes` is called in `FriendsHome`'s mount and not in
`InviteLanding`'s, which also resolves sign-in and would have the answer to hand.
The reasoning is written down at the call site: *"The invite landing is
deliberately not a trigger: it is a confirmation step, not the board."* That is a
sound argument — the landing displays no route.

It is also, at the moment, the highest-probability cold direct entry in the whole
application. An invite link is by definition a URL someone opens on whatever
device they happened to read the message on. And nothing pins the decision: every
recovery test renders `<LeaderboardView />` with no invite param, so `FriendsHome`
always mounts, and the five invite-landing tests that do set an invite hash before
render assert nothing about uploads.

So the deliberate exclusion and the accidental one that just caused a production
incident were, to the test suite, the same thing. The cheap remedy is a negative
assertion on the excluded branch — *this branch offers nothing* — which records
the decision as a decision. It is the same move
`theme-pass-through-reuse-class-names-for-new-surfaces.md` uses to keep a
hand-enumerated corpus honest without extending it.

**That remedy shipped.** `apps/web/test/leaderboard.test.tsx` now carries
`it('R5/KTD5: the invite landing deliberately offers nothing')`, asserting zero
route uploads with a non-vacuity pin on the stored route, and a falsification
note recording what turns it red: adding the recovery call to the invite
landing's mount. The negative-assertion tactic has a worked instance in-tree
rather than a proposal, which is the stronger form of this doc's argument.

## Why This Matters

A green suite here was not a weak suite. Every recovery test was falsifiable,
asserted the right things, and would have caught a genuine regression in the code
it exercised. What it could not catch was an entry path it never took, and
nothing in a coverage report distinguishes "this line ran" from "this line ran
because the harness arrived by a route production does not guarantee."

The failure mode is also unusually cruel to diagnose, because the device that
would notice is the only device that looks fine. Whoever played the puzzle sees
their route drawn from local storage and has no symptom to report; the broken
experience lives on a second device that has no way to explain why it is empty.
The bug was found in production logs, not by reasoning — five plausible causes
were ruled out with measurements first (a server error, a disclosure gate
narrowed the day before, a stale client, a cold Lambda against the sign-in
timeout, a mid-session sign-in), each costing a query, and none of them was it.

The residual is worth stating plainly, because it is what makes this a practice
and not just a fixed bug: three hand-placed triggers now exist
(`ArchiveList.load()`, `ArchiveDay`'s sign-in resolution, and `FriendsHome`), and
nothing structurally prevents a fourth surface from forgetting one. The rule below
is the only thing standing between this codebase and the same defect on the next
route that gains a day parameter — of which there is already a candidate, issue
#47, proposing previous/next-day navigation on the Leaderboard.

## When to Apply

- A route renders one of N sibling components and you are adding an effect to one of them
- A feature must fire on every surface a user can reach, not on one screen
- The suite reaches a nested view by navigating from its parent, and production allows opening it cold — bookmarks, shared links, reloads, session restore
- You are reviewing an `onMount` side effect placed below the router's dispatch point
- You are deciding that one branch deliberately does not get the sibling's effect: write the assertion that records it
- A route gains a parameter, splitting one view into two

## Examples

**Before** — the trigger reachable only by navigation:

```tsx
// ArchiveList.load(), the only Archive trigger
const [entries, signed] = await Promise.all([fetchResults(), fetchSignedIn()]);
setResults(new Map(entries.map((e) => [e.date, e])));
setSignedIn(signed);
setState('ready');
recoverOwnRoutes({ signedIn: signed, results: entries });
```

**After** — the sibling reuses the answer it already fetches, and passes no
results list because it has none to lend (recovery fetches its own, the way the
Leaderboard does, and costs nothing on a device with nothing left to offer
because the judged set is consulted before the fetch):

```ts
void fetchSignedIn(controller.signal)
  .then((signed) => {
    setSignedIn(signed);
    recoverOwnRoutes({ signedIn: signed });
  })
  .finally(() => clearTimeout(timer));
```

**The enumeration that should have preceded both.** Two branches on this route,
so: does each one need the effect? `ArchiveList` — yes, it is where a player
browses. `ArchiveDay` — yes, and more urgently, because it is the screen that
*displays* the thing being recovered. The question takes one minute and neither
answer required knowing the bug existed.

## Related

- `docs/solutions/workflow-issues/repair-rounds-narrow-attention-to-the-named-defect.md` — both say "enumerate the sibling set before calling it done", and they divide on what is countable: that doc counts the read sites of a predicate you just sampled, during a repair round where attention is pinned to a named line; this one counts the mount points of a route, during a first ship where nobody has named anything yet. Its postscript reasons that `<Show>` exclusivity made a fourth gate harmlessly redundant — read the two together as the two outcomes of one question, since this is the case where the same exclusivity was the defect.
- `docs/solutions/best-practices/removing-a-restriction-revives-the-branches-it-hid.md` — the same files one PR earlier, travelling the other way. There a branch was unreachable in production and the change made it reachable; here the branch was always reachable in production and only ever unreachable in the suite. Both fail identically: a green suite that is evidence about a scope nobody is shipping.
- `docs/solutions/best-practices/deleting-a-code-path-orphans-shared-helper-coverage.md` — the same coverage mis-attribution, split by which end of the call is orphaned. There a shared helper's only guard rode on a caller that was deleted; here a shared side effect's only guard rode on an entry path production does not require. Its question is "what else were these tests testing?"; this one's is "what else should these tests have entered?"
- `docs/solutions/best-practices/a-suite-that-does-not-pin-a-variable-is-sampling-it.md` — a suite that never pins the entry path is sampling it exactly as one that never pins the clock is sampling the hour. The difference is that the clock eventually serves every state on its own, while a suite that always navigates in never serves the bookmarked one at all.
- `docs/solutions/best-practices/falsifiable-verification-guards.md` — the parent practice, and an axis its list does not yet carry. Assertion logic, environment, command, corpus and tree were all correct here; the unpinned variable was the *route into the component under test*.
- `docs/solutions/design-patterns/theme-pass-through-reuse-class-names-for-new-surfaces.md` — the negative-assertion tactic borrowed above for `InviteLanding`: rather than widening a hand-maintained set, the excluded member asserts that it contributes nothing.
- `docs/runbook.md`, section "Archive day recovery trigger — LIVE 2026-09-15" — the incident record: the log signature, the five causes ruled out by measurement, and the alarm's first real datapoints.
