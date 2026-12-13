/**
 * Make blueprint → saved scenario. The flow is kept exactly as Make has it (so formulas, filters,
 * routes and error handlers run unchanged); what changes:
 *  - secrets written inline in the blueprint (bot tokens in URLs, API keys in headers or bodies,
 *    Make webhook URLs) move to the encrypted secrets store and become {{secret.<name>}};
 *  - webhook-type triggers get a /hook/<path> of their own;
 *  - the report lists what has to be set up before the scenario can go live.
 */
import { MODULES } from "./modules";
import { TRIGGERS } from "./interpreter";
import { modulesOf } from "./scenario";
import type { Blueprint, FlowModule, Scenario, Schedule } from "./types";

export interface ImportInput {
  blueprint: Blueprint;
  scheduling?: Schedule | null;
  makeScenarioId?: number;
  name?: string;
  /** The scenario's Make webhook URL; calls are relayed there until the scenario is live. */
  hookUrl?: string | null;
  id?: string;
  tz?: string;
}

export interface ImportReport {
  /** Modules this platform cannot run yet. */
  unsupported: string[];
  /** Make connections used, to be connected again here (credentials do not leave Make). */
  connections: { id: string; modules: string[] }[];
  dataStores: string[];
  subscenarios: string[];
  /** Names of the secrets taken out of the blueprint (never their values). */
  secrets: string[];
  /** Credentials Make kept in a data store: copy each record's value into the named secret. */
  secretsFromDataStores: { dataStore: string; key: string; secret: string }[];
  warnings: string[];
}

export interface ImportResult {
  scenario: Omit<Scenario, "version">;
  secrets: Record<string, string>;
  report: ImportReport;
}

/** Triggers that Make runs on a schedule by polling; here they need an event source instead. */
const POLLING = new Set(["google-email:triggerWatchNewEmails", "google-sheets:watchRows", "google-drive:watchFilesInAFolder", "rss:TriggerGetFeed"]);
/** Triggers that call us (webhooks): the scenario runs as soon as the event arrives. */
const INSTANT = new Set([...TRIGGERS].filter((t) => !POLLING.has(t)));

export const slug = (s: string) =>
  s
    .split(/\s[(→]/)[0]
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "") || "scenario";

const TG_TOKEN = /(?<![0-9])(\d{8,10}):(AA[A-Za-z0-9_-]{30,})/g;
const MAKE_HOOK = /https:\/\/hook\.[a-z0-9]+\.make\.com\/[a-z0-9]{20,}/gi;
const SECRET_KEY = /^(token|user|api[-_]?key|apikey|key|secret|client[-_]?secret|password|pass|access[-_]?token|auth|x-api-key|authorization)$/i;
const CREDENTIAL = /key|secret|token|password/i;
const literal = (v: unknown): v is string => typeof v === "string" && v.length >= 12 && !v.includes("{{");
const looksSecret = (v: string) => /^(Bearer |Basic |Token )?[A-Za-z0-9_\-.:=+/]{16,}$/.test(v) && /\d/.test(v) && /[A-Za-z]/.test(v);

class Extractor {
  secrets: Record<string, string> = {};
  constructor(private prefix: string) {}

  private name(base: string, value: string): string {
    for (const [n, v] of Object.entries(this.secrets)) if (v === value) return n;
    const b = base.toLowerCase().replace(/[^a-z0-9_]+/g, "_");
    let n = b;
    for (let k = 2; this.secrets[n] !== undefined; k++) n = `${b}_${k}`;
    this.secrets[n] = value;
    return n;
  }
  ref = (n: string) => `{{secret.${n}}}`;

  /** Secrets that can be recognised wherever they appear. */
  text(s: string): string {
    s = s.replace(TG_TOKEN, (_m, bot, rest) => this.ref(this.name(`telegram_bot_${bot}`, `${bot}:${rest}`)));
    s = s.replace(MAKE_HOOK, (url) => this.ref(this.name(`make_hook_${url.split("/").pop()!.slice(0, 6)}`, url)));
    // ?token=...&key=... in URLs
    s = s.replace(/([?&])([A-Za-z_-]+)=([^&"\s{}]+)/g, (m, sep, k, v) => (SECRET_KEY.test(k) && literal(v) && looksSecret(v) ? `${sep}${k}=${this.ref(this.name(`${this.prefix}_${k}`, v))}` : m));
    // "token":"..." inside JSON text
    s = s.replace(/"([A-Za-z_-]+)"\s*:\s*"([^"{}]+)"/g, (m, k, v) => (SECRET_KEY.test(k) && literal(v) && looksSecret(v) ? `"${k}":"${this.ref(this.name(`${this.prefix}_${k}`, v))}"` : m));
    return s;
  }

  /** Walks a mapper: key/value lists (headers, form fields) and plain keys named like secrets. */
  walk(v: any, moduleId: number): any {
    if (typeof v === "string") return this.text(v);
    if (Array.isArray(v)) return v.map((x) => this.walk(x, moduleId));
    if (!v || typeof v !== "object") return v;
    const out: any = {};
    const pairKey = v.name ?? v.key;
    for (const [k, x] of Object.entries(v)) {
      if (k === "value" && typeof pairKey === "string" && SECRET_KEY.test(pairKey) && literal(x) && looksSecret(x)) {
        out[k] = this.ref(this.name(`${this.prefix}_${pairKey}`, x));
      } else if (SECRET_KEY.test(k) && literal(x) && looksSecret(x)) {
        out[k] = this.ref(this.name(`${this.prefix}_${k}`, x));
      } else out[k] = this.walk(x, moduleId);
    }
    return out;
  }
}

function mapFlow(flow: FlowModule[], f: (m: FlowModule) => FlowModule): FlowModule[] {
  return flow.map((m) => {
    const n = f(m);
    return {
      ...n,
      ...(m.routes ? { routes: m.routes.map((r) => ({ ...r, flow: mapFlow(r.flow, f) })) } : {}),
      ...(m.onerror ? { onerror: mapFlow(m.onerror, f) } : {}),
    };
  });
}

export function importBlueprint(input: ImportInput): ImportResult {
  const name = input.name ?? input.blueprint.name ?? `Make ${input.makeScenarioId ?? ""}`.trim();
  const id = input.id ?? slug(name);
  const ex = new Extractor(id.replace(/-/g, "_"));
  const fromDs: ImportReport["secretsFromDataStores"] = [];
  const flow = mapFlow(input.blueprint.flow, (m) => {
    const k = m.mapper?.key;
    if (m.module === "datastore:GetRecord" && typeof k === "string" && !k.includes("{{") && CREDENTIAL.test(k)) {
      // Same output shape ({{N.value}}), read from the encrypted secrets store instead.
      const secret = k.toLowerCase().replace(/[^a-z0-9_]+/g, "_");
      if (!fromDs.some((x) => x.secret === secret)) fromDs.push({ dataStore: String(m.parameters?.datastore), key: k, secret });
      return { ...m, module: "platform:GetSecret", parameters: {}, mapper: { value: `{{secret.${secret}}}` } };
    }
    return m;
  });
  const flow2 = mapFlow(flow, (m) => ({
    ...m,
    ...(m.mapper ? { mapper: ex.walk(m.mapper, m.id) } : {}),
    ...(m.parameters ? { parameters: ex.walk(m.parameters, m.id) } : {}),
    ...(m.filter ? { filter: ex.walk(m.filter, m.id) } : {}),
  }));

  const report: ImportReport = { unsupported: [], connections: [], dataStores: [], subscenarios: [], secrets: [], secretsFromDataStores: [], warnings: [] };
  const conns = new Map<string, Set<string>>();
  report.secretsFromDataStores = fromDs;
  for (const m of modulesOf(flow2)) {
    if (!MODULES[m.module] && !TRIGGERS.has(m.module) && !POLLING.has(m.module) && !report.unsupported.includes(m.module)) report.unsupported.push(m.module);
    const p = m.parameters ?? {};
    for (const k of ["__IMTCONN__", "__IMTKEY__", "apiKeyAccount", "apiKeyCredential", "basicAuthCredential", "account"]) {
      if (p[k] !== undefined && p[k] !== null && p[k] !== "" && typeof p[k] !== "boolean") {
        const cid = String(p[k]);
        if (!conns.has(cid)) conns.set(cid, new Set());
        conns.get(cid)!.add(m.module.split(":")[0]);
      }
    }
    if (p.datastore !== undefined && !report.dataStores.includes(String(p.datastore))) report.dataStores.push(String(p.datastore));
    if (m.module.startsWith("scenario-service:") && p.scenario && !report.subscenarios.includes(String(p.scenario).replace(/^SCN_/, "")))
      report.subscenarios.push(String(p.scenario).replace(/^SCN_/, ""));
    if (JSON.stringify(m.mapper ?? {}).includes("secret.make_hook_"))
      report.warnings.push(`Module #${m.id} calls a Make webhook: point it at the platform when that scenario moves.`);
  }
  report.connections = [...conns].map(([cid, apps]) => ({ id: cid, modules: [...apps] }));
  report.warnings = [...new Set(report.warnings)];

  const trigger = flow2[0]?.module;
  const instant = !!trigger && INSTANT.has(trigger);
  if (trigger && POLLING.has(trigger)) report.warnings.push(`Trigger ${trigger} polls in Make; it needs an event source here (for Gmail: push notifications).`);
  const sched = input.scheduling ? (({ maximum_runs_per_minute: _m, ...rest }) => rest)(input.scheduling as any) : { type: "on-demand" };
  const schedule: Schedule = instant ? { type: "immediately" } : (sched as Schedule);
  if (schedule.type === "indefinitely" && (schedule.interval ?? 0) < 3600)
    report.warnings.push(`Runs every ${Math.round((schedule.interval ?? 0) / 60)} min in Make; an event or exact-time alarm would be better (timed runs are a last resort).`);

  let relaySecret: string | null = null;
  if (input.hookUrl) {
    relaySecret = `relay_${id.replace(/-/g, "_")}`;
    ex.secrets[relaySecret] = input.hookUrl;
  }
  report.secrets = Object.keys(ex.secrets);

  return {
    scenario: {
      id,
      name,
      blueprint: { ...input.blueprint, flow: flow2 },
      hook: instant ? id : null,
      schedule,
      tz: input.tz ?? "Asia/Kolkata",
      relaySecret,
      makeScenarioId: input.makeScenarioId ?? null,
    },
    secrets: ex.secrets,
    report,
  };
}
