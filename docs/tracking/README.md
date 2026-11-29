# PAKAR tracking — setup runbook (Release 1)

Status: P1–P3 implemented locally (PASS LOCAL). **Production tracking stays OFF** until the Release 1 gate passes.
Never paste tokens, `gtm_auth` values or database credentials into chat, tickets or Git.

## How it works

- `PAKAR_TRACKING_MODE` unset/`off` → no banner, no Google Tag Manager, nothing.
- Basic consent mode: GTM (`GTM-K7Z8P5T6`) is **not requested** until the visitor taps *Terima analitik*.
  Before loading it, the site queues `consent default` (everything denied except security),
  `consent update {analytics_storage: granted}`, `{pakar_tracking_env: 'test'|'live'}` and the `gtm.js` start event.
- Advertising consent types are never granted. No pixels are part of Release 1.
- Excluded: `/admin*`, `/finance*`, `/staff*`, `/api*`, any page in an iframe, any URL with `pakar-editor`,
  and any browser holding a staff session cookie.
- Withdrawal (*Tetapan kuki* → *Tolak*): stores the refusal, deletes `_ga*`, `_gid`, `_gat*`, `pakar_attr`, reloads.
- `live` is honoured only when `VERCEL_ENV=production` **and** the page host equals `PAKAR_TRACKING_LIVE_HOST`.
  `test` requires a GTM Environment query and is refused on Production.

Code: `lib/consent.ts`, `components/consent.tsx`, `app/layout.tsx`, `components/footer.tsx`, `lib/turso.ts` (Preview DB guard).

## Environment variables (Vercel → Project → Settings → Environment Variables)

| Variable | Production | Preview | Development |
|---|---|---|---|
| `PAKAR_TRACKING_MODE` | *unset* until go-live, then `live` | `test` | unset |
| `PAKAR_GTM_ID` | `GTM-K7Z8P5T6` | `GTM-K7Z8P5T6` | — |
| `PAKAR_GTM_ENV_QUERY` | *unset* | from GTM Environment (step G6) | — |
| `PAKAR_TRACKING_LIVE_HOST` | `pakar-kagum.vercel.app` | — | — |
| `PRODUCTION_DB_HOSTNAME` | production Turso hostname | same value | — |
| `TURSO_DATABASE_URL` / `TURSO_AUTH_TOKEN` | production DB | **Preview DB only** (step T) | local |
| `SESSION_SECRET` | existing | **new, different value** | local |

Environment variable changes apply to the next deployment only.

## T — Separate Turso database for Preview

1. Turso dashboard or CLI: create a new database, e.g. `pakar-preview`, in the same organisation.
   Do **not** create it from a production backup — production holds participant data.
   CLI: `turso db create pakar-preview`, then `turso db show pakar-preview --url` and `turso db tokens create pakar-preview`.
2. On your own computer, create an untracked `.env.preview` (covered by `.gitignore`) with the Preview URL/token,
   a new `SESSION_SECRET` (32+ chars), test-only `ADMIN_EMAIL`/`ADMIN_PASSWORD` and test-only six-digit
   `ADMIN_LOGIN_CODE`/`FINANCE_LOGIN_CODE`. Then seed it:
   `node --env-file=.env.preview scripts/setup-db.mjs`
3. In Vercel, open the existing `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` and `SESSION_SECRET` entries.
   If they apply to Preview, untick **Preview** (keep Production). Add new entries with the Preview values,
   ticked for **Preview only**.
4. Add `PRODUCTION_DB_HOSTNAME` = hostname part of the production `libsql://…` URL (no `libsql://`, no token),
   ticked for Production **and** Preview. From this release, a Preview deployment refuses to start
   without it, or if it points at that host. Production is unaffected.
5. Verify after the first Preview deploy: open the Preview URL → the site loads; register a test participant with an
   `@example.invalid` e-mail → it appears in the Preview admin only, never in production `/admin`.

## G — Google Tag Manager and GA4

G1. **Pause pixels first.** Workspace → Tags → *Meta Pixel - Base Code* → ⋮ → **Pause**. Repeat for
*TikTok Pixel - Base Code*. A paused tag is published but never fires. Leave trigger
*PAKAR - Marketing Consent Granted* unused.

G2. **Isolated test property.** GA4 Admin → Create → Property "PAKAR 2026 - TEST" → Web stream
(URL: your Preview domain). Note its Measurement ID (G-…).

G3. **Variables** (GTM → Variables → New):
- Data Layer Variable `DLV - pakar_tracking_env`, name `pakar_tracking_env`.
- Lookup Table `LT - GA4 Measurement ID`, input `{{DLV - pakar_tracking_env}}`: `live` → `G-K31MPRQXC9`, `test` → test ID. No default.
- Lookup Table `LT - GA4 debug_mode`, same input: `test` → `true`. No default.

G4. **Edit the GA4 Google tag** ("Google Analytics G-K31MPRQXC9"):
- Tag ID: `{{LT - GA4 Measurement ID}}`
- Note: the GA4 destination ignores configuration-level `send_page_view`; the site code queues a global
  `gtag('set', {send_page_view:false})` before GTM starts, so every page_view comes from our sanitised tag.
- Configuration parameters: `send_page_view` = `false`, `allow_google_signals` = `false`,
  `allow_ad_personalization_signals` = `false`, `debug_mode` = `{{LT - GA4 debug_mode}}`
- Advanced → Consent settings → Require additional consent: `analytics_storage`
- Trigger: duplicate *Initialization - All Pages* as *Initialization - PAKAR env* → "Some Initialization Events" →
  `{{DLV - pakar_tracking_env}}` matches RegEx `^(live|test)$`. Use it instead of the all-pages trigger.

G5. **GA4 property settings** (production and test properties):
- Data streams → web stream → Enhanced measurement → gear: page views ON but **untick "Page changes based on
  browser history events"**; turn OFF form interactions, outbound clicks, site search, video engagement, file downloads.
- Data collection: Google signals OFF; user-provided data collection OFF.
- Data retention: 2 months.
- Data filters: *Internal traffic* and *Developer traffic* set to **Active** (production property).

G6. **GTM Environment for Preview.** Admin → Environments → New → name "Vercel Preview", URL = Preview domain,
"Enable Debug by default" off → Save → ⋮ → **Get snippet**. Copy only the part
`gtm_auth=…&gtm_preview=env-N&gtm_cookies_win=x` into Vercel `PAKAR_GTM_ENV_QUERY` (Preview only).

G7. **Canonical snippet check.** Admin → Install Google Tag Manager shows the current snippet. The site loads
the same `gtm.js?id=GTM-K7Z8P5T6` URL after queuing the standard `gtm.start`/`gtm.js` event. Confirm in Tag
Assistant (Preview environment) that *Consent Initialization*, *Initialization* and *Container Loaded* each
appear once after accepting analytics, and nothing appears before.

G8. **Publishing.** Do not press Submit yet. When the code is on a Preview deployment: Submit → Publish to
environment **Vercel Preview** only. Publishing to **Live** happens at the Release 1 gate, together with setting
Production `PAKAR_TRACKING_MODE=live`.

## P2 — GA4 funnel events (dataLayer contract)

All pushes happen only after analytics consent and only on eligible pages. `ecommerce` events are preceded by
`{ecommerce: null}`. Every event carries a sanitised `page_location` (origin + path + `utm_*` only).

| dataLayer `event` | When | GA4 event | Extra keys |
|---|---|---|---|
| (boot entry, no event) | Before `gtm.js` | — | `pakar_tracking_env`, `page_location`, `page_referrer` (origin only) |
| `pakar_page_view` | Once per path (hard load or client navigation) | `page_view` | `page_path`, `page_title`, `page_referrer` |
| `view_item_list` | Module list ≥20% visible, once per track | `view_item_list` | `ecommerce.item_list_id = landing-<track>` |
| `view_item` | Module details opened | `view_item` | `ecommerce` (MYR, value = module price) |
| `select_item` | "Pilih modul ini" | `select_item` | `ecommerce.item_list_id` |
| `registration_started` | Registration form opened | `registration_started` | `pakar_track` |
| `registration_step` | Participant step completed | `registration_step` | `pakar_track`, `step_name = details_completed` |
| `begin_checkout` | Registration saved (server 200/201) | `begin_checkout` | `ecommerce` (value = total, `coupon = combo_<n>pct`) |
| `add_payment_info` | Receipt uploaded for review | `add_payment_info` | `ecommerce.payment_type = duitnow_qr \| bank_transfer` |

Items: `item_id` (module slug), `item_name`, `item_category` (track), `item_category2` (`online`/`physical`/`mixed`),
`item_category3` (registration only, **derived** location: `skudai`/`medini`/`larkin`/`online`/`unclassified`), `price`, `quantity`.
**No `purchase` event exists.** Receipt upload is not a verified payment; verified payments come from the database (Release 2 dashboard).

### GTM configuration for P2 (add to steps G3–G4)

Built-in variables: enable **Event**.

Data Layer Variables (version 2): `DLV - page_location` (`page_location`), `DLV - page_referrer` (`page_referrer`),
`DLV - page_title` (`page_title`), `DLV - pakar_track` (`pakar_track`), `DLV - step_name` (`step_name`).

Google tag (from G4), add configuration parameters: `page_location` = `{{DLV - page_location}}`,
`page_referrer` = `{{DLV - page_referrer}}`.

Variable **Google tag: Event settings** `GA4 - Event settings`: `page_location` = `{{DLV - page_location}}`,
`page_referrer` = `{{DLV - page_referrer}}`.

Triggers (Custom Event, each with condition `{{DLV - pakar_tracking_env}}` matches RegEx `^(live|test)$`):
- `CE - pakar_page_view`: event name `pakar_page_view`
- `CE - PAKAR ecommerce`: event name (RegEx) `^(view_item_list|view_item|select_item|begin_checkout|add_payment_info)$`
- `CE - PAKAR registration`: event name (RegEx) `^(registration_started|registration_step)$`

Tags (Google Analytics: GA4 Event, Measurement ID `{{LT - GA4 Measurement ID}}`, Event settings `GA4 - Event settings`,
Consent: require `analytics_storage`):
- `GA4 - page_view`: event name `page_view`; parameter `page_title` = `{{DLV - page_title}}`; trigger `CE - pakar_page_view`
- `GA4 - ecommerce`: event name `{{Event}}`; More settings → Ecommerce → **Send Ecommerce data**, source Data Layer; trigger `CE - PAKAR ecommerce`
- `GA4 - registration`: event name `{{Event}}`; parameters `pakar_track` = `{{DLV - pakar_track}}`, `step_name` = `{{DLV - step_name}}`; trigger `CE - PAKAR registration`

GA4 Admin (both properties): Custom definitions → event-scoped dimensions `pakar_track`, `step_name`.
Key events: mark `begin_checkout` (registration saved). Do **not** create a `purchase` key event.

Acceptance in Tag Assistant / DebugView: exactly one `page_view` per path, no automatic `page_view` from the Google
tag, `page_location` without `fbclid`/`ttclid`/`sesi`/`modul`, the 8 event types above, nothing before consent.

## P3 — Attribution (Option A)

- After analytics consent: cookie `pakar_attr` (30 days) with first touch and last non-direct touch:
  `source, medium, campaign, content, term` (validated), `landing_path`, `referrer_host`, `has_fbclid`, `has_ttclid`
  (booleans), `captured_at`. Click-ID values, full referrer URLs and other query values are never stored.
- The landing URL of the current page load is held in memory only, so consent given later in the same visit still
  attributes the visit. Nothing is written before consent.
- Registration sends `attribution`: absent (tracking off), `{v:1, consent:false}` (declined/no choice), or the
  campaign data. The server validates it strictly, adds `channel` (`meta`, `tiktok`, `google`, `other_campaign`,
  `referral`, `direct`), `paid` and `first_channel`, and stores it in the registration record. Invalid input is dropped
  and never blocks a registration. Idempotent re-submission keeps the original value.
- Reporting coverage (Release 2): captured / no consent / not captured (field absent).
- UTM convention for new or duplicated campaigns: `utm_source=meta|tiktok`, `utm_medium=paid_social`,
  `utm_campaign=pakar2026_<broad|online|physical>_<national|skudai|medini|larkin>`, `utm_content=<creative_id>`.
  Untagged Meta clicks are still recognised through `fbclid` presence or a Facebook/Instagram referrer.

### Retention and deletion (D6, subject to organisational privacy approval)

Retention date: `PAKAR_ATTRIBUTION_RETAIN_UNTIL` (default `2027-06-30`). Only the `attribution` field is removed;
registration, payment and approval data are untouched.

```bash
# Individual request (dry run, then apply)
node --env-file=.env.local scripts/purge-attribution.mjs --reference PKR-XXXXXX
node --env-file=.env.local scripts/purge-attribution.mjs --reference PKR-XXXXXX --apply --confirm-host <db-hostname>
# After the retention date
node --env-file=.env.local scripts/purge-attribution.mjs --expired
node --env-file=.env.local scripts/purge-attribution.mjs --expired --apply --confirm-host <db-hostname>
```
Visitor-side withdrawal (*Tetapan kuki* → *Tolak*) deletes `pakar_attr` immediately.
Editing a record changes its `updated_at`; staff with that record open may be asked to reload before archiving.

## Rollback

1. Vercel: remove `PAKAR_TRACKING_MODE` (or set `off`) and redeploy → no banner, no GTM.
2. GTM: Versions → previous version → Publish.
3. Vercel instant rollback to the previous deployment.
None of these touch registrations, payments or approvals.

## Local verification

```bash
npm test && npm run typecheck
# Local server on an isolated local DB (TURSO_DATABASE_URL=file:...), PAKAR_TRACKING_MODE=test, a fake GTM env query:
TEST_BASE_URL=http://127.0.0.1:3100 NODE_PATH=$(npm root -g) node scripts/verify-tracking.mjs
```
`verify-tracking.mjs` blocks all external requests and answers GTM with a local stub.
