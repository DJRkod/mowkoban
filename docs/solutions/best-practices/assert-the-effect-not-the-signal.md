---
title: "Assert the effect, not the signal: an observable something else also produces is not evidence"
date: 2026-10-11
category: best-practices
module: apps/web/e2e, apps/web/test
problem_type: best_practice
component: testing
severity: high
applies_when:
  - "Writing a test for a feature whose visible result is rendering, styling, or layout"
  - "Asserting that an attribute, class, flag, or request happened"
  - "Reviewing a test that passes and wondering whether it could ever fail"
  - "A feature is broken in production and the suite is green"
tags: [testing, vacuity, assertions, non-vacuity, e2e, compounding]
---

## The problem

The Halloween theme was completely dead in production for three weeks — it set
its attribute and painted nothing. Four tests covered it, and all four passed
the entire time:

| Assertion | Still true with the CSS dead? |
| --- | --- |
| `html` gains `data-theme="halloween"` on the activation date | **yes** |
| the picker shows two buttons | **yes** |
| the stored choice survives a reload | **yes** |
| switching themes fetches no new sprites | **yes** |

Every one of them asserts a **signal** the feature emits on its way to doing
something, rather than the **effect** a player would see. The attribute flips
whether or not any stylesheet applies. The picker counts registered themes, not
painted ones.

The fourth is the instructive one. "Switching fetches nothing new" looks like a
strong behavioural claim, and it is vacuous here for a reason that has nothing
to do with the theme: **the Ready screen preloads every registered theme's art
regardless of what is on screen.** The sprites were always requested. The
assertion could not fail.

## The rule

**Assert the thing the user would notice, measured the way they would notice
it.** For rendering, that means reading back computed style or geometry, not
the attribute or class that was supposed to cause it:

```ts
// Signal: true while the theme paints nothing.
await expect(page.locator('html')).toHaveAttribute('data-theme', 'halloween');

// Effect: fails the moment the stylesheet does not apply.
await expect
  .poll(() => page.locator('.tile--grass').first()
    .evaluate((el) => getComputedStyle(el).backgroundImage))
  .toContain('/tiles/halloween/');
```

The question to ask of any assertion: **what else, besides the feature working,
could make this true?** If there is an answer — a preload, a default, a
shared code path, an attribute set independently of its consequence — the
assertion is sampling that instead.

## I made the same mistake in the same session

This is the part worth remembering. While fixing the above, I wrote a new bench
test and gave it this comment:

> *Non-vacuity. The two tests above would pass against a theme whose sprites
> 404 — the attribute would flip and the board would render the default art
> underneath.*

and then asserted that the sprites were **requested**. Which the preload does
anyway. I named the exact failure mode, labelled my guard "non-vacuity", and
wrote the vacuous assertion regardless.

Calling something a non-vacuity guard does not make it one. The label is a
claim that has to be checked like any other: *delete the feature; does this
test go red?* If you cannot answer yes from the code, the guard is decoration.

## Where this bites hardest

Rendering and styling, because the chain from cause to effect runs through the
browser rather than through your code. Attributes, classes and custom
properties are all easy to assert and all upstream of the thing that can fail.

It generalises past CSS. Any time the observable is *produced by the
infrastructure around a feature* rather than by the feature — a request a
preloader also makes, a row a fixture also inserts, a log line a framework also
emits — asserting it proves the infrastructure works.

## Related

- [[a-harness-without-the-production-policy-proves-nothing]] — the other half
  of why the dead theme survived: the harness could not reproduce the condition
  that killed it.
- [[a-mockup-that-cannot-be-wrong-cannot-catch-anything]] — the same idea about
  evidence built from your own assumptions.
- [[a-suite-that-does-not-pin-a-variable-is-sampling-it]] — a suite that does
  not control an input is measuring whatever it happened to get.
