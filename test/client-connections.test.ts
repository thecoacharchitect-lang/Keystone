import { describe, expect, it } from "vitest";
import { encrypt } from "../src/platform/crypto";
import { checkClientConnections, openConnection } from "../src/platform/client-connections";
import { handleHook, resolveAutomation, services } from "../src/platform/host";
import { handlePlatformApi } from "../src/platform/platform-api";
import { handlePlatformAdmin } from "../src/platform/admin";
import { signedHeaders } from "../src/platform/keystone-link";
import { runAutomation } from "../src/engine/runner";
import { testPlatform } from "./helpers";

const SECRET = "shared-test-secret";
const WS_A = "aaaaaaaa-0000-0000-0000-000000000001";
const WS_B = "bbbbbbbb-0000-0000-0000-000000000002";

async function setup(graph: (url: string) => unknown = () => ({ name: "Sample Travel", access_token: "page-token" })) {
  const t = testPlatform({ env: { KEYSTONE_SHARED_SECRET: SECRET, PLATFORM_URL: "https://tca.test" }, handlers: [["graph.facebook.com", (c: { url: string }) => graph(c.url)]] });
  const house = async (id: string, secret: object, config?: Record<string, string>) =>
    t.scenarios.putConnection({ id, app: "house", label: id, config, secret: await encrypt(t.p.env.CONNECTIONS_KEY, JSON.stringify(secret)) });
  await house("house-meta", { access_token: "agency-token", page_access_token: "one-page-only" }, { partner: "123456" });
  return { ...t, house };
}

async function call(p: any, body: object, secret = SECRET) {
  const raw = JSON.stringify(body);
  const req = new Request("https://k.test/platform/connections", { method: "POST", headers: await signedHeaders(secret, raw), body: raw });
  const res = await handlePlatformApi(p, req, ["connections"]);
  return { status: res.status, body: (await res.json()) as any };
}
const save = (p: any, ws: string, asset = "111111", app = "facebook") => call(p, { workspace_id: ws, action: "save", app, asset });

describe("platform API for client connections", () => {
  it("refuses an unsigned or wrongly signed call", async () => {
    const { p } = await setup();
    expect((await call(p, { workspace_id: WS_A, action: "list" }, "wrong")).status).toBe(401);
  });

  it("connects a page, checks it and never returns a token", async () => {
    const { p } = await setup();
    const r = await save(p, WS_A);
    expect(r.status).toBe(200);
    const fb = r.body.apps.find((a: any) => a.app === "facebook");
    expect(fb).toMatchObject({ ready: true, partner: "123456", connection: { asset: "111111", status: "ok", label: "Facebook Page: Sample Travel" } });
    expect(JSON.stringify(r.body)).not.toMatch(/agency-token|page-token|one-page-only/);
    expect(r.body.apps.find((a: any) => a.app === "linkedin")).toMatchObject({ ready: false, connection: null });
  });

  it("does not give one page to two clients", async () => {
    const { p } = await setup();
    await save(p, WS_A);
    const r = await save(p, WS_B);
    expect(r).toMatchObject({ status: 400, body: { error: expect.stringMatching(/another client/) } });
  });

  it("rejects a bad ID and lets a client's connection be removed", async () => {
    const { p, scenarios } = await setup();
    expect((await save(p, WS_A, "not-a-number")).status).toBe(400);
    await save(p, WS_A);
    expect((await call(p, { workspace_id: WS_B, action: "remove", app: "facebook" })).status).toBe(404);
    expect((await call(p, { workspace_id: WS_A, action: "remove", app: "facebook" })).status).toBe(200);
    expect(await scenarios.getConnection(`w-${WS_A}-facebook`)).toBeNull();
  });

  it("the admin API cannot overwrite a client's connection", async () => {
    const { p } = await setup();
    await save(p, WS_A);
    const req = new Request("https://k.test/admin/connections/x", { method: "PUT", body: JSON.stringify({ app: "a", label: "b", secret: {} }) });
    expect((await handlePlatformAdmin(p, req, ["connections", `w-${WS_A}-facebook`]))!.status).toBe(409);
  });
});

describe("using a client connection", () => {
  it("only the client's own run may open it, without the house page token", async () => {
    const { p } = await setup();
    await save(p, WS_A);
    const c = await openConnection(p, "client:facebook", WS_A);
    expect(c.secret).toEqual({ access_token: "agency-token" });
    await expect(openConnection(p, `w-${WS_A}-facebook`, WS_B)).rejects.toThrow(/another client/);
    await expect(openConnection(p, `w-${WS_A}-facebook`)).rejects.toThrow(/another client/);
    await expect(openConnection(p, "client:facebook")).rejects.toThrow(/only in a run/);
    await expect(openConnection(p, "client:facebook", WS_B)).rejects.toThrow(/not connected/);
  });

  async function scenario(t: Awaited<ReturnType<typeof setup>>, module: string, mapper: object, hook = "marketing/post") {
    await t.scenarios.saveScenario({
      id: "post",
      name: "Post",
      hook,
      schedule: { type: "immediately" },
      tz: "Asia/Kolkata",
      blueprint: { flow: [{ id: 1, module: "gateway:CustomWebHook" }, { id: 2, module, parameters: { __IMTCONN__: "client:facebook" }, mapper }] },
    } as any);
    await t.store.setMode("scn:post", "live");
  }

  async function run(t: Awaited<ReturnType<typeof setup>>, body: object) {
    const raw = JSON.stringify(body);
    const req = new Request("https://k.test/hook/marketing/post", { method: "POST", headers: await signedHeaders(SECRET, raw), body: raw });
    expect((await handleHook(t.p, req, "marketing/post")).status).toBe(202);
    const msg = t.queued.shift()!.msg;
    const a = (await resolveAutomation(t.p, msg.automationId))!;
    return runAutomation(a, (await t.store.getEvent(msg.eventId))!, t.p.deps);
  }

  const post = { message: "hi", photos: [{ url: "https://img.test/a.jpg" }] };

  it("a signed platform run posts to that client's page", async () => {
    const t = await setup((url) => (url.includes("/photos") ? { id: "9", post_id: "111111_9" } : { name: "Sample Travel", access_token: "page-token" }));
    await save(t.p, WS_A);
    await scenario(t, "facebook-pages:CreatePostWithPhotos", post);
    const res = await run(t, { workspace_id: WS_A });
    expect(res.status).not.toBe("error");
    expect(t.calls.some((c) => c.url.includes("/111111/photos"))).toBe(true);
  });

  it("refuses a different page and a step that is not for posting", async () => {
    const t = await setup();
    await save(t.p, WS_A);
    await scenario(t, "facebook-pages:CreatePostWithPhotos", { ...post, page_id: "222222" });
    expect((await run(t, { workspace_id: WS_A })).error?.message).toMatch(/not this client's/);
    await scenario(t, "facebook-pages:GetPost", { id: "222222_1" });
    expect((await run(t, { workspace_id: WS_A, n: 2 })).error?.message).toMatch(/may not use a client's connection/);
    expect(t.calls.some((c) => c.url.includes("222222"))).toBe(false);
  });

  it("a run with no client cannot reach a client connection even if it names a workspace", async () => {
    const t = await setup();
    await save(t.p, WS_A);
    await expect(services(t.p).connection(`w-${WS_A}-facebook`)).rejects.toThrow(/another client/);
  });
});

describe("daily check", () => {
  it("alerts once when access is removed, pauses use, and recovers", async () => {
    let answer: () => unknown = () => ({ name: "Sample Travel", access_token: "page-token" });
    const t = await setup(() => answer());
    await save(t.p, WS_A);
    const alerts = () => t.calls.filter((c) => c.url.includes("telegram")).length;

    answer = () => new Response(JSON.stringify({ error: { message: "temporary", code: 2 } }), { status: 500 });
    await checkClientConnections(t.p);
    expect((await t.scenarios.getConnection(`w-${WS_A}-facebook`))!.status).toBe("ok");

    answer = () => new Response(JSON.stringify({ error: { message: "no permission", code: 200 } }), { status: 403 });
    await checkClientConnections(t.p);
    await checkClientConnections(t.p);
    expect(alerts()).toBe(1);
    await expect(openConnection(t.p, "client:facebook", WS_A)).rejects.toThrow(/reconnect/);

    answer = () => ({ name: "Sample Travel", access_token: "page-token" });
    await checkClientConnections(t.p);
    await expect(openConnection(t.p, "client:facebook", WS_A)).resolves.toBeTruthy();
  });

  it("reads a shared Drive folder with the agency service account", async () => {
    const pair = (await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
    const der = new Uint8Array((await crypto.subtle.exportKey("pkcs8", pair.privateKey)) as ArrayBuffer);
    const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der))}\n-----END PRIVATE KEY-----\n`;
    const t = testPlatform({ env: { KEYSTONE_SHARED_SECRET: SECRET }, handlers: [["www.googleapis.com/drive", () => ({ name: "Sample folder", mimeType: "application/vnd.google-apps.folder" })]] });
    await t.scenarios.putConnection({ id: "house-google-drive", app: "google-service", label: "d", config: { partner: "files@sample.test" }, secret: await encrypt(t.p.env.CONNECTIONS_KEY, JSON.stringify({ client_email: "files@sample.test", private_key: pem })) });
    const r = await save(t.p, WS_A, "https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp?usp=sharing", "drive");
    expect(r.body.apps.find((a: any) => a.app === "drive").connection).toMatchObject({ asset: "1AbCdEfGhIjKlMnOp", status: "ok", label: "Google Drive folder: Sample folder" });

    const jwt = String((t.calls.find((c) => c.url.includes("oauth2"))!.body as any).assertion);
    const [h, c, s] = jwt.split(".");
    const bytes = (x: string) => Uint8Array.from(atob(x.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
    expect(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", pair.publicKey, bytes(s), new TextEncoder().encode(`${h}.${c}`))).toBe(true);
  });
});
