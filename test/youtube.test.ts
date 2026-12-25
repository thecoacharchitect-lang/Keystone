import { describe, expect, it } from "vitest";
import { handlePlatformApi } from "../src/platform/platform-api";
import { openConnection } from "../src/platform/client-connections";
import { publish, PublishError } from "../src/platform/publish";
import { signInCallback, signInPick } from "../src/platform/client-oauth";
import { signedHeaders } from "../src/platform/keystone-link";
import { testPlatform } from "./helpers";

const SECRET = "shared-test-secret";
const WS = "aaaaaaaa-0000-0000-0000-000000000001";
const CHANNEL = "UCabcdefghijklmnopqrstuv";
const json = (b: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json", ...h } });

function setup(opts: { video?: Response; refresh?: boolean; channels?: unknown[] } = {}) {
  const t = testPlatform({ env: { KEYSTONE_SHARED_SECRET: SECRET, GOOGLE_CLIENT_ID: "gid", GOOGLE_CLIENT_SECRET: "gsecret" } });
  const sent: { method: string; url: string; headers: any; body: any }[] = [];
  t.p.fetch = (async (url: any, init: any = {}) => {
    const u = String(url);
    sent.push({ method: init.method ?? "GET", url: u, headers: init.headers ?? {}, body: init.body });
    if (u.includes("oauth2.googleapis.com/token")) {
      const form = Object.fromEntries(new URLSearchParams(String(init.body)));
      return json(form.grant_type === "refresh_token" ? { access_token: "yt-access" } : { access_token: "yt-access", ...(opts.refresh === false ? {} : { refresh_token: "1//rt" }) });
    }
    if (u.includes("youtube/v3/channels")) return json({ items: opts.channels ?? [{ id: CHANNEL, snippet: { title: "AyeCircle" } }] });
    if (u.includes("upload/youtube/v3/videos")) return init.method === "PUT" ? json({ id: "vid123" }) : json({}, 200, { location: "https://upload.example/session1" });
    if (u.startsWith("https://upload.example/")) return json({ id: "vid123" });
    if (u.startsWith("https://cdn.example.com/")) return opts.video ?? new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "video/mp4" } });
    throw new Error(`Unexpected fetch ${u}`);
  }) as typeof fetch;
  return { ...t, sent };
}
async function call(p: any, body: object) {
  const raw = JSON.stringify(body);
  const res = await handlePlatformApi(p, new Request("https://k.test/platform/connections", { method: "POST", headers: await signedHeaders(SECRET, raw), body: raw }), ["connections"]);
  return { status: res.status, body: (await res.json()) as any };
}
async function connected(t: ReturnType<typeof setup>) {
  const { url } = (await call(t.p, { workspace_id: WS, action: "connect", app: "youtube", business: "AyeCircle", back: "https://tca.test/app#c" })).body;
  const html = await (await signInCallback(t.p, new Request(`https://k.test/oauth/connect/callback?state=${new URL(url).searchParams.get("state")}&code=abc`))).text();
  const done = await signInPick(t.p, new Request("https://k.test/oauth/connect/pick", { method: "POST", body: new URLSearchParams({ key: /name="key" value="([^"]+)"/.exec(html)![1], n: "0" }).toString() }));
  return { url, html, done };
}

describe("YouTube connection", () => {
  it("opens Google's consent for uploading, asking for lasting access", async () => {
    const t = setup();
    const { url } = (await call(t.p, { workspace_id: WS, action: "connect", app: "youtube", business: "AyeCircle", back: "https://tca.test/app#c" })).body;
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(u.searchParams.get("scope")).toContain("youtube.upload");
    expect(u.searchParams.get("access_type")).toBe("offline");
  });

  it("lists the channel, saves only the refresh token, never shows it, and checks OK", async () => {
    const t = setup();
    const { html, done } = await connected(t);
    expect(html).toContain("AyeCircle");
    expect(html).not.toContain("1//rt");
    expect([done.status, done.headers.get("Location")]).toEqual([303, "https://tca.test/app#c"]);
    const c = await openConnection(t.p, "client:youtube", WS);
    expect(c.config).toMatchObject({ channel_id: CHANNEL });
    expect(c.secret).toEqual({ refresh_token: "1//rt" });
    const r = await call(t.p, { workspace_id: WS, action: "check", app: "youtube" });
    expect(r.body.apps.find((a: any) => a.app === "youtube").connection).toMatchObject({ asset: CHANNEL, status: "ok" });
  });

  it("is not saved by hand: it connects only with sign-in", async () => {
    const r = await call(setup().p, { workspace_id: WS, action: "save", app: "youtube", asset: CHANNEL });
    expect(r.status).toBe(400);
  });

  it("marks the connection broken when the login no longer manages the channel", async () => {
    const t = setup();
    await connected(t);
    t.p.fetch = (async (u: any) => (String(u).includes("oauth2") ? json({ access_token: "x" }) : json({ items: [] }))) as typeof fetch;
    const r = await call(t.p, { workspace_id: WS, action: "check", app: "youtube" });
    expect(r.body.apps.find((a: any) => a.app === "youtube").connection.status).toBe("broken");
  });

  it("asks for a channel when the Google login has none", async () => {
    const t = setup({ channels: [] });
    const { url } = (await call(t.p, { workspace_id: WS, action: "connect", app: "youtube", business: "x", back: "https://tca.test/app#c" })).body;
    const html = await (await signInCallback(t.p, new Request(`https://k.test/oauth/connect/callback?state=${new URL(url).searchParams.get("state")}&code=abc`))).text();
    expect(html).toContain("No YouTube channel");
  });
});

describe("YouTube Short", () => {
  it("uploads the video in one resumable request, public, titled from the caption, tagged #Shorts", async () => {
    const t = setup();
    await connected(t);
    const id = await publish(t.p, WS, "youtube", { caption: "Poll your room live\nBuilt for coaches", media: ["https://cdn.example.com/a.mp4"] });
    expect(id).toBe("vid123");
    const start = t.sent.find((s) => s.url.includes("uploadType=resumable"))!;
    const meta = JSON.parse(start.body);
    expect(meta.snippet.title).toBe("Poll your room live");
    expect(meta.snippet.description).toContain("#Shorts");
    expect(meta.status).toMatchObject({ privacyStatus: "public", selfDeclaredMadeForKids: false });
    expect(start.headers.Authorization).toBe("Bearer yt-access");
    expect(t.sent.some((s) => s.method === "PUT" && s.url === "https://upload.example/session1")).toBe(true);
  });

  it("needs exactly one video link, and refuses a link that is not a video", async () => {
    const t = setup({ video: new Response("<html>", { headers: { "Content-Type": "text/html" } }) });
    await connected(t);
    await expect(publish(t.p, WS, "youtube", { caption: "x", media: [] })).rejects.toThrow(PublishError);
    await expect(publish(t.p, WS, "youtube", { caption: "x", media: ["https://cdn.example.com/a.png"] })).rejects.toThrow(/video/);
    await expect(publish(t.p, WS, "youtube", { caption: "x", media: ["https://cdn.example.com/a.mp4"] })).rejects.toThrow(/direct link/);
    expect(t.sent.some((s) => s.url.includes("upload/youtube"))).toBe(false);
  });

  it("is available through the platform publish action", async () => {
    const t = setup();
    await connected(t);
    const r = await call(t.p, { workspace_id: WS, action: "publish", app: "youtube", caption: "Hi", media: ["https://cdn.example.com/a.mp4"] });
    expect(r.body).toEqual({ id: "vid123" });
    expect((await call(t.p, { workspace_id: WS, action: "comments", app: "youtube", ids: ["12345"] })).status).toBe(400);
  });
});
