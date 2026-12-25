/**
 * What The Coach Architect platform may ask about a client's connections:
 * POST /platform/connections {workspace_id, action: "list"|"save"|"check"|"remove", app, asset},
 * or {workspace_id, action: "publish"|"comments", app, caption, media, ids} (see publish.ts),
 * or {workspace_id, action: "connect", app, business, back} → {url} to the service's sign-in page,
 * signed like every platform call. No credential is ever sent back.
 */
import { jsonResponse, type Platform } from "../engine/intake";
import { checkConnection, CLIENT_APPS, clientConnectionId, ConnectionInputError, isClientApp, saveClientConnection, SIGN_IN_ONLY, type ClientApp } from "./client-connections";
import { verifySigned, WORKSPACE_ID } from "./keystone-link";
import { canSignIn, startSignIn } from "./client-oauth";
import { isPublishApp, publish, PublishError, readComments } from "./publish";

export async function handlePlatformApi(p: Platform, req: Request, path: string[]): Promise<Response> {
  if (path.join("/") !== "connections") return jsonResponse(404, { error: "not found" });
  if (req.method !== "POST") return jsonResponse(405, { error: "POST only" });
  const raw = await req.text();
  const v = await verifySigned(p.env.KEYSTONE_SHARED_SECRET, req.headers, raw);
  if (!v.ok) return jsonResponse(v.reason === "not configured" ? 503 : 401, { error: v.reason });
  let body: { workspace_id?: unknown; action?: unknown; app?: unknown; asset?: unknown; caption?: unknown; media?: unknown; ids?: unknown; business?: unknown; back?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return jsonResponse(400, { error: "not JSON" });
  }
  const workspace = String(body.workspace_id ?? "");
  if (!WORKSPACE_ID.test(workspace)) return jsonResponse(400, { error: "workspace_id is missing or invalid" });

  if (body.action === "publish" || body.action === "comments") return act(p, workspace, body);

  if (body.action === "connect") {
    if (!isClientApp(body.app)) return jsonResponse(400, { error: "unknown app" });
    try {
      return jsonResponse(200, { url: await startSignIn(p, req, workspace, body.app, String(body.business ?? ""), String(body.back ?? "")) });
    } catch (e) {
      if (e instanceof ConnectionInputError) return jsonResponse(400, { error: e.message });
      throw e;
    }
  }

  if (body.action !== "list") {
    const app = body.app;
    if (!isClientApp(app)) return jsonResponse(400, { error: "unknown app" });
    const id = clientConnectionId(workspace, app);
    if (body.action === "save") {
      try {
        await saveClientConnection(p, workspace, app, String(body.asset ?? ""));
      } catch (e) {
        if (e instanceof ConnectionInputError) return jsonResponse(400, { error: e.message });
        throw e;
      }
    } else if (body.action === "check" || body.action === "remove") {
      const row = await p.scenarios.getConnection(id);
      if (!row || row.owner !== workspace) return jsonResponse(404, { error: "not connected" });
      if (body.action === "check") await checkConnection(p, row);
      else await p.scenarios.deleteConnection(id);
    } else return jsonResponse(400, { error: "unknown action" });
  }
  return jsonResponse(200, { apps: await overview(p, workspace) });
}

async function act(p: Platform, workspace: string, body: { action?: unknown; app?: unknown; caption?: unknown; media?: unknown; ids?: unknown }) {
  const app = body.app;
  if (!isPublishApp(app)) return jsonResponse(400, { error: "posting is not available for this app" });
  try {
    if (body.action === "comments") {
      const ids = Array.isArray(body.ids) ? body.ids.filter((i): i is string => typeof i === "string" && /^[0-9_]{5,60}$/.test(i)).slice(0, 40) : [];
      if (app === "linkedin" || app === "youtube") return jsonResponse(400, { error: `${app === "youtube" ? "YouTube" : "LinkedIn"} comments are not read yet` });
      return jsonResponse(200, { comments: await readComments(p, workspace, app, ids) });
    }
    const media = Array.isArray(body.media) ? body.media : [];
    if (media.length > 10 || !media.every((u): u is string => typeof u === "string" && u.startsWith("https://"))) return jsonResponse(400, { error: "media must be up to 10 https links" });
    return jsonResponse(200, { id: await publish(p, workspace, app, { caption: String(body.caption ?? "").slice(0, 3000), media }) });
  } catch (e) {
    // 400 = certainly not posted and the reason is worth showing; 502 = it may be out.
    return jsonResponse(e instanceof PublishError && e.unclear ? 502 : 400, { error: (e as Error).message });
  }
}

async function overview(p: Platform, workspace: string) {
  const all = await p.scenarios.listConnections();
  return (Object.keys(CLIENT_APPS) as ClientApp[]).map((app) => {
    const def = CLIENT_APPS[app];
    const house = all.find((c) => c.id === def.house && !c.owner);
    const mine = all.find((c) => c.id === clientConnectionId(workspace, app) && c.owner === workspace);
    return {
      app,
      name: def.label,
      /** The agency side is set up, so the client can be connected. */
      ready: !!house || SIGN_IN_ONLY.has(app),
      /** The client can press Connect and sign in. */
      signin: canSignIn(p, app, workspace),
      /** What the client adds or shares with (our Meta business ID, Page admin, service email). */
      partner: house?.config?.partner ?? null,
      connection: mine
        ? { asset: mine.config?.[def.asset] ?? "", label: mine.label, status: mine.status ?? null, checked_at: mine.checked_at ?? null, detail: mine.detail ?? null }
        : null,
    };
  });
}
