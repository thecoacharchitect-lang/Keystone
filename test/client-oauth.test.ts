import { describe, expect, it } from "vitest";
import { handlePlatformApi } from "../src/platform/platform-api";
import { openConnection } from "../src/platform/client-connections";
import { publish } from "../src/platform/publish";
import { linkedInKeyNames, signInCallback, signInPick } from "../src/platform/client-oauth";
import { signedHeaders } from "../src/platform/keystone-link";
import { testPlatform } from "./helpers";

const SECRET = "shared-test-secret";
const WS = "aaaaaaaa-0000-0000-0000-000000000001";
const OTHER = "bbbbbbbb-0000-0000-0000-000000000002";

function setup(env: object = { META_APP_ID: "app", META_APP_SECRET: "app-secret" }) {
  const seen: string[] = [];
  const t = testPlatform({
    env: { KEYSTONE_SHARED_SECRET: SECRET, ...env },
    handlers: [["graph.facebook.com", (c: { url: string }) => {
      seen.push(c.url);
      if (c.url.includes("fb_exchange_token")) return { access_token: "long-user" };
      if (c.url.includes("oauth/access_token")) return { access_token: "short-user" };
      if (c.url.includes("me/accounts")) return { data: [{ id: "111111", name: "Sample <Travel>", access_token: "page-token", instagram_business_account: { id: "222222", username: "sample" } }] };
      if (c.url.includes("/feed")) return { id: "111111_9" };
      return { name: "Sample Travel", username: "sample" };
    }]],
  });
  return { ...t, seen };
}
async function call(p: any, body: object) {
  const raw = JSON.stringify(body);
  const req = new Request("https://k.test/platform/connections", { method: "POST", headers: await signedHeaders(SECRET, raw), body: raw });
  const res = await handlePlatformApi(p, req, ["connections"]);
  return { status: res.status, body: (await res.json()) as any };
}
const connect = (p: any, ws = WS, app = "facebook") => call(p, { workspace_id: ws, action: "connect", app, business: "Sample", back: "https://tca.test/app#c" });
const callback = async (p: any, url: string, extra = "&code=abc") => signInCallback(p, new Request(`https://k.test/oauth/connect/callback?state=${new URL(url).searchParams.get("state")}${extra}`));
const pick = async (p: any, html: string) => signInPick(p, new Request("https://k.test/oauth/connect/pick", { method: "POST", body: new URLSearchParams({ key: /name="key" value="([^"]+)"/.exec(html)![1], n: "0" }).toString() }));

describe("the Connect button", () => {
  it("is offered only when the service's app keys are set", async () => {
    const { p } = setup({ GOOGLE_CLIENT_ID: "" });
    const list = await call(p, { workspace_id: WS, action: "list" });
    expect(list.body.apps.map((a: any) => a.signin)).toEqual([false, false, false, false, false]);
    expect((await connect(p)).status).toBe(400);
  });

  it("signs in, confirms the page, saves the client's own token and posts with it", async () => {
    const { p, seen } = setup();
    const { url } = (await connect(p)).body;
    expect(url).toContain("https://www.facebook.com/");
    expect(new URL(url).searchParams.get("redirect_uri")).toBe("https://k.test/oauth/connect/callback");
    const res = await callback(p, url);
    const html = await res.text();
    expect(html).toContain("Sample &#60;Travel&#62;");
    expect(html).not.toMatch(/page-token|long-user/);
    const done = await pick(p, html);
    expect([done.status, done.headers.get("Location")]).toEqual([303, "https://tca.test/app#c"]);
    expect((await openConnection(p, "client:facebook", WS)).secret).toEqual({ access_token: "page-token" });
    seen.length = 0;
    await publish(p, WS, "facebook", { caption: "Hi", media: [] });
    expect(seen.some((u) => u.includes("fields=access_token"))).toBe(false);
  });

  it("uses each link once and never gives one page to two businesses", async () => {
    const { p } = setup();
    const { url } = (await connect(p)).body;
    const html = await (await callback(p, url)).text();
    expect((await callback(p, url)).status).toBe(400);
    await pick(p, html);
    expect((await pick(p, html)).status).toBe(400);
    const second = await (await callback(p, (await connect(p, OTHER)).body.url)).text();
    expect(await (await pick(p, second)).text()).toMatch(/another business/);
  });

  it("says so when access is refused", async () => {
    const { p } = setup();
    const res = await callback(p, (await connect(p)).body.url, "&error=access_denied");
    expect(await res.text()).toMatch(/Access was not given/);
  });

  it("uses each client's own LinkedIn app, and never lends it to another", async () => {
    const [idA, secretA] = linkedInKeyNames(WS), [idB, secretB] = linkedInKeyNames(OTHER);
    const button = async (x: any, ws: string) => (await call(x, { workspace_id: ws, action: "list" })).body.apps.find((a: any) => a.app === "linkedin").signin;
    const one = setup({ [idA]: "app-a", [secretA]: "secret-a" }).p;
    expect([await button(one, WS), await button(one, OTHER)]).toEqual([true, false]);
    expect((await connect(one, OTHER, "linkedin")).status).toBe(400);
    const two = setup({ [idA]: "app-a", [secretA]: "secret-a", [idB]: "app-b", [secretB]: "secret-b" }).p;
    const used = async (ws: string) => new URL((await connect(two, ws, "linkedin")).body.url).searchParams.get("client_id");
    expect([await used(WS), await used(OTHER)]).toEqual(["app-a", "app-b"]);
  });
});
