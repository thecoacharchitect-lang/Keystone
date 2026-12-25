import { describe, expect, it } from "vitest";
import { handlePlatformApi } from "../src/platform/platform-api";
import { checkConnection, openConnection } from "../src/platform/client-connections";
import { publish, readComments } from "../src/platform/publish";
import { signInCallback, signInPick } from "../src/platform/client-oauth";
import { signedHeaders } from "../src/platform/keystone-link";
import { testPlatform } from "./helpers";

const SECRET = "shared-test-secret";
const WS = "aaaaaaaa-0000-0000-0000-000000000001";
const KEYS = { META_APP_ID: "fb-app", META_APP_SECRET: "fb-secret", INSTAGRAM_APP_ID: "ig-app", INSTAGRAM_APP_SECRET: "ig-secret" };

function setup(env: object = KEYS, now?: string) {
  return testPlatform({
    now,
    env: { KEYSTONE_SHARED_SECRET: SECRET, ...env },
    handlers: [
      ["api.instagram.com/oauth/access_token", () => ({ data: [{ access_token: "short-ig", user_id: "app-scoped-1" }] })],
      ["graph.instagram.com/access_token", () => ({ access_token: "long-ig", expires_in: 5184000 })],
      ["graph.instagram.com/refresh_access_token", () => ({ access_token: "renewed-ig", expires_in: 5184000 })],
      ["graph.instagram.com/v21.0/me", () => ({ user_id: "17841400000000001", username: "ayecircle" })],
      ["/media_publish", () => ({ id: "post-1" })],
      ["/media", () => ({ id: "container-1" })],
      ["status_code", () => ({ status_code: "FINISHED" })],
      ["/comments", () => ({ data: [{ id: "c1", text: "Nice", username: "rohan" }] })],
      ["fields=owner", () => ({ owner: { id: "17841400000000001" } })],
    ],
  });
}
async function call(p: any, body: object) {
  const raw = JSON.stringify(body);
  const res = await handlePlatformApi(p, new Request("https://k.test/platform/connections", { method: "POST", headers: await signedHeaders(SECRET, raw), body: raw }), ["connections"]);
  return { status: res.status, body: (await res.json()) as any };
}
const connect = (p: any) => call(p, { workspace_id: WS, action: "connect", app: "instagram", business: "AyeCircle", back: "https://tca.test/app#c" });
async function connected(p: any) {
  const { url } = (await connect(p)).body;
  const html = await (await signInCallback(p, new Request(`https://k.test/oauth/connect/callback?state=${new URL(url).searchParams.get("state")}&code=abc`))).text();
  const done = await signInPick(p, new Request("https://k.test/oauth/connect/pick", { method: "POST", body: new URLSearchParams({ key: /name="key" value="([^"]+)"/.exec(html)![1], n: "0" }).toString() }));
  return { url, html, done };
}

describe("Instagram Login (no Facebook Page)", () => {
  it("signs in on Instagram itself, with Instagram's own app and scopes", async () => {
    const { p } = setup();
    const { url } = (await connect(p)).body;
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://www.instagram.com/oauth/authorize");
    expect(u.searchParams.get("client_id")).toBe("ig-app");
    expect(u.searchParams.get("scope")).toBe("instagram_business_basic,instagram_business_content_publish,instagram_business_manage_comments");
  });

  it("connects the professional account, keeps the long-lived token private and marks the login", async () => {
    const { p, calls } = setup();
    const { html, done } = await connected(p);
    expect(html).toContain("@ayecircle");
    expect(html).not.toMatch(/long-ig|short-ig/);
    expect([done.status, done.headers.get("Location")]).toEqual([303, "https://tca.test/app#c"]);
    expect(calls.some((c) => c.url.includes("graph.facebook.com"))).toBe(false);
    const c = await openConnection(p, "client:instagram", WS);
    expect(c.config).toMatchObject({ ig_id: "17841400000000001", login: "instagram", signed_in: "yes" });
    expect(c.secret.access_token).toBe("long-ig");
  });

  it("posts, and reads comments, through graph.instagram.com with that token", async () => {
    const { p, calls } = setup();
    await connected(p);
    calls.length = 0;
    expect(await publish(p, WS, "instagram", { caption: "Hi", media: ["https://cdn.example.com/a.mp4"] })).toBe("post-1");
    const media = calls.find((c) => c.url.endsWith("/17841400000000001/media"))!;
    expect(media.url.startsWith("https://graph.instagram.com/v21.0/")).toBe(true);
    expect(media.headers.authorization ?? media.headers.Authorization).toBe("Bearer long-ig");
    expect(media.body).toMatchObject({ media_type: "REELS", video_url: "https://cdn.example.com/a.mp4" });
    expect(calls.every((c) => !c.url.includes("graph.facebook.com"))).toBe(true);
    const comments = await readComments(p, WS, "instagram", ["555"]);
    expect(comments).toEqual([{ id: "c1", post_id: "555", name: "rohan", message: "Nice" }]);
  });

  it("renews the token once it is a week old, and not before", async () => {
    const { p, calls } = setup();
    await connected(p);
    const row = (await p.scenarios.getConnection(`w-${WS}-instagram`))!;
    calls.length = 0;
    await checkConnection(p, row);
    expect(calls.some((c) => c.url.includes("refresh_access_token"))).toBe(false);
    const later = setup(KEYS, new Date(Date.now() + 8 * 24 * 3600 * 1000).toISOString());
    await later.scenarios.putConnection(row);
    await checkConnection(later.p, row);
    expect(later.calls.some((c) => c.url.includes("refresh_access_token"))).toBe(true);
    expect((await openConnection(later.p, "client:instagram", WS)).secret.access_token).toBe("renewed-ig");
  });

  it("keeps using Facebook Login when the Instagram keys are not set", async () => {
    const { p } = setup({ META_APP_ID: "fb-app", META_APP_SECRET: "fb-secret" });
    const u = new URL((await connect(p)).body.url);
    expect(u.hostname).toBe("www.facebook.com");
    expect(u.searchParams.get("client_id")).toBe("fb-app");
  });
});
