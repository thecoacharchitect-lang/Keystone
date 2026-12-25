import { describe, expect, it } from "vitest";
import { handlePlatformApi } from "../src/platform/platform-api";
import { openConnection } from "../src/platform/client-connections";
import { publish } from "../src/platform/publish";
import { signInCallback, signInPick } from "../src/platform/client-oauth";
import { signedHeaders } from "../src/platform/keystone-link";
import { testPlatform } from "./helpers";

const SECRET = "shared-test-secret";
const WS = "aaaaaaaa-0000-0000-0000-000000000001";

function setup(env: object = { META_APP_ID: "app", META_APP_SECRET: "app-secret", META_IG_CONFIG_ID: "cfg-1" }) {
  return testPlatform({
    env: { KEYSTONE_SHARED_SECRET: SECRET, ...env },
    handlers: [
      ["oauth/access_token", () => ({ access_token: "system-user-token" })],
      ["me/assigned_instagram_accounts", () => ({ data: [{ id: "17841400000000001", username: "ayecircle" }] })],
      ["/media_publish", () => ({ id: "post-1" })],
      ["/media", () => ({ id: "container-1" })],
      ["status_code", () => ({ status_code: "FINISHED" })],
      ["fields=username", () => ({ username: "ayecircle" })],
    ],
  });
}
async function call(p: any, body: object) {
  const raw = JSON.stringify(body);
  const res = await handlePlatformApi(p, new Request("https://k.test/platform/connections", { method: "POST", headers: await signedHeaders(SECRET, raw), body: raw }), ["connections"]);
  return { status: res.status, body: (await res.json()) as any };
}
const connect = (p: any) => call(p, { workspace_id: WS, action: "connect", app: "instagram", business: "AyeCircle", back: "https://tca.test/app#c" });

describe("Instagram without a Facebook Page (Unified Login)", () => {
  it("opens the configuration's login, with no scope of its own", async () => {
    const u = new URL((await connect(setup().p)).body.url);
    expect(u.origin + u.pathname).toMatch(/^https:\/\/www\.facebook\.com\/v[\d.]+\/dialog\/oauth$/);
    expect(u.searchParams.get("config_id")).toBe("cfg-1");
    expect(u.searchParams.get("client_id")).toBe("app");
    expect(u.searchParams.has("scope")).toBe(false);
  });

  it("connects the shared Instagram account without looking for a Page, then posts with that token", async () => {
    const { p, calls } = setup();
    const { url } = (await connect(p)).body;
    const html = await (await signInCallback(p, new Request(`https://k.test/oauth/connect/callback?state=${new URL(url).searchParams.get("state")}&code=abc`))).text();
    expect(html).toContain("@ayecircle");
    expect(html).not.toContain("system-user-token");
    expect(calls.some((c) => c.url.includes("me/accounts"))).toBe(false);
    const done = await signInPick(p, new Request("https://k.test/oauth/connect/pick", { method: "POST", body: new URLSearchParams({ key: /name="key" value="([^"]+)"/.exec(html)![1], n: "0" }).toString() }));
    expect([done.status, done.headers.get("Location")]).toEqual([303, "https://tca.test/app#c"]);
    const c = await openConnection(p, "client:instagram", WS);
    expect(c.config).toMatchObject({ ig_id: "17841400000000001", signed_in: "yes" });
    expect(c.secret).toEqual({ access_token: "system-user-token" });
    expect(await publish(p, WS, "instagram", { caption: "Hi", media: ["https://cdn.example.com/a.mp4"] })).toBe("post-1");
    const media = calls.find((x) => x.url.endsWith("/17841400000000001/media"))!;
    expect(media.body).toMatchObject({ media_type: "REELS", video_url: "https://cdn.example.com/a.mp4" });
  });

  it("keeps Facebook Login with a Page when no configuration id is set", async () => {
    const u = new URL((await connect(setup({ META_APP_ID: "app", META_APP_SECRET: "s" }).p)).body.url);
    expect(u.searchParams.has("config_id")).toBe(false);
    expect(u.searchParams.get("scope")).toContain("instagram_content_publish");
  });
});
