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

0. **Create the Route 53 hosted zone and start delegation** (the long pole —
   first, always). The edge stack looks the zone up (`HostedZone.fromLookup`);
   it never creates it.

   ```sh
   aws route53 create-hosted-zone --name mowkoban.com --caller-reference mowkoban-$(date +%s)
   aws route53 get-hosted-zone --id <zone-id>   # read the four NS records
   ```

   The owner then replaces mowkoban.com's nameservers at Squarespace with
   those four NS records. Registrar processing plus propagation can take
   hours (sometimes 24-48h) — everything below proceeds without waiting.

1. **Bootstrap CDK** (once per account/region; the edge stack must be in
   `us-east-1` for the CloudFront ACM certificate):

   ```sh
   pnpm --filter @mowkoban/infra exec cdk bootstrap
   ```

2. **Set SSM parameters and deploy-time context** (before the first deploy;
   none of these live in code):

   | Parameter / context | Where | Value |
   |---|---|---|
   | `/mowkoban/origin-verify` | SSM Parameter Store | random 128-bit hex secret; CloudFront adds it as the `x-origin-verify` header on API-origin requests (`infra/lib/edge-stack.ts`), and the API rejects any request missing it (`ORIGIN_VERIFY_SECRET` env, `services/api/src/lib/config.ts`) |
   | `/mowkoban/owner-sub` | SSM Parameter Store (must exist before the first deploy — CFN resolves it at deploy time) | comma-separated allowlist of Google `sub` values; feeds the API Lambda's `OWNER_SUB` env — the only identities allowed on `GET /api/v1/owner/stats` (unset = endpoint always 403s). To add an owner, see [Granting owner access](#8-granting-owner-access) |
   | `googleClientId` | CDK context (`-c googleClientId=...`) AND `VITE_GOOGLE_CLIENT_ID` at web build time | the production OAuth client ID; the GIS credential audience must match on both sides (`apps/web/src/config.ts`, `services/api/src/lib/config.ts`). Create the OAuth client with authorized origin `https://mowkoban.com` only — the CloudFront origin is added after step 3 reveals the domain |
   | `siteOrigin` | CDK context (`-c siteOrigin=...`) → API Lambda `SITE_ORIGIN` env | comma-separated allowlist of origins every state-changing request's Origin must be in; the first entry is the canonical origin. At go-live: `https://mowkoban.com,https://<distribution-domain>` (the CloudFront entry is retired after DNS stabilizes) |
   | `alarmEmails` | CDK context (`-c alarmEmails=a@x,b@y`) → SNS subscriptions on `MowkobanJobs`'s alarm topic | comma-separated operator emails that receive every CloudWatch alarm and OK notification. Ops-only, nothing user-facing. Each subscriber confirms once via SNS's email. **Omitting this on a redeploy DELETES the existing subscriptions — see the warning below.** |

   > **Context is not remembered between deploys.** CDK context lives on the
   > command line, not in the stack. Every value in the table above must be
   > passed on EVERY deploy that touches its stack — omitting one does not
   > preserve the deployed value, it removes it.
   >
   > This bites hardest with `alarmEmails`, because the loss is silent and the
   > thing you lose is the notification that something else broke. Before any
   > `--all` deploy, recover the live values rather than trusting memory:
   >
   > ```sh
   > # Alarm subscribers (the emails to pass back via -c alarmEmails=)
   > TOPIC=$(aws sns list-topics --region us-east-1 \
   >   --query "Topics[?contains(TopicArn,'AlarmTopic')].TopicArn" --output text)
   > aws sns list-subscriptions-by-topic --region us-east-1 --topic-arn "$TOPIC" \
   >   --query "Subscriptions[].Endpoint" --output text
   >
   > # googleClientId and siteOrigin, recovered from the running API Lambda
   > FN=$(aws lambda list-functions --region us-east-1 \
   >   --query "Functions[?starts_with(FunctionName,'MowkobanApi')].FunctionName" --output text)
   > aws lambda get-function-configuration --region us-east-1 --function-name "$FN" \
   >   --query "{clientId: Environment.Variables.GOOGLE_CLIENT_ID, \
   >             siteOrigin: Environment.Variables.SITE_ORIGIN}"
   > ```
   >
   > Never dump the Lambda's whole environment — `ORIGIN_VERIFY_SECRET` lives
   > there, and it must not appear in a terminal, a log, or this document.
   > Query the two keys by name, as above.
   >
   > **Always `cdk diff` before `cdk deploy`, and read it for destroys.** A
   > context value you forgot shows up there as a `[-] ... destroy` line before
   > it shows up as a missing alert at 3am. If the change you intend only
   > touches one stack, deploy that stack by name instead of `--all`; that is
   > the narrowest way to keep an unrelated stack's context out of the blast
   > radius.
   >
   > **Naming one stack does not deploy only that stack — CDK also deploys its
   > dependencies.** `MowkobanEdge` consumes `MowkobanApi`'s endpoint, so
   > `cdk deploy MowkobanEdge` deploys the API too. On 2026-09-02 that ran
   > without the API's context and replaced `GOOGLE_CLIENT_ID` with the
   > `unset.` fallback, breaking Google sign-in for ~20 minutes, blanking
   > `SITE_ORIGIN`'s CloudFront entry, and deleting
   > `ALL_PLAYERS_AVERAGE_START_DATE` outright. Reading which stack *consumes*
   > a context value is not enough; what matters is which stacks the command
   > *deploys*. Before any targeted deploy, run
   > `cdk diff <Stack>` and check the header of every stack it prints — if a
   > stack you did not name appears with differences, its context is about to
   > be applied too. Pass that stack's values, or accept that they will be
   > replaced by defaults.

3. **Deploy — two phases; the domain flag never gates the first deploy.**

   Phase A (immediately — the distribution comes up on `*.cloudfront.net`
   with no DNS/ACM dependency):

   ```sh
   pnpm --filter @mowkoban/infra exec cdk deploy --all -c googleClientId=... -c siteOrigin=... -c alarmEmails=... -c allPlayersAverageStartDate=...
   ```

   Read the `DistributionDomain` output, then: add it to the OAuth client's
   authorized origins (Google origin changes can lag minutes-to-hours) and
   redeploy with `siteOrigin` including it, so sign-in and submissions work
   at the CloudFront URL during the propagation window.

   Phase B (only after `dig NS mowkoban.com` shows the Route 53 nameservers
   at the registry — with `domainEnabled=true` CloudFormation waits on ACM
   DNS validation, which cannot complete until delegation is live):

   ```sh
   pnpm --filter @mowkoban/infra exec cdk deploy --all --context domainEnabled=true -c googleClientId=... -c siteOrigin=... -c alarmEmails=... -c allPlayersAverageStartDate=...
   ```

   This is an in-place update adding the certificate and alias; the
   CloudFront URL is unchanged. After mowkoban.com serves traffic and DNS
   has stabilized, retire the CloudFront entry from the `siteOrigin`
   allowlist and the OAuth client's authorized origins (or record it as an
   accepted standing origin).

4. **Build and upload the web client** with the production client ID
   (`VITE_GOOGLE_CLIENT_ID=... pnpm --filter @mowkoban/web build`), run the
   bundle guard (`pnpm --filter @mowkoban/web run bundle-guard`), then sync
   `apps/web/dist/` to the site bucket and invalidate `/*` — bucket and
   distribution come from the stack outputs, no console archaeology:

   ```sh
   aws s3 sync apps/web/dist/ s3://<SiteBucketName output>/ --delete
   aws cloudfront create-invalidation --distribution-id <DistributionId output> --paths "/*"
   ```

   The admin bench is published separately, to its own bucket
   ([section 10](#10-publishing-the-admin-bench)) — `--delete` here cannot
   reach it. Keep it that way: a bench living under a prefix in the site
   bucket would be erased by this command on every deploy. Vetted changes go
   to the bench **before** they come here.

5. **Fill the puzzle bank and publish** (`services/pipeline`). The bank must
   be regenerated under the size profiles (6x6 Monday … 11x11 Saturday, and
   Sunday sizes 12x12–16x16 by which Sunday of the month the date is — the
   monthly Sunday ramp) before first publish; `--start 2026-08-15` covers the
   Open Beta days:

   ```sh
   pnpm --filter @mowkoban/pipeline run generate                # bank generation (size profiles)
   pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts assign-calendar --years 3 --start 2026-08-15
   pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts publish
   pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts verify  # next-7-days live at the edge
   ```

   Targeted top-ups for one size use `generate --size N --count M` (N in
   6..16; `--size` filters the generation profiles — not to be confused with
   `--bucket`, the S3 bucket-name override). Never run two `generate`
   commands concurrently: the pool index is written whole (last writer
   wins), so overlapping runs silently orphan the loser's boards. To bring an already assigned
   calendar in line after a size-rule change:
   `reassign-calendar --dry-run` (read-only against the real table; review
   per-size counts) then `reassign-calendar` — never in a window overlapping
   the 03:00 UTC DailyPublish run, which could silently overwrite a
   concurrent reassignment (or disable the DailyPublish EventBridge rule for
   the duration and re-enable after `verify`).

   **After a generator change**, the same two scheduling constraints apply to
   `refresh-calendar`, which moves already-assigned future dates off boards
   the old generator built. **Run `reassign-calendar` to convergence first**
   if any size rule also changed: `refresh-calendar` draws each replacement
   from the bucket the date is already on, so a date that is both wrong-size
   and stale gets a corrected board of the *old* size, which
   `reassign-calendar` then displaces again. Nothing is corrupted either way
   — refresh never creates a size mismatch, only preserves one — but doing
   it in that order wastes corrected inventory in the buckets you just
   topped up, and can turn into a shortage. Puzzles carry a `generatorVersion`; boards
   without the current one are not assignable, so `depth-report` stops
   counting them as spares and reports them separately as superseded.

   ```sh
   pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts depth-report
   pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts generate --size N --count M   # per size
   pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts refresh-calendar --dry-run    # REAL table, zero writes
   pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts refresh-calendar
   ```

   Size the top-up with **three** terms, not one:

   1. **Unplayed future dates of that size** — the dates to be moved. Sizes
      6x6–11x11 each serve one weekday, so they carry roughly a seventh of
      the calendar apiece; 12x12–16x16 each serve one Sunday ordinal and
      carry far fewer.
   2. **Margin for losses** — `generate` drops duplicate signatures and
      validation rejects; its report counts both, so check them after the
      run rather than assuming the requested count landed.
   3. **Headroom the refresh will not consume.** This is the one people
      miss: the refresh is designed to spend the entire corrected pool, so
      its success state is otherwise an alarm state. Every bucket lands near
      zero spares, trips `PoolSpareAlarm` at its threshold of 10, and fires
      the low-reservoir email the next morning. Leave each bucket well above
      10, plus whatever `assign-calendar` will draw before the next top-up.

   Expect a full refresh of a three-year calendar to rewrite on the order of
   a thousand dates. Review the dry run's per-size counts against that before
   authorising the real pass; a number far below it means the top-up was
   undersized and the run will report shortages instead.

6. **Verify alarms are armed** (`infra/lib/jobs-stack.ts`): `BankDepthAlarm`
   (fewer than 180 validated future days, KTD13 — treats missing data as
   breaching), `PublishFailureAlarm` (publish Lambda errors), `BillingAlarm`
   (estimated-charges anomaly), eleven `PoolSpareAlarm{0..10}` (per size
   bucket), and `RouteUploadVolumeAlarm` (route-upload requests above 300 in
   five minutes). Confirm each alarm's action reaches the owner's email and
   send a test notification. **15 alarms total**; a count that disagrees with
   `infra/test/synth.test.ts` means one was added without its existence proof.

   `RouteUploadVolumeAlarm` is the one alarm here whose missing-data setting is
   `notBreaching`, and deliberately so: `POST /routes` is a bounded one-off
   every device is meant to stop calling, so silence is the healthy state and
   `breaching` would page about the feature working as designed. It reads a
   **log metric filter** rather than a custom metric — the filter matches the
   term `"routes-uploaded"` in the API log group. It is a term match and not a
   JSON selector on purpose; see the comment on the filter before "improving"
   it, and re-prove any change with
   `aws logs test-metric-filter --filter-pattern ... --log-event-messages ...`
   against a REAL prefixed line rather than reasoning about the log format.

7. **DNS cutover to mowkoban.com** happens ONLY after the deployed-stage
   checklist below is fully green — the owner's explicit go decision. The art
   rule: **no AI-generated art is ever publicly served.** The hand-authored PH
   theme is real art and is approved for public serving (owner decision,
   2026-08-15); "placeholder" in earlier wording meant AI-generated stand-ins,
   not PH.

---

## 2. Deployed-stage verification checklist

Rows marked **PENDING-DEPLOY** have not yet been executed against the live
stage; rows with a date were executed as recorded in the go-live log below.

### Go-live execution log — 2026-08-16 (Open Beta, phase A + B)

Deployed by the compound-engineering session with the owner present.
Credentials: temporary root-session credentials via `aws login` (deviation
from the scoped-IAM-user policy; accepted by the owner — temporary creds
self-expire). Stack outputs: CloudFront `d21p2q0ahl9qa9.cloudfront.net`,
distribution `EIU3D7AF5SJRT`, site bucket
`mowkobanedge-sitebucket397a1860-hpibbpj16nvs`, puzzles bucket
`mowkobanedge-puzzlesbuckete86bd436-0yle6mwxipao`, hosted zone
`Z06940331K94TD5NBS3OO`. Bank: 1200 generated, 1096 dates assigned
(3 years from 2026-08-15), 0 shortages; 7-day horizon published + verified.
mowkoban.com resolves with a validated certificate (phase B complete).

- D1 PASS 2026-08-16 — all four headers exact on `/` (curl).
- D3 PASS 2026-08-16 — both bucket URLs return 403.
- D4 PASS 2026-08-16 — raw execute-api without `x-origin-verify` → 403;
  same route through CloudFront → 200.
- D5 PASS (boundary observed) 2026-08-16 — 2026-08-18 gated 404 while
  2026-08-16 serves; full boundary-time assertion still open.
- D14 PARTIAL 2026-08-16 — alarms wired to SNS topic + owner email
  (subscription confirmation pending); forced-ALARM test still open.
- D20 PARTIAL 2026-08-16 — live Sunday puzzle is 12x12; Monday 6x6 check
  opens with the 09:00 UTC gate.
- D21 PARTIAL 2026-08-16 — third-origin POST → 403; CloudFront-origin
  sign-in/submission pending owner test.
- D2 PASS 2026-08-16 — owner signed in on the live stage under the CSP
  (functional evidence: GIS script/frame/credential POST all succeeded).
- D9 PASS 2026-08-16 — Lighthouse mobile performance 100 (FCP/LCP 1.1s).
- D11 PASS 2026-08-16 — 60-request invalid-submit burst: 38 shed (503),
  22 reached validation (400); legitimate GET immediately after → 200.
- D12 PASS (config) 2026-08-16 — results table TTL ENABLED on `expiresAt`;
  90-day value is write-time (code-verified).
- D14 PASS 2026-08-16 — SNS subscription confirmed by the owner; alarm+OK
  actions verified on all three alarms. Forced-ALARM drill still optional.
- D15 PASS 2026-08-16 — API log sweep: 0 hits for JWT prefixes, raw Google
  sub, display name, session-cookie names.
- AE1 PASS (live) 2026-08-16 — owner's real submission (12x12, +N shown)
  displayed the beta note with no streak; stats remained zero games.
- Owner-sub set to the real Google sub (SSM v2) and MowkobanApi refreshed.
- Post-launch fix shipped same day: archive date range floored at
  2026-08-17 (ghost pre-launch rows removed; played beta dates kept).
- Open items: D5 full boundary assertion, D6-D8 (two-session/cross-device/
  friends, need second device), D10 real-device feel, D13 deletion e2e,
  D16 offline shell on a phone, D17 walkthrough, D19 first scheduled
  publish (03:00 UTC), D20 completion (Monday 6x6 after the 09:00 UTC
  gate), D21 completion (owner sign-in from the CloudFront URL).

### Launch closure — 2026-08-17 (U10 complete)

- D19 PASS — first scheduled nightly publish ran clean: publish Lambda
  0 errors in the surrounding 24h, `Mowkoban/BankFutureDays` emitted
  (1094), all 10 CloudWatch alarms OK.
- D20 PASS — launch Monday's 6x6 puzzle serving at the edge (200 for
  `/puzzles/2026-08-17.json`); first official plays and day-2 returns
  recorded in the counters table.
- Auto-flip to full launch confirmed: no deploy or toggle occurred on
  launch day; beta boundary is the puzzle date (KTD1).
- Sign-in button saga (six root causes) fixed and documented:
  `docs/solutions/integration-issues/google-gis-signin-button-strict-csp-embed.md`.
- Remaining user-side spot checks (second device, phone feel/offline,
  deletion e2e, walkthrough) are optional hardening, not launch gates.

### Fixed-release-time cutover — 2026-08-19 (plan 2026-08-18-001)

Deployed inside the 05:00Z-09:00Z clear window (see section 8: it is the only
daily window where no date sits between the old gate opening and the new
release instant, so nothing the old edge was serving got revoked).

Order and verification, web -> API -> edge:

1. **Web** — built with the production `VITE_GOOGLE_CLIENT_ID` recovered from
   the running Lambda and cross-checked against the served bundle. Bucket-vs-dist
   diff before `--delete` showed exactly three hashed assets swapping. Post-sync
   inventory matched `dist/` exactly; invalidation completed. Served bundle
   verified: correct client ID, no dev placeholder, no em-dash, new copy present.
2. **API** — `cdk deploy MowkobanApi`; diff was the Lambda code hash alone, no
   env or resource changes, confirming the recovered context matched production.
3. **Edge** — `cdk deploy MowkobanEdge --context domainEnabled=true`. The flag is
   mandatory: without it CDK strips the `mowkoban.com` alias. Diff was the
   `DateGate` function alone; alias confirmed intact afterward.

Verified live:

- `GET /solution?date=2026-08-17` -> **200**. Under the old rule that date's
  route stayed hidden until 2026-08-19T13:00Z; this is the archive-with-no-route
  defect the change exists to fix, confirmed gone in production.
- `GET /solution?date=2026-08-19` (the live puzzle) -> 404. Reveal gate holding.
- `GET /solution?date=9999-12-31` -> 400, not the 500 it returned before.
- D5 PASS — `/puzzles/2026-08-19.json` 200 (released 05:00Z), `2026-08-20` and
  `2026-08-21` 404, `2026-08-17` 200 for the archive.
- Site 200 at mowkoban.com; alias intact.

**Known exposure, time-boxed.** Web and edge shipped ~15 minutes apart rather
than with the soak this runbook recommends, because the clear window is
00:00-04:00 Central and waiting a day meant deploying at that hour. A client
loaded before the web deploy that never navigates again will ask for
`/puzzles/2026-08-20.json` from 2026-08-19T09:00Z and get 404 until
2026-08-20T05:00Z. `sw.ts` is network-first on navigations, so any ordinary
return to the site clears it. Rollback if it bites: redeploy the edge from the
previous commit; no data is involved.

| # | Check | How | Status |
|---|---|---|---|
| D1 | Response headers on every route (site + API): CSP exactly as in `infra/lib/edge-stack.ts` (`default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client; frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/; frame-ancestors 'none'`), HSTS with preload + includeSubdomains, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`; no inline script anywhere in the served HTML | `curl -sI` against `/`, an asset, and an `/api/v1/*` route; assert each header value | PENDING-DEPLOY |
| D2 | GIS sign-in works UNDER that CSP (script, frame, and credential POST all allowed; nothing else is) | manual sign-in on the deployed stage with the browser console open — zero CSP violations | PENDING-DEPLOY |
| D3 | Direct-bucket access denied: both S3 bucket URLs (site, puzzles) return AccessDenied (Block Public Access + OAC-only reads) | `curl` the raw `s3.amazonaws.com` URLs | PENDING-DEPLOY |
| D4 | Raw `execute-api` endpoint rejected: calling the API's default URL without the `x-origin-verify` header fails; the same call through CloudFront succeeds | `curl` both URLs | PENDING-DEPLOY |
| D5 | Date gate (KTD6/R27): day-after-tomorrow's `/puzzles/*.json` returns 404 always; tomorrow's returns 404 exactly until its release instant (midnight US Central; see section 8 and `packages/api-contract/src/release.ts`) | `curl` either side of the release instant | **PASS 2026-08-19** |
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
| D18 | `GET /api/v1/solution` honors the hidden-optimal rule live: the current date 404s even for an identity that already submitted; an archived played date (beta rows count) returns the route | `curl` with a played identity's `x-anon-id` on the live date and an archived date | PENDING-DEPLOY |
| D19 | Publish automation works: the daily publish Lambda's next scheduled run (03:00 UTC) completes without error and tops up the 7-day horizon; `PublishFailureAlarm` stays OK | CloudWatch logs + `verify` after the first scheduled run | PENDING-DEPLOY |
| D20 | Weekday sizes on live puzzle files: Saturday 2026-08-15 serves 11x11, Sunday 12x12, Monday 2026-08-17 serves 6x6 | `curl` the published `/puzzles/*.json` and check rows/cols | PENDING-DEPLOY |
| D21 | Full state-changing flow from the CloudFront URL during the propagation window: GIS sign-in succeeds and a score submission records (origin allowlist covers the CloudFront domain); a third origin still 403s | manual sign-in + submit from `https://<DistributionDomain>`, scripted third-origin POST | PENDING-DEPLOY |

### Hidden-optimal fix + Leaderboard — 2026-08-21 (plans 2026-08-20-001, -002)

Two changes in one deploy: the friends-list information leak (#28/PR #32) and
the Leaderboard that replaces the friends list (#29/PR #33). They shipped
together because #33 merged before the deploy, so `main` carried both.

**The leak had been live for the whole preceding session.** `GET /friends/today`
published the day's `optimalMoves` — and each friend's `moves`, which bounds it —
to any signed-in viewer who had not yet played, defeating the hidden-optimal
rule (CONCEPTS.md "Optimal"). The fix is a per-identity gate shared with
`GET /solution` (`services/api/src/score/holdsLiveResult.ts`), so the two
surfaces cannot drift again.

Order was **API first, then web** — the reverse of the 2026-08-19 entry above,
and deliberately so. The API deploy both closes the leak for every existing
client immediately (the gate is server-side, so stale bundles are covered) and
registers `GET /leaderboard` before any bundle asks for it. Shipping web first
would have handed clients a bundle calling a route that did not exist yet.

1. **Diff before deploy** — `cdk diff --all` showed the API as a Lambda code
   hash change only (no env, no resources: the recovered context matched
   production), `MowkobanEdge` with no differences, and `MowkobanJobs`
   destroying both alarm-email subscriptions. That last one was context loss,
   not an intended change; see step 2 of the deploy sequence, which this deploy
   is the reason for.
2. **API** — `cdk deploy MowkobanApi` **by name, not `--all`**, so Jobs was
   never touched. Subscriptions verified intact afterward via
   `sns list-subscriptions-by-topic`.
3. **Web** — built with the production `VITE_GOOGLE_CLIENT_ID` recovered from
   the running Lambda; bundle guard OK (25.4 kB gzip against a 50 kB budget).
   Bucket-vs-dist diff before `--delete` showed exactly three hashed assets
   swapping, 25 objects to 25. Post-sync inventory matched `dist/` exactly.
   CloudFront invalidation `/*` waited to `Completed`.
4. **Edge** — not deployed; no diff. (Had it needed one, `--context
   domainEnabled=true` is mandatory or CDK strips the `mowkoban.com` alias.)

Verified live:

- Served `main-*.js` **byte-identical** to local `dist/`; correct client ID, no
  dev placeholder.
- `GET /api/v1/leaderboard` -> 401 (registered, auth-gated) against 404 for an
  unregistered path — the route exists.
- `GET /api/v1/friends/today` -> 401, still serving. The compatibility window
  (KTD8/KTD9) is real: the old route stays until U4 retires it.
- `.friends__row--you` present in the served CSS — R7 renders, having shipped
  in PR #33 as a requirement with a passing test and no implementation.
- Account privacy note still named the streak, which was TRUE while
  `/friends/today` served streaks, and `account.test.tsx` asserted the streak
  IS mentioned. U4 flipped both together; see the U4 entry below for the
  inverted checks.
- D4 held: raw `execute-api` without `x-origin-verify` -> 403; via CloudFront
  -> 401. `/api` responses carry `Cache-Control: no-store`.
- Site 200 at mowkoban.com; `/puzzles/2026-08-21.json` 200.

**Soak clock for U4 starts here.** This is the first build in which any client
calls `GET /leaderboard`. `/friends/today` cannot be retired until the
service-worker cache has turned over for clients that loaded before this
deploy — measure from 2026-08-21T23:34Z, not from when PR #33 merged.

`SITE_ORIGIN` still carries the CloudFront entry alongside `https://mowkoban.com`.
Retiring it remains open from the 2026-08-16 go-live and was deliberately NOT
folded into this deploy — it is a posture change, not a side effect of shipping
a feature.

---

### `GET /friends/today` retirement (U4) — 2026-08-23 (plan 2026-08-20-002)

**DEPLOYED 2026-08-23T20:36Z** (API), web bundle immediately after. Merged as
PR #39 (`23cf2d8`). This is the one step in the
leaderboard plan a bundle rollback cannot undo (KTD9): once the route is
unregistered, a tab still on a pre-2026-08-21 bundle gets a 404 that the old
client swallows into "No friends yet" — a silent false empty state, not an
error. Rolling the web bundle back does not restore it; only re-registering
the route does.

**Deploy API FIRST, then the web bundle.** The order is not symmetric. The
account privacy note stopped promising that friends see your streak in the same
commit that deleted the route. API-first briefly leaves the OLD copy naming a
streak nothing serves — an overstatement, harmless. Web-first ships copy
denying streaks are shared while the route is still registered and still
deriving one per friend — a false privacy claim in the understating direction.
(Note this is the reverse of the archive-path default recorded in section 8.)

**Soak, satisfied by measurement rather than by the clock.** The clock alone
cannot bound the population this gate is about: `sw.ts` is network-first on
navigation only, so a tab that never navigates keeps its bundle indefinitely and
no amount of elapsed time drains it. Measured instead, from the API access logs
over the whole window since the 2026-08-21T23:34Z leaderboard deploy:

- 14 requests total, all inside the first 21 minutes; nothing since
  2026-08-21T23:55:28Z.
- Exactly one `GET /friends/today`, at 2026-08-21T23:35:05Z, status 401 — the
  deploy-verification probe from this runbook, one minute after the deploy, not
  a client.
- The served `main-*.js` contains zero references to `friends/today`, so no
  current client can call it.

Read honestly: near-zero traffic means the measurement mostly shows the site is
quiet, not that stale tabs were proven absent. It points the same way as the
elapsed-time reading (29h+, past one full release-to-release cycle) and the
risk is bounded by there being almost no clients at all — but it is weaker
evidence than the request count makes it look.

**Live checks after deploying** (the inverse of the 2026-08-21 entry above) —
all PASS unless noted:

- `GET /api/v1/friends/today` -> **404**. Was `401, still serving` in the
  2026-08-21 entry above, so the before/after on the route itself is the
  evidence, not the bare status code.
- `GET /api/v1/leaderboard` -> 401 (still registered, auth-gated) — the control
  that makes the 404 mean "retired" rather than "auth rejected".
  (Do NOT use `/result` as that control: it is not session-required and 404s
  anonymously as a business answer, "no result for that date".)
- Served bundle `main-tJ7birdD.js`: contains the new privacy copy once, the old
  "and your streak" zero times, and zero references to `friends/today`.
- All 25 served objects 200 after the `--delete` sync.
- Leaderboard page loads on the live client and its container text does not
  match `/streak/i`.
- **Account privacy note: NOT verified in the browser.** It renders only inside
  the signed-in branch, and this session could not complete a real Google
  sign-in. Evidence is the served-bundle grep plus `account.test.tsx`'s
  assertion on the rendered note. Worth an eyeball next time someone signs in.
- **Manual check — DONE 2026-08-23, before deploying.** (plan §Manual check
  before U4.) Both `#/friends/invite/<token>` and the canonical
  `#/leaderboard/invite/<token>` were opened against the deployed client at
  mowkoban.com with a well-formed unknown token. Both settle on the invite
  landing with identical copy — "Sign in to accept this friend invite. Head to
  the Account page, then open this link again." — and neither falls through to
  Today, which is the silent failure this check exists to catch. No uncaught
  page errors. Two caveats worth carrying: it was run signed OUT, so the
  signed-in `invite-info` display-name lookup was not exercised; and the token
  was unknown by construction, so this proves the link is RECOGNIZED and looked
  up, not that a valid invite completes. Routing is unaffected by U4 (an
  API-only change plus account copy), so the result holds after the deploy.

---

### Grass-density correction + calendar refresh — 2026-08-24 (plan 2026-08-23-001)

**SWAP COMPLETED 2026-08-24, Jobs Lambda DEPLOYED 15:43Z.** Merged as PR #40
(`66555b6`). The generator was producing ~1.4 tiles less grass than requested
on every board; the fix plus a `refresh-calendar` pass moved the whole unplayed
calendar onto corrected puzzles.

**Sequence run:** `depth-report` → `generate --size N --count M` (eleven runs,
one per size, sequential — never concurrent) → `refresh-calendar --dry-run` →
`refresh-calendar` → `cdk deploy MowkobanJobs` → verification.

**Numbers.** Top-up generated 1,469 puzzles, 0 duplicates, 0 rejects. The swap
rewrote **1,080** dates: `6x6=155 7x7=155 8x8=154 9x9=154 10x10=154 11x11=154
12x12=36 13x13=36 14x14=35 15x15=35 16x16=12`, with `shortages=0`,
`skippedPublished=0`, `skippedHorizon=6`. Served density went **78.14% →
79.23%** across the calendar (79.28% over the 1,080 rewritten dates).

**The dry run and the real run reported identically, field for field** — the
parity `test/refresh.test.ts` asserts, observed in production.

**Sixteen dates keep their pre-fix boards, permanently and correctly:** the ten
already played or current (2026-08-15..24) and the six inside the publish
horizon (2026-08-25..30). Horizon dates may already have an immutable file at
the CDN with no `publishedAt` stamp, which is exactly why the fence is the
window and not the flag. Do not "fix" them later; they will simply be served.

**Deploy scope was `--exclusively`, and that mattered.** `MowkobanJobs` depends
transitively on `MowkobanEdge` → `MowkobanApi`, so a bare
`cdk deploy MowkobanJobs` pulls the API stack into the deployment. A diff with
full recovered context showed `MowkobanApi` wanting to **replace** the
`HttpApi/ANY--api--{proxy+}` Lambda permission — its `SourceArn` moving from
`${AWS::Region}`/`${AWS::AccountId}` tokens to literals, a side effect of
`domainEnabled=true` pinning the env. That is **pre-existing drift, still
undeployed**, unrelated to this change, and replacing a live API Gateway
permission risks 5xx during the swap-out. `--exclusively` confined the deploy
to the one stack that needed it. **Anyone running `cdk deploy --all` will hit
that replacement — decide about it deliberately, not as a side effect.**

**Context recovered before deploying, per section 1 step 2:** two alarm
subscribers and `domainEnabled=true`. Both subscriptions were confirmed present
*after* the deploy, and all alarms re-checked `OK` with actions enabled.

**Verification run:** 1,096 day items carry 1,096 distinct signatures (no board
serves two dates); per-size date counts unchanged (sizes preserved); 1,080 items
stamped `generatorVersion=v2` and exactly the 16 untouchable dates left at v1.
Final assignable spares `[41,41,41,41,41,41,29,29,29,29,27]`, every bucket well
above the `PoolSpareAlarm` threshold of 10, with 1,394 superseded boards
correctly reported as not assignable.

**Known cost: the refresh is O(dates × pool-index size).** For each date the
candidate loop restarts at index position 0 and issues a `GetItem` for every
already-scheduled board before reaching a usable one. At 1,080 dates against a
doubled index that is roughly 190,000 sequential reads, ~25 minutes per pass at
~1,000 RCU/min. Fine at this scale, and the dry run gives an accurate estimate
of the real run. If the calendar or the index grows much further, batch the
candidate reads or prune scheduled entries from the index before re-running.

---

### Readable archived result board — 2026-08-26 (plans 2026-08-25-001, -002)

**DEPLOYED 2026-08-26 ~16:10Z. Web bundle only — no stack was touched.** Merged
as PR #41 (`ab40527`). An archived result rendered every mowable tile as
`Mowed`, so the optimal-route line was drawn across a featureless board; a
revealed date now shows the lawn as the puzzle set it, with independently
switchable optimal-route and own-route overlays.

**Sequence run:** §7 gates → recover `GOOGLE_CLIENT_ID` from the API Lambda →
read `SiteBucketName`/`DistributionId` from `MowkobanEdge` outputs →
`vite build` with the production client ID → `bundle-guard` → `s3 sync --delete`
→ CloudFront invalidation `/*` → verify against the **served** bundle.

**No `cdk deploy`.** The change is `apps/web` only, so nothing needed CDK
context and the undeployed `MowkobanApi` Lambda-permission drift (recorded in
the 2026-08-24 entry) stays exactly where it was. A web-only change should never
be shipped with `--all`; the S3 sync is the whole deploy.

**§7's gate order destroys the artifact it just verified — run the build LAST.**
Section 7 lists `build && bundle-guard` and then `pnpm e2e`. Playwright's
`webServer` runs its own `vite build`, which overwrites `dist/` **without**
`VITE_GOOGLE_CLIENT_ID`, so the bundle left on disk after a literal §7 run
carries the dev fallback `mowkoban-dev.apps.googleusercontent.com` from
`apps/web/src/config.ts:18-19`. Syncing that breaks Google sign-in on the live
site, and nothing in the gate output says so — the build succeeds, the guard
passes, and the bundle looks right. Caught here only by diffing the emitted
asset hash before and after the e2e run.

The fix is ordering, not vigilance: run every gate first, then `rm -rf dist`,
build with the client ID, run `bundle-guard`, and sync with nothing in between.
Before uploading, compare the embedded id against the Lambda's value and abort
on mismatch — one `grep -o '[0-9a-zA-Z_.-]*apps\.googleusercontent\.com'` on
`dist/assets/main-*.js`, never printing either value.

**Pre-sync diff, because `--delete` is destructive.** Listing the bucket against
the local tree showed 25 files each side, differing only in the three superseded
hashed assets — which is what `--delete` is for. Worth doing every time; the
site bucket is the one place a wrong `--delete` is not recoverable from the
repo.

**Verification, against the served bundle rather than `dist/`:** `index.html`
pointed at `main-mjGbcHXX.js`; the fetched asset was byte-identical to the local
build (75,496 B); `record as late`, `Everyone who finished on time` and `gold
line traces` returned **0** occurrences; `Average above optimal`, `One optimal
route is shown` and `Your route` each returned 1; the embedded client id matched
the Lambda's. The overlay styling was confirmed in the served CSS
(`board__path--own`, `attempt__routes`, `--route-optimal`/`--route-own`) because
the variant class is built at runtime and never appears as a literal in the JS.

**CI did not run for the follow-up branch.** GitHub Actions dispatched nothing
for `fix/disposal-rejection-guards` (PR #42) — no run, on push or on reopen,
with the last successful run nine hours earlier. That PR is test-only and does
not change the bundle, so it was left open rather than merged unverified; the
deploy shipped `main` as merged. Check Actions before assuming a green tree on
the next change.

---

### Admin bench go-live — 2026-09-02 (plan 2026-09-01-001)

The gated bench at `mowkoban.com/test`, plus the API-context incident that
happened alongside it. Read the incident first; it is the more useful half.

**Incident: a targeted deploy clobbered the API's context.** `cdk deploy
MowkobanEdge -c domainEnabled=true` also deployed `MowkobanApi`, because Edge
consumes the Api endpoint and CDK deploys dependencies. Without the API's
context values, CloudFormation applied the code defaults:

- `GOOGLE_CLIENT_ID` -> `unset.apps.googleusercontent.com`. `google.ts:39`
  rejects any credential whose audience does not match, so **Google sign-in was
  broken for roughly 20 minutes** — silently, since the rest of the site worked.
- `SITE_ORIGIN` -> `https://mowkoban.com`, dropping the CloudFront entry.
- `ALL_PLAYERS_AVERAGE_START_DATE` -> removed entirely.

`cdk diff` had shown all three changes before the deploy. They were misread as
an artifact of diffing with incomplete context. They were an accurate preview.

**Recovery.** The client id was recovered from the served bundle rather than
retyped (the method in
`docs/solutions/best-practices/static-site-deploy-gate-recover-build-env-from-served-bundle.md`),
and re-verified against the Lambda afterwards. `SITE_ORIGIN` was restored from
the pre-deploy diff output. `ALL_PLAYERS_AVERAGE_START_DATE` was NOT in that
output — CDK prints a removed key without its value, and the Lambda publishes no
versions, so the original was unrecoverable. It was reconstructed from the
counters table instead: `onTimeCount` is near-zero for dates through 2026-08-25
and jumps to 94/104 on 2026-08-26, so 08-26 spans the original deploy and must
stay suppressed. Set to `2026-08-26`. The dates that stay hidden as a result had
3-4 on-time results, at or below the display floor, so nothing of value is lost.

Note the counters cannot date the deploy naively: `onTimeCount` is incremented
by any post-deploy submit including late archive ones, so its mere presence on a
date proves only that the date received a later submission.

**Bench deploy.** `cdk deploy MowkobanEdge -c domainEnabled=true` added
`TestBucket`, the `/test/*` behavior, `TestPrefix` and `TestRedirect` functions,
and the bench headers policy. Diff was additions only; no destroy lines. Bench
published with the production client id and `BENCH_BUILD_ID`, guard green.

**Live publish.** Required, not optional: the `/test` bypass ships in the
service worker, so until the live site is republished a browser on v3 can serve
the cached live shell at the bench URL. `CACHE_VERSION` v3 -> v4, which costs
every current player one slower load.

**Verified after:** `/test` 301 -> `/test/` 200; the served bench CSP carries
both `frame-src 'self'` and `frame-ancestors 'self'`; both bench documents load
the chunk holding the gate; `/api/v1/owner/stats` returns 401 without a session;
live site 200 with sw v4 and the `/test` bypass present; the served bundle's
client id matches the Lambda's; today's puzzle 200.

**Still open:** R7 (the bench on a real phone) is hand-verified by design and
has not been exercised. AE5 (a live publish leaves the bench untouched) was
exercised on 2026-09-03 — see the arrow-pad entry below.

### Archive past Leaderboards — bench published 2026-09-04 (PR #46)

**BENCH ONLY. The live site was NOT touched — no `s3 sync` to the site bucket,
no invalidation, no `cdk deploy`.** Published from the branch, not from `main`:
PR #46 is open and unmerged, which is the promotion order section 10 asks for —
the bench exists to be looked at before the change is merged, not after.

**Published:** `feat/archive-past-leaderboards@f2108f9` -> test bucket
`mowkobanedge-testbucket560b80bc-9bp7sqb7xsbc`. Verified against the SERVED
artifact: `/test/` 200, the build id baked into the bench bundle, the new
scenario present, and the sign-in client id byte-identical to the live one.

**The client id came from the served production bundle**, because no local copy
exists — not in `.env`, not in CDK context. That is the recovery
`docs/solutions/best-practices/static-site-deploy-gate-recover-build-env-from-served-bundle.md`
was written for, and it is now the only source. Worth fixing separately: a
deploy that depends on scraping the thing it is about to replace has one bad day
in it.

**The bench needed a code change before it could vet anything.** Its fake
backend seeded played results against the date the app asks about — the current
puzzle — which the Archive list deliberately excludes, so the Archive had no
played rows and therefore no Leaderboard controls. Publishing without the new
"Archive history" scenario would have shown a reviewer exactly what production
already looks like, and the bench would have reported success by showing nothing.

**Still required before live, in this order:**

1. Merge PR #46, and confirm `main`'s tree is byte-identical to the reviewed branch.
2. `cdk deploy MowkobanApi` — read the diff first. Note the section 1 warning that
   `cdk deploy MowkobanEdge` deploys the API too.
3. Only then the web bundle: `rm -rf dist` -> build with the production id ->
   `bundle-guard` -> pre-sync diff -> `s3 sync --delete` -> invalidate -> verify
   against the served bundle.

**API before web is required, not preferred** (plan KTD8). An old API with a new
bundle returns `viewerPlayed: true` with every result null, which the client
renders ungated as "Not played yet" for friends who *did* play — the exact false
claim this change exists to remove. `services/api/test/leaderboard.test.ts:283`
pins that response shape. The reverse pairing is benign: a new API with an old
bundle is asked for nothing.

### Archive past Leaderboards — LIVE 2026-09-04 (PR #46 merged as `addc2e1`)

All four steps above ran, in that order, and the feature is live. Recording what
the promotion actually cost, because two of the steps were cheap only because a
previous outage made them expensive first.

**The CDK context is not in the repo, and a targeted deploy without it destroys
production config.** On 2026-09-02 `cdk deploy MowkobanApi` with no `-c` values
replaced `GOOGLE_CLIENT_ID` with the string `unset.` and broke sign-in for about
twenty minutes. So this deploy recovered all four values from live
infrastructure before running anything: `googleClientId`, `siteOrigin` and
`allPlayersAverageStartDate` from the deployed Lambda's environment (queried BY
KEY NAME — never dump the whole environment, `ORIGIN_VERIFY_SECRET` lives in
it), and `alarmEmails` from the SNS topic's subscription list. `cdk diff` with
those four in hand showed **zero environment changes and zero destroys**, which
is the only diff shape that should be allowed to proceed. Without them the diff
would have shown three variables being overwritten with `unset.` and the deploy
would have repeated the outage exactly.

The five "replace" mentions in that diff were all one `Lambda::Permission` being
re-tokenized from a hardcoded region/account to a `Ref` — a CDK version artifact,
not a resource change. Read what is replacing, not how many times the word appears.

**`dist/` cannot be trusted at deploy time.** It held the `pnpm e2e` build, which
is made with no `VITE_GOOGLE_CLIENT_ID` and would have shipped a bundle that
cannot sign anyone in. `rm -rf dist` before the production build is not hygiene,
it is the difference between a working deploy and a silent auth outage. Section 7
says build LAST for this reason; the corollary is build CLEAN.

**Verification was against the served artifact, never the local one.** The
production bundle was confirmed byte-identical to the local build, carrying the
production client id (compared, never printed) and all four feature strings. The
old bundle 403s, `/puzzles/` still 200s, and `/leaderboard` still 401s without a
session — the gate this feature reworks is intact for a signed-out caller.

**`/test/index.html` 404s and that is correct.** The bench has no `index.html`;
it is `bench.html`, reached as `/test` or `/test/` via the CloudFront function.
A probe of `/test/index.html` returns 403 (S3 OAC reports a missing key as 403,
not 404) and means nothing. Likewise the bench app bundle is `app-*.js` from a
separate entry, so it is NEVER byte-identical to production's `main-*.js` —
compare the feature content, not the hash.

**`curl -o /dev/null` exits 23 under MSYS2** while still reporting the right
status code. It is a write-to-null artifact, not a failed request.

**Do not sync the current `apps/web/dist/`.** It is the `pnpm e2e` build and
carries no client id at all — the section 7 trap, confirmed by inspection rather
than assumed.

### Arrow pad to production — 2026-09-03 (PR #44)

**DEPLOYED 2026-09-03 ~05:35Z. Web bundle only — no stack was touched.** The
on-screen arrow pad, vetted on the bench first, which is the promotion order
section 10 asks for and the first time it was followed end to end.

**Sequence run:** section 7 gates on the branch -> PR #44, CI green -> merge to
`main` -> confirm `main`'s tree is byte-identical to the reviewed branch ->
recover `GOOGLE_CLIENT_ID` from the API Lambda -> `rm -rf dist` -> build with the
production id -> `bundle-guard` -> pre-sync diff -> `s3 sync --delete` ->
invalidate -> verify against the **served** bundle. No `cdk deploy`: the diff
touched no `infra/`, so the S3 sync is the whole deploy.

**A five-minute-a-day layout defect, caught by the clock.** The gates were run
at 04:57Z and eight arrow-pad guards failed that pass at every other hour. For
the five minutes before each 05:00Z rollover, `ClosingSoonNotice`
(`CLOSING_SOON_MS`) joins the play column — the only element that arrives after
the layout has been solved. Measured: at 320x568 the pad sat **39px below the
fold** with 57px to scroll; at 568x320, where the landscape query gives up the
lawn's floor, tiles fell from 12.3px to **9.6px** on a 16x16 board, under the
playability bar the floor exists to hold. Fixed in `dbf58da` before shipping.

The blind spot was that `arrow-pad.spec.ts` never pinned its clock, so it
measured whichever of two layouts the wall clock happened to serve, and the five
minutes the notice is up were the five minutes nobody looked at.
`archive.spec.ts` and `beta.spec.ts` already pinned for exactly this reason. It
now pins both states and asserts the closing state on every viewport; the new
guard was run against the unfixed CSS first and fails on the three broken
viewports. Suite 84 -> 90.

**`--delete` pre-sync diff:** 25 files each side, differing only in the three
superseded hashed assets. Worth doing every time; the site bucket is the one
place a wrong `--delete` is not recoverable from the repo.

**The invalidation failed on the first attempt** with a connection error, after
the sync had already run. Hashed assets are safe under new filenames, but a
cached `index.html` would have kept pointing at a bundle the sync had just
deleted. Retried until it took. Treat the invalidation as part of the deploy
rather than a trailing nicety: a sync without it is a half-finished publish.

**Verified after, against the served bundle rather than `dist/`:**
`index.html` -> `main-qzaE9QND.js`, byte-identical to the local build
(76,454 B); `arrowpad` present (0 before); `--lawn-floor-give` present in the
served CSS; the served bundle's client id matches the Lambda's; site 200,
`/api/v1/owner/stats` 401 signed out, `/test` still 200.

**AE5 is now exercised.** This was a live publish while the bench was up: the
site bucket and the test bucket are different buckets, the test bucket still
held its 29 objects afterwards, and `/test` kept serving. The acceptance example
that had only ever been reasoned about has now been observed.

### Account-linked own route — LIVE 2026-09-15 (PR #48 merged as `3e0bb03`)

**DEPLOYED 2026-09-15 ~03:21Z (stacks) and ~03:22Z (web).** A player's own
route became account data, so it follows them across devices instead of living
in one browser. `MowkobanApi` and `MowkobanJobs` deployed; the web bundle
synced. `MowkobanData` and `MowkobanEdge` deliberately untouched.

**Both stacks were deployed `--exclusively`, and that mattered.** `MowkobanJobs`
now consumes `MowkobanApi`'s log group, so an unscoped `cdk deploy MowkobanJobs`
pulls in Api **and** Edge. Edge had pending changes nobody caused: two
CloudFront functions whose deployed code differs from `main` in comments only,
with the sources last edited the day *before* Edge was last deployed. Deploying
it would have pushed a CloudFront function update onto every live request for
no behavioural gain. Scoping avoided that. **The drift is still there** — worth
a look, but it is not this feature's business.

**Context recovery ran first, and the diff proved it.** All four values
(`googleClientId`, `siteOrigin`, `alarmEmails`, `allPlayersAverageStartDate`)
recovered from live infrastructure; `cdk diff` then showed **zero environment
changes and zero destroys**. The one `replace` was a `Lambda::Permission`
re-tokenizing — the same CDK artifact the 2026-09-04 entry records. Alarm
subscribers were confirmed still attached (2) after the jobs deploy, since
that loss is silent and what you lose is the notification that something else
broke.

**Verified against the live system, not the deploy log.** `POST /api/v1/routes`
returns 401 while a made-up endpoint returns 404 — the control is what makes the
401 mean "the route exists" rather than "the gate swallows everything". The
served bundle was byte-identical to the local build by SHA-256, and the client
id in the artifact matched the deployed Lambda (compared, never printed).

**A DynamoDB semantic was settled here that three review rounds could not.**
`GetItem` with a `ProjectionExpression` matching none of an existing row's
attributes returns `"Item": {}` — present but empty. Only a non-matching KEY
omits `Item`. Six reviewers had split 4-2 on it; one `aws dynamodb get-item`
ended the argument. `score/holdsLiveResult.ts` depends on this and now says so.

### Archive day recovery trigger — LIVE 2026-09-15 (PR #49 merged as `8a903dd`)

**DEPLOYED 2026-09-15 ~04:07Z. Web bundle only — no stack was touched.**
Reported from production hours after PR #48: a route visible on the phone that
opened the puzzle, absent on the desktop, same account and date.

**The Archive is two components behind one route and `Show` renders exactly
one** — `ArchiveList` for `#/archive`, `ArchiveDay` for `#/archive/<date>`.
Recovery was called only from the list's load, so a day opened directly (a
bookmark, a shared link, a reload with a day open, a browser restoring the last
URL) never offered anything. The view a player opens TO SEE their route was the
only view that could not go and fetch it.

**The logs held the answer the whole time:** a `/me` and a `/solution` with no
`/results` — a day open, the list never mounted. Across the window every
Leaderboard visit uploaded while eight Archive loads produced one upload
between them. Five plausible causes were ruled out with measurements first
(server error, the gate narrowed the day before, a stale client, a cold Lambda
against the 5s sign-in timeout, a mid-session sign-in); each cost a query, and
none of them was it.

**`RouteUploadVolumeAlarm` produced its first real datapoints during this
incident** — Sum 1 at 03:28Z and Sum 2 across 03:38–03:42Z, matching three
genuine uploads. That is leg (b) of the alarm proven with live data rather than
inference, which is the proof the go-live learning asks for and the one thing a
synth test can never supply.

### Lambda functions on Node.js 24 — LIVE 2026-12-31 (PR #81 merged as `f657f1f`)

All three functions moved from Node.js 22, which AWS stops patching on
2027-05-30 and blocks updates to from 2027-08-31. `MowkobanJobs` deployed
2026-12-30 09:05Z and `MowkobanApi` 2026-12-31 07:59Z, both `--exclusively`.
No function in the account is left on `nodejs22.x`, published versions included.

**Two previews ran before the first deploy.** The commit before the change
showed no differences against either live stack, so nothing undeployed was
waiting on `main`. The merged commit showed `Runtime` on the three functions
and nothing else. The `Lambda::Permission` replacement that the 2026-08-24 and
2026-09-15 entries call standing drift did not appear in either one.

**The jobs went first because a publisher failure has days of slack and an API
failure has none.** The publisher keeps seven days of puzzles ahead.

**A manual publisher run does not test publishing.** Run on a full horizon it
logged `published=[] skipped=7`: it checked the files and sent the metrics, but
uploaded nothing. The scheduled 03:00Z run was the proof. It logged
`published=[2027-01-06]`, verified all seven dates, and the file and its
`publishedAt` stamp were both read back. The API waited for that run.

**Verified on the live API:** a sign-out, a Google sign-in and two recorded
scores, all 200; a signed-out `POST /routes` returned 401 and a made-up endpoint
404. The client ID, origins and start date matched their pre-deploy values, and
both alarm subscriptions survived the jobs deploy.

**Two deprecation warnings in the API log are not failures.** They carry an
`ERROR` label. `DEP0040` (`punycode`) was there before the switch. `DEP0169`
(`url.parse()`) is new with Node.js 24 and first appeared during a sign-in.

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

### 3.1 Adding a real theme

Themes re-skin the whole game (board sprites + UI tint tokens); the registry in
`apps/web/src/styles/themes.ts` is the single source of truth. No theme art is
ever AI-generated — a new production theme enters only when real art exists
(R3). To add one:

1. **Sprites.** Drop the theme's PNGs under `apps/web/public/tiles/` using a
   per-theme prefix or subfolder (e.g. `/tiles/<theme>/mowed1.png`). Two
   different rules apply, and the difference is the point:
   - **Position-semantic slots are mandatory, all eight.** Mowrio
     up/down/left/right and fence left/right/top/bottom. Each means one thing
     and has no fallback, so a theme short even one of them is not registrable
     (`registerTheme` throws, naming the slot).
   - **Variant-bearing states are the theme's own choice.** Mowed, unmowed
     grass, tall grass and rock each get however many drawings this theme
     provides, numbered from 1 (`mowed1`, `mowed2`, …). Fewer than the default
     theme is entirely valid — three mowed and one rock is a complete theme.
     `SPRITE_SLOTS` is the *default* theme's list, not a target to match.
   Build each URL the way `TILE_SPRITE_URLS` does, prefixed with
   `import.meta.env.BASE_URL` — never root-absolute. Vite rewrites `url()`
   inside a stylesheet but not a string built in JS, so a hardcoded `/tiles/…`
   works live and silently points at the live origin on the bench.
2. **Register.** Add a `Theme` entry: `id`, display `name`, `thumbnail` (one
   of the theme's Mowrio sprites — left, right, or down facing; down by
   default), `variants` (one positive integer per variant-bearing state, and
   it must match the art actually supplied — registration rejects a count with
   no drawing behind it), the `sprites` record, and (optionally) a scoped `css`
   block.
   **Do not hand-write sprite overrides.** `themeSpriteCss` generates the
   `[data-theme='<id>']` background-image rules from the sprite record at
   registration; a theme author supplies art, not CSS. The optional `css` block
   is for tint tokens and filters only, and is injected *after* the generated
   block so anything it sets wins. Give it a light block plus a
   `@media (prefers-color-scheme: dark)` block so OS light/dark keeps working
   under the theme (both variants are required).
3. **Preload comes free.** `preloadAllThemeArt()` warms the union of every
   registered theme's sprite URLs, so switching — including mid-attempt —
   never waits on the network. Nothing to wire up.
4. **Manifest test.** Every sprite URL referenced in CSS (the static
   stylesheets, or a theme's own `css` block) must appear in the registry's
   sprite-URL union; `apps/web/test/tiles.test.tsx` enforces this and fails the
   build if a URL is missing. It cannot vouch for the *generated* rules — those
   and the union are both derived from the same sprite record, so that half is
   consistent by construction rather than by test.
5. **Service worker.** Add the new theme's sprite URLs to `SHELL_URLS` in
   `apps/web/src/sw-shell.ts` and bump `CACHE_VERSION` in the same file, so
   offline players get the theme precached. Both are plain literals and that file
   imports NOTHING — the worker is a separate Rollup entry registered as a classic
   worker, so an import there becomes an `import` in the emitted `sw.js`,
   registration fails with a SyntaxError, and `main.tsx` only warns. The list is
   hand-maintained for that reason and `apps/web/test/sw-shell.test.ts` enforces it
   against the theme registry, so forgetting this step fails the suite rather than
   shipping art nobody precaches.

   The `CACHE_VERSION` bump is not optional bookkeeping: an installed client keeps
   serving its existing cache until the cache NAME changes, so new art without a
   bump means returning players never fetch it.
6. **Budget.** Rebuild and re-run
   `pnpm --filter @mowkoban/web run bundle-guard`.
7. **At release of the first real second theme:** REMOVE the inverted test
   theme — delete `apps/web/src/styles/theme-inverted.dev.ts`, its dev-gated
   import in `apps/web/src/main.tsx`, and its tests, per the file's
   REMOVE-BEFORE-RELEASE signpost (R11).

   > **Deliberately deferred for the Halloween release (KTD11 of
   > `docs/plans/2026-09-18-001-feat-halloween-theme-plan.md`).** Halloween IS that
   > first real second theme, so this step now applies — and is being skipped on
   > purpose. Deleting the inverted theme also deletes the only tests that exercise
   > theme SWITCHING end to end, and it is the only theme that reuses another's
   > sprite record. Retiring it belongs in its own change, not inside a
   > deadline-bound one. The signpost stays until then; this note is here so the
   > contradiction reads as a decision rather than as an oversight.

---

## 4. Bank-depth response

`BankDepthAlarm` fires when fewer than 180 validated future days remain (or
when the depth metric goes missing — missing data breaches by design).

1. Check the depth report: `pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts depth-report`.
2. Refill: `generate` (new candidates; add `--size N` to top up one drained
   size) → `assign-calendar` (idempotent; only fills unassigned future
   dates) → `publish` → `verify`.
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

### 5.1 Below-optimal runs — a board to correct, not a figure to watch

`BelowOptimalRunAlarm` fires the first time any player finishes a puzzle in
FEWER moves than its stored optimum. Unlike every other alarm here this is a
correctness signal, not a volume one: one datapoint is the whole event, and the
expected rate is zero forever.

It can only happen on a hand-authored board. A generated board's optimum is its
floor (`grass + 2 * tallGrass`) and cannot be beaten; an authored board carries
a figure proved by the notebook's solver, so a beaten figure means either that
proof was wrong or the wrong number was transcribed.

1. Read the date off the alarm's log line (`below-optimal-run`), or the
   `Below optimum` column on `GET /api/v1/owner/stats`.
2. Get the board's true optimum. The repo now solves this itself -- see
   [section 5.2](#52-proving-an-authored-boards-optimum) -- and that is the
   first thing to run, because it needs no Mathematica licence and no
   credentials:

   ```sh
   pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts solve-authored      --board <name> --show-route
   ```

   Only a line reading `OK -- N moves is optimal, proven` settles the number.
   `INCONCLUSIVE` means the solvers ran out of time and reports the interval
   the answer lies in -- which is exactly how a wrong number gets carried in
   the first place, so never transcribe from one. `MowSolveLevel` in
   `Algorithm/Mowkoban 2.0.nb` remains the reference and should agree; it
   needs a Mathematica licence.

   The notebook is tracked, alongside the older `Algorithm/Mowkoban.nb` which
   has no exact solver — so the file is here, but this step still needs a
   Mathematica licence to run it. Without one you cannot compute the true
   optimum, and the honest interim action is step 3's stop-gap rather than a
   guessed number.
3. **Leave the live date alone.** Do not try to correct the number while the
   date is current. Two reasons, and the first is not negotiable: an authored
   board cannot be changed from an hour before its release onwards —
   `place-authored` refuses every such date with `refusedLocked`, permanently,
   and that lock exists so a board cannot change under someone mid-run. The
   second is that correcting mid-day would leave one date with two different
   stated bests depending on when each player finished. Nothing about play is
   wrong: the grid and the route are correct and the board is winnable exactly
   as drawn. Only a score number is off.

4. **Once the date is no longer current**, correct it in two places. Neither is
   `place-authored` — its lock covers past dates too.

   - `services/pipeline/src/authored/` — fix `optimalMoves` on the board so the
     corpus and its tests carry the right number going forward.
   - The bank day item — a targeted single-attribute update, so nothing else on
     the item can be clobbered:

     ```bash
     aws dynamodb update-item --table-name mowkoban-bank \
       --key '{"date":{"S":"<YYYY-MM-DD>"}}' \
       --update-expression 'SET optimalMoves = :v' \
       --expression-attribute-values '{":v":{"N":"<true optimum>"}}'
     ```

   **No cache invalidation is needed**, and that is worth knowing rather than
   assuming: the published puzzle object carries only `size`, `grid`, `start`
   and `fences` (`clientPayload` in `services/pipeline/src/publish.ts`, asserted
   structurally). The optimum never ships to a client — the API serves it from
   the day item after a result exists — so issue #57's stale-edge hazard does not
   reach this procedure.

5. Results already recorded against the wrong number are **not** rescored, on
   the live day or after. The correction fixes the archive, the revealed optimal,
   and every later replay of the date; it does not repair the scores it already
   produced.

6. **Then ask why it happened at all.** The solver in the notebook is exact and
   deterministic — it returns a genuine best route for any solvable board. So a
   beaten optimum is not the maths being approximate; it is a number that was
   carried wrong, or an algorithm from the notebook implemented wrong on the way
   in. Check the transcription first, then the implementation. This alarm exists
   because that number is hand-carried, not because the solve is unreliable.

The per-date tally behind the owner-page column is written by a best-effort
aggregate update and can be lost. The result rows cannot: each stores the
player's moves and the optimum they were scored against, so the underlying fact
is always recoverable even when the summary is not.

### 5.2 Proving an authored board's optimum

An authored board's `optimalMoves` is the number every player on that day is
scored against. `validateLevel` checks it equals the stored route's length --
which catches a number transcribed wrong, and **cannot** tell whether the route
is the best one. Only solving the board answers that.

```sh
# every real board in the corpus
pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts solve-authored

# one board, with the proven route printed (needed only to correct a board)
pnpm --filter @mowkoban/pipeline exec tsx src/cli.ts solve-authored   --board jack-o-lantern --show-route
```

Run this **before `place-authored`**, for any board whose route is not perfect.
A board is perfect when its stored `moves` equals `grass + 2 * tallGrass`; the
command prints both, so the gap is visible either way.

- It touches no AWS service and reads no table, so it runs with no credentials.
- Exit 0 means every board examined was **proven**. Anything else -- including
  `INCONCLUSIVE` -- exits 1. A board with no verdict is not a board that passed.
- Routes are withheld unless `--show-route` is passed: a proven route is the
  answer to the puzzle.
- `--placeholders` includes the scaffolding boards, which placement refuses
  anyway.

Two solvers run, as `MowSolveLevel` runs them: the integer program first with
three quarters of the budget, then the depth-first search. They are complements,
not primary and backup, and the command reports which one answered. If a board
comes back `INCONCLUSIVE`, raise `--time-limit-ms` before concluding anything
about the board -- and if only the search ran (`--search-only`, or the
WebAssembly solver failed to load), expect an open silhouette to defeat it:
the jack-o'-lantern takes the search over fifteen minutes without settling and
the integer program about two seconds. See
`docs/solutions/best-practices/porting-half-an-algorithm-passes-every-test.md`.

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

A sixth search, different in kind — this one is about a pairing rather than a
value. `below-optimal-run` is the only submit-path line that carries a puzzle
date, and it must carry no identity beside it:

```
fields @message | filter @message like /below-optimal-run/ | filter @message like /Hash/
```

Zero hits. `date` had to be allowlisted in `services/api/src/lib/log.ts` for
that line to say anything at all, which removed the structural guarantee that
no call site could emit a date next to an `identityHash`. A unit test asserts
the pairing is absent at this call site; this search is what catches a *new*
call site that reintroduces it.

---

## 7. Local verification gates (run before any deploy)

```sh
pnpm typecheck && pnpm lint && pnpm test
pnpm e2e   # Playwright, mobile + desktop projects (apps/web/playwright.config.ts)

# LAST, and only after every gate above has finished:
rm -rf apps/web/dist
VITE_GOOGLE_CLIENT_ID=... pnpm --filter @mowkoban/web build
pnpm --filter @mowkoban/web run bundle-guard
```

Publishing the admin bench has its own build and its own guard
([section 10](#10-publishing-the-admin-bench)); `bundle-guard:bench` enforces
the same no-generator-code rule against `dist-bench/`.

**The build is last on purpose.** Playwright's `webServer` runs its own
`vite build`, which overwrites `apps/web/dist/` **without**
`VITE_GOOGLE_CLIENT_ID` — so a build placed before `pnpm e2e` is silently
replaced by one carrying the dev fallback in `apps/web/src/config.ts:18-19`.
Syncing that bundle breaks Google sign-in on the live site, and no gate says so:
the build succeeds, the guard passes, and only the emitted asset hash changes.
Anything that can run `vite build` — e2e, a preview server, a watch task — has
the same effect, so treat "nothing between the build and the sync" as the rule
rather than remembering this one case.

Before uploading, prove the artifact carries the production id and abort if not:

```sh
EXPECTED=$(aws lambda get-function-configuration --region us-east-1 \
  --function-name "$FN" --query "Environment.Variables.GOOGLE_CLIENT_ID" --output text)
FOUND=$(grep -o '[0-9a-zA-Z_.-]*apps\.googleusercontent\.com' apps/web/dist/assets/main-*.js | head -1)
[ "$EXPECTED" = "$FOUND" ] || { echo "client id mismatch — do not deploy"; exit 1; }
```

Compare, never print: both values are recoverable from the Lambda, but a client
id in a terminal or a log is one more place it can be copied out of.

**On Git Bash, scope `MSYS2_ARG_CONV_EXCL` to the `aws` call — never `export`
it.** The AWS CLI needs it so MSYS leaves `/`-prefixed arguments alone, but
exported it applies to every later command in the shell, and it mangles the path
pnpm hands to node: `corepack/dist/pnpm.js` was resolved under `C:\c\Users\...`
and the build died with `MODULE_NOT_FOUND`. Write it per command instead —
`EXPECTED=$(MSYS2_ARG_CONV_EXCL="*" aws lambda ...)` — so the build that follows
runs in an unmodified environment. Hit on 2026-09-03 between recovering the
client id and building; the client-id compare above then aborted the deploy on
an empty `dist/`, which is the abort behaving correctly.

The e2e suite mocks all network beyond the vite-preview origin; the
deployed-stage checklist above is what proves the real edge.

### 7.1 Deploy-date context values (no test can catch these)

Some values encode "the date this shipped" and are correct only relative to the
actual deploy. No test can validate them: a test would have to feed the value
into the code under test as its own oracle, so any value passes. The failure is
also invisible on deploy day — a wrong value and a correct deploy look identical
from outside, and only diverge once wrong data has already been published.

These are **deploy-time context**, not source constants, precisely so that
forgetting one is SAFE:

| Context value | Rule | If omitted | If wrong |
|---|---|---|---|
| `allPlayersAverageStartDate` | The last puzzle date that was **current before** this deploy. Puzzles release 05:00Z. | The all-player average is suppressed on every date — the feature shows nothing. Safe. | The first date after it publishes a partial mean (post-deploy finishers only) as the whole day's average. **Unrecoverable** — the counters are ADD-only with no backfill. |

How to derive it: `date -u` for the current instant, compare against the release
schedule in section 8 to get the current puzzle date, and pass that. When the
deploy time is uncertain, **bias one day later** — an extra suppressed date costs
nothing; one day too early publishes a wrong figure permanently.

This value was a source constant for exactly one review cycle, which was long
enough for it to go stale (authored `2026-08-21`, already wrong by the next
release). Moving it to context did not remove the need to think — it changed the
failure mode from "publishes wrong data silently" to "shows nothing", which is
the only reason it is acceptable to have a human in the loop at all.

**Post-deploy check:** search the API log group for `all-players-average-read-failed`
and expect zero hits. On the wire a failed counters read is indistinguishable
from below-the-floor (both omit the field), so that event is the only way to tell
a broken feature from a correctly-suppressed one.

## 8. The release schedule moves twice a year

Puzzles release at midnight US Central, which is **05:00 UTC on daylight time
and 06:00 UTC on standard time**. The rule is computed, not tabulated, so
nothing needs doing at a transition — but two days a year behave differently
and are worth knowing about before someone reports them as bugs:

| Date | Release | Puzzle day length | What a player sees |
|---|---|---|---|
| 2026-03-08 (spring forward) | 06:00Z | **23 hours** | That day's puzzle closes an hour early, and its route unlocks an hour early with it |
| 2026-11-01 (fall back) | 05:00Z | **25 hours** | That day's puzzle runs an hour long |

Both transitions land at 02:00 local, *after* midnight, so the transition date
itself still carries the outgoing offset. Next after 2026: 2027-03-14 and
2027-11-07.

The reveal is defined as "the successor's release instant", never as a
duration, which is why a 23-hour day still reveals correctly. If you ever see
a change that reintroduces `+ 24h` anywhere in this path, that is the bug.

Concretely, and this is the one worth remembering because "solutions 24 hours
later" is the natural way to describe the product: on 2026-11-01 the puzzle day
is 25 hours, so `release + 24h` lands at **05:00Z while the date is still the
current puzzle until 06:00Z**. For that hour the route would be public while
official submissions were still being accepted, which is exactly the exploit the
two-gate design exists to prevent. On the other 363 days the two rules are the
same instant, which is why the wrong one looks harmless in testing.

**Three runtimes implement this rule and only one file keeps them honest.**
`packages/api-contract/src/release.ts` serves the web app and the API;
`infra/lib/date-gate.js` reimplements it because CloudFront Functions cannot
import and have no `Intl`. Both are enumerated against
`packages/game-core/src/window-vectors.json`. Changing the rule means changing
both implementations and adding a vector, which makes a drift bug fail in two
suites at once.

**Deploy order for any change to this path: web, then API, then edge — and do
not leave long gaps between them.** Order alone is not sufficient, because it
only controls what *new* page loads receive. `sw.ts` calls `skipWaiting` and
`clients.claim`, so a reload picks up new code promptly, but a tab that never
reloads keeps the old bundle indefinitely, and this app invites exactly that.

| Pairing | Effect |
|---|---|
| New client, old API | Archived recaps render with no route until the API ships. Self-heals on reload. |
| New client, old edge | Safe. The old gate opened 20 hours earlier. |
| Old client, new API | East of Central, an unreloaded tab offers a date up to 14h before release; submitting records permanently `late`, silently. |
| **Old client, new edge** | **The bad one.** The client offers a date the edge will 404 for up to 19 hours. This is why the edge ships last. |

Prefer a window when eastern-timezone traffic is lowest, and allow soak time
between steps for open sessions to turn over. Rollback is the reverse order
(edge first) and involves no data migration.

## 9. Granting owner access

There is no email lookup — the API stores no email addresses, so the only
identity to grant on is the opaque Google `sub` (see
`docs/solutions/design-patterns/owner-access-sub-allowlist-self-service-grant.md`).
The candidate learns their own sub by signing in and visiting
`https://mowkoban.com/api/v1/owner/stats` once: the 403 quotes it back to them.

1. Read the current allowlist, so the append is against the live value rather
   than an assumed one:

   ```sh
   aws ssm get-parameter --name /mowkoban/owner-sub --query Parameter.Value --output text
   ```

2. Write the full comma-separated list back (`put-parameter` replaces, it does
   not append — always include the existing subs):

   ```sh
   aws ssm put-parameter --name /mowkoban/owner-sub --type String --overwrite \
     --value "<existing-sub>,<new-sub>"
   ```

3. Redeploy the API stack so CFN re-resolves the parameter into the Lambda env.
   Recover the deploy context from the running function rather than retyping it
   — a wrong `googleClientId` silently breaks all sign-in:

   ```sh
   aws lambda get-function-configuration --function-name <ApiFn> \
     --query "Environment.Variables.{GOOGLE_CLIENT_ID:GOOGLE_CLIENT_ID,SITE_ORIGIN:SITE_ORIGIN,START:ALL_PLAYERS_AVERAGE_START_DATE}"
   pnpm --filter @mowkoban/infra exec cdk diff MowkobanApi --exclusively \
     -c domainEnabled=true -c googleClientId=... -c siteOrigin=... \
     -c allPlayersAverageStartDate=...
   pnpm --filter @mowkoban/infra exec cdk deploy MowkobanApi --exclusively \
     -c domainEnabled=true -c googleClientId=... -c siteOrigin=... \
     -c allPlayersAverageStartDate=...
   ```

   Leaving out `allPlayersAverageStartDate` removes it from the API, which hides
   the all-player average on every date.

   The diff must show exactly one change — `OWNER_SUB` on `ApiFn`. Anything
   else means the context is wrong; stop rather than deploying. `--exclusively`
   keeps the edge and data stacks out of the change set.

4. Confirm the deployed env, then have the new owner reload the endpoint:

   ```sh
   aws lambda get-function-configuration --function-name <ApiFn> \
     --query Environment.Variables.OWNER_SUB --output text
   ```

Removing an owner is the same procedure with the sub dropped from the value.

---

## 10. Publishing the admin bench

The bench is a gated copy of the app at `mowkoban.com/test`, running on a fake
backend baked into its own build. It exists so a change can be played by hand
before it reaches players — the standing gap being that production was the only
place a build could be touched.

**Promotion order: the bench first, the live site only after the owner's go.**
That order is the whole point. Publishing both together, or the live site first,
leaves the bench as decoration.

### 10.1 Who can open it

Anyone on the `OWNER_SUB` allowlist — the same identities `GET
/api/v1/owner/stats` admits, granted the same way (section 9). Everyone else
gets an Access denied page.

The gate reads the `__Host-session` cookie, which is host-only by
specification and per-device. So an owner must be signed in **on the device
they open the bench from**: signing in on a desktop does not sign in a phone.
The Access denied page says so without naming what is behind it.

Nothing links to the bench. It is reachable only by typing the URL, and a test
(`apps/web/test/bench-side-effects.test.ts`) fails if a link is ever added.

Note what the gate does and does not buy. It runs in the page, not at the edge,
so anyone who guesses the URL can still fetch the files — they just do not get a
usable page. That is proportionate because nothing in the bench build is secret:
the boards are fixtures, no player data is present, and no real puzzle solution
ships. If that ever stops being true, the gate needs rethinking.

### 10.2 Publish

```sh
# Same "nothing between the build and the sync" rule as section 7: anything
# that runs vite build overwrites the artifact, and pnpm e2e does exactly that.
VITE_GOOGLE_CLIENT_ID=... \
  BENCH_BUILD_ID="$(git rev-parse --abbrev-ref HEAD)@$(git rev-parse --short HEAD)" \
  pnpm --filter @mowkoban/web run build:bench
pnpm --filter @mowkoban/web run bundle-guard:bench

aws s3 sync apps/web/dist-bench/ s3://<TestBucketName output>/ --delete
```

`BENCH_BUILD_ID` is what the bench displays so a vetting pass names a specific
commit. A build that did not set it reads **"unidentified build"** — visibly
wrong rather than reassuringly vague. `pnpm e2e` builds the bench without it, so
always rebuild here rather than shipping whatever the last test run left behind.

No invalidation step: the `/test/*` behavior has CloudFront caching disabled,
so an invalidation would be a no-op.

That is only half of staleness, and this paragraph used to claim the whole of
it. CloudFront refetching every time says nothing about the BROWSER, and the
bench sent no `Cache-Control` header at all, so Chrome fell back to heuristic
caching and reused documents it was never told it could. The visible symptom
was a bench showing the build id of the publish you just ran -- a refetched
shell -- around a framed app document from the previous build, with changing a
scenario control appearing to fix it, because that changes the frame's query
string and so misses the cache. A vetting surface that silently serves stale
code is worse than none.

The bench now sends `Cache-Control: no-store` (`infra/lib/edge-stack.ts`,
asserted in `infra/test/synth.test.ts`), so a publish is visible on the next
load. If you are chasing something that looks like a stale bench, reload hard
once and check the build id in the control bar against the commit you
published; the live site is unaffected and stays cached at the edge.

`VITE_GOOGLE_CLIENT_ID` is the production one, same as the live build. The bench
never signs anyone in — `POST /auth/google` is answered in-page by the fake
backend, and the gate reads the session cookie the live site already set — but
the Sign in with Google button still has to *render*, and Google serves unstyled
fallback markup for an unrecognised client id (see
`docs/solutions/integration-issues/google-gis-signin-button-strict-csp-embed.md`).
Without the real id the Account screen would look broken on the one page whose
job is telling you whether things look right. No new exposure: that id is
already public in the live bundle, and mowkoban.com is already an authorised
origin, which is why the button works under the `/test` path.

### 10.3 Why the two publishes cannot interfere

By construction, not by discipline:

- **Different buckets.** The live sync targets the site bucket; the bench sync
  targets `TestBucketName`. `--delete` cannot cross a bucket boundary, so the
  live deploy can no longer erase the bench however carelessly it is run.
- **Different behaviors.** `/test/*` serves the bench bucket; everything else
  serves the site bucket. The pattern is `/test/*` and deliberately not `test*`,
  which would also capture `/testing` and `/tests`.
- **The service worker declines `/test`.** It takes root scope, so without that
  a network hiccup could serve the cached live shell at the bench URL — a bench
  showing the wrong build is worse than no bench.

The bench carries no CDK context values of its own, so the context-loss warning
in section 1 step 2 applies unchanged: it is about the values already listed
there, and this adds none.

### 10.4 What the bench does not tell you

The backend is faked, so the bench vets the **web client** and nothing else. An
API change, a puzzle-pipeline change, or anything about real data gets no more
scrutiny than it did before. "Vetted on the bench" means the interface was
looked at by a person, not that the system works.
