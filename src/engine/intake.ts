import type { Env, QueueMessage } from "../env";
import { CONFIG } from "../config";
import { AUTOMATIONS, byId, forRoute } from "../registry";
import { verifyWebhookSignature } from "../connectors/razorpay";
import { DurableAlarmScheduler } from "./alarms";
import { resolveMode, runAutomation, type RunDeps } from "./runner";
import { SupabaseStore, type Store } from "./store";
import { SupabasePlatformStore, type PlatformStore } from "../platform/store";
import { resolveAutomation } from "../platform/host";
import type { AlarmPayload, Automation, EngineEvent, Mode, Source, SyncResponse } from "./types";

/** What the handlers need from the outside world; tests pass fakes. */
export interface Platform {
  env: Env;
  store: Store;
  /** Saved scenarios, connections and secrets. */
  scenarios: PlatformStore;
  deps: RunDeps;
  enqueue(msg: QueueMessage, delaySeconds?: number): Promise<void>;
  waitUntil(p: Promise<unknown>): void;
  fetch: typeof fetch;
}

export function platformFor(env: Env, waitUntil: (p: Promise<unknown>) => void): Platform {
  const store = new SupabaseStore(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const alarms = new DurableAlarmScheduler(env.ALARMS);
  return {
    env,
    store,
    scenarios: new SupabasePlatformStore(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY),
    deps: { env, store, alarms },
    enqueue: async (msg, delaySeconds) => void (await env.RUNS.send(msg, delaySeconds ? { delaySeconds } : undefined)),
    waitUntil,
    fetch: (...a) => fetch(...a),
  };
}

export const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
export const jsonResponse = (status: number, body: unknown, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...extra } });
export const toResponse = (r: SyncResponse) => new Response(r.body, { status: r.status, headers: r.headers });

/** The Make webhook each route relays to while none of its automations is live. */
const RELAY: Record<string, keyof Env> = {
  "web/availability": "MAKE_HOOK_WEB_AVAILABILITY",
  "web/book-call": "MAKE_HOOK_WEB_BOOK",
  "web/enquiry": "MAKE_HOOK_WEB_ENQUIRY",
  "web/corporate-quote": "MAKE_HOOK_WEB_QUOTE",
  "web/lead": "MAKE_HOOK_LEAD_CAPTURE",
  "web/payment-link": "MAKE_HOOK_PAYMENT_LINK",
  "telegram/alarm-bot": "MAKE_HOOK_MEETING_ALARM",
};

async function modes(p: Platform, list: Automation[]): Promise<Mode[]> {
  return Promise.all(list.map((a) => resolveMode(p.deps, a)));
}

export async function store(p: Platform, source: Source, name: string, payload: unknown, raw: string | undefined, idem: string) {
  return p.store.insertEvent({ source, name, payload, raw, receivedAt: new Date().toISOString() }, idem);
}

/** Forwards the original request to Make and passes Make's reply back unchanged. */
export async function relay(p: Platform, url: string, method: string, search: string, contentType: string | null, raw: string): Promise<Response> {
  const res = await p.fetch(url + search, {
    method,
    headers: contentType ? { "Content-Type": contentType } : {},
    body: method === "GET" || method === "HEAD" ? undefined : raw,
  });
  const headers: Record<string, string> = { ...CORS };
  const ct = res.headers.get("Content-Type");
  if (ct) headers["Content-Type"] = ct;
  return new Response(await res.text(), { status: res.status, headers });
}

export function parsePayload(raw: string, contentType: string, query: URLSearchParams): any {
  const out: Record<string, unknown> = Object.fromEntries(query);
  if (!raw) return out;
  if (contentType.includes("application/x-www-form-urlencoded")) return { ...out, ...Object.fromEntries(new URLSearchParams(raw)) };
  try {
    const j = JSON.parse(raw);
    return j && typeof j === "object" && !Array.isArray(j) ? { ...out, ...j } : { ...out, value: raw };
  } catch {
    return { ...out, value: raw }; // Make gives a non-JSON body as "value"
  }
}

/** Website routes: /in/web/<name>. */
export async function handleWeb(p: Platform, req: Request, name: string): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const list = forRoute("web", name);
  if (!list.length) return jsonResponse(404, { ok: false, reason: "unknown route" }, CORS);

  const url = new URL(req.url);
  const raw = req.method === "GET" ? "" : await req.text();
  const contentType = req.headers.get("Content-Type") ?? "";
  const payload = parsePayload(raw, contentType, url.searchParams);
  const ev = await store(p, "web", name, payload, raw, `web:${crypto.randomUUID()}`);
  const ms = await modes(p, list);
  const relayUrl = p.env[RELAY[`web/${name}`]] as string | undefined;

  if (!ms.includes("live") && relayUrl) {
    // Make still answers the website; the engine runs alongside without outside effects.
    for (const a of list) p.waitUntil(p.enqueue({ eventId: ev.id, automationId: a.id }));
    return relay(p, relayUrl, req.method, url.search, contentType || null, raw);
  }

  const syncA = list.find((a) => a.sync);
  for (const a of list) if (a !== syncA) p.waitUntil(p.enqueue({ eventId: ev.id, automationId: a.id }));
  if (!syncA) return new Response("Accepted", { status: 200, headers: CORS });
  return runInline(p, syncA, ev.id);
}

/**
 * Runs a website automation while the caller waits. The reply goes out as soon as the automation
 * gives it; the rest of the run (emails, WhatsApp) carries on afterwards. If the run fails after
 * replying, it is queued for a retry, which skips the steps that already succeeded.
 */
export async function runInline(p: Platform, a: Automation, eventId: string): Promise<Response> {
  const event = (await p.store.getEvent(eventId)) as EngineEvent;
  let release!: (r: SyncResponse | undefined) => void;
  const replied = new Promise<SyncResponse | undefined>((r) => (release = r));
  const run = runAutomation(a, event, { ...p.deps, onRespond: (r) => release(r) }).then(async (res) => {
    release(res.response ?? undefined);
    if (res.status === "error") {
      if (res.response) await p.enqueue({ eventId, automationId: a.id }, 60);
      else await alert(p, `${a.title} failed while the visitor waited (no reply sent): ${res.error?.message}`, res.runId);
    }
    return res;
  });
  p.waitUntil(run.catch((e) => alert(p, `${a.title} crashed: ${String(e)}`)));
  const r = await Promise.race([replied, run.then((x) => x.response ?? undefined).catch(() => undefined)]);
  return r ? toResponse(r) : jsonResponse(500, { ok: false, reason: "error" }, CORS);
}

/** Telegram webhook for the Meeting Alarm bot. */
export async function handleTelegram(p: Platform, req: Request, bot: string): Promise<Response> {
  if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== p.env.TELEGRAM_WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
  const list = forRoute("telegram", bot);
  if (!list.length) return new Response("unknown bot", { status: 404 });
  const raw = await req.text();
  const update = JSON.parse(raw);
  const ev = await store(p, "telegram", bot, update, undefined, `tg:${bot}:${update.update_id}`);
  if (ev.duplicate) return new Response("ok");
  const ms = await modes(p, list);
  const relayUrl = p.env[RELAY[`telegram/${bot}`]] as string | undefined;
  if (!ms.includes("live") && relayUrl) p.waitUntil(relay(p, relayUrl, "POST", "", "application/json", raw));
  for (const a of list) await p.enqueue({ eventId: ev.id, automationId: a.id });
  return new Response("ok");
}

/** Razorpay webhook (payment link paid). Add it in Razorpay next to the Make one during the parallel run. */
export async function handleRazorpay(p: Platform, req: Request): Promise<Response> {
  const raw = await req.text();
  if (!(await verifyWebhookSignature(raw, req.headers.get("X-Razorpay-Signature"), p.env.RAZORPAY_WEBHOOK_SECRET))) return new Response("bad signature", { status: 401 });
  const body = JSON.parse(raw);
  const id = req.headers.get("X-Razorpay-Event-Id") ?? `${body.event}:${body.payload?.payment_link?.entity?.id ?? body.created_at}`;
  const ev = await store(p, "razorpay", "webhook", body, undefined, `rzp:${id}`);
  if (!ev.duplicate) for (const a of forRoute("razorpay", "webhook")) await p.enqueue({ eventId: ev.id, automationId: a.id });
  return new Response("ok");
}

/** Called by an AlarmTimer when it rings. */
export async function acceptAlarm(env: Env, key: string, at: string, payload: AlarmPayload): Promise<void> {
  const store = new SupabaseStore(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY);
  const ev = await store.insertEvent({ source: "alarm", name: payload.automationId, payload: payload.data ?? {}, receivedAt: new Date().toISOString() }, `alarm:${key}:${at}`);
  if (!ev.duplicate) await env.RUNS.send({ eventId: ev.id, automationId: payload.automationId, ...(payload.shadow ? { mode: "shadow" as const } : {}) });
}

/** Cron Triggers. 04:30 UTC = 10:00 IST. */
export async function handleCron(p: Platform, cron: string, when: Date): Promise<void> {
  const name = cron === "30 4 * * *" ? "daily-10am" : cron;
  const day = when.toISOString().slice(0, 10);
  const ev = await store(p, "cron", name, { cron, day }, undefined, `cron:${name}:${day}`);
  if (!ev.duplicate) for (const a of forRoute("cron", name)) await p.enqueue({ eventId: ev.id, automationId: a.id });
}

const RETRY_DELAYS = [60, 300, 1800];

/** Queue consumer: runs one automation for one event; retries 3 times (1, 5, 30 min), then alerts. */
export async function handleQueueMessage(p: Platform, msg: { body: QueueMessage; attempts: number; ack(): void; retry(o?: { delaySeconds?: number }): void }): Promise<void> {
  const a = await resolveAutomation(p, msg.body.automationId);
  const event = await p.store.getEvent(msg.body.eventId);
  if (!a || !event) {
    msg.ack();
    return;
  }
  const res = await runAutomation(a, event, p.deps, msg.body.mode);
  if (res.status !== "error") return msg.ack();
  if (msg.attempts <= RETRY_DELAYS.length) return msg.retry({ delaySeconds: RETRY_DELAYS[msg.attempts - 1] });
  await alert(p, `${a.title} failed after ${msg.attempts} attempts: ${res.error?.message}`, res.runId);
  msg.ack();
}

/** Failure alert to Pankaj on the TCA bot. Sent in every mode, marked with the environment. */
export async function alert(p: Platform, text: string, runId?: string): Promise<void> {
  const tag = p.env.ENVIRONMENT === "production" ? "" : `[${p.env.ENVIRONMENT}] `;
  try {
    await p.fetch(`https://api.telegram.org/bot${p.env.TELEGRAM_TCA_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: CONFIG.TCA_OWNER_CHAT, text: `⚠️ ${tag}Engine: ${text}${runId ? `\nRun: ${runId}` : ""}`.slice(0, 4000), disable_web_page_preview: true }),
    });
  } catch (e) {
    console.error("alert failed", e);
  }
}

export { AUTOMATIONS };
