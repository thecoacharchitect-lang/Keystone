/**
 * Saved scenarios inside the engine: the /hook/<path> front door, timed runs, subscenarios,
 * and the services (connections, secrets) modules use.
 */
import { CORS, jsonResponse, parsePayload, relay, runInline, store, type Platform } from "../engine/intake";
import { isPlatformHook, verifySigned } from "./keystone-link";
import { resolveMode, runAutomation } from "../engine/runner";
import type { Automation, Mode } from "../engine/types";
import { byId } from "../registry";
import { decrypt } from "./crypto";
import { automationId, scenarioAutomation } from "./scenario";
import { nextRun } from "./schedule";
import type { Connection, Scenario, Services } from "./types";

const MAX_DEPTH = 8;

export async function findScenario(p: Platform, ref: string): Promise<Scenario | null> {
  return (await p.scenarios.getScenario(ref)) ?? (/^\d+$/.test(ref) ? await p.scenarios.scenarioByMakeId(Number(ref)) : null);
}

export async function loadSecrets(p: Platform): Promise<Record<string, string>> {
  const sealed = await p.scenarios.getSecrets();
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(sealed)) out[k] = await decrypt(p.env.CONNECTIONS_KEY, v);
  return out;
}

export function services(p: Platform, depth = 0): Services {
  const conns = new Map<string, Promise<Connection>>();
  let secrets: Promise<Record<string, string>> | undefined;
  const self: Services = {
    connection(id) {
      let c = conns.get(id);
      if (!c) {
        c = (async () => {
          const row = await p.scenarios.getConnection(id);
          if (!row) throw new Error(`Connection ${id} is not set up yet (add it under Connections)`);
          return { id: row.id, app: row.app, label: row.label, config: row.config, secret: JSON.parse(await decrypt(p.env.CONNECTIONS_KEY, row.secret)) };
        })();
        conns.set(id, c);
      }
      return c;
    },
    secrets: () => (secrets ??= loadSecrets(p)),
    async scenarioControl(ref, action, mode) {
      const s = await findScenario(p, ref);
      if (!s) return null;
      if ("schedule" in action) {
        const nextRunAt = nextRun(action.schedule, p.deps.clock?.() ?? new Date(), s.tz)?.toISOString() ?? null;
        if (mode !== "live") return { id: s.id, schedule: action.schedule, nextRunAt };
        const { version: _v, ...rest } = s;
        await p.scenarios.saveScenario({ ...rest, schedule: action.schedule, nextRunAt }, "schedule set by another scenario");
        return { id: s.id, schedule: action.schedule, nextRunAt };
      }
      const ev = await store(p, "schedule", s.id, { startedBy: "scenario" }, undefined, `start:${s.id}:${crypto.randomUUID()}`);
      await p.enqueue({ eventId: ev.id, automationId: automationId(s.id), ...(mode === "live" ? {} : { mode: "shadow" as const }) });
      return { id: s.id, schedule: s.schedule, nextRunAt: s.nextRunAt ?? null };
    },
    async callScenario(ref, input, wait, mode: Mode) {
      const s = await findScenario(p, ref);
      if (!s) throw new Error(`Subscenario ${ref} is not on the platform yet`);
      const ev = await store(p, "subscenario", s.id, input, undefined, `sub:${crypto.randomUUID()}`);
      const forced = mode === "live" ? undefined : "shadow";
      if (!wait) {
        await p.enqueue({ eventId: ev.id, automationId: automationId(s.id), ...(forced ? { mode: forced } : {}) });
        return {};
      }
      if (depth >= MAX_DEPTH) throw new Error(`Subscenarios nested more than ${MAX_DEPTH} deep`);
      let returned: unknown;
      const a = scenarioAutomation(s, services(p, depth + 1), (v) => (returned = v));
      const event = (await p.store.getEvent(ev.id))!;
      const res = await runAutomation(a, event, p.deps, forced);
      if (res.status === "error") throw new Error(`Subscenario ${s.name} failed: ${res.error?.message}`);
      return returned ?? {};
    },
  };
  return self;
}

/** A static automation, or a saved scenario ("scn:<id>"). */
export async function resolveAutomation(p: Platform, id: string): Promise<Automation | undefined> {
  const a = byId(id);
  if (a) return a;
  if (!id.startsWith("scn:")) return undefined;
  const s = await p.scenarios.getScenario(id.slice(4));
  return s && !s.archived ? scenarioAutomation(s, services(p)) : undefined;
}

/**
 * /hook/<path>: the webhook of a saved scenario. While the scenario is not live and it came from
 * Make, the call is relayed to its Make webhook (Make keeps answering) and, in shadow mode, the
 * scenario runs alongside without outside effects.
 */
export async function handleHook(p: Platform, req: Request, hook: string): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const s = await p.scenarios.scenarioByHook(hook);
  if (!s) return jsonResponse(404, { ok: false, reason: "unknown webhook" }, CORS);
  const a = scenarioAutomation(s, services(p));
  const trigger = s.blueprint.flow[0]?.module ?? "";
  const url = new URL(req.url);
  const raw = req.method === "GET" ? "" : await req.text();
  const contentType = req.headers.get("Content-Type") ?? "";

  if (isPlatformHook(hook)) return platformHook(p, req, s, a, raw, contentType, url);

  let payload: unknown = parsePayload(raw, contentType, url.searchParams);
  let idem = `hook:${crypto.randomUUID()}`;
  if (trigger.startsWith("telegram:")) {
    if (req.headers.get("X-Telegram-Bot-Api-Secret-Token") !== p.env.TELEGRAM_WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
    payload = JSON.parse(raw);
    idem = `tg:${hook}:${(payload as any).update_id}`;
  }
  const ev = await store(p, "hook", s.id, payload, raw, idem);
  if (ev.duplicate) return new Response("ok");

  const mode = await resolveMode(p.deps, a);
  const relayUrl = s.relaySecret ? (await loadSecrets(p))[s.relaySecret] : undefined;
  if (mode !== "live" && relayUrl) {
    if (mode === "shadow") p.waitUntil(p.enqueue({ eventId: ev.id, automationId: a.id }));
    return relay(p, relayUrl, req.method, url.search, contentType || null, raw);
  }
  if (mode === "off") return new Response("Accepted", { status: 200, headers: CORS });
  if (!a.sync) {
    await p.enqueue({ eventId: ev.id, automationId: a.id });
    return new Response(trigger.startsWith("telegram:") ? "ok" : "Accepted", { status: 200, headers: CORS });
  }
  return runInline(p, a, ev.id);
}

/**
 * A call from The Coach Architect platform ("<pack>/<flow>" paths). It must be signed, it is never
 * relayed to Make, a repeated Idempotency-Key counts as done, and the answer is 2xx only once the
 * run is accepted (queued); otherwise the platform retries and shows the failure.
 */
async function platformHook(p: Platform, req: Request, s: Scenario, a: Automation, raw: string, contentType: string, url: URL): Promise<Response> {
  if (req.method !== "POST") return jsonResponse(405, { ok: false, reason: "POST only" });
  const v = await verifySigned(p.env.KEYSTONE_SHARED_SECRET, req.headers, raw);
  if (!v.ok) return jsonResponse(v.reason === "not configured" ? 503 : 401, { ok: false, reason: v.reason });
  const mode = await resolveMode(p.deps, a);
  if (mode === "off") return jsonResponse(503, { ok: false, reason: "flow is switched off" });
  const key = req.headers.get("Idempotency-Key")?.trim().slice(0, 200);
  const ev = await store(p, "hook", s.id, parsePayload(raw, contentType, url.searchParams), raw, key ? `platform:${s.hook}:${key}` : `platform:${crypto.randomUUID()}`);
  if (ev.duplicate) return jsonResponse(200, { ok: true, duplicate: true, mode });
  await p.enqueue({ eventId: ev.id, automationId: a.id });
  return jsonResponse(202, { ok: true, accepted: true, mode });
}

/** Every minute: start the scheduled scenarios that are due and set their next run. */
export async function handleSchedule(p: Platform, now: Date): Promise<number> {
  let started = 0;
  for (const s of await p.scenarios.dueScenarios(now)) {
    const due = s.nextRunAt!;
    await p.scenarios.setNextRun(s.id, nextRun(s.schedule, now, s.tz)?.toISOString() ?? null);
    const ev = await store(p, "schedule", s.id, { scheduledFor: due }, undefined, `sched:${s.id}:${due}`);
    if (!ev.duplicate) {
      await p.enqueue({ eventId: ev.id, automationId: automationId(s.id) });
      started++;
    }
  }
  return started;
}
