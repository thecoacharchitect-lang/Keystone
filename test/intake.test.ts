import { describe, expect, it } from "vitest";
import { handleAdmin } from "../src/engine/admin";
import { MemoryAlarmScheduler } from "../src/engine/alarms";
import { handleCron, handleQueueMessage, handleRazorpay, handleTelegram, handleWeb, type Platform } from "../src/engine/intake";
import { MemoryStore } from "../src/engine/store";
import type { QueueMessage } from "../src/env";
import { fakeFetch, testEnv } from "./helpers";

function platform(opts: { env?: any; handlers?: any[] } = {}) {
  const store = new MemoryStore();
  const f = fakeFetch(opts.handlers ?? []);
  const env = testEnv(opts.env);
  const queued: { msg: QueueMessage; delay?: number }[] = [];
  const pending: Promise<unknown>[] = [];
  const p: Platform = {
    env,
    store,
    deps: { env, store, alarms: new MemoryAlarmScheduler(), fetch: f.fetch },
    enqueue: async (msg, delay) => void queued.push({ msg, delay }),
    waitUntil: (x) => void pending.push(x),
    fetch: f.fetch,
  };
  return { p, store, calls: f.calls, queued, settle: () => Promise.all(pending) };
}

const enquiry = { name: "R", email: "r@x.in", consent: "on" };

describe("front door", () => {
  it("relays to Make while the automation is not live, and queues a shadow run", async () => {
    const { p, calls, queued, store } = platform({ env: { MAKE_HOOK_WEB_ENQUIRY: "https://hook.make.test/web3" }, handlers: [["hook.make.test/web3", () => new Response('{"ok":true,"funnel":"NO"}', { status: 200, headers: { "Content-Type": "application/json" } })]] });
    await store.setMode("web-enquiry", "shadow");
    const res = await handleWeb(p, new Request("https://engine/in/web/enquiry", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(enquiry) }), "enquiry");
    expect(await res.text()).toBe('{"ok":true,"funnel":"NO"}');
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(calls[0]).toMatchObject({ method: "POST", url: "https://hook.make.test/web3", body: enquiry });
    expect(queued.map((q) => q.msg.automationId)).toEqual(["web-enquiry"]);
  });

  it("answers itself once live: the reply comes back while the rest of the run carries on", async () => {
    const { p, store, settle } = platform({ env: { MAKE_HOOK_WEB_ENQUIRY: "https://hook.make.test/web3" }, handlers: [["notify", () => "ok"]] });
    await store.setMode("web-enquiry", "live");
    const res = await handleWeb(p, new Request("https://engine/in/web/enquiry", { method: "POST", body: new URLSearchParams(enquiry) }), "enquiry");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, funnel: "NO" });
    await settle();
    expect((await store.listRuns({}))[0].status).toBe("ok");
  });

  it("CORS preflight and unknown routes", async () => {
    const { p } = platform();
    expect((await handleWeb(p, new Request("https://e/in/web/enquiry", { method: "OPTIONS" }), "enquiry")).status).toBe(204);
    expect((await handleWeb(p, new Request("https://e/in/web/nope", { method: "POST", body: "{}" }), "nope")).status).toBe(404);
  });

  it("Telegram: wrong secret refused; duplicate updates run once", async () => {
    const { p, queued } = platform();
    const upd = JSON.stringify({ update_id: 77, message: { message_id: 1, chat: { id: 1 }, text: "x" } });
    expect((await handleTelegram(p, new Request("https://e/in/telegram/alarm-bot", { method: "POST", body: upd }), "alarm-bot")).status).toBe(403);
    const send = () => handleTelegram(p, new Request("https://e/in/telegram/alarm-bot", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "tg-secret" }, body: upd }), "alarm-bot");
    await send();
    await send();
    expect(queued).toHaveLength(1);
  });

  it("Razorpay: bad signature refused", async () => {
    const { p, queued } = platform();
    const res = await handleRazorpay(p, new Request("https://e/in/razorpay", { method: "POST", headers: { "X-Razorpay-Signature": "00" }, body: "{}" }));
    expect(res.status).toBe(401);
    expect(queued).toHaveLength(0);
  });

  it("cron at 04:30 UTC queues the daily summary once a day", async () => {
    const { p, queued } = platform();
    await handleCron(p, "30 4 * * *", new Date("2027-01-05T04:30:00Z"));
    await handleCron(p, "30 4 * * *", new Date("2027-01-05T04:30:05Z"));
    expect(queued.map((q) => q.msg.automationId)).toEqual(["meeting-alarm-daily"]);
  });
});

describe("queue", () => {
  it("retries after 1, 5 and 30 minutes, then alerts Pankaj and stops", async () => {
    const { p, store, calls } = platform({ handlers: [["oauth2", () => new Response("down", { status: 503 })]] });
    const ev = await store.insertEvent({ source: "cron", name: "daily-10am", payload: {}, receivedAt: "" }, "k");
    // Telegram itself fails here, so the daily summary errors every time
    p.deps.fetch = (async () => new Response('{"ok":false}', { status: 500 })) as any;
    const delays: (number | undefined)[] = [];
    let acked = false;
    for (let attempts = 1; attempts <= 4; attempts++) {
      await handleQueueMessage(p, { body: { eventId: ev.id, automationId: "meeting-alarm-daily" }, attempts, ack: () => void (acked = true), retry: (o) => void delays.push(o?.delaySeconds) });
    }
    expect(delays).toEqual([60, 300, 1800]);
    expect(acked).toBe(true);
    expect(calls.filter((c) => c.url.includes("TCABOT/sendMessage")).map((c) => c.body.chat_id)).toEqual(["846617254"]);
    expect(calls.at(-1)?.body.text).toContain("[test] Engine: Meeting Alarm 3 · Daily 10am summary failed after 4 attempts");
  });
});

describe("admin", () => {
  it("needs the token; switches a group live", async () => {
    const { p, store } = platform({ env: { DEFAULT_MODE: "shadow" } });
    const req = (path: string, init: RequestInit = {}, token = "admin-secret") => new Request(`https://e/admin/${path}`, { ...init, headers: { Authorization: `Bearer ${token}` } });
    expect((await handleAdmin(p, req("automations", {}, "wrong"), ["automations"])).status).toBe(401);
    const res = await handleAdmin(p, req("modes/meeting-alarm", { method: "PUT", body: JSON.stringify({ mode: "live" }) }), ["modes", "meeting-alarm"]);
    expect(res.status).toBe(200);
    expect(await store.getMode("meeting-alarm")).toBe("live");
    const list: any[] = await (await handleAdmin(p, req("automations"), ["automations"])).json();
    expect(list.filter((a: any) => a.mode === "live").map((a: any) => a.id)).toEqual(["meeting-alarm-intake", "meeting-alarm-fire", "meeting-alarm-daily"]);
  });
});
