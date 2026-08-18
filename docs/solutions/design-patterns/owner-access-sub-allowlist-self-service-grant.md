---
title: "Granting privileged access without stored PII: Google sub allowlist with self-identifying 403"
date: 2026-08-17
category: design-patterns
module: services/api owner endpoints
problem_type: design_pattern
component: authentication
severity: medium
applies_when:
  - "A privileged endpoint must be restricted to specific people on a system that deliberately stores no PII (no email addresses)"
  - "Adding a new privileged user when the only stable identifier is the Google `sub` claim, which only the person themselves can learn by signing in"
  - "Designing an env-driven allowlist (comma-separated value via SSM) that must stay backward compatible with a single legacy value"
  - "Deciding what an authenticated-but-unauthorized 403 response should reveal to make grants self-service without leaking anyone else's identifier"
tags:
  - "authorization"
  - "allowlist"
  - "google-sub"
  - "privacy-by-design"
  - "self-service-grant"
  - "ssm-config"
  - "http-403"
  - "owner-endpoints"
---

# Granting privileged access when no PII is stored: sub-based allowlists and the self-identifying 403

## Context

Mowkoban deliberately stores no email addresses. The account screen makes that a user-facing promise — "Nothing else — no email is ever stored." (`apps/web/src/account/AccountView.tsx:165`). When the owner asked whether a second email address could be granted owner-level access to the private stats endpoint (`GET /owner/stats`), the honest answer was that the system *cannot* grant by email: there is no stored email to match against. The identity the API does hold is the opaque Google `sub` from sign-in, kept as `session.userId`.

The shipped solution (PR #22, merged, DJRkod/mowkoban) turns the single-owner gate into a comma-separated allowlist of Google subs, and makes the denial itself the enrollment mechanism.

## Guidance

**1. Gate on an allowlist of opaque provider identifiers, configured as a comma-separated env value.**

`services/api/src/lib/config.ts:24-31` documents the field:

```ts
/**
 * U17 owner gate: the Google `sub` values permitted to read
 * GET /owner/stats. Infra supplies them via the OWNER_SUB env var sourced from
 * SSM Parameter Store — no bespoke admin secret exists in the codebase.
 * Comma-separated allowlist of Google subs; a single value keeps working
 * unchanged. Empty means nobody is the owner (the endpoint always 403s).
 */
ownerSubs: string[];
```

Parsing (`config.ts:50-55`) deliberately mirrors the existing `SITE_ORIGIN` origin-allowlist treatment — trim entries, drop empties — so the legacy single-sub SSM value keeps working with zero migration:

```ts
// Comma-separated like SITE_ORIGIN: trimmed, empties dropped, so the
// original single-sub SSM value keeps working unchanged.
const ownerSubs = (env['OWNER_SUB'] ?? '')
  .split(',')
  .map((s) => s.trim())
  .filter((s) => s.length > 0);
```

The value comes from SSM Parameter Store (`/mowkoban/owner-sub`) via the `OWNER_SUB` env var. Empty allowlist means nobody is owner — fail closed.

**2. Make the denial teach the grant.**

A Google sub is learnable only by the person who signs in with it, so the 403 for an authenticated-but-not-allowlisted caller embeds that caller's own sub and the exact place to add it. `services/api/src/counters/routes.ts:137-150`:

```ts
router.register('GET', '/owner/stats', async (ctx: Ctx) => {
  const session = await requireSession(ctx);
  if (!ctx.config.ownerSubs.includes(session.userId)) {
    // Self-service grant path: the 403 tells a signed-in visitor their own
    // Google sub (their identifier, nothing about anyone else), so adding
    // them is "append this value to the OWNER_SUB allowlist" — no email
    // lookup exists because no email is ever stored.
    throw new ApiFailure(
      403,
      'FORBIDDEN',
      `owner only. Your Google sub is ${session.userId} — to grant this account access, append it (comma-separated) to the OWNER_SUB allowlist (SSM /mowkoban/owner-sub) and redeploy the API stack.`,
      false,
    );
  }
  ...
```

Privacy analysis: the response reveals only the caller's own identifier, to the caller. It exposes nothing about other users and tells the server nothing it did not already know.

**3. The grant ceremony — no email lookup, no database mutation, no admin UI.**

1. The candidate signs in on the site.
2. They visit the gated URL once and read their sub off the 403 message.
3. The admin appends that sub (comma-separated) to the `OWNER_SUB` value in SSM and redeploys the API stack.

Step 3 is one sentence to describe and two traps to execute. `put-parameter` **replaces** the value rather than appending, so the write must restate every existing sub or the grant silently becomes a revocation of everyone else; and the redeploy needs context flags whose production values are not in the repo, where the placeholder defaults would deploy cleanly while breaking sign-in. Neither trap is visible from this document's design, which is exactly why the operational half is written down separately — see `docs/solutions/best-practices/recover-cdk-context-from-live-stack-before-ssm-redeploy.md` for why, and `docs/runbook.md` section 8 for the checklist to work from.

**Pin the behavior with tests.** `services/api/test/counters.test.ts` fixes the config as `ownerSubs: [OWNER_SUB, 'second-owner-sub']` (line 33) and pins three properties:

- The 403 names the caller's own sub (lines 290-293): `expect(res.status).toBe(403); ... expect(JSON.stringify(res.body)).toContain('sub-1');`
- A second allowlisted sub gets 200 — "allows any sub on the comma-derived allowlist (second owner)" (lines 295-300).
- An empty allowlist 403s everyone, even the original owner sub — "403s even the owner sub when config has no ownerSub allowlisted" (lines 385-404).

## Why This Matters

- **Honesty about capability.** A no-PII system genuinely cannot do email-based role grants. Reaching for the identifier the system actually holds (the provider `sub`) keeps the privacy promise intact rather than quietly eroding it "just for admins."
- **The bootstrap problem dissolves.** Nobody knows their own Google sub, and asking someone to dig it out of a JWT out-of-band is error-prone. Letting the denial page report it makes enrollment self-service with zero new attack surface: the only information disclosed is the caller's own identity, to themselves.
- **Minimal machinery.** No admin UI, no invite tokens, no database writes, no new secrets — one env value and one `includes()` check, reusing an existing config-parsing convention.
- **Fail-closed by construction.** Empty or missing `OWNER_SUB` means the endpoint 403s everyone, and a test pins that.

## When to Apply

- Any privileged or role-gated surface on a system with a deliberate no-PII posture — where "grant access to alice@example.com" is impossible by design.
- Federated-identity apps where the stable per-user identifier is an opaque provider `sub` (Google, Apple, generic OIDC) rather than anything human-memorable.
- Small-N allowlists (a handful of owners/admins) where an admin UI or invite-token flow is overkill.

**Trade-offs to accept honestly:**

- Allowlist changes require a config change and redeploy (here: edit SSM `/mowkoban/owner-sub`, redeploy the API stack). Fine for two owners; wrong for frequently changing membership. Cost this honestly: the redeploy is the expensive half, because a stack whose deploy-time context is not in version control cannot be redeployed safely without first recovering that context from the running system (`docs/solutions/best-practices/recover-cdk-context-from-live-stack-before-ssm-redeploy.md`). A grant is a five-step operation, not a one-line edit.
- The 403-teaches-the-grant pattern assumes the candidate can reach the denial page while signed in. If the gated URL is unreachable or unauthenticated callers never get that far, the self-service enrollment loop breaks.
- Keep the disclosure scoped: the 403 must embed only the *caller's own* identifier, never anyone else's, and only for authenticated callers.

**What this replaces:**

- Storing emails for role checks — violates the privacy posture and the user-facing promise.
- An invite-token flow — heavy machinery for a two-owner site.
- Asking the candidate for their sub out of band — nobody knows their own Google sub.

## Examples

- **Config parsing:** `services/api/src/lib/config.ts:50-55` — comma-split, trim, drop empties; mirrors the `SITE_ORIGIN` treatment at `config.ts:57-62` so single values keep working.
- **The gate and self-identifying 403:** `services/api/src/counters/routes.ts:139-149` — `ctx.config.ownerSubs.includes(session.userId)` and the `ApiFailure` message quoting the caller's sub plus the exact SSM parameter to append it to.
- **Test pins:** `services/api/test/counters.test.ts:33` (two-entry allowlist), `:290-293` (403 contains the caller's own sub), `:295-300` (second owner gets 200), `:385-404` (empty allowlist 403s even the owner sub).
- **The privacy promise being upheld:** `apps/web/src/account/AccountView.tsx:165` — "Nothing else — no email is ever stored."
- **Provenance:** PR #22 (merged) in DJRkod/mowkoban.

## Related

- `docs/solutions/integration-issues/google-gis-signin-button-strict-csp-embed.md` — the upstream half of the same identity flow: getting the Google credential issued and the button rendered under strict CSP; this doc is what happens after sign-in succeeds — the token's `sub` (never an email) drives authorization.
- `docs/solutions/integration-issues/cloudwatch-alarms-no-actions-and-unemitted-metric.md` — same repo convention at a different layer: a comma-separated, deploy-time owner list (alarm emails there, owner subs here) that trims entries, tolerates a single legacy value, and degrades gracefully when unset.
- `docs/solutions/best-practices/recover-cdk-context-from-live-stack-before-ssm-redeploy.md` — the operational half of this design: what the grant ceremony's "and redeploy the API stack" actually costs, and how to pay it without silently reverting uncommitted deploy context to its placeholder defaults.
- `docs/runbook.md`, section 8 (Granting owner access) — the ceremony as an operator checklist. This doc explains why the gate is shaped this way; the runbook is what to run.
