import { describe, expect, it } from "vitest";
import { handleAdmin } from "../src/engine/admin";
import { decrypt } from "../src/platform/crypto";
import { googleCallback } from "../src/platform/oauth-google";
import { testPlatform } from "./helpers";

const W = "https://keystone.test";
const admin = (method: string, path: string, body?: unknown) =>
  new Request(`${W}/admin/${path}`, { method, headers: { Authorization: "Bearer admin-secret", "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const idToken = (email: string) => "x." + btoa(JSON.stringify({ email })).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_") + ".y";

async function start(t: ReturnType<typeof testPlatform>, body: unknown) {
  const r = await handleAdmin(t.p, admin("POST", "oauth/google", body), ["oauth", "google"]);
  return { status: r.status, body: (await r.json()) as any };
}

function withToken(t: ReturnType<typeof testPlatform>, reply: Record<string, unknown>, status = 200) {
  const sent: any[] = [];
  t.p.fetch = (async (url: any, init: any) => {
    sent.push({ url: String(url), body: Object.fromEntries(new URLSearchParams(String(init.body))) });
    return new Response(JSON.stringify(reply), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return sent;
}

describe("Sign in with Google", () => {
  it("sends to Google's consent page and saves the refresh token encrypted, labelled with the account", async () => {
    const t = testPlatform();
    const s = await start(t, { id: "12190299", label: "Google Sheets and Drive", kind: "sheets" });
    expect(s.status).toBe(200);
    const url = new URL(s.body.url);
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(url.searchParams.get("redirect_uri")).toBe(`${W}/oauth/google/callback`);
    expect(url.searchParams.get("access_type")).toBe("offline");
    expect(url.searchParams.get("prompt")).toBe("consent");
    expect(url.searchParams.get("scope")).toContain("https://www.googleapis.com/auth/spreadsheets");
    const state = url.searchParams.get("state")!;

    const sent = withToken(t, { refresh_token: "1//refresh", id_token: idToken("ops@example.com"), scope: "openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/drive" });
    const back = await googleCallback(t.p, new Request(`${W}/oauth/google/callback?code=abc&state=${state}`));
    expect(back.status).toBe(302);
    expect(back.headers.get("Location")).toContain("/app#/connections?google=ok");
    expect(sent[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(sent[0].body).toMatchObject({ code: "abc", grant_type: "authorization_code", redirect_uri: `${W}/oauth/google/callback` });

    const c = t.scenarios.connections.get("12190299")!;
    expect(c).toMatchObject({ app: "google", label: "Google Sheets and Drive (ops@example.com)" });
    expect(c.secret).not.toContain("1//refresh");
    expect(JSON.parse(await decrypt(t.p.env.CONNECTIONS_KEY, c.secret))).toEqual({ refresh_token: "1//refresh" });

    // the link works once only
    const again = await googleCallback(t.p, new Request(`${W}/oauth/google/callback?code=abc&state=${state}`));
    expect(again.headers.get("Location")).toContain("google=error");
  });

  it("refuses an unknown state, missing permissions, or a cancelled consent", async () => {
    const t = testPlatform();
    const forged = await googleCallback(t.p, new Request(`${W}/oauth/google/callback?code=abc&state=made-up`));
    expect(forged.headers.get("Location")).toContain("google=error");

    let s = await start(t, { id: "11761914", label: "Gmail", kind: "gmail" });
    withToken(t, { refresh_token: "r", scope: "openid email https://www.googleapis.com/auth/gmail.send" });
    let back = await googleCallback(t.p, new Request(`${W}/oauth/google/callback?code=abc&state=${new URL(s.body.url).searchParams.get("state")}`));
    expect(new URLSearchParams(back.headers.get("Location")!.split("?")[1]).get("msg")).toContain("permissions were not ticked");

    s = await start(t, { id: "11761936", label: "Calendar", kind: "calendar" });
    back = await googleCallback(t.p, new Request(`${W}/oauth/google/callback?error=access_denied&state=${new URL(s.body.url).searchParams.get("state")}`));
    expect(back.headers.get("Location")).toContain("google=error");
    expect(t.scenarios.connections.size).toBe(0);
  });

  it("checks the request and the Google client settings", async () => {
    expect((await start(testPlatform(), { id: "1", label: "x", kind: "youtube" })).status).toBe(400);
    expect((await start(testPlatform(), { id: "../1", label: "x", kind: "gmail" })).status).toBe(400);
    const none = await start(testPlatform({ env: { GOOGLE_CLIENT_ID: "" } }), { id: "1", label: "x", kind: "gmail" });
    expect(none.status).toBe(400);
    expect(none.body.error).toContain("GOOGLE_CLIENT_ID");
  });

  it("lists the connections scenarios still need", async () => {
    const t = testPlatform();
    await handleAdmin(t.p, admin("PUT", "scenarios/a", { name: "A", blueprint: { flow: [{ id: 1, module: "google-sheets:addRow", parameters: { __IMTCONN__: 5 } }, { id: 2, module: "telegram:SendReplyMessage", parameters: { __IMTCONN__: 6 } }] } }), ["scenarios", "a"]);
    await handleAdmin(t.p, admin("PUT", "connections/6", { app: "telegram", label: "bot", secret: { token: "x" } }), ["connections", "6"]);
    const r = (await (await handleAdmin(t.p, admin("GET", "connections/needed"), ["connections", "needed"])).json()) as any;
    expect(r).toEqual([{ id: "5", app: "google-sheets", scenarios: ["A"] }]);
  });
});
