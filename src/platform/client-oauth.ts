/**
 * The "Connect" button: the client signs in on Facebook, LinkedIn or Google, approves, confirms which
 * page, account or folder is theirs, and is sent back. We never see a password. The token they grant is
 * kept encrypted on THEIR connection only.
 *
 *   start (signed platform call)          → {url} of the service's consent page
 *   GET  /oauth/connect/callback          → a page listing what they can connect
 *   POST /oauth/connect/pick              → saves the choice, checks it, returns to the dashboard
 *
 * Both random keys live in KV for a short time and are used once. Needs, per service:
 * META_APP_ID/SECRET, INSTAGRAM_APP_ID/SECRET (Instagram Login: no Facebook Page needed) and GOOGLE_CLIENT_ID/SECRET (ours, shared), and for LinkedIn each client's OWN app:
 * LINKEDIN_ID_<client> / LINKEDIN_SECRET_<client>. The redirect URI <worker>/oauth/connect/callback is
 * registered in each app.
 */
import { CONFIG } from "../config";
import type { Platform } from "../engine/intake";
import { CLIENT_APPS, checkConnection, clientConnectionId, ConnectionInputError, isClientApp, type ClientApp } from "./client-connections";
import { decrypt, encrypt } from "./crypto";
import type { StoredConnection } from "./store";

const PATH = "/oauth/connect/callback";

/** A client's LinkedIn app is theirs alone: it is looked up by their workspace and there is no shared one. */
export const linkedInKeyNames = (workspace: string) => {
  const client = workspace.replace(/-/g, "").toUpperCase();
  return [`LINKEDIN_ID_${client}`, `LINKEDIN_SECRET_${client}`] as const;
};

/** Instagram can sign in on its own (no Facebook Page) once the Instagram app keys are set; otherwise it uses Facebook Login. */
export const instagramLogin = (p: Platform, app: ClientApp) => app === "instagram" && !!p.env.INSTAGRAM_APP_ID && !!p.env.INSTAGRAM_APP_SECRET;

function keys(p: Platform, app: ClientApp, workspace: string): [string, string] | null {
  const e = p.env;
  const own = () => linkedInKeyNames(workspace).map((n) => (e as unknown as Record<string, string | undefined>)[n]);
  const pair = app === "linkedin" ? own() : app === "drive" ? [e.GOOGLE_CLIENT_ID, e.GOOGLE_CLIENT_SECRET] : instagramLogin(p, app) ? [e.INSTAGRAM_APP_ID, e.INSTAGRAM_APP_SECRET] : [e.META_APP_ID, e.META_APP_SECRET];
  return pair[0] && pair[1] ? (pair as [string, string]) : null;
}
export const canSignIn = (p: Platform, app: ClientApp, workspace: string) => keys(p, app, workspace) !== null;

const INSTAGRAM_LOGIN_SCOPES = "instagram_business_basic,instagram_business_content_publish,instagram_business_manage_comments";

const SCOPES: Record<ClientApp, string> = {
  facebook: "pages_show_list,pages_read_engagement,pages_manage_posts,pages_read_user_content,business_management",
  instagram: "pages_show_list,pages_read_engagement,instagram_basic,instagram_content_publish,instagram_manage_comments,business_management",
  linkedin: "w_organization_social r_organization_social rw_organization_admin",
  drive: "https://www.googleapis.com/auth/drive.readonly",
};

interface State { workspace: string; app: ClientApp; business: string; back: string; redirect: string }
interface Choice { asset: string; name: string; token: Record<string, string> }

export async function startSignIn(p: Platform, req: Request, workspace: string, app: ClientApp, business: string, back: string): Promise<string> {
  const k = keys(p, app, workspace);
  if (!k) throw new ConnectionInputError(`Sign-in for ${CLIENT_APPS[app].label} is not set up yet`);
  if (!/^https:\/\//.test(back)) throw new ConnectionInputError("the return address is missing");
  const state = crypto.randomUUID();
  const redirect = new URL(PATH, req.url).toString();
  await p.env.STUDIO_KV.put("connect:" + state, JSON.stringify({ workspace, app, business: business.slice(0, 100), back, redirect } satisfies State), { expirationTtl: 900 });
  const base = instagramLogin(p, app) ? "https://www.instagram.com/oauth/authorize" : app === "linkedin" ? "https://www.linkedin.com/oauth/v2/authorization" : app === "drive" ? "https://accounts.google.com/o/oauth2/v2/auth" : `https://www.facebook.com/${CONFIG.META_GRAPH_VERSION}/dialog/oauth`;
  const url = new URL(base);
  url.search = new URLSearchParams({
    client_id: k[0], redirect_uri: redirect, response_type: "code", scope: instagramLogin(p, app) ? INSTAGRAM_LOGIN_SCOPES : SCOPES[app], state,
    ...(app === "drive" ? { access_type: "offline", prompt: "consent" } : {}),
  }).toString();
  return url.toString();
}

async function fetchJson(p: Platform, url: string, init?: RequestInit): Promise<any> {
  const res = await p.fetch(url, init);
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(String(body?.error?.message ?? body?.error_description ?? body?.message ?? `HTTP ${res.status}`).slice(0, 200));
  return body;
}
const form = (data: Record<string, string>): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(data).toString() });

/** Trades the one-time code for a token and lists what this person can connect. */
async function choices(p: Platform, s: State, code: string): Promise<Choice[]> {
  const [id, secret] = keys(p, s.app, s.workspace)!;
  const grant = { code, client_id: id, client_secret: secret, redirect_uri: s.redirect, grant_type: "authorization_code" };

  if (instagramLogin(p, s.app)) {
    const short = await fetchJson(p, "https://api.instagram.com/oauth/access_token", form(grant));
    const first = short.data?.[0] ?? short; // the answer is sometimes wrapped in {data:[…]}
    if (!first.access_token) throw new Error("Instagram did not give access. Try again and allow it.");
    const ig = `https://graph.instagram.com/${CONFIG.META_GRAPH_VERSION}`;
    const long = await fetchJson(p, `https://graph.instagram.com/access_token?${new URLSearchParams({ grant_type: "ig_exchange_token", client_secret: secret, access_token: String(first.access_token) })}`);
    const me = await fetchJson(p, `${ig}/me?fields=user_id,username`, { headers: { Authorization: `Bearer ${long.access_token}` } });
    const account = String(me.user_id ?? me.id ?? "");
    if (!account) throw new Error("This Instagram account is not a professional (business or creator) account.");
    const now = (p.deps.clock?.() ?? new Date()).toISOString();
    return [{ asset: account, name: `@${me.username}`, token: { access_token: String(long.access_token), login: "instagram", refreshed_at: now } }];
  }

  if (s.app === "facebook" || s.app === "instagram") {
    const graph = `https://graph.facebook.com/${CONFIG.META_GRAPH_VERSION}`;
    const short = await fetchJson(p, `${graph}/oauth/access_token?${new URLSearchParams(grant)}`);
    // A long-lived sign-in gives Page tokens that do not expire.
    const long = await fetchJson(p, `${graph}/oauth/access_token?${new URLSearchParams({ grant_type: "fb_exchange_token", client_id: id, client_secret: secret, fb_exchange_token: short.access_token })}`);
    const pages = await fetchJson(p, `${graph}/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}&limit=100`, { headers: { Authorization: `Bearer ${long.access_token}` } });
    return (pages.data ?? []).flatMap((pg: any): Choice[] => {
      if (!pg.access_token) return [];
      const token = { access_token: String(pg.access_token) };
      if (s.app === "facebook") return [{ asset: String(pg.id), name: String(pg.name), token }];
      const ig = pg.instagram_business_account;
      return ig ? [{ asset: String(ig.id), name: `@${ig.username}`, token }] : [];
    });
  }

  if (s.app === "linkedin") {
    const t = await fetchJson(p, "https://www.linkedin.com/oauth/v2/accessToken", form(grant));
    const headers = { Authorization: `Bearer ${t.access_token}`, "LinkedIn-Version": CONFIG.LINKEDIN_VERSION, "X-Restli-Protocol-Version": "2.0.0" };
    const acls = await fetchJson(p, "https://api.linkedin.com/rest/organizationAcls?q=roleAssignee&state=APPROVED&count=100", { headers });
    const out: Choice[] = [];
    for (const e of acls.elements ?? []) {
      const org = /urn:li:organization:(\d+)/.exec(String(e.organization ?? e.organizationTarget))?.[1];
      if (!org || !["ADMINISTRATOR", "CONTENT_ADMIN"].includes(e.role)) continue;
      const name = await fetchJson(p, `https://api.linkedin.com/rest/organizations/${org}`, { headers }).then((o) => String(o.localizedName ?? org), () => `Page ${org}`);
      out.push({ asset: org, name, token: { access_token: String(t.access_token) } });
    }
    return out;
  }

  const t = await fetchJson(p, "https://oauth2.googleapis.com/token", form(grant));
  if (!t.refresh_token) throw new Error("Google did not allow lasting access. Try again and allow it.");
  const q = new URLSearchParams({ q: "mimeType='application/vnd.google-apps.folder' and trashed=false", fields: "files(id,name)", orderBy: "modifiedTime desc", pageSize: "100" });
  const list = await fetchJson(p, `https://www.googleapis.com/drive/v3/files?${q}`, { headers: { Authorization: `Bearer ${t.access_token}` } });
  return (list.files ?? []).map((f: any) => ({ asset: String(f.id), name: String(f.name), token: { refresh_token: String(t.refresh_token) } }));
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (status: number, body: string) =>
  new Response(`<!DOCTYPE html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Connect</title><body style="font-family:system-ui,sans-serif;max-width:26rem;margin:2rem auto;padding:0 1rem;line-height:1.5">${body}`, {
    status, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
const failed = (why: string, back?: string) => page(400, `<h2>Not connected</h2><p>${esc(why)}</p>${back ? `<p><a href="${esc(back)}">Back to the dashboard</a></p>` : ""}`);

async function once<T>(p: Platform, key: string): Promise<T | null> {
  const v = await p.env.STUDIO_KV.get(key);
  if (!v) return null;
  await p.env.STUDIO_KV.delete(key);
  return JSON.parse(v) as T;
}

export async function signInCallback(p: Platform, req: Request): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const s = await once<State>(p, "connect:" + (q.get("state") ?? ""));
  if (!s || !isClientApp(s.app) || !keys(p, s.app, s.workspace)) return failed("This link expired or was already used. Press Connect again.");
  if (q.get("error") || !q.get("code")) return failed("Access was not given. Press Connect again and allow it.", s.back);
  let found: Choice[];
  try {
    found = await choices(p, s, q.get("code")!);
  } catch (e) {
    return failed((e as Error).message, s.back);
  }
  if (!found.length) {
    const none = { facebook: "This login does not manage any Facebook Page.", instagram: "No Instagram professional account was found for this login.", linkedin: "This login is not an admin of any LinkedIn Page.", drive: "No folders were found in this Drive." };
    return failed(none[s.app], s.back);
  }
  const key = crypto.randomUUID();
  await p.env.STUDIO_KV.put("pick:" + key, await encrypt(p.env.CONNECTIONS_KEY, JSON.stringify({ s, found })), { expirationTtl: 900 });
  return page(200, `<h2>Choose your ${esc(CLIENT_APPS[s.app].label)}</h2><p>It will be connected to <b>${esc(s.business || "your dashboard")}</b>.</p><form method="post" action="/oauth/connect/pick"><input type="hidden" name="key" value="${key}">${found
    .map((c, i) => `<p><button name="n" value="${i}" style="width:100%;padding:.8rem;font-size:1rem;cursor:pointer">${esc(c.name)}</button></p>`)
    .join("")}</form><p><a href="${esc(s.back)}">Cancel</a></p>`);
}

export async function signInPick(p: Platform, req: Request): Promise<Response> {
  const f = new URLSearchParams(await req.text());
  const sealed = await p.env.STUDIO_KV.get("pick:" + f.get("key"));
  if (!sealed) return failed("This page expired. Press Connect again.");
  await p.env.STUDIO_KV.delete("pick:" + f.get("key"));
  const { s, found } = JSON.parse(await decrypt(p.env.CONNECTIONS_KEY, sealed)) as { s: State; found: Choice[] };
  const c = found[Number(f.get("n"))];
  if (!c) return failed("Choose one from the list.", s.back);
  const def = CLIENT_APPS[s.app];
  const taken = (await p.scenarios.listConnections()).find((x) => x.owner && x.owner !== s.workspace && x.app === s.app && x.config?.[def.asset] === c.asset);
  if (taken) return failed(`This ${def.label} is already connected to another business.`, s.back);
  const config: Record<string, string> = { [def.asset]: c.asset, signed_in: "yes" };
  if (s.app === "linkedin") config.author_urn = `urn:li:organization:${c.asset}`;
  if (c.token.login === "instagram") config.login = "instagram";
  const row: StoredConnection = { id: clientConnectionId(s.workspace, s.app), app: s.app, label: def.label, owner: s.workspace, config, secret: await encrypt(p.env.CONNECTIONS_KEY, JSON.stringify(c.token)), status: null, checked_at: null, detail: null };
  await p.scenarios.putConnection(row);
  const checked = await checkConnection(p, row);
  if (checked.status !== "ok") return failed(`Saved, but the check did not pass: ${checked.detail}`, s.back);
  return new Response(null, { status: 303, headers: { Location: s.back, "Cache-Control": "no-store" } });
}
