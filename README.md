# Keystone

Keystone is The Coach Architect's own automation platform, replacing Make.com. It runs on Cloudflare Workers, with a Supabase (Postgres, Mumbai) database.

Phase 1 covers the ten Make scenarios that run the business day to day:

| Automation | Replaces (Make) | Trigger | Mode group |
|---|---|---|---|
| `meeting-alarm-intake` | Meeting Alarm 1 · Telegram intake | Telegram webhook, alarm bot | `meeting-alarm` |
| `meeting-alarm-fire` | Meeting Alarm 2 · Fire alarms | exact-time alarm (Durable Object) | `meeting-alarm` |
| `meeting-alarm-daily` | Meeting Alarm 3 · Daily 10am summary | cron 04:30 UTC (10:00 IST) | `meeting-alarm` |
| `web-availability` | Web 1 · Availability | `/in/web/availability` | own |
| `web-book-call` | Web 2 · Book a call | `/in/web/book-call` | own |
| `web-enquiry` | Web 3 · Enquiries | `/in/web/enquiry` | own |
| `web-corporate-quote` | Web 4 · Corporate quote | `/in/web/corporate-quote` | own |
| `lead-capture` | LG 1 · Lead capture | `/in/web/lead` | own |
| `payment-link` | PY 1 · Payment link | `/in/web/payment-link` | `payments` |
| `payment-received` | PY 2 · Payment received | `/in/razorpay` (signed webhook) | `payments` |

## How it works

```
website / Telegram / Razorpay ──► Worker front door ──► event stored once (idempotency key)
                                     │                     │
                     not live yet:   │                     ├─► website routes: run inline, reply as soon as the
                     relay to Make ◄─┘                     │   automation replies; the rest (email, WhatsApp) carries on
                     and return its reply                  └─► everything else: queue → run → retry 1, 5, 30 min → alert
```

- **Modes.** Each automation (or group) is `shadow`, `live` or `off`, stored in the `automations` table. With no row it uses `DEFAULT_MODE` (`shadow`).
  - In **shadow** mode the engine runs every step. Reads (sheets, calendar, Claude) are real. Every outside change (message, email, payment link, calendar event, sheet write, KV write) is logged as *planned* and not sent. Records go to `shadow:<ns>`, so they never mix with live data.
  - While none of a route's automations is live, the front door **relays the request to the Make webhook** and returns Make's reply. Make keeps doing the real work; the engine runs alongside it for comparison.
  - Switching a route to **live** stops the relay. The engine answers and does the work, and Make for that route receives nothing more.
- **Retries never repeat a message.** Every step's result is stored. A retry of the same event skips the steps that already succeeded and reuses their output. "Now" stays the time of the first attempt.
- **Failures** are retried three times (after 1, 5 and 30 minutes), then reported to Pankaj on the TCA bot.
- **Alarms** ring at the exact time, from one Durable Object per alarm (Make polled every 2 minutes). When an alarm rings, the engine first checks that its record still exists.

## Layout

```
src/index.ts              Worker entry: fetch (front door, admin), queue consumer, cron
src/registry.ts           the list of automations
src/engine/               runner (steps, effects, modes), intake, alarms, store (Supabase), admin API, time helpers
src/connectors/           Telegram, Google (Calendar, Gmail, Sheets), Razorpay, WhatsApp, Pushover, Claude, KV, Make
src/automations/          the ten ported scenarios
supabase/migrations/      database schema
test/                     tests with an in-memory store and a fake network (no real calls)
phase0/                   Make inventory (127 scenarios, classified)
docs/PROJECT_LOG.md       decisions and progress
```

## Scenario platform

Scenarios are saved data, not code: Make's blueprint shape (modules, routes, filters, `{{ }}` formulas) in the `scenarios` table, run by `src/platform/interpreter.ts` with the modules in `src/platform/modules/`.

**Dashboard:** open `https://<worker>/app` and sign in with the admin token (kept in the browser tab only). It lists scenarios with their mode, schedule or webhook, and next run; switches modes (going live asks first); imports from Make; drafts a new scenario from a plain description with Claude (saved switched off, with a setup check); test-runs any scenario in shadow with a sample trigger; shows versions, the blueprint, run history with every step, and replays; and manages connections and secrets. The page sends no data anywhere but this Worker (strict CSP).

**Step editor:** "Edit steps" on a scenario, or "Start blank" on the scenarios page (saved switched off), opens the editor. It works on a draft until you save:
- add, remove, move and duplicate steps, including inside routes and "if it fails" paths;
- pick modules from the catalog, with search;
- fill fields and insert earlier steps' outputs, secrets and functions with the data picker;
- set the connection;
- edit route conditions (AND/OR groups);
- change the name, webhook address and schedule;
- undo and redo.

Problems are checked as you go: a missing connection, a step that is not built yet, a reference to a step that runs later, a condition with no operator. A live scenario cannot be saved with errors.

"Test this draft" runs the unsaved draft in shadow (`POST /admin/scenarios/<id>/run?draft=1` with `{payload, blueprint}`, never saved). It shows each step's result and feeds the data picker. Saving makes a new version and leaves the mode as it is. `GET /admin/catalog` lists each module's fields.

Drafting uses Claude Opus 5.5 by default (`DRAFT_MODEL` to change it) with server-side fallback turned on: if Claude declines a request, the API retries it on a fallback model instead of failing.

- `POST /hook/<path>`: a scenario's webhook. Until the scenario is live it relays to its Make webhook.
- Timed scenarios run from the one-minute cron (`next_run_at`).
- Import from Make: `curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" https://<worker>/admin/import/make/<makeScenarioId>` (add `?data=1` to copy data store records). The reply lists what still needs setting up: connections to add, secrets, modules not available yet.
- Connections: `PUT /admin/connections/<makeConnectionId>` with `{"app":"telegram","label":"TCA bot","secret":{"token":"..."}}`. Google connections hold `{"refresh_token":"..."}`; Razorpay `{"key_id","key_secret"}`; WhatsApp `{"token"}`; Facebook/Instagram/Ads `{"access_token"}` (a long-lived or system-user token; add `"page_access_token"` to skip the page-token lookup); LinkedIn `{"access_token"}`; Apify `{"token"}`; Zoom `{"account_id","client_id","client_secret"}`; Make `{"token"}`. Stored encrypted.
- Make API calls that set another scenario's schedule (`PATCH /v2/scenarios/<id>` with `scheduling`) or start it (`POST .../start`) run natively once that scenario is on the platform: it gets the schedule and `next_run_at`, or a queued run. Until then they still go to Make.
- Secrets used as `{{secret.name}}`: `PUT /admin/secrets/<name>` with `{"value":"..."}`.
- Test a scenario: `POST /admin/scenarios/<id>/run?mode=shadow` with the trigger bundle as the JSON body; the reply shows every step.
- Mode per scenario: `PUT /admin/modes/scn:<id>` with `{"mode":"shadow"|"live"|"off"}`.
- `npx vite-node scripts/import-check.ts` runs the importer over the blueprints in `.private/bp/` and prints what each needs (secret names only).

## Local checks

```
npm install
npm test             # 133 tests, no network
npm run typecheck
npm run build:check  # bundles the Worker (dry run, deploys nothing)
```

## Setting up staging (needs Pankaj's approval and access)

1. **Supabase**: create the project in Mumbai (ap-south-1) and run `supabase/migrations/0001_engine.sql`.
2. **Cloudflare**: create the queues `tca-runs-staging` and `tca-runs-dlq-staging`, and a staging KV namespace (put its id in `wrangler.toml`).
3. **Secrets**: set each one with `wrangler secret put <NAME> --env staging`. None are in code. The full list is in `src/env.ts`:
   - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_TOKEN`, `CONNECTIONS_KEY` (`openssl rand -base64 32`; keep a copy offline: without it stored credentials cannot be read)
   - `TELEGRAM_ALARM_BOT_TOKEN`, `TELEGRAM_TCA_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`
   - `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PAGE_URL`
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REFRESH_TOKEN_CALENDAR`, `GOOGLE_REFRESH_TOKEN_GMAIL`, `GOOGLE_REFRESH_TOKEN_SHEETS`
   - `WHATSAPP_TOKEN`, `PUSHOVER_APP_TOKEN`, `PUSHOVER_USER_KEY`, `ANTHROPIC_API_KEY`
   - while Make runs: `MAKE_API_TOKEN`, `MAKE_NOTIFY_HOOK_URL`, `MAKE_NOTIFY_HOOK_KEY`, `MAKE_HOOK_PY2_PAID`, and the relay targets `MAKE_HOOK_*` (the current Make webhook URL of each route)

   The tokens found in plain text in the Make blueprints are rotated at cutover, not copied.
4. **Deploy staging**: `wrangler deploy --env staging`. Do this only after Pankaj approves it.
5. **Point traffic at the front door**. Every route keeps working, because the Worker relays to Make:
   - website forms → `https://<worker>/in/web/<route>`
   - alarm bot → `setWebhook` to `https://<worker>/in/telegram/alarm-bot` with `secret_token` = `TELEGRAM_WEBHOOK_SECRET`
   - Razorpay → add a **second** webhook to `https://<worker>/in/razorpay` (events `payment_link.paid`, `payment.captured`), next to the Make one

## Going live, one route at a time

```
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://<worker>/admin/automations
curl -X PUT -H "Authorization: Bearer $ADMIN_TOKEN" -d '{"mode":"live"}' https://<worker>/admin/modes/meeting-alarm
curl -H "Authorization: Bearer $ADMIN_TOKEN" "https://<worker>/admin/runs?status=error"
curl -H "Authorization: Bearer $ADMIN_TOKEN" https://<worker>/admin/runs/<runId>     # every step, planned or done
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" "https://<worker>/admin/replay/<eventId>?automation=<id>&mode=shadow"
```

Order rules:
- `meeting-alarm` goes live **before or together with** `web-book-call`, because website bookings set alarms that Meeting Alarm 2 rings.
- `payments` (PY 1 + PY 2) go live together, and only after the parallel week. When they do, remove the Make webhook in Razorpay.
- Switch off the Make scenario for a route the same day it goes live. Make keeps running until each route is proven.
