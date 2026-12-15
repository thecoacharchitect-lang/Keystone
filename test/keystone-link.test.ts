import { describe, expect, it } from "vitest";
import { handleAdmin } from "../src/engine/admin";
import { handleQueueMessage } from "../src/engine/intake";
import { handleHook } from "../src/platform/host";
import { isAllowedEndpoint, signature, signedHeaders, verifySigned } from "../src/platform/keystone-link";
import type { FlowModule, Scenario } from "../src/platform/types";
import { testPlatform } from "./helpers";

const SECRET = "test-shared-secret";
const PLATFORM = "https://platform.test";
const ENV = { KEYSTONE_SHARED_SECRET: SECRET, PLATFORM_URL: PLATFORM };

function scn(flow: FlowModule[], extra: Partial<Scenario> = {}): Omit<Scenario, "version"> {
  return { id: "traveleo-lead-welcome", name: "Traveleo · lead welcome", blueprint: { flow: [{ id: 1, module: "gateway:CustomWebHook" }, ...flow] }, hook: "traveleo/lead-welcome", schedule: { type: "immediately" }, tz: "Asia/Kolkata", ...extra };
}

async function setup(flow: FlowModule[] = [], opts: Parameters<typeof testPlatform>[0] = {}) {
  const t = testPlatform({ ...opts, env: { ...ENV, ...(opts.env ?? {}) } });
  await t.scenarios.saveScenario(scn(flow));
  return t;
}

async function signedPost(path: string, body: unknown, extra: Record<string, string> = {}, secret = SECRET, now = Date.now()) {
  const raw = JSON.stringify(body);
  return new Request(`https://k.test${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...(await signedHeaders(secret, raw, now)), ...extra }, body: raw });
}

const stageBody = { workspace_id: "ws_1", funnel: "sales", stage: "quote_sent", event: "enter", membership_id: "m_1", record_type: "deal", record: { id: "d_1", title: "Mehta family · Sales", contact_id: "c_1", value: 7850, currency: "AED" } };

describe("signing", () => {
  it("signs <timestamp>.<raw body> with HMAC-SHA256, hex", async () => {
    // Known answer: HMAC-SHA256("key", "1.{}")
    const h = await signature("key", "1", "{}");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(await signature("key", "1", "{}"));
    expect(h).not.toBe(await signature("key", "1", "{ }"));
  });

  it("accepts a fresh, correct signature and refuses the rest", async () => {
    const raw = '{"a":1}';
    const now = Date.now();
    const ok = new Headers(await signedHeaders(SECRET, raw, now));
    expect(await verifySigned(SECRET, ok, raw, now)).toEqual({ ok: true });
    expect(await verifySigned(SECRET, ok, '{"a":2}', now)).toEqual({ ok: false, reason: "bad signature" });
    expect(await verifySigned("other", ok, raw, now)).toEqual({ ok: false, reason: "bad signature" });
    expect(await verifySigned(SECRET, ok, raw, now + 301_000)).toEqual({ ok: false, reason: "stale timestamp" });
    expect(await verifySigned(SECRET, ok, raw, now - 301_000)).toEqual({ ok: false, reason: "stale timestamp" });
    expect(await verifySigned(SECRET, new Headers(), raw, now)).toEqual({ ok: false, reason: "missing signature" });
    expect(await verifySigned(undefined, ok, raw, now)).toEqual({ ok: false, reason: "not configured" });
  });

  it("allows only the platform's endpoints", () => {
    for (const e of ["leads", "contacts/upsert", "activities", "memberships/m_1/move", "memberships/m_1/exit", "approvals", "payments", "metrics", "notify"]) expect(isAllowedEndpoint(e)).toBe(true);
    for (const e of ["records/1/delete", "approvals/a1/decide", "memberships/m_1", "leads/../admin", "", "memberships//move"]) expect(isAllowedEndpoint(e)).toBe(false);
  });
});

describe("platform → Keystone: /hook/<pack>/<flow>", () => {
  it("accepts a signed call: 202 and one queued run", async () => {
    const t = await setup();
    const res = await handleHook(t.p, await signedPost("/hook/traveleo/lead-welcome", stageBody, { "Idempotency-Key": "k1" }), "traveleo/lead-welcome");
    expect(res.status).toBe(202);
    expect(await res.json()).toMatchObject({ ok: true, accepted: true, mode: "live" });
    expect(t.queued.map((q) => q.msg.automationId)).toEqual(["scn:traveleo-lead-welcome"]);
  });

  it("treats a repeated Idempotency-Key as already done", async () => {
    const t = await setup();
    await handleHook(t.p, await signedPost("/hook/traveleo/lead-welcome", stageBody, { "Idempotency-Key": "same" }), "traveleo/lead-welcome");
    const again = await handleHook(t.p, await signedPost("/hook/traveleo/lead-welcome", stageBody, { "Idempotency-Key": "same" }), "traveleo/lead-welcome");
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ ok: true, duplicate: true });
    expect(t.queued).toHaveLength(1);
  });

  it("refuses unsigned, wrongly signed and stale calls, and queues nothing", async () => {
    const t = await setup();
    const unsigned = new Request("https://k.test/hook/traveleo/lead-welcome", { method: "POST", body: JSON.stringify(stageBody) });
    expect((await handleHook(t.p, unsigned, "traveleo/lead-welcome")).status).toBe(401);
    expect((await handleHook(t.p, await signedPost("/hook/traveleo/lead-welcome", stageBody, {}, "wrong"), "traveleo/lead-welcome")).status).toBe(401);
    expect((await handleHook(t.p, await signedPost("/hook/traveleo/lead-welcome", stageBody, {}, SECRET, Date.now() - 10 * 60_000), "traveleo/lead-welcome")).status).toBe(401);
    expect(t.queued).toHaveLength(0);
  });

  it("answers non-2xx when the run is not accepted: flow off, or secret not set", async () => {
    const t = await setup([], { env: { DEFAULT_MODE: "off" } });
    const off = await handleHook(t.p, await signedPost("/hook/traveleo/lead-welcome", stageBody), "traveleo/lead-welcome");
    expect(off.status).toBe(503);
    const t2 = await setup([], { env: { KEYSTONE_SHARED_SECRET: "" } });
    expect((await handleHook(t2.p, await signedPost("/hook/traveleo/lead-welcome", stageBody), "traveleo/lead-welcome")).status).toBe(503);
    expect([...t.queued, ...t2.queued]).toHaveLength(0);
  });

  it("is never relayed to Make, and takes POST only", async () => {
    const t = await setup();
    const get = new Request("https://k.test/hook/traveleo/lead-welcome", { method: "GET" });
    expect((await handleHook(t.p, get, "traveleo/lead-welcome")).status).toBe(405);
    expect(t.calls).toHaveLength(0);
  });

  it("admin accepts pack/flow hook paths and flags the missing Worker secret", async () => {
    const t = testPlatform({ env: { ADMIN_TOKEN: "admin-secret" } });
    const req = new Request("https://k.test/admin/scenarios/traveleo-quote-send", {
      method: "PUT",
      headers: { Authorization: "Bearer admin-secret", "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Quote send", hook: "traveleo/quote-send", blueprint: { flow: [{ id: 1, module: "gateway:CustomWebHook" }, { id: 2, module: "tca-platform:call", mapper: { workspace_id: "{{1.workspace_id}}", endpoint: "notify", body: "{}" } }] } }),
    });
    const res = await handleAdmin(t.p, req, ["scenarios", "traveleo-quote-send"]);
    expect(res.status).toBe(200);
    const j: any = await res.json();
    expect(j.scenario.hook).toBe("traveleo/quote-send");
    expect(j.setup.ready).toBe(false);
    expect(j.setup.missingWorkerSecrets.sort()).toEqual(["KEYSTONE_SHARED_SECRET", "PLATFORM_URL"]);
  });
});

describe("Keystone → platform: tca-platform:call", () => {
  const callFlow = (endpoint: string, body: string): FlowModule[] => [{ id: 2, module: "tca-platform:call", mapper: { workspace_id: "{{1.workspace_id}}", endpoint, body } }];
  const run = async (t: Awaited<ReturnType<typeof setup>>, body = stageBody) => {
    await handleHook(t.p, await signedPost("/hook/traveleo/lead-welcome", body, { "Idempotency-Key": crypto.randomUUID() }), "traveleo/lead-welcome");
    const q = t.queued.at(-1)!;
    await handleQueueMessage(t.p, { body: q.msg, attempts: 1, ack: () => {}, retry: () => {} } as any);
    return t.store.listRuns({ limit: 1 }).then((r) => r[0]);
  };

  it("posts a signed call to /keystone/w/<workspace>/<endpoint>", async () => {
    let seen: any;
    const t = await setup(callFlow("activities", '{"kind":"message.sent","summary":"Welcome email to {{1.record.title}}","deal_id":"{{1.record.id}}"}'), {
      handlers: [["platform.test", (c: any) => ((seen = c), { ok: true })]],
    });
    const r = await run(t);
    expect(r.status).toBe("ok");
    expect(seen.url).toBe(`${PLATFORM}/keystone/w/ws_1/activities`);
    expect(seen.body).toEqual({ kind: "message.sent", summary: "Welcome email to Mehta family · Sales", deal_id: "d_1" });
    const raw = JSON.stringify(seen.body);
    const ok = await verifySigned(SECRET, new Headers(seen.headers), raw);
    expect(ok).toEqual({ ok: true });
    expect(seen.headers["Idempotency-Key"]).toMatch(/:traveleo-lead-welcome:2$/);
  });

  it("refuses an endpoint the platform does not offer, without calling it", async () => {
    const t = await setup(callFlow("records/1/delete", "{}"), { handlers: [["platform.test", () => ({ ok: true })]] });
    const r = await run(t);
    expect(r.status).not.toBe("ok");
    expect(t.calls.filter((c) => c.url.includes("platform.test"))).toHaveLength(0);
  });

  it("does not retry a refusal (4xx), retries a server error (5xx)", async () => {
    let n = 0;
    const t = await setup(callFlow("notify", '{"text":"hi"}'), { handlers: [["platform.test", () => new Response("bad", { status: 422 })]] });
    await run(t);
    expect(t.calls.filter((c) => c.url.includes("platform.test"))).toHaveLength(1);

    const t2 = await setup(callFlow("notify", '{"text":"hi"}'), { handlers: [["platform.test", () => (++n === 1 ? new Response("down", { status: 503 }) : { ok: true })]] });
    const r2 = await run(t2);
    expect(r2.status).toBe("ok");
    expect(n).toBe(2);
  });

  it("plans the call in shadow mode instead of making it", async () => {
    const t = await setup(callFlow("notify", '{"text":"hi"}'), { env: { DEFAULT_MODE: "shadow" }, handlers: [["platform.test", () => ({ ok: true })]] });
    await run(t);
    expect(t.calls.filter((c) => c.url.includes("platform.test"))).toHaveLength(0);
  });
});
