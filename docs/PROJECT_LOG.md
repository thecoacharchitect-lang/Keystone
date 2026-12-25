# Automation platform — project log

Decisions and progress, newest first. Moves into the private repo (docs/PROJECT_LOG.md) once it exists.

## 2026-12-15 · Platform link, step 1: signed calls both ways (staging)

**Brief checks (from the platform brief)**
- Public repo, full history scanned: no real secrets. Test files hold made-up values only (two were checked against the real stored Pushover keys: different). No Cloudflare account id, Supabase ref or real Make hook in the code.
- Keystone does not use Supabase sign-in; "Allow new users to sign up" can be off. Keystone never touches the `tca` schema.

**Decisions (Pankaj)**
- Traveleo guest messages go by email for now; WhatsApp stays out until opened.
- Keystone drafts the wording of the 17 Traveleo flows; Pankaj (and Sanchit) approve before testing.
- Pushover vs Telegram for meeting alarms: parked.

**Done**
- `/hook/<pack>/<flow>` (e.g. `traveleo/quote-send`): must carry X-Keystone-Timestamp (5-minute window) and X-Keystone-Signature (HMAC-SHA256 of "<timestamp>.<body>"); a repeated Idempotency-Key counts as done; 202 only when the run is queued, 503 when the flow is off or the secret is not set, 401 when the signature is wrong. Never relayed to Make.
- New module `tca-platform:call`: signed POST to {PLATFORM_URL}/keystone/w/<workspace>/<endpoint>, only the platform's 9 endpoints, same Idempotency-Key on retries, retries 5xx twice, never retries a 4xx, planned (not sent) in shadow.
- The setup check now lists Worker secrets a flow needs (KEYSTONE_SHARED_SECRET, PLATFORM_URL, ANTHROPIC_API_KEY).
- 151 tests pass; deployed to staging and smoke-tested.

**Waiting on**
- KEYSTONE_SHARED_SECRET (Pankaj enters it in Cloudflare) and the platform's staging address (about 17 Dec).

## 2026-12-15 · All 10 Phase 1 routes tested on staging

**Done**
- Web 4 (corporate quote): shadow checks (free email, too few people, already quoted) match Make; price checked by hand. Real test: quote email to director+keystone@ and Telegram alert. Alert now goes straight to Telegram (version 2), like Web 3.
- LG 1 (lead capture): both paths right in shadow. Real test of the trial-lead path: Leads row and TCA bot alert; row deleted after. The studio path (writes a sign-in code to the live TCA site) stays shadow-only.
- PY 1 (payment link): 7 shadow cases on real clients (plan upgrades, brand special price, website, reels, manual item, unknown client) all right.
- PY 2 (payment received): real Razorpay links read; unpaid links stop as they should. A draft run with a "paid" answer for TEST01 plans the right sheet updates, 3-month expiry and messages. No real payment test (needs a Razorpay test key).
- Meeting Alarm 2: real test fired; Pushover answered "no active devices", so no alarm can ring until a phone is signed in to Pushover (same in Make).
- Meeting Alarm 3: real daily summary arrived on Telegram.
- Web 2 test calendar event deleted.

**Open**
- Meeting Alarm 1 needs ANTHROPIC_API_KEY on the staging Worker (Claude reads the message). The setup check does not flag a missing platform key: fix later.
- PY 2 pings Make "CA 6 · Service sync" after a payment; CA 6 is outside Phase 1, so it stays in Make for now.
- MSM · 2 Intake (Web 3 funnel) is off in Make and not in Keystone; waiting on Pankaj.

## 2026-12-14 · Web 3 compared; enquiry alerts go straight to Telegram

**Done**
- Web 3 (enquiries) in shadow: contact enquiry, spam rejection and corporate lead all behave as Make's rules do.
- Found: Make's Web 3 sends its Telegram alert through "MSM · 7 Alerts → Telegram" and its funnel through "MSM · 2 Intake"; both are switched off in Make, so enquiry alerts have not been reaching Pankaj.
- Decision (Pankaj): in Keystone, Web 3 sends the alert straight to Telegram (Mindhood scheduler bot to Pankaj). Saved as Web 3 version 2; one real test alert arrived. Test record deleted.
- MSM · 2 Intake (funnel) stays off, as in Make, until Pankaj decides.

## 2026-12-14 · Web 1 and Web 2 compared; Web 2 proven with one real booking

**Done**
- Web 1 (availability): Keystone's answer matches Make's.
- Web 2 (book a call) in shadow: rejects a 30-minute slot and a slot outside booking hours, exactly as Make's rules do; a valid slot reads the real calendar and plans every write.
- Web 2 live test (Pankaj as the client, Fri 18 Dec 15:00 IST): calendar event with Meet link, confirmation email, WhatsApp template, Telegram alert and alarm records all worked. Pankaj confirmed every message arrived. Test records deleted; Pankaj deletes the test calendar event.
- WhatsApp connection now proven live.

**Decisions**
- The website stays on Make for now (Pankaj does not want Keystone public yet). The contact page change was pushed and then reverted; the live site never changed, because Netlify deploys through its API, not on push.

**Lessons**
- Shadow runs write data-store records into a separate `shadow:` space; clear test records after a test.
- Keystone cannot delete a calendar event from a test run yet.

## 2026-12-14 · All connections for the 10 Phase 1 scenarios are in and checked

**Done**
- "Sign in with Google" is built and live on staging. Google Cloud project "Keystone": 4 APIs enabled, consent screen In production (so sign-ins don't expire after 7 days), client "Keystone staging". The client id and secret are Worker secrets, entered by Pankaj.
- Public home, privacy and terms pages on the Worker, which Google's Branding page needs.
- Each connection, and how it was checked:

| Connection | How it was checked |
|---|---|
| Google Sheets and Drive (thecoacharchitect@) | real read: 3 rows from the operations sheet |
| Gmail (director@) | saved through Google sign-in |
| Google Calendar (director@) | saved through Google sign-in |
| Telegram @TCA_premium_bot | real `getMe` |
| WhatsApp (the_mindhood_365) | permanent token from the new system user "Keystone" on the new Meta app "Keystone" (unpublished, own number only) |
| Cloudflare Sites KV | token verified; 4 keys read |

- The Connect page now lists "Still needed" connections: none are left.

**Lessons**
- An http-apikey connection needs its settings (`{"header":"Authorization","prefix":"Bearer"}`). This one was saved without them and was fixed in the database.

**Next**
- Shadow comparison: events must reach Keystone too. Each Make webhook source (website forms, Telegram bot, Razorpay) points at Keystone's `/hook/<path>`. Keystone runs the scenario in shadow and relays the same request to Make, so Make keeps doing the real work. Each re-pointing needs Pankaj's yes.
- GitHub organization and private repo, then push.

## 2026-12-14 · Staging is live on free plans; the 10 Phase 1 scenarios are imported in shadow

**Decisions (Pankaj)**
- Keystone gets its own spaces: a Supabase organization "Keystone", a GitHub organization (to be created), and its own Cloudflare account later. For now the Cloudflare pieces sit in the existing account under `keystone-*` names, because the token could see only that account. Moving them later is just a redeploy.
- Free plans wherever possible; nothing is bought without asking.
- Staged switch-over from Make (2 to 3 weeks): shadow next to Make, compare, then go live one route at a time. Make stays on until each scenario is proven.

**Done**
- Supabase Free: project `keystone-staging` (Mumbai) with both migrations; 10 tables, row-level security on. The every-minute cron keeps it from pausing.
- Cloudflare Workers Free:
  - Worker `keystone-staging`;
  - KV storage;
  - queues `keystone-runs-staging` and its dead-letter queue (Free keeps messages for 1 day);
  - SQLite Durable Object for alarms (the only kind on Free);
  - 2 of the 5 free cron triggers.
- Secrets are set as Wrangler secrets only, never printed: Supabase URL and key, admin token, connections key, webhook secrets, and the Make API token (Pankaj entered it himself).
- Fixed three bugs that only show on the real platform:
  - an unbound `fetch` threw "Illegal invocation" on Workers;
  - errors were not written to the Worker log;
  - Make's API allows at most 100 data-store records per page. Records are now also written in bulk, to stay within the Free plan's limit of 50 requests per run.
- Imported the 10 Phase 1 scenarios from Make, all in **shadow**, with their data stores (Website Bookings 3, Website Enquiries 26).

**Next**
- Six connections to add on the dashboard's Connect page:
  - Google Sheets (thecoacharchitect@);
  - Telegram @TCA_premium_bot;
  - Cloudflare Sites KV key;
  - Gmail (director@);
  - Google Calendar (director@);
  - WhatsApp Business.
- The Google ones need a "Sign in with Google" button (OAuth). This is next to build.
- GitHub organization and private repo, then push.
- Shadow comparison against Make, then the cutover routes, each with Pankaj's yes.

## 2026-12-14 · Step editor: scenarios can be built and changed in the dashboard (local only)

**Why:** Pankaj asked whether a new scenario can be created on the platform. Before this it could only be imported from Make, drafted by Claude, or written as JSON. He approved building the editor.

**Done**
- **Step editor** (`src/dashboard/editor-core.ts` for the logic, `src/dashboard/editor-ui.ts` for the screen). Same Living Blueprint look; no other screen changed.
  - Add, remove, move and duplicate steps, including inside router routes and "if it fails" paths. The trigger stays first.
  - Module picker over the catalog (search must match every word). 26 modules used by the imported scenarios were missing from the catalog and are now in it.
  - Field editor that keeps value types. A data picker inserts earlier steps' outputs (from the last test run), `{{secret.*}}` and functions at the cursor.
  - Connection picker; route condition editor (AND/OR); name, webhook and schedule settings.
  - Undo and redo; unsaved-changes guard; Ctrl+S to save.
- **Problem checks while editing:** a missing connection, a module not built yet, a trigger not first, a reference to a step that runs later, a condition with no operator. A live scenario cannot be saved with errors, and saving a live scenario asks first. Run over all 98 imported Make scenarios (1,814 steps): no false errors. One false "runs later" error in MSM 12, caused by numbers inside quoted text, was fixed and is covered by a test.
- **Draft test runs:** `POST /admin/scenarios/<id>/run?draft=1` runs the unsaved draft, always in shadow, and saves nothing.
- **Start blank:** creates an empty scenario, switched off, and opens it in the editor.
- **Checks:** 133 tests, type check and build check pass. A browser tour builds a scenario from blank (webhook, Telegram step, condition, router), test-runs it, uses the data picker, undoes, and saves v2 with no page errors. All 10 Phase 1 scenarios open in the editor with no problems. Phone width (390px) fits.

**Not done yet (next)**
- "Sign in with Google/Meta/LinkedIn" buttons for connections. They are still added by pasting tokens.
- Staging deploy (waiting on access and approval).
- SaaS features: accounts, workspaces, billing, per-customer limits.

## 2026-12-14 · All 98 Make scenarios import with no missing modules (local only)

**Done**
- Fetched every remaining blueprint from Make: 98 saved in `.private/bp/` (gitignored), with Telegram tokens, Cloudflare API tokens and long keys redacted. A grep confirms none are left in the files.
- The importer check now reports **0 unsupported modules across all 98 scenarios**. Before this, 6 scenarios had gaps.
- New modules (`src/platform/modules/social.ts`), all on official APIs:
  - Facebook Page photo post and get post;
  - Instagram photo post, comment or reply, public profile and public posts (Business Discovery);
  - Meta Ads insights (one bundle per row, all pages);
  - LinkedIn image post (versioned REST API: upload, then post, with text escaped);
  - Apify API call.
- Make API scheduling now runs natively. The callback, wake-up and LinkedIn chains (MSM 17, LM 4 and others) change another scenario's schedule ("run once at 14:30") or start it through Make's API. When the target scenario is on Keystone, Keystone now sets the schedule and the next run itself, or queues the run. In shadow mode nothing changes. Calls to a scenario that has not moved yet still go to Make.
- 123 tests pass, the type check passes and the build check passes.

**What the 98 need before they can run here**
- 26 connections to add: Sheets ×5, Telegram bots ×5, Gmail ×2, Calendar, WhatsApp, Claude, Razorpay, Zoom, Instagram/Facebook ×3, LinkedIn, Apify, Make, and 4 HTTP API-key accounts (Cloudflare AI, Cloudflare KV, ElevenLabs, Meta CAPI).
- 23 Make webhook URLs that other scenarios call. Each is re-pointed at Keystone when its scenario moves.
- 28 other named secrets, mostly relay keys.
- 6 scenarios still run on a timer in Make: Scenario 3, Meeting Alarm 2, MSM 5, Scenario 1 v3, MSM 16 and MSM 16e (both every 5 min). Each should become an event or an exact-time alarm when it moves.

**Found in blueprints (plain text, never copied; rotate at cutover)**
- A second Telegram bot token, used in raw bot URLs (MSM 7, 8c, 15, 15c, 20).
- A Cloudflare API token, used in Scenario 2 and the WB/VE/MT/LM scenarios.
- The shared relay key.
- A partner ingest key (MSM 1).
- In Keystone, each of these becomes a Wrangler secret or an encrypted connection.

**Invalid in Make (they will not run there as they are)**
- 8725737 MSM 8b, 7736010, 7909503, 7276730 Scenario 3, 7984483 MSM 9, 8164018 WAKE 2b, 7869946 MSM 8 WhatsApp sender.

**To check at staging**
- The LinkedIn API version (`LINKEDIN_VERSION`, 202611): LinkedIn retires versions after about a year.
- The Meta app permissions:
  - `pages_manage_posts`, `instagram_content_publish`, `instagram_manage_comments` and `ads_read`;
  - Business Discovery, which needs `instagram_basic`.

## 2026-12-13 · Theme: Living Blueprint, motion first (local only)

**Decision (Pankaj, 13 Dec):** "use blueprint with motion first approach". The choice came after three rounds of concepts: Blueprint, Constellation and Aurora; then Load-bearing, Living Type and Fold; then Loom, Departures and Skyline. Living Blueprint replaces the night-glass theme below.
- Night is a deep blueprint sheet and Day is a whiteprint (cream paper, navy ink). Amber is the accent, green means live, violet means shadow.
- The page is drawn in: the grid fades up, headings type themselves in, dimension lines draw across, a scan band sweeps the sheet, and guide lines follow the pointer.
- A drawing title block shows the live, shadow and off counts, who drew it and who checked it, and the date.
- Each scenario is a track with one diamond station per app. Pulses run along the track (two fast green ones when live, one slow violet one in shadow), and stations flash as a pulse passes. Switching a scenario live sends a surge down its track.
- On a scenario's page, the pipeline is a drawn spine and a spark runs down it. After a test run, the steps that ran glow in their run colour.
- The narrow rail has an amber frame with a turning dashed ring that slides to the current page.
- Everything stays off for people who set "reduce motion". No external fonts or scripts, and the security policy is unchanged.
- 115 tests pass and the build check passes. Nothing deployed.

## 2026-12-13 · Keystone theme: motion and polish (local only)

Pankaj asked for an innovative theme with animations and transitions. The dashboard was redesigned:
- Night theme by default (architectural grid, slow drifting amber/violet/green light, frosted-glass panels) and a Day theme; switching sweeps the new theme in as a circle from the button. Only the theme choice is remembered in the browser.
- Sign-in: the arch draws itself and the keystone drops into place.
- Side rail with a sliding highlight; page-to-page transitions (fade, rise, blur); loading placeholders instead of "Loading…".
- Scenarios as cards: app badges, cursor spotlight, pulsing dot when live, an off/shadow/live slider, filters and search, live counters.
- Going live asks in a proper dialog; changes confirm with toasts; Ctrl K (or /) jumps to any scenario or page.
- Scenario page: the flow as a pipeline with app badges, collapsible routes for big scenarios; after a test run the steps that ran light up in order, and the step timeline shows timings.
- All motion is switched off for people who set "reduce motion".
- Fixed: switching a mode from the dashboard failed with 404 (the key arrived URL-encoded); admin paths are now decoded once at the entry, with a test.
- 115 tests pass; Worker bundle 324 KB gzip.

## 2026-12-13 · Name: Keystone (local only)

**Decision (Pankaj, 13 Dec):** the platform is called **Keystone** (working tagline "Automations for The Coach Architect"). Dashboard now carries the name, an arch-and-keystone mark (slate #22313a, amber #d0893a) and a tab icon. To do before launch: trademark search (India, US) and domains (.com, .in).

## 2026-12-13 · Dashboard and "describe it, Claude drafts it" (local only)

**Done**
- Dashboard at `/app` (one page served by the Worker, no outside scripts or fonts, strict CSP, admin token kept in the browser tab only):
  - Scenarios: list with mode, trigger (webhook path or schedule), next run, module count, version, Make id; mode switch (asks before going live).
  - Scenario page: what's missing before it can run (connections, secrets, modules), a readable outline of the flow (routes, filters, error handlers), test run with a sample trigger in shadow (or live), versions, blueprint, recent runs.
  - Runs: all or failed only; run page with every step and a replay in shadow.
  - Connections and secrets: add or replace; values are never shown again.
- New from a description: Claude drafts a scenario in the same blueprint shape from the module catalog (`GET /admin/catalog`), told to use events over timers and respect quiet hours. Drafts are saved switched off with notes and the setup check. Model `claude-opus-5-5` (env `DRAFT_MODEL`), server-side fallback on if Claude declines.
- 115 tests pass; typecheck clean; Worker bundle 311 KB gzip.

**Next**
- Two-step login for the dashboard before anyone but Pankaj uses it (needed for the SaaS anyway).
- Import the other 88 scenarios; build missing modules as they come up; apply data store structures.

**Nothing pushed, nothing deployed.**

## 2026-12-13 · Pivot: a scenario platform, not hand-coded scenarios (local only)

**Decision (Pankaj, 13 Dec):** build an in-house replacement for Make that runs every current scenario and lets new ones be created later, not each scenario written as code. Dashboard (list, on/off/test mode, run history) by the 15 Jan cutover; visual drag-and-drop builder after launch (Phase 6).

**Done**
- Scenarios are saved data in Make's own blueprint shape (`scenarios` table, every version kept), so Make scenarios import unchanged.
- Formula engine for Make's `{{ }}` formulas: ~90 functions, moment-style dates in Asia/Kolkata, Make's 1-based `get`, hashes.
- Scenario runner with Make's rules: every passing router route runs in order, filters (OR of AND groups, text/number/date/array/boolean operators), one run of the rest of the route per bundle, empty search ends the route, aggregators, error handlers (Ignore, Resume, Break, Commit, Rollback), webhook replies mid-run, subscenarios.
- Module library: webhooks, router, iterator, aggregators, variables, JSON, data stores, subscenarios, HTTP (v3 + v4), Google Sheets/Calendar/Gmail, Telegram, WhatsApp Cloud, Claude, Razorpay, Make API, Zoom. Credentials come from stored connections.
- Every module call is a logged step; outside changes only happen in live mode (shadow runs plan them); a retried run never repeats a message, email or payment link.
- Storage: scenarios, versions, connections and secrets (AES-GCM encrypted with the `CONNECTIONS_KEY` Worker secret), data stores (`records` under `ds:<id>`). Migration `0002_platform.sql`.
- Triggers: `/hook/<path>` per scenario (relays to its Make webhook until live), Telegram updates, timed runs from Make's schedules (daily, weekly, monthly, every N minutes with time windows, once) via a one-minute cron.
- Make importer (`POST /admin/import/make/<id>`): pulls blueprint, schedule, webhook URL and data stores through the Make API (read only). Secrets written inline in blueprints (bot tokens, Pushover keys, Make hook URLs, API keys) are moved to the encrypted secrets store and become `{{secret.name}}`; Razorpay keys kept in a Make data store become secret reads. Run logs blank secret values.
- Admin API for the dashboard: scenarios (list, read, save, archive, run now in shadow/live), setup check (missing modules, connections, secrets), connections, secrets, data stores, modes.
- Proof: the ten Phase 1 Make blueprints, imported as they are, give the same results as the hand-written versions on the same inputs (22 tests). All 10 import with no missing modules. 109 tests pass; worker bundle 298 KB gzip.

**Changed from the Phase 1 build**
- The hand-written Phase 1 automations stay as reference tests; the imported scenarios replace them for the cutover.
- Imported Meeting Alarm 2 runs every 2 minutes as in Make. The hand-written version used exact-time alarms instead; we can switch the imported one to that later (timed runs are a last resort).

**Known differences from Make (small)**
- Make data stores coerce field types to the store's structure (a chat id saved as text); ours keep the value's own type. Structures are imported but not yet applied.
- Gmail "watch emails" and other polling triggers need an event source here (Gmail push); none of the Phase 1 scenarios use them.
- Remaining long-tail modules (Instagram, Facebook, LinkedIn, Apify, Tally watch) are reported by the importer as not yet available; built during Phase 2 as each scenario moves.

**Next**
- Dashboard (target 15 Jan; done, see above), then import the other 88 scenarios and build the missing modules as they come up.

**Still waiting on Pankaj:** GitHub, Supabase and Cloudflare access; the two decisions below; Scenario 3, Trial Market Research, the retire list.

## 2026-12-13 · Phase 1 engine and the ten scenarios built (local only)

**Done**
- Engine on Cloudflare Workers:
  - front door that relays to Make while a route is not live
  - shadow / live / off per automation or group
  - step log with retry-safe memoised steps
  - queue with retries (1, 5 and 30 min), then a Telegram alert
  - exact-time alarms (Durable Objects)
  - daily cron
  - admin API (runs, steps, replay, modes)
  - Supabase schema
- Ported all 10 Phase 1 scenarios, with message texts, prices and email HTML copied from the blueprints: Meeting Alarm 1–3, Web 1–4, LG 1, PY 1 (all 13 branches), PY 2 (all 5 routes, including the held-reel queue).
- Claude for Meeting Alarm 1: official SDK, `claude-haiku-5-5` (Make used Haiku 4.5), effort low, structured JSON output instead of "return only JSON" plus text clean-up.
- 50 tests pass (no network); typecheck clean; Worker bundles (dry run).
- Code is on the local `main` branch only. **Nothing pushed, nothing deployed.**

**Differences from Make, on purpose**
- *Empty searches.* In Make, a "Search rows" step that finds nothing ends its route. Because of that:
  - PY 2: a brand or website payment from a client with no "submitted - awaiting payment" row records nothing and sends nothing.
  - PY 2: "client code not found" never fires.
  - PY 1: the "manual link needed" alerts for an unknown client never fire.

  The engine does what the scenarios were clearly meant to do, so the parallel run will show these as differences.
- *Meeting Alarm 2.* Make leaves the records of meetings that are already over and re-reads them every 2 minutes. The engine deletes them.
- *Razorpay webhook.* The engine checks Razorpay's signature; Make did not.
- *Meeting Alarm 1.* The engine ignores errors from the "copy to owner" and "no access" messages, as Make did (stopOnHttpError off).

**Kept as Make does it, decision needed**
- *One-time discount.* After a payment, PY 2 writes "" to the discount cells (40–42) and to cell 35, meaning to clear them. Make's "Update a row" skips empty values, so **nothing is ever cleared**: a one-time discount stays on the next link. The engine does the same for now. Should it clear them?
- *WhatsApp call reminder.* Meeting Alarm 2 is off in Make, so visitors have never received the `mindhood_call_reminder` WhatsApp template. When `meeting-alarm` goes live, they will. Is the template approved and wanted?

**Waiting on Pankaj**
- Access: TCA GitHub private repo (to push this), Supabase (Mumbai), Cloudflare API token.
- Approval to deploy staging, then to point the website forms, the alarm bot webhook and a second Razorpay webhook at the front door (see README).
- The two decisions above.
- Earlier asks, still open: Scenario 3 LinkedIn publisher, Trial Market Research, the retire list.

## 2026-12-13 · Phase 0 started

**Done**
- Pulled all Make scenarios from team TCA (eu1): 127 total, 53 active — matches the master plan.
- Classified every scenario: 48 live, 47 off but needed, 3 to confirm, 28 retire, 1 retire after G2. File: `phase0/make_inventory.csv` (raw export: `phase0/make_inventory_raw.csv`).
- Read the 10 Phase 1 blueprints (PY 1–2, Web 1–4, LG 1, Meeting Alarm 1–3).
- Drafted the Phase 1 technical design and the Activepieces quote email in the doc "Automation platform: Phase 0 findings and Phase 1 design".

**Findings**
- Meeting Alarm 2 (fire alarms) is inactive and marked invalid by Make since 12 Oct; alarms are confirmed to users but never ring.
- Telegram bot token, Pushover keys and a relay key are stored as plain text in blueprints — rotate at cutover.
- Payments need a full parallel week ending 31 Dec, 4 days past the 27 Dec Phase 1 end (reported).

**Waiting on Pankaj**
- Design approval (own engine default) or Activepieces quote first.
- Access: TCA GitHub private repo, Supabase account (Mumbai), Cloudflare API token / account choice.
- Meeting Alarm: rebuild first on new engine vs patch Make now.
- Confirm: Scenario 3 LinkedIn publisher off on purpose; Trial Market Research still used; retire list.

**No code written, nothing deployed.**

## 2026-12-26 — Instagram without a Facebook Page (Unified Login)
- Meta no longer lets new apps use "Instagram Login"; new apps use Unified Login. It needs no Facebook Page: the client logs in with Instagram or Facebook, picks a business portfolio and the Instagram account.
- Connect for Instagram now uses a Unified Login configuration when `META_IG_CONFIG_ID` is set (login dialog with `config_id`, token from the normal Meta app id/secret, account from `/me/assigned_instagram_accounts`); otherwise Facebook Login with a Page as before. Posting and comments are unchanged (same graph.facebook.com calls).
- Tests: test/instagram-unified.test.ts. Not tried against the real service. Branch `instagram-login`, not merged, nothing deployed.
- To do by hand: the Meta app must be owned by a business portfolio; create the configuration and copy its id into the `META_IG_CONFIG_ID` Worker secret.

## 2026-12-26 — YouTube connection and Shorts posting
- New app `youtube` in client connections: Connect with Google (offline access), channel chosen from `channels?mine=true`, refresh token stored per client, daily check by channel list.
- `publish` for YouTube: resumable upload of one video link, public, title from caption's first line, `#Shorts` added. Comments are not read.
- Tests: test/youtube.test.ts; list test now expects five apps. Branch `youtube-connection` (on top of `instagram-login`), not merged, nothing deployed.
