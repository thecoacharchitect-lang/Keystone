import { describe, expect, it } from "vitest";
import { handleAdmin } from "../src/engine/admin";
import { handleQueueMessage } from "../src/engine/intake";
import { decrypt, encrypt } from "../src/platform/crypto";
import { handleHook, handleSchedule } from "../src/platform/host";
import { _clearTokens } from "../src/platform/modules/google";
import type { FlowModule, Scenario } from "../src/platform/types";
import { testPlatform, tgTexts } from "./helpers";

const KEY = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";
const tg = (id: number, text: string): FlowModule => ({ id, module: "telegram:SendReplyMessage", parameters: { __IMTCONN__: 77 }, mapper: { chatId: "42", text } });

function scn(flow: FlowModule[], extra: Partial<Scenario> = {}): Omit<Scenario, "version"> {
  return { id: "demo", name: "Demo", blueprint: { flow: [{ id: 1, module: "gateway:CustomWebHook" }, ...flow] }, hook: "demo", schedule: { type: "immediately" }, tz: "Asia/Kolkata", ...extra };
}

async function setup(flow: FlowModule[], extra: Partial<Scenario> = {}, opts: Parameters<typeof testPlatform>[0] = {}) {
  _clearTokens();
  const t = testPlatform(opts);
  await t.scenarios.saveScenario(scn(flow, extra));
  await t.scenarios.putConnection({ id: "77", app: "telegram", label: "TCA bot", secret: await encrypt(KEY, JSON.stringify({ token: "BOT77" })) });
  return t;
}

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`https://w.test${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const admin = (method: string, path: string, body?: unknown) =>
  new Request(`https://w.test/admin/${path}`, { method, headers: { Authorization: "Bearer admin-secret", "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });

const queueMsg = (body: any) => {
  const out = { acked: false, retried: false };
  return { out, msg: { body, attempts: 1, ack: () => void (out.acked = true), retry: () => void (out.retried = true) } };
};

describe("/hook/<path>", () => {
  it("while in shadow with a Make hook: relays to Make and queues a shadow run", async () => {
    const t = await setup([tg(2, "hi")], { relaySecret: "relay_demo" }, { env: { DEFAULT_MODE: "shadow" }, handlers: [["hook.make.test/abc", () => new Response("Make says hi", { status: 200 })]] });
    await t.scenarios.putSecret("relay_demo", await encrypt(KEY, "https://hook.make.test/abc"));
    const res = await handleHook(t.p, post("/hook/demo?x=1", { a: 1 }), "demo");
    await t.settle();
    expect(await res.text()).toBe("Make says hi");
    expect(t.calls[0].url).toBe("https://hook.make.test/abc?x=1");
    expect(t.queued.map((q) => q.msg.automationId)).toEqual(["scn:demo"]);
  });

  it("live and replying: runs while the caller waits", async () => {
    const t = await setup([{ id: 2, module: "gateway:WebhookRespond", mapper: { status: 200, body: '{"echo":"{{1.a}}"}', headers: [{ key: "Content-Type", value: "application/json" }] } }]);
    const res = await handleHook(t.p, post("/hook/demo", { a: "yo" }), "demo");
    expect(await res.json()).toEqual({ echo: "yo" });
  });

  it("live and not replying: queues and answers Accepted; the queued run uses the stored connection", async () => {
    const t = await setup([tg(2, "got {{1.a}}")]);
    const res = await handleHook(t.p, post("/hook/demo", { a: "x" }), "demo");
    expect(await res.text()).toBe("Accepted");
    const { msg, out } = queueMsg(t.queued[0].msg);
    await handleQueueMessage(t.p, msg);
    expect(out.acked).toBe(true);
    expect(tgTexts(t.calls)).toEqual([{ chat: "42", text: "got x", kb: undefined }]);
    expect(t.calls[0].url).toContain("/botBOT77/");
  });

  it("Telegram-triggered scenarios check the secret header and skip repeated updates", async () => {
    const t = await setup([tg(2, "x")], { blueprint: { flow: [{ id: 1, module: "telegram:WatchUpdates" }, tg(2, "{{1.message.text}}")] } });
    expect((await handleHook(t.p, post("/hook/demo", { update_id: 5 }), "demo")).status).toBe(403);
    const h = { "X-Telegram-Bot-Api-Secret-Token": "tg-secret" };
    await handleHook(t.p, post("/hook/demo", { update_id: 5, message: { text: "a" } }, h), "demo");
    await handleHook(t.p, post("/hook/demo", { update_id: 5, message: { text: "a" } }, h), "demo");
    expect(t.queued).toHaveLength(1);
  });

  it("unknown hooks are 404", async () => {
    const t = await setup([]);
    expect((await handleHook(t.p, post("/hook/nope", {}), "nope")).status).toBe(404);
  });
});

describe("scheduled scenarios", () => {
  it("queues due scenarios once and sets the next run", async () => {
    const t = await setup([tg(2, "daily")], { id: "daily", hook: null, schedule: { type: "daily", time: "10:00" }, nextRunAt: "2026-12-14T04:30:00.000Z", blueprint: { flow: [tg(1, "daily")] } });
    expect(await handleSchedule(t.p, new Date("2026-12-14T04:29:00Z"))).toBe(0);
    expect(await handleSchedule(t.p, new Date("2026-12-14T04:30:10Z"))).toBe(1);
    expect((await t.scenarios.getScenario("daily"))!.nextRunAt).toBe("2026-12-15T04:30:00.000Z");
    expect(await handleSchedule(t.p, new Date("2026-12-14T04:31:00Z"))).toBe(0);
    const { msg } = queueMsg(t.queued[0].msg);
    await handleQueueMessage(t.p, msg);
    expect(tgTexts(t.calls).map((x) => x.text)).toEqual(["daily"]);
  });
});

describe("subscenarios", () => {
  it("runs the called scenario in the caller's mode and passes back what it returned", async () => {
    const t = await setup([
      { id: 2, module: "scenario-service:CallSubscenario", parameters: { scenario: "SCN_555" }, mapper: { data: { n: "{{1.n}}" } } },
      { id: 3, module: "gateway:WebhookRespond", mapper: { status: 200, body: "{{2.doubled}}" } },
    ]);
    await t.scenarios.saveScenario({
      id: "child",
      name: "Child",
      makeScenarioId: 555,
      hook: null,
      schedule: { type: "on-demand" },
      tz: "Asia/Kolkata",
      blueprint: { flow: [{ id: 1, module: "scenario-service:StartSubscenario" }, { id: 2, module: "scenario-service:ReturnData", mapper: { data: { doubled: "{{1.n * 2}}" } } }] },
    });
    const res = await handleHook(t.p, post("/hook/demo", { n: 21 }), "demo");
    expect(await res.text()).toBe("42");
  });
});

describe("Make API calls that schedule other scenarios", () => {
  it("run natively when the target is on the platform, and still go to Make when it is not", async () => {
    const t = await setup(
      [
        { id: 2, module: "make:makeApiCall", parameters: { __IMTCONN__: 88 }, mapper: { url: "/v2/scenarios/8256364", method: "PATCH", body: '{"scheduling": "{\\"type\\":\\"once\\",\\"date\\":\\"2026-12-14T09:00:00.000Z\\"}"}' } },
        { id: 3, module: "make:makeApiCall", parameters: { __IMTCONN__: 88 }, mapper: { url: "/v2/scenarios/8256364/start", method: "POST", body: "{}" } },
        { id: 4, module: "make:makeApiCall", parameters: { __IMTCONN__: 88 }, mapper: { url: "/v2/scenarios/999/start", method: "POST", body: "{}" } },
        tg(5, "{{2.body.native}} {{2.body.scenario.nextExec}}"),
      ],
      {},
      { now: "2026-12-14T04:30:00Z", handlers: [["eu1.make.com/api/v2/scenarios/999/start", () => ({ scenario: { id: 999 } })]] },
    );
    await t.scenarios.putConnection({ id: "88", app: "make", label: "Make", config: { base_url: "https://eu1.make.com/api" }, secret: await encrypt(KEY, JSON.stringify({ token: "MK" })) });
    await t.scenarios.saveScenario({ id: "calls-callback", name: "Callback", makeScenarioId: 8256364, hook: null, schedule: { type: "on-demand" }, tz: "Asia/Kolkata", blueprint: { flow: [tg(1, "cb")] } });
    const res = await handleHook(t.p, post("/hook/demo", {}), "demo");
    await res.text();
    const { msg } = queueMsg(t.queued[0].msg);
    await handleQueueMessage(t.p, msg);
    const target = (await t.scenarios.getScenario("calls-callback"))!;
    expect(target.schedule).toEqual({ type: "once", date: "2026-12-14T09:00:00.000Z" });
    expect(target.nextRunAt).toBe("2026-12-14T09:00:00.000Z");
    expect(t.queued.some((q) => q.msg.automationId.endsWith("calls-callback"))).toBe(true);
    const make = t.calls.filter((c) => c.url.includes("make.com"));
    expect(make.map((c) => c.url)).toEqual(["https://eu1.make.com/api/v2/scenarios/999/start"]);
    expect(tgTexts(t.calls).map((x) => x.text)).toEqual(["true 2026-12-14T09:00:00.000Z"]);
  });
});

describe("admin API", () => {
  it("saves scenarios with versions, reports what is missing, stores credentials encrypted, runs in shadow", async () => {
    const t = testPlatform();
    const bp = { flow: [{ id: 1, module: "gateway:CustomWebHook" }, tg(2, "hello {{1.name}} {{secret.sig}}"), { id: 3, module: "instagram-business:CreatePost" }] };
    let r = await handleAdmin(t.p, admin("PUT", "scenarios/hello", { name: "Hello", blueprint: bp, hook: "hello" }), ["scenarios", "hello"]);
    expect(r.status).toBe(200);
    const saved = (await r.json()) as any;
    expect(saved.scenario.version).toBe(1);
    expect(saved.setup).toEqual({ ready: false, unsupportedModules: ["instagram-business:CreatePost"], missingConnections: ["77"], missingSecrets: ["sig"], missingWorkerSecrets: [] });

    bp.flow.pop();
    await handleAdmin(t.p, admin("PUT", "scenarios/hello", { name: "Hello", blueprint: bp, hook: "hello", note: "drop instagram" }), ["scenarios", "hello"]);
    r = await handleAdmin(t.p, admin("PUT", "connections/77", { app: "telegram", label: "TCA bot", secret: { token: "BOT77" } }), ["connections", "77"]);
    expect(r.status).toBe(200);
    expect(t.scenarios.connections.get("77")!.secret).not.toContain("BOT77");
    expect(JSON.parse(await decrypt(KEY, t.scenarios.connections.get("77")!.secret))).toEqual({ token: "BOT77" });
    await handleAdmin(t.p, admin("PUT", "secrets/sig", { value: "SIGVALUE123" }), ["secrets", "sig"]);

    const one = (await (await handleAdmin(t.p, admin("GET", "scenarios/hello"), ["scenarios", "hello"])).json()) as any;
    expect(one.versions.map((v: any) => v.version)).toEqual([1, 2]);
    expect(one.setup.ready).toBe(true);
    expect(one.mode).toBe("live"); // test DEFAULT_MODE

    const run = (await (await handleAdmin(t.p, admin("POST", "scenarios/hello/run?mode=shadow", { name: "Asha" }), ["scenarios", "hello", "run"])).json()) as any;
    expect(run.status).toBe("ok");
    expect(t.calls.filter((c) => c.url.includes("telegram"))).toHaveLength(0);
    const planned = run.steps.find((s: any) => s.status === "planned");
    expect(planned.detail.text).toBe("hello Asha ‹secret›");

    r = await handleAdmin(t.p, admin("PUT", "modes/scn:hello", { mode: "shadow" }), ["modes", "scn:hello"]);
    expect(r.status).toBe(200);
    const list = (await (await handleAdmin(t.p, admin("GET", "scenarios"), ["scenarios"])).json()) as any;
    expect(list[0]).toMatchObject({ id: "hello", mode: "shadow", version: 2, apps: ["gateway", "telegram"] });

    // the dashboard sends the key URL-encoded
    r = await handleAdmin(t.p, admin("PUT", "modes/scn%3Ahello", { mode: "off" }), ["modes", "scn%3Ahello"]);
    expect(r.status).toBe(200);
    const after = (await (await handleAdmin(t.p, admin("GET", "scenarios"), ["scenarios"])).json()) as any;
    expect(after[0].mode).toBe("off");
  });

  it("test-runs an unsaved draft in shadow without saving it, and lists the catalog with fields", async () => {
    const t = testPlatform();
    const bp = { flow: [{ id: 1, module: "gateway:CustomWebHook" }, tg(2, "v1 {{1.name}}")] };
    await handleAdmin(t.p, admin("PUT", "scenarios/draft", { name: "Draft", blueprint: bp, hook: "draft" }), ["scenarios", "draft"]);
    await handleAdmin(t.p, admin("PUT", "connections/77", { app: "telegram", label: "bot", secret: { token: "BOT77" } }), ["connections", "77"]);
    const draft = { flow: [{ id: 1, module: "gateway:CustomWebHook" }, tg(2, "draft {{1.name}}")] };
    const run = (await (await handleAdmin(t.p, admin("POST", "scenarios/draft/run?draft=1", { payload: { name: "Asha" }, blueprint: draft }), ["scenarios", "draft", "run"])).json()) as any;
    expect(run.status).toBe("ok");
    expect(run.steps.find((s: any) => s.status === "planned").detail.text).toBe("draft Asha");
    expect(t.calls.filter((c) => c.url.includes("telegram"))).toHaveLength(0);
    const one = (await (await handleAdmin(t.p, admin("GET", "scenarios/draft"), ["scenarios", "draft"])).json()) as any;
    expect(one.versions).toHaveLength(1);
    expect(one.scenario.blueprint.flow[1].mapper.text).toBe("v1 {{1.name}}");

    const cat = (await (await handleAdmin(t.p, admin("GET", "catalog"), ["catalog"])).json()) as any;
    const send = cat["telegram:SendReplyMessage"];
    expect(send.available).toBe(true);
    expect(send.fields.map((f: any) => f.name)).toContain("chatId");
  });

  it("imports from Make: secrets out of the blueprint, credentials out of data stores, relay to the Make hook", async () => {
    const TOKEN = "123456789:AAbcdefghijklmnopqrstuvwxyz0123456789";
    const blueprint = {
      name: "PY 9 · Test (Razorpay)",
      flow: [
        { id: 1, module: "gateway:CustomWebHook", parameters: { hook: 99 } },
        { id: 2, module: "datastore:GetRecord", parameters: { datastore: 228 }, mapper: { key: "razorpay_key_id" } },
        { id: 3, module: "http:ActionSendData", mapper: { url: `https://api.telegram.org/bot${TOKEN}/sendMessage`, method: "post", bodyType: "raw", data: "{}" } },
        { id: 4, module: "datastore:AddRecord", parameters: { datastore: 300 }, mapper: { key: "{{1.id}}", data: { v: "{{2.value}}" }, overwrite: true } },
      ],
    };
    const make: [string, any][] = [
      ["/scenarios/8000/blueprint", () => ({ response: { blueprint, scheduling: { type: "immediately" } } })],
      ["/scenarios/8000", () => ({ scenario: { name: "PY 9 · Test (Razorpay)", hookId: 99, description: "" } })],
      ["/hooks/99", () => ({ hook: { url: "https://hook.eu1.make.com/zzzzzzzzzzzzzzzzzzzzzzzz" } })],
      ["/data-stores/228/data", () => ({ records: [{ key: "razorpay_key_id", data: { value: "rzp_live_SECRET" } }] })],
      ["/data-stores/300/data", () => ({ records: [{ key: "a", data: { v: 1 } }] })],
      ["/data-stores/300", () => ({ dataStore: { name: "Payments log" } })],
    ];
    const t = testPlatform({ handlers: make });
    const res = (await (await handleAdmin(t.p, admin("POST", "import/make/8000?data=1"), ["import", "make", "8000"])).json()) as any;
    expect(res.scenario).toMatchObject({ id: "py-9-test", hook: "py-9-test", relaySecret: "relay_py_9_test", makeScenarioId: 8000, version: 1 });
    const stored = JSON.stringify(res.scenario.blueprint);
    expect(stored).not.toContain("AAbcdef");
    // Make's API allows at most 100 data store records per page
    const dsCalls = t.calls.filter((c) => /\/data-stores\/\d+\/data/.test(c.url));
    expect(dsCalls.length).toBeGreaterThan(0);
    for (const c of dsCalls) expect(new URL(c.url).searchParams.get("pg[limit]")).toBe("100");
    expect(stored).toContain("{{secret.telegram_bot_123456789}}");
    expect(res.scenario.blueprint.flow[1]).toEqual({ id: 2, module: "platform:GetSecret", parameters: {}, mapper: { value: "{{secret.razorpay_key_id}}" } });
    expect(res.report.secrets.sort()).toEqual(["relay_py_9_test", "telegram_bot_123456789"]);
    expect(res.dataStoresCopied).toEqual([{ id: "300", name: "Payments log", records: 1 }]);
    expect(Object.keys(await t.scenarios.getSecrets()).sort()).toEqual(["razorpay_key_id", "relay_py_9_test", "telegram_bot_123456789"]);
    expect(await decrypt(KEY, (await t.scenarios.getSecrets()).razorpay_key_id)).toBe("rzp_live_SECRET");
    expect(JSON.stringify(t.scenarios.secrets)).not.toContain("rzp_live_SECRET");
    expect(await t.store.records.get("ds:300", "a")).toEqual({ v: 1 });
    expect(res.setup).toEqual({ ready: true, unsupportedModules: [], missingConnections: [], missingSecrets: [], missingWorkerSecrets: [] });
  });
});
