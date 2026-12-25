# Client connections

A client never gives a password. The token stays on an agency ("house") connection; the client's
connection records only which Page, account or folder is theirs and is locked to it.

## One-time agency setup (PUT /admin/connections/<id>)

| id | app | secret | config.partner (shown to clients) |
|---|---|---|---|
| house-meta | meta | { "access_token": system-user token with Page and Instagram publishing permissions } | our Meta Business ID |
| house-linkedin | linkedin | { "access_token": token of the person who is Page admin } (expires; renew) | that person's LinkedIn profile name |
| house-google-drive | google-service | { "client_email", "private_key" } from a Google service account with the Drive API on | the service account email |

## Per client (in the platform: My work > Marketing > Connections)

1. The client follows the step shown on their card (add partner, add admin, share folder).
2. Meta only: in our Business settings, assign the shared Page / Instagram account to the system user.
3. Agency enters the Page ID, account ID or folder link and presses "Save and check".

## Using one in a scenario

Set the step's connection to `client:facebook`, `client:instagram` or `client:linkedin`. It resolves
to the client named in the signed platform call (`workspace_id`). Only the posting steps may use it,
and it posts only to that client's own Page or account. Queued (not waited-for) subscenarios and
scheduled runs have no client, so they cannot use it. Drive folders are checked but not yet read.

## Daily check

10:00 IST with the daily run. A refused check marks the connection broken, pauses its use and alerts
the owner once. Network faults and rate limits change nothing.

## Order to apply

Database migration 0003 before the new Worker code.

## Not covered yet

WhatsApp. YouTube comments. Not tested against the real Meta, LinkedIn or Google services.

## YouTube

Connect only (no partner or sharing route). The owner signs in with Google; scopes `youtube.upload` and `youtube.readonly`; the refresh token is kept on their connection and the channel ID chosen at sign-in. Uses the same `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` as Drive; the redirect URI is `<worker>/oauth/connect/callback`. Posting uploads one video (up to 64 MB, fetched from its direct link) as a public Short, titled from the caption's first line, `#Shorts` added. The daily check confirms the login still manages the channel.

Google limits: while the consent screen is in Testing only listed test users can connect; videos uploaded through an API project that has not passed Google's audit are locked to private.

## Connect buttons (client signs in)

The client presses Connect in their dashboard, signs in with the service, allows access and chooses the page,
account or folder. Their token is stored encrypted on their own connection. The partner method above still works.

One-time agency setup, per service:

| Service | Worker secrets | App setup |
|---|---|---|
| Instagram without a Facebook Page | `META_IG_CONFIG_ID` (a plain setting, not secret; plus the two Meta ones) | Meta app owned by a business portfolio; Use cases → Manage messaging & content on Instagram → Customize → API setup with Unified login: create a configuration (permissions `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`), set the HTTPS redirect `<worker>/oauth/connect/callback`, copy its `config_id`. Clients log in with Instagram or Facebook, pick the Instagram account and need no Page. While in development only people with an app role can connect. The token's lifetime is set by the configuration; if it stops working the daily check tells the agency and the client presses Connect again. |
| Facebook, Instagram (with a Page) | `META_APP_ID`, `META_APP_SECRET` | Facebook Login; redirect `<worker>/oauth/connect/callback`. Until App Review gives Advanced Access, only people with a role on the app can connect. |
| LinkedIn (each client's own app) | `LINKEDIN_ID_<client>`, `LINKEDIN_SECRET_<client>` | Community Management API approval; same redirect. Tokens last about 60 days, then the client presses Reconnect. |
| Google Drive | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Drive API; same redirect. `drive.readonly` is restricted: while the app is in Testing, add the client as a test user (access lasts 7 days). |

LinkedIn has no shared app. `<client>` is the workspace id without dashes, in capitals; only that client can sign in
with those keys.

Not yet tried against the real services.
