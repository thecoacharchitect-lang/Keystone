/**
 * A client's own connections. The client never gives a password. Either they press Connect and sign in
 * with the service (client-oauth.ts; their token is kept on their own connection), or they add us as a
 * partner / share one folder (the token stays on an agency "house" connection, and the client's
 * connection only says WHICH page, account or folder is theirs). Either way it is locked to them.
 *
 * Rules:
 *  - a client connection is usable only in a run for that client (a signed platform call);
 *  - only the modules in CLIENT_SAFE may use it, and each is pinned to the client's own asset;
 *  - one page/account/folder can belong to one client only;
 *  - a connection that failed its check is not used until it passes again.
 */
import { CONFIG } from "../config";
import { alert, type Platform } from "../engine/intake";
import { decrypt, encrypt } from "./crypto";
import type { StoredConnection } from "./store";
import type { Connection } from "./types";

export const CLIENT_APPS = {
  facebook: { label: "Facebook Page", house: "house-meta", asset: "page_id", format: /^\d{5,30}$/ },
  instagram: { label: "Instagram business account", house: "house-meta", asset: "ig_id", format: /^\d{5,30}$/ },
  linkedin: { label: "LinkedIn Page", house: "house-linkedin", asset: "org_id", format: /^\d{3,20}$/ },
  drive: { label: "Google Drive folder", house: "house-google-drive", asset: "folder_id", format: /^[A-Za-z0-9_-]{10,100}$/ },
} as const;
export type ClientApp = keyof typeof CLIENT_APPS;
export const isClientApp = (a: unknown): a is ClientApp => typeof a === "string" && Object.prototype.hasOwnProperty.call(CLIENT_APPS, a);

/** Modules that may use a client connection. Anything else could reach another client's pages. */
export const CLIENT_SAFE = new Set(["facebook-pages:CreatePostWithPhotos", "instagram-business:CreatePostPhoto", "linkedin:ShareImage"]);

export const clientConnectionId = (workspace: string, app: ClientApp) => `w-${workspace}-${app}`;

/** The connection a run may use, decrypted. `workspace` is the client the run is for, if any. */
export async function openConnection(p: Platform, ref: string, workspace?: string): Promise<Connection> {
  let id = ref;
  if (ref.startsWith("client:")) {
    const app = ref.slice(7);
    if (!isClientApp(app)) throw new Error(`Unknown client connection "${ref}"`);
    if (!workspace) throw new Error(`"${ref}" works only in a run started for a client by the platform`);
    id = clientConnectionId(workspace, app);
  }
  const row = await p.scenarios.getConnection(id);
  if (!row) {
    if (ref.startsWith("client:")) throw new Error(`This client has not connected ${ref.slice(7)} yet`);
    throw new Error(`Connection ${id} is not set up yet (add it under Connections)`);
  }
  if (!row.owner) return { id: row.id, app: row.app, label: row.label, config: row.config, secret: await open(p, row) };

  if (row.owner !== workspace) throw new Error(`Connection ${row.label} belongs to another client`);
  if (row.status === "broken") throw new Error(`${row.label} is not working (${row.detail ?? "check failed"}); reconnect it first`);
  if (!isClientApp(row.app)) throw new Error(`Connection ${row.label} has an unknown app`);
  const own = await ownSecret(p, row);
  if (own) return { id: row.id, app: row.app, label: row.label, owner: row.owner, config: row.config, secret: own };
  const house = await houseConnection(p, row.app);
  const { page_access_token: _onePage, ...secret } = house.secret;
  return { id: row.id, app: row.app, label: row.label, owner: row.owner, config: row.config, secret };
}

const open = async (p: Platform, row: StoredConnection): Promise<Record<string, string>> => JSON.parse(await decrypt(p.env.CONNECTIONS_KEY, row.secret));

/** The token the client granted by signing in, if that is how they connected. */
const ownSecret = async (p: Platform, row: StoredConnection) => (row.config?.signed_in ? open(p, row) : null);

async function houseConnection(p: Platform, app: ClientApp) {
  const id = CLIENT_APPS[app].house;
  const row = await p.scenarios.getConnection(id);
  if (!row || row.owner) throw new Error(`The agency connection "${id}" is not set up yet`);
  return { config: row.config ?? {}, secret: await open(p, row) };
}

export class ConnectionInputError extends Error {}

/** Records which page, account or folder is this client's, then checks it. */
export async function saveClientConnection(p: Platform, workspace: string, app: ClientApp, asset: string): Promise<StoredConnection> {
  const def = CLIENT_APPS[app];
  const value = app === "drive" ? (/\/folders\/([A-Za-z0-9_-]+)/.exec(asset)?.[1] ?? asset.trim()) : asset.trim();
  if (!def.format.test(value)) throw new ConnectionInputError(app === "drive" ? "Paste the Drive folder link" : `The ${def.label} ID is digits only`);
  const taken = (await p.scenarios.listConnections()).find((c) => c.owner && c.owner !== workspace && c.app === app && c.config?.[def.asset] === value);
  if (taken) throw new ConnectionInputError(`This ${def.label} is already connected to another client`);
  const config: Record<string, string> = { [def.asset]: value };
  if (app === "linkedin") config.author_urn = `urn:li:organization:${value}`;
  const row: StoredConnection = {
    id: clientConnectionId(workspace, app),
    app,
    label: def.label,
    owner: workspace,
    config,
    secret: await encrypt(p.env.CONNECTIONS_KEY, "{}"),
    status: null,
    checked_at: null,
    detail: null,
  };
  await p.scenarios.putConnection(row);
  return checkConnection(p, row);
}

/** `broken` = the service said no. A network or server fault proves nothing and changes nothing. */
type Result = { ok: true; name: string } | { ok: false; broken: boolean; why: string };

async function ask(p: Platform, url: string, headers: Record<string, string>, init: RequestInit = {}): Promise<{ body: any } | Result> {
  let res: Response;
  try {
    res = await p.fetch(url, { ...init, headers });
  } catch (e) {
    return { ok: false, broken: false, why: `could not reach the service (${String(e)})` };
  }
  const body: any = await res.json().catch(() => ({}));
  if (res.ok) return { body };
  const why = String(body?.error?.message ?? body?.message ?? body?.error_description ?? `HTTP ${res.status}`).slice(0, 200);
  // Meta marks rate limits and passing faults as "transient" or with these codes.
  const passing = res.status >= 500 || res.status === 429 || body?.error?.is_transient === true || [1, 2, 4, 17, 32, 613].includes(body?.error?.code);
  return { ok: false, broken: !passing, why };
}

const b64url = (b: Uint8Array | string) => {
  const bytes = typeof b === "string" ? new TextEncoder().encode(b) : b;
  let s = "";
  for (const x of bytes) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

/** A Google access token for the agency service account (read-only Drive). */
export async function serviceAccountToken(p: Platform, secret: Record<string, string>): Promise<{ body: any } | Result> {
  if (!secret.client_email || !secret.private_key) return { ok: false, broken: false, why: "the agency Drive key is incomplete" };
  const now = Math.floor((p.deps.clock?.() ?? new Date()).getTime() / 1000);
  const claims = { iss: secret.client_email, scope: "https://www.googleapis.com/auth/drive.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 };
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify(claims))}`;
  const der = Uint8Array.from(atob(secret.private_key.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(unsigned)));
  const r = await ask(p, "https://oauth2.googleapis.com/token", { "Content-Type": "application/x-www-form-urlencoded" }, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(sig)}` }).toString(),
  });
  // A refused key is our problem, not the client's folder.
  return "body" in r ? r : { ok: false, broken: false, why: `agency Drive key: ${(r as { why?: string }).why}` };
}

async function probe(p: Platform, app: ClientApp, row: StoredConnection): Promise<Result> {
  const config = row.config ?? {};
  let house: { secret: Record<string, string> };
  try {
    const own = await ownSecret(p, row);
    house = own ? { secret: own } : await houseConnection(p, app);
  } catch (e) {
    return { ok: false, broken: false, why: (e as Error).message };
  }
  const asset = config[CLIENT_APPS[app].asset];

  if (app === "instagram" && config.login === "instagram") {
    const r = await ask(p, `https://graph.instagram.com/${CONFIG.META_GRAPH_VERSION}/me?fields=user_id,username`, { Authorization: `Bearer ${house.secret.access_token}` });
    if (!("body" in r)) return r;
    if (String(r.body.user_id ?? r.body.id) !== asset) return { ok: false, broken: true, why: "this login is a different Instagram account than the one connected" };
    return { ok: true, name: `@${r.body.username}` };
  }

  if (app === "facebook" || app === "instagram") {
    const token = house.secret.access_token ?? house.secret.token;
    const fields = app === "facebook" ? (config.signed_in ? "name" : "name,access_token") : "username";
    const r = await ask(p, `https://graph.facebook.com/${CONFIG.META_GRAPH_VERSION}/${asset}?fields=${fields}`, { Authorization: `Bearer ${token}` });
    if (!("body" in r)) return r;
    if (app === "facebook" && !config.signed_in && !r.body.access_token) return { ok: false, broken: true, why: "we can see the Page but cannot post to it (partner access missing)" };
    return { ok: true, name: app === "facebook" ? r.body.name : `@${r.body.username}` };
  }

  if (app === "linkedin") {
    const headers = { Authorization: `Bearer ${house.secret.access_token}`, "LinkedIn-Version": CONFIG.LINKEDIN_VERSION, "X-Restli-Protocol-Version": "2.0.0" };
    const r = await ask(p, "https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&state=APPROVED&count=100", headers);
    if (!("body" in r)) return r;
    const mine = (r.body.elements ?? []).find((e: any) => (e.organization ?? e.organizationTarget) === config.author_urn && ["ADMINISTRATOR", "CONTENT_ADMIN"].includes(e.role));
    return mine ? { ok: true, name: `Page ${asset}` } : { ok: false, broken: true, why: "we are not an admin of this Page" };
  }

  const t = config.signed_in
    ? await ask(p, "https://oauth2.googleapis.com/token", { "Content-Type": "application/x-www-form-urlencoded" }, {
        method: "POST",
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: house.secret.refresh_token, client_id: p.env.GOOGLE_CLIENT_ID, client_secret: p.env.GOOGLE_CLIENT_SECRET }).toString(),
      })
    : await serviceAccountToken(p, house.secret);
  if (!("body" in t)) return t;
  const auth = { Authorization: `Bearer ${t.body.access_token}` };
  const r = await ask(p, `https://www.googleapis.com/drive/v3/files/${asset}?fields=name,mimeType&supportsAllDrives=true`, auth);
  if (!("body" in r)) return r;
  if (r.body.mimeType !== "application/vnd.google-apps.folder") return { ok: false, broken: true, why: "the link is a file, not a folder" };
  return { ok: true, name: r.body.name };
}

/** Instagram Login tokens last 60 days; renewing one that is a week old keeps it alive for as long as the daily check runs. */
const REFRESH_AFTER_MS = 7 * 24 * 3600 * 1000;
async function refreshInstagram(p: Platform, row: StoredConnection): Promise<{ row: StoredConnection } | Result> {
  const secret = await open(p, row);
  const now = p.deps.clock?.() ?? new Date();
  if (secret.refreshed_at && now.getTime() - new Date(secret.refreshed_at).getTime() < REFRESH_AFTER_MS) return { row };
  const r = await ask(p, `https://graph.instagram.com/refresh_access_token?${new URLSearchParams({ grant_type: "ig_refresh_token", access_token: secret.access_token })}`, {});
  if (!("body" in r)) return r;
  const next = { ...row, secret: await encrypt(p.env.CONNECTIONS_KEY, JSON.stringify({ ...secret, access_token: String(r.body.access_token ?? secret.access_token), refreshed_at: now.toISOString() })) };
  await p.scenarios.putConnection(next);
  return { row: next };
}

export async function checkConnection(p: Platform, start: StoredConnection): Promise<StoredConnection> {
  let row = start;
  if (!row.owner || !isClientApp(row.app)) return row;
  let r: Result;
  if (row.app === "instagram" && row.config?.login === "instagram") {
    const t = await refreshInstagram(p, row);
    if ("row" in t) {
      row = t.row;
      r = await probe(p, row.app as ClientApp, row);
    } else r = t;
  } else r = await probe(p, row.app, row);
  const now = (p.deps.clock?.() ?? new Date()).toISOString();
  const next: StoredConnection = r.ok
    ? { ...row, label: `${CLIENT_APPS[row.app as ClientApp].label}: ${r.name}`, status: "ok", checked_at: now, detail: null }
    : { ...row, status: r.broken ? "broken" : (row.status ?? null), checked_at: now, detail: r.why };
  await p.scenarios.putConnection(next);
  return next;
}

/** Daily: test every client connection and tell the agency about any that stopped working. */
export async function checkClientConnections(p: Platform): Promise<{ checked: number; broken: number }> {
  let checked = 0;
  let broken = 0;
  for (const { id } of (await p.scenarios.listConnections()).filter((c) => c.owner)) {
    try {
      const row = await p.scenarios.getConnection(id);
      if (!row) continue;
      const next = await checkConnection(p, row);
      checked++;
      if (next.status !== "broken") continue;
      broken++;
      if (row.status === "broken") continue; // already told
      const console = p.env.PLATFORM_URL ? `\nReconnect: ${p.env.PLATFORM_URL.replace(/\/+$/, "")}/console` : "";
      await alert(p, `Client ${next.owner}: ${next.label} stopped working (${next.detail}). Posting to it is paused.${console}`);
    } catch (e) {
      await alert(p, `Connection check failed for ${id}: ${String(e)}`);
    }
  }
  return { checked, broken };
}
