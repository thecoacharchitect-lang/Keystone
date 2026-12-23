import { describe, expect, it } from "vitest";
import { encrypt } from "../src/platform/crypto";
import { handlePlatformApi } from "../src/platform/platform-api";
import { signedHeaders } from "../src/platform/keystone-link";
import { testPlatform } from "./helpers";

const SECRET = "shared-test-secret";
const WS = "aaaaaaaa-0000-0000-0000-000000000001";
const OTHER = "bbbbbbbb-0000-0000-0000-000000000002";

async function setup(graph: (url: string) => unknown) {
  const seen: string[] = [];
  const t = testPlatform({ env: { KEYSTONE_SHARED_SECRET: SECRET }, handlers: [["graph.facebook.com", (c: { url: string }) => (seen.push(c.url.replace(/^https:\/\/graph\.facebook\.com\/v[\d.]+\//, "")), graph(c.url))]] });
  await t.scenarios.putConnection({ id: "house-meta", app: "house", label: "meta", config: { partner: "1" }, secret: await encrypt(t.p.env.CONNECTIONS_KEY, JSON.stringify({ access_token: "agency-token" })) });
  const call = async (body: object) => {
    const raw = JSON.stringify(body);
    const res = await handlePlatformApi(t.p, new Request("https://k.test/platform/connections", { method: "POST", headers: await signedHeaders(SECRET, raw), body: raw }), ["connections"]);
    return { status: res.status, body: (await res.json()) as any };
  };
  await call({ workspace_id: WS, action: "save", app: "facebook", asset: "111111" });
  await call({ workspace_id: WS, action: "save", app: "instagram", asset: "222222" });
  seen.length = 0;
  return { call, seen };
}

const graph = (url: string) =>
  url.includes("fields=name") || url.includes("fields=username") ? { name: "Page", username: "page", access_token: "page-token" }
  : url.includes("fields=access_token") ? { access_token: "page-token" }
  : url.includes("fields=status_code") ? { status_code: "FINISHED" }
  : url.includes("fields=owner") ? { owner: { id: url.includes("999999") ? "333333" : "222222" } }
  : url.includes("/comments?") ? { data: [{ id: "c1", text: "ARMENIA", username: "agent" }] }
  : { id: "555555", post_id: "111111_555555" };

describe("publishing for a client", () => {
  const publish = (app: string, media: string[], workspace_id = WS) => ({ workspace_id, action: "publish", app, caption: "Hello", media });

  it("posts a photo to the client's own Page", async () => {
    const { call, seen } = await setup(graph);
    const r = await call(publish("facebook", ["https://cdn.example.com/a.jpg"]));
    expect(r).toEqual({ status: 200, body: { id: "111111_555555" } });
    expect(seen).toEqual(["111111?fields=access_token", "111111/photos"]);
  });

  it("builds an Instagram carousel then publishes it", async () => {
    const { call, seen } = await setup(graph);
    const r = await call(publish("instagram", ["https://cdn.example.com/a.jpg", "https://cdn.example.com/b.jpg"]));
    expect(r.status).toBe(200);
    expect(seen.filter((u) => u === "222222/media")).toHaveLength(3);
    expect(seen.at(-1)).toBe("222222/media_publish");
  });

  it("refuses a client who has not connected, and non-https media", async () => {
    const { call, seen } = await setup(graph);
    expect((await call(publish("facebook", [], OTHER))).status).toBe(400);
    expect((await call(publish("facebook", ["http://x.test/a.jpg"]))).status).toBe(400);
    expect(seen).toEqual([]);
  });

  it("shows the service's reason without any token", async () => {
    const { call } = await setup((u) => (u.includes("/photos") ? { error: { message: "Image too small" } } : graph(u)));
    const r = await call(publish("facebook", ["https://cdn.example.com/a.jpg"]));
    expect(r).toEqual({ status: 400, body: { error: "Image too small" } });
  });

  it("reads comments only from the client's own posts", async () => {
    const { call, seen } = await setup(graph);
    const r = await call({ workspace_id: WS, action: "comments", app: "instagram", ids: ["888888", "999999"] });
    expect(r.body.comments).toEqual([{ id: "c1", post_id: "888888", name: "agent", message: "ARMENIA" }]);
    expect(seen.filter((u) => u.startsWith("999999/comments"))).toEqual([]);
  });
});
