import { MemoryAlarmScheduler } from "../src/engine/alarms";
import { runAutomation } from "../src/engine/runner";
import { MemoryStore } from "../src/engine/store";
import type { Automation, EngineEvent, Mode } from "../src/engine/types";
import type { Env } from "../src/env";
import { _clearGoogleTokens } from "../src/connectors/google";
import type { Platform } from "../src/engine/intake";
import type { QueueMessage } from "../src/env";
import { MemoryPlatformStore } from "../src/platform/store";

export interface Call {
  method: string;
  url: string;
  body: any;
  headers: Record<string, string>;
}

type Handler = (c: Call) => unknown | Response;

/**
 * Fake fetch: records every outside call and answers from handlers matched by URL substring.
 * Unmatched calls fail the test loudly.
 */
export function fakeFetch(handlers: [string, Handler][] = []) {
  const calls: Call[] = [];
  const all: [string, Handler][] = [
    ["oauth2.googleapis.com/token", () => ({ access_token: "test-token", expires_in: 3600 })],
    ...handlers,
    ["sheets.googleapis.com", () => ({})],
    ["api.telegram.org", (c) => ({ ok: true, result: { message_id: 100 + calls.filter((x) => x.url.includes("telegram")).length } })],
  ];
  const fn = (async (input: any, init: any = {}) => {
    const url = String(input);
    const raw = init.body;
    let body: any = raw;
    if (typeof raw === "string") {
      try {
        body = JSON.parse(raw);
      } catch {
        body = /^[\w%.-]+=/.test(raw) && !raw.includes("\n") ? Object.fromEntries(new URLSearchParams(raw)) : raw;
      }
    } else if (raw instanceof URLSearchParams) body = Object.fromEntries(raw);
    const c: Call = { method: init.method ?? "GET", url, body, headers: init.headers ?? {} };
    calls.push(c);
    const h = all.find(([k]) => url.includes(k));
    if (!h) throw new Error(`Unexpected fetch: ${c.method} ${url}`);
    const out = h[1](c);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out ?? {}), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fetch: fn, calls, outside: () => calls.filter((c) => !c.url.includes("oauth2.googleapis.com")) };
}

export const kv = () => {
  const m = new Map<string, string>();
  return { m, binding: { put: async (k: string, v: string) => void m.set(k, v), get: async (k: string) => m.get(k) ?? null, delete: async (k: string) => void m.delete(k) } as unknown as KVNamespace };
};

export function testEnv(over: Partial<Env> = {}): Env {
  return {
    ENVIRONMENT: "test",
    DEFAULT_MODE: "live",
    CLAUDE_MODEL: "claude-haiku-5-5",
    RUNS: { send: async () => {} } as any,
    ALARMS: {} as any,
    STUDIO_KV: kv().binding,
    SUPABASE_URL: "https://db.test",
    SUPABASE_SERVICE_ROLE_KEY: "x",
    ADMIN_TOKEN: "admin-secret",
    CONNECTIONS_KEY: "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=",
    TELEGRAM_ALARM_BOT_TOKEN: "ALARMBOT",
    TELEGRAM_TCA_BOT_TOKEN: "TCABOT",
    TELEGRAM_WEBHOOK_SECRET: "tg-secret",
    RAZORPAY_KEY_ID: "rzp_test_1",
    RAZORPAY_KEY_SECRET: "rzpsecret",
    RAZORPAY_WEBHOOK_SECRET: "whsecret",
    RAZORPAY_PAGE_URL: "https://pages.razorpay.com/tca",
    GOOGLE_CLIENT_ID: "gid",
    GOOGLE_CLIENT_SECRET: "gsecret",
    GOOGLE_REFRESH_TOKEN_CALENDAR: "r1",
    GOOGLE_REFRESH_TOKEN_GMAIL: "r2",
    GOOGLE_REFRESH_TOKEN_SHEETS: "r3",
    WHATSAPP_TOKEN: "wa",
    PUSHOVER_APP_TOKEN: "po-app",
    PUSHOVER_USER_KEY: "po-user",
    ANTHROPIC_API_KEY: "sk-test",
    MAKE_NOTIFY_HOOK_URL: "https://hook.make.test/notify",
    MAKE_NOTIFY_HOOK_KEY: "k",
    MAKE_HOOK_PY2_PAID: "https://hook.make.test/py2",
    MAKE_API_TOKEN: "make-token",
    ...over,
  };
}

let n = 0;
export function event(source: EngineEvent["source"], name: string, payload: any, raw?: string): EngineEvent {
  return { id: `ev${++n}`, source, name, payload, raw, receivedAt: new Date().toISOString() };
}

/** Runs one automation against fakes. `now` is fixed so dates are predictable. */
export async function run(a: Automation, ev: EngineEvent, opts: { now: string; handlers?: [string, Handler][]; mode?: Mode; env?: Partial<Env>; store?: MemoryStore; alarms?: MemoryAlarmScheduler }) {
  _clearGoogleTokens();
  const f = fakeFetch(opts.handlers);
  const store = opts.store ?? new MemoryStore();
  const alarms = opts.alarms ?? new MemoryAlarmScheduler();
  const env = testEnv(opts.env);
  const res = await runAutomation(a, ev, { env, store, alarms, fetch: f.fetch, clock: () => new Date(opts.now) }, opts.mode ?? "live");
  return { res, calls: f.calls, outside: f.outside(), store, alarms, env };
}

export const tgTexts = (calls: Call[]) => calls.filter((c) => c.url.includes("api.telegram.org") && c.url.endsWith("/sendMessage")).map((c) => ({ chat: String(c.body.chat_id), text: c.body.text as string, kb: c.body.reply_markup }));

/** A Google Sheets values response: header row plus rows. */
export const sheet = (rows: (string | undefined)[][]) => ({ values: [Array(60).fill("h"), ...rows.map((r) => r.map((x) => x ?? ""))] });

/** A Clients row with the given cells set (0-based columns). */
export function clientRow(cells: Record<number, string>): string[] {
  const r = Array(53).fill("");
  for (const [k, v] of Object.entries(cells)) r[Number(k)] = v;
  return r;
}

/** A Platform with in-memory stores and a fake fetch; `settle` waits for background work. */
export function testPlatform(opts: { env?: any; handlers?: any[]; now?: string } = {}) {
  const store = new MemoryStore();
  const scenarios = new MemoryPlatformStore();
  const f = fakeFetch(opts.handlers ?? []);
  const env = testEnv(opts.env);
  const queued: { msg: QueueMessage; delay?: number }[] = [];
  const pending: Promise<unknown>[] = [];
  const p: Platform = {
    env,
    store,
    scenarios,
    deps: { env, store, alarms: new MemoryAlarmScheduler(), fetch: f.fetch, ...(opts.now ? { clock: () => new Date(opts.now!) } : {}) },
    enqueue: async (msg, delay) => void queued.push({ msg, delay }),
    waitUntil: (x) => void pending.push(x),
    fetch: f.fetch,
  };
  return { p, store, scenarios, calls: f.calls, queued, settle: () => Promise.all(pending) };
}
