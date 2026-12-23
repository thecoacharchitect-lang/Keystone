/**
 * "Sign in with Google" for connections.
 *
 *   POST /admin/oauth/google  {id, label, kind}  → {url}: Google's consent page for that connection
 *   GET  /oauth/google/callback?code&state       → saves {refresh_token} encrypted, back to the dashboard
 *
 * The state is random, kept in KV for 10 minutes and used once, so a callback cannot be replayed
 * or forged into saving someone else's account. Needs GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET
 * (a Google Cloud "Web application" OAuth client whose redirect URI is <worker>/oauth/google/callback).
 */
import type { Platform } from "../engine/intake";
import { encrypt } from "./crypto";

const BASE = ["openid", "email"];
export const GOOGLE_KINDS: Record<string, { app: string; scopes: string[] }> = {
  sheets: { app: "google", scopes: ["https://www.googleapis.com/auth/spreadsheets", "https://www.googleapis.com/auth/drive"] },
  gmail: { app: "google-email", scopes: ["https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/gmail.send"] },
  calendar: { app: "google-calendar", scopes: ["https://www.googleapis.com/auth/calendar"] },
};

const redirectUri = (req: Request) => new URL("/oauth/google/callback", req.url).toString();
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

export async function startGoogle(p: Platform, req: Request): Promise<Response> {
  if (!p.env.GOOGLE_CLIENT_ID || !p.env.GOOGLE_CLIENT_SECRET) return json(400, { error: "Google sign-in is not set up yet: add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to the Worker." });
  const b = (await req.json().catch(() => ({}))) as { id?: string; label?: string; kind?: string };
  const id = String(b.id ?? "").trim(), label = String(b.label ?? "").trim();
  const kind = GOOGLE_KINDS[b.kind ?? ""];
  if (!/^[\w.-]{1,64}$/.test(id) || !label || !kind) return json(400, { error: "id, label and kind (sheets, gmail or calendar) are required" });
  const state = crypto.randomUUID();
  await p.env.STUDIO_KV.put("oauth:" + state, JSON.stringify({ id, label, kind: b.kind }), { expirationTtl: 600 });
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: p.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(req),
    response_type: "code",
    scope: [...BASE, ...kind.scopes].join(" "),
    access_type: "offline",
    prompt: "consent", // always returns a refresh token, even for an account signed in before
    include_granted_scopes: "true",
    state,
  }).toString();
  return json(200, { url: url.toString() });
}

function back(req: Request, params: Record<string, string>): Response {
  const to = new URL("/app", req.url);
  to.hash = "#/connections?" + new URLSearchParams(params).toString();
  return new Response(null, { status: 302, headers: { Location: to.toString(), "Cache-Control": "no-store" } });
}

function emailOf(idToken?: string): string {
  try {
    const part = idToken!.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return String(JSON.parse(atob(part + "=".repeat((4 - (part.length % 4)) % 4))).email ?? "");
  } catch {
    return "";
  }
}

export async function googleCallback(p: Platform, req: Request): Promise<Response> {
  const q = new URL(req.url).searchParams;
  const state = q.get("state") ?? "";
  const saved = state && (await p.env.STUDIO_KV.get("oauth:" + state));
  if (!saved) return back(req, { google: "error", msg: "This sign-in link expired or was already used. Start again." });
  await p.env.STUDIO_KV.delete("oauth:" + state);
  const { id, label, kind } = JSON.parse(saved) as { id: string; label: string; kind: string };
  if (q.get("error")) return back(req, { google: "error", msg: "Google said: " + q.get("error"), id });

  const res = await p.fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ code: q.get("code") ?? "", client_id: p.env.GOOGLE_CLIENT_ID, client_secret: p.env.GOOGLE_CLIENT_SECRET, redirect_uri: redirectUri(req), grant_type: "authorization_code" }),
  });
  const tok = (await res.json().catch(() => ({}))) as { refresh_token?: string; id_token?: string; scope?: string; error_description?: string };
  if (!res.ok || !tok.refresh_token) return back(req, { google: "error", msg: tok.error_description || "Google did not return a refresh token. Try again.", id });

  const missing = GOOGLE_KINDS[kind].scopes.filter((s) => !(tok.scope ?? "").split(" ").includes(s));
  if (missing.length) return back(req, { google: "error", msg: "Some permissions were not ticked on Google's page. Start again and allow all of them.", id });

  if (id.startsWith("w-")) return back(req, { google: "error", msg: "That id belongs to a client's connection. Use another.", id });
  const email = emailOf(tok.id_token);
  await p.scenarios.putConnection({
    id,
    app: GOOGLE_KINDS[kind].app,
    label: email ? `${label} (${email})` : label,
    config: { kind, email },
    secret: await encrypt(p.env.CONNECTIONS_KEY, JSON.stringify({ refresh_token: tok.refresh_token })),
  });
  return back(req, { google: "ok", id, email });
}
