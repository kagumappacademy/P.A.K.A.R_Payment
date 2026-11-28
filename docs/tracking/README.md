# PAKAR tracking — setup runbook (Release 1)

Status: P1 implemented locally. **Production tracking stays OFF** until the Release 1 gate passes.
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
