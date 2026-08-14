# Mowkoban launch runbook (U18)

Operational reference for deploying, verifying, and running mowkoban.com.
Checks that can only run against real AWS infrastructure are marked
**PENDING-DEPLOY** — each must be executed and checked off against the deployed
stage before DNS cutover. Everything else in U18 (the Playwright e2e suite, the
bundle guard, the privacy page, unit suites) is proven locally by the
Verification Contract gates.

---

## 1. Deploy sequence

Run in order; every step is idempotent.

1. **Bootstrap CDK** (once per account/region; the edge stack must be in
   `us-east-1` for the CloudFront ACM certificate):

   ```sh
   pnpm --filter @mowkoban/infra exec cdk bootstrap
   ```

2. **Set SSM parameters and secrets** (before the first deploy; none of these
   live in code):

   | Parameter / env | Where | Value |
   |---|---|---|
   | `/mowkoban/origin-verify` | SSM Parameter Store | random 128-bit hex secret; CloudFront adds it as the `x-origin-verify` header on API-origin requests (`infra/lib/edge-stack.ts`), and the API rejects any request missing it (`ORIGIN_VERIFY_SECRET` env, `services/api/src/lib/config.ts`) |
   | `OWNER_SUB` | API Lambda env, sourced from SSM | the owner's Google `sub`; the only identity allowed on `GET /api/v1/owner/stats` (unset = endpoint always 403s) |
   | `GOOGLE_CLIENT_ID` | API Lambda env AND `VITE_GOOGLE_CLIENT_ID` at web build time | the production OAuth client ID; the GIS credential audience must match on both sides (`apps/web/src/config.ts`, `services/api/src/lib/config.ts`) |
   | `SITE_ORIGIN` | API Lambda env | `https://mowkoban.com` — exact Origin every state-changing request must present |

3. **Deploy with the domain enabled** (requires account credentials; without
   the flag the distribution stays on `*.cloudfront.net` and no DNS lookup
   happens):

   ```sh
   pnpm --filter @mowkoban/infra exec cdk deploy --all --context domainEnabled=true
   ```

4. **Build and upload the web client** with the production client ID
   (`VITE_GOOGLE_CLIENT_ID=... pnpm --filter @mowkoban/web build`), run the
   bundle guard (`pnpm --filter @mowkoban/web run bundle-guard`), then sync
   `apps/web/dist/` to the site bucket and invalidate `/*`.

5. **Fill the puzzle bank and publish** (`services/pipeline`):

   ```sh
   pnpm --filter @mowkoban/pipeline run generate                # bank generation
   pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts assign-calendar --years 3
   pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts publish
   pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts verify  # next-7-days live at the edge
   ```

6. **Verify alarms are armed** (`infra/lib/jobs-stack.ts`): `BankDepthAlarm`
   (fewer than 180 validated future days, KTD13 — treats missing data as
   breaching), `PublishFailureAlarm` (publish Lambda errors), `BillingAlarm`
   (estimated-charges anomaly). Confirm each alarm's action reaches the
   owner's email and send a test notification.

7. **DNS cutover to mowkoban.com** happens ONLY after the deployed-stage
   checklist below is fully green AND the owner's real art and sound are in
   place — the owner's explicit go decision. Placeholder assets are never
   publicly served.

---

## 2. Deployed-stage verification checklist

Every row is **PENDING-DEPLOY**: it could not be executed in the local U18
environment (no AWS credentials) and must be run against the deployed stage.

| # | Check | How | Status |
|---|---|---|---|
| D1 | Response headers on every route (site + API): CSP exactly as in `infra/lib/edge-stack.ts` (`default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/; frame-ancestors 'none'`), HSTS with preload + includeSubdomains, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`; no inline script anywhere in the served HTML | `curl -sI` against `/`, an asset, and an `/api/v1/*` route; assert each header value | PENDING-DEPLOY |
| D2 | GIS sign-in works UNDER that CSP (script, frame, and credential POST all allowed; nothing else is) | manual sign-in on the deployed stage with the browser console open — zero CSP violations | PENDING-DEPLOY |
| D3 | Direct-bucket access denied: both S3 bucket URLs (site, puzzles) return AccessDenied (Block Public Access + OAC-only reads) | `curl` the raw `s3.amazonaws.com` URLs | PENDING-DEPLOY |
| D4 | Raw `execute-api` endpoint rejected: calling the API's default URL without the `x-origin-verify` header fails; the same call through CloudFront succeeds | `curl` both URLs | PENDING-DEPLOY |
| D5 | Date gate (KTD6/R27): day-after-tomorrow's `/puzzles/*.json` returns 404 always; tomorrow's returns 404 exactly until the KTD7 window boundary (assert with the shared window test-vector math) | `curl` around the boundary | PENDING-DEPLOY |
| D6 | `/api/*` never cached at the edge: responses carry `Cache-Control: no-store`; two signed-in sessions never receive each other's `/api` responses (KTD15 two-session cache-isolation e2e) | run the e2e claim/two-session suite against the stage | PENDING-DEPLOY |
| D7 | Cross-device claim walkthrough (AE1/AE2): play anonymously on device A, sign in — history and streak claimed; sign in on device B — same account state appears | manual, one phone + one desktop | PENDING-DEPLOY |
| D8 | Friends flow e2e: sign-in claims the result and Friends shows it to a confirmed friend | e2e against the stage | PENDING-DEPLOY |
| D9 | Lighthouse mobile ≥ 95 on the deployed site | `lighthouse --preset=mobile https://<stage>/` | PENDING-DEPLOY |
| D10 | Real-device feel check: board input (tap, swipe), shake feedback, and motion on an actual phone (recorded per U8's verification note) | manual | PENDING-DEPLOY |
| D11 | Throttles: a burst of invalid submissions or anonymous-ID minting is throttled without affecting a legitimate player (per-IP/per-identity limits beyond gateway defaults) | scripted burst against the stage while a second client plays | PENDING-DEPLOY |
| D12 | Anonymous TTL matches the privacy policy: results table TTL is 90 days and the read path filters expired rows | inspect table TTL config + a seeded expired row | PENDING-DEPLOY |
| D13 | Deletion end-to-end: self-service account deletion removes identity, friend edges, and history (verify by direct table reads afterwards) | manual + AWS console/CLI | PENDING-DEPLOY |
| D14 | Alarms fire: force `BankDepthAlarm` (or use its missing-data path) and `PublishFailureAlarm` into ALARM in a dev stage; confirm the owner email arrives | AWS console | PENDING-DEPLOY |
| D15 | Log hygiene spot-check — see section 6 | CloudWatch Logs Insights | PENDING-DEPLOY |
| D16 | Offline shell against the real CDN: first load installs the service worker; airplane-mode reload still renders the shell and the cached board | manual on a phone | PENDING-DEPLOY |
| D17 | Every Product Contract Success Criterion individually checked and recorded here before cutover | walkthrough | PENDING-DEPLOY |

---

## 3. Art-swap procedure

The placeholder tile art is a pure-CSS pattern system; the swap procedure is
documented in the header of `apps/web/src/styles/tiles.css`:

1. Drop the owner's final tile images into `apps/web/public/tiles/`
   (`rock.webp`, `mowed.webp`, `grass.webp`, `tallgrass.webp`).
2. Replace each `.tile--<state>` rule body in `tiles.css` with
   `background-image: url('/tiles/<state>.webp'); background-size: cover;`
   (or replace the whole file with an art-directed version).
3. Nothing else changes: markup and TS reference only the `tile` /
   `tile--<state>` class names via `src/styles/tiles.ts`.
4. Rebuild, re-run `bundle-guard`, redeploy, invalidate.

**PENDING-DEPLOY:** exercise the procedure once with one sample asset (per the
Definition of Done) and record it here.

---

## 4. Bank-depth response

`BankDepthAlarm` fires when fewer than 180 validated future days remain (or
when the depth metric goes missing — missing data breaches by design).

1. Check the depth report: `pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts depth-report`.
2. Refill: `generate` (new candidates) → `assign-calendar` (idempotent; only
   fills unassigned future dates) → `publish` → `verify`.
3. If generation output is being rejected by validation, inspect the
   generator/validator versions before forcing anything — never assign an
   unvalidated level.
4. Confirm the alarm returns to OK on the next scheduled metric run.

## 5. Flagged-results review

U10 flags (never rejects) results faster than the plausibility threshold
(`FLAG_MS_PER_MOVE`, default 150 ms/move). `GET /api/v1/owner/stats`
(owner-session only, `OWNER_SUB`-gated) returns `flaggedResults` for the
30-day window alongside the share-tap / day-2 counters.

- Review cadence: weekly, and after any traffic spike.
- A rising count with plausible-looking gameplay may mean the threshold is too
  aggressive; adjust `FLAG_MS_PER_MOVE` via the Lambda env.
- A burst of flags from fresh anonymous identities is the KTD9 abuse pattern:
  check the throttles (D11) and the recalibration cohort filters before the
  weekly recalibration consumes the data.

## 6. Log-hygiene spot-check (PENDING-DEPLOY)

Structured logs use a field allowlist; identifiers appear only as short
hashes. After a dev-stage sign-in, run CloudWatch Logs Insights over the API
log groups for the session's window and grep for values that must be ABSENT:

- the Google credential JWT (search a distinctive substring of it),
- the session ID cookie value,
- the anonymous ID minted for the browser,
- any friends invite token,
- the account's display name.

All five searches must return zero hits, and every log group must show
30-day retention (set in U6, asserted by the infra synth snapshot).

---

## 7. Local verification gates (run before any deploy)

```sh
pnpm typecheck && pnpm lint && pnpm test
pnpm --filter @mowkoban/web build && pnpm --filter @mowkoban/web run bundle-guard
pnpm e2e   # Playwright, mobile + desktop projects (apps/web/playwright.config.ts)
```

The e2e suite mocks all network beyond the vite-preview origin; the
deployed-stage checklist above is what proves the real edge.
