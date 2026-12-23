/**
 * Runs a saved scenario the way Make does:
 * - a bundle flows through the modules in order; a module that outputs several bundles
 *   runs the rest of the route once per bundle;
 * - a router runs every route whose filter passes, in order;
 * - a filter in front of a module stops that branch when it fails;
 * - an aggregator collects every bundle from its source module, then the flow carries on once;
 * - error handlers: Ignore (stop the branch quietly), Resume (carry on with a stand-in output),
 *   Break / Rollback (fail the run, so it is retried), Commit (stop quietly).
 * Every module call is a logged step; outside changes are effects, so shadow mode and
 * safe retries work for every scenario without extra code.
 */
import { CLIENT_SAFE } from "./client-connections";
import type { Ctx } from "../engine/types";
import { render, toText, toNum, type Scope } from "./expr";
import { passes } from "./filters";
import { MODULES } from "./modules";
import { ModuleError, type FlowModule, type ModuleIO, type RunState, type Scenario, type Services } from "./types";

type Bundles = Map<number, unknown>;
const STOP = Symbol("stop");

/** Modules that start a scenario: their output is the event that started the run. */
export const TRIGGERS = new Set([
  "gateway:CustomWebHook",
  "gateway:CustomMailHook",
  "telegram:WatchUpdates",
  "telegram:TriggerWatchUpdates",
  "whatsapp-business-cloud:watchEvents2",
  "razorpay:paymentcapturedresponse",
  "tally:watchNewResponse",
  "instagram-business:NewComment",
  "google-email:triggerWatchNewEmails",
  "scenario-service:StartSubscenario",
]);

/** Runs the scenario once for the trigger's bundle(s). Returns what a "Return output" module returned. */
export async function runScenario(ctx: Ctx, scenario: Scenario, trigger: unknown, services: Services): Promise<unknown> {
  const flow = scenario.blueprint.flow;
  const it = new Interpreter(ctx, scenario, services);
  if (!flow.length) return undefined;
  if (JSON.stringify(flow).includes("secret.")) it.secret = await services.secrets();
  if (TRIGGERS.has(flow[0].module)) {
    const bundles = Array.isArray(trigger) ? trigger : [trigger];
    for (const b of bundles) await it.runFlow(flow, 1, new Map([[flow[0].id, b]]));
  } else {
    await it.runFlow(flow, 0, new Map());
  }
  return it.state.returned;
}

class Interpreter {
  state: RunState = { vars: {} };
  secret: Record<string, string> = {};
  constructor(private ctx: Ctx, private scenario: Scenario, private services: Services) {}

  scope(b: Bundles): Scope {
    return {
      ref: (id) => b.get(id),
      now: this.ctx.now,
      tz: this.scenario.tz,
      vars: { ...this.state.vars, secret: this.secret, scenario: { id: this.scenario.id, name: this.scenario.name }, execution: { id: this.ctx.event.id } },
    };
  }

  /** The logged copy of a module's input, with secret values blanked out. */
  redact(v: unknown): unknown {
    const values = Object.values(this.secret).filter((x) => typeof x === "string" && x.length >= 6);
    if (!values.length) return v;
    let s = JSON.stringify(v);
    for (const x of values) s = s.split(JSON.stringify(x).slice(1, -1)).join("‹secret›");
    return JSON.parse(s);
  }

  /** Runs flow[i..]. With `until`, stops at that index and hands the bundles to `collect`. */
  async runFlow(flow: FlowModule[], i: number, b: Bundles, until?: number, collect?: Bundles[]): Promise<void> {
    for (let idx = i; idx < flow.length; idx++) {
      if (until !== undefined && idx === until) {
        collect!.push(b);
        return;
      }
      const m = flow[idx];
      if (m.filter && !passes(m.filter, this.scope(b))) return;
      const impl = MODULES[m.module];
      if (!impl) throw new Error(`Module ${m.module} is not available yet (step #${m.id})`);

      if (impl.special === "router") {
        for (const r of m.routes ?? []) await this.runFlow(r.flow, 0, b);
        return;
      }
      if (impl.special === "respond") {
        const input = render(m.mapper ?? {}, this.scope(b)) as any;
        const headers = Object.fromEntries((input.headers ?? []).map((h: any) => [h.key ?? h.name, toText(h.value)]));
        this.ctx.respond({ status: Number(input.status) || 200, body: typeof input.body === "string" ? input.body : toText(input.body), headers });
        continue;
      }
      if (impl.special === "aggregator") {
        // Reached without its source module before it on this route: aggregate this one bundle.
        b = with_(b, m.id, aggregate(m, [b], this.scope.bind(this)));
        continue;
      }
      if (impl.special === "ignore" || impl.special === "commit") return;
      if (impl.special === "break" || impl.special === "rollback") throw new Error(`Stopped by ${m.module} (step #${m.id})`);

      const out = await this.exec(m, b);
      if (out === STOP) return;

      const aggAt = flow.findIndex((x, j) => j > idx && MODULES[x.module]?.special === "aggregator" && Number(x.parameters?.feeder) === m.id);
      if (aggAt >= 0) {
        const collected: Bundles[] = [];
        for (const one of out) await this.runFlow(flow, idx + 1, with_(b, m.id, one), aggAt, collected);
        const agg = flow[aggAt];
        if (agg.filter && !passes(agg.filter, this.scope(b))) return;
        b = with_(b, agg.id, aggregate(agg, collected, this.scope.bind(this)));
        idx = aggAt;
        continue;
      }
      if (out.length === 1) {
        b = with_(b, m.id, out[0]);
        continue;
      }
      for (const one of out) await this.runFlow(flow, idx + 1, with_(b, m.id, one), until, collect);
      return;
    }
    if (until !== undefined) collect!.push(b);
  }

  /** Runs one module; returns its bundles, or STOP when an error handler ended the branch. */
  async exec(m: FlowModule, b: Bundles): Promise<unknown[] | typeof STOP> {
    const impl = MODULES[m.module]!;
    const scope = this.scope(b);
    const input = (render(m.mapper ?? {}, scope) ?? {}) as Record<string, any>;
    const params = (render(m.parameters ?? {}, scope) ?? {}) as Record<string, any>;
    const label = `#${m.id} ${m.module}`;
    const io: ModuleIO = {
      ctx: this.ctx,
      module: m,
      input,
      params,
      scope,
      scenario: this.scenario,
      label,
      state: this.state,
      services: this.services,
      connection: (id) => {
        const cid = id ?? params.__IMTCONN__ ?? params.__IMTKEY__ ?? params.apiKeyAccount ?? params.apiKeyCredential ?? params.basicAuthCredential ?? params.account;
        if (cid === undefined || cid === null || cid === "") throw new Error(`${label}: no connection set`);
        return this.services.connection(String(cid)).then((c) => {
          if (c.owner && !CLIENT_SAFE.has(m.module)) throw new Error(`${label}: this step may not use a client's connection`);
          return c;
        });
      },
    };
    let res: unknown;
    try {
      const isEffect = typeof impl.effect === "function" ? impl.effect(io) : !!impl.effect;
      res = impl.inline
        ? await impl.run(io)
        : isEffect
        ? await this.ctx.effect(label, this.redact(input), () => impl.run(io), impl.shadow ? impl.shadow(io) : {})
        : await this.ctx.step(label, () => impl.run(io));
    } catch (e) {
      if (!m.onerror?.length) throw e;
      return this.onError(m, e, b);
    }
    return bundles(res);
  }

  /**
   * Runs an error handler route: its modules (which may reply, send alerts, or route further),
   * then its closing directive decides what happens to the branch that failed.
   */
  async onError(m: FlowModule, e: unknown, b: Bundles): Promise<unknown[] | typeof STOP> {
    const failed = e instanceof ModuleError && e.output !== undefined ? e.output : { error: { message: String((e as Error)?.message ?? e) } };
    let hb = with_(b, m.id, failed);
    const route = m.onerror!;
    const last = route[route.length - 1];
    const directive = last && ["ignore", "resume", "break", "commit", "rollback"].includes(MODULES[last.module]?.special ?? "") ? last : undefined;
    const body = directive ? route.slice(0, -1) : route;
    let passed = true;
    if (body.length) {
      const ends: Bundles[] = [];
      await this.runFlow(body, 0, hb, body.length, ends);
      passed = ends.length > 0;
      if (ends.length) hb = ends[ends.length - 1];
    }
    if (!passed || !directive) return STOP;
    if (directive.filter && !passes(directive.filter, this.scope(hb))) return STOP;
    const kind = MODULES[directive.module]!.special;
    if (kind === "resume") return [render(directive.mapper ?? {}, this.scope(hb))];
    if (kind === "break" || kind === "rollback") throw e;
    return STOP;
  }

}

const with_ = (b: Bundles, id: number, v: unknown) => new Map(b).set(id, v);

/** Normalises what a module returned into a list of bundles, numbered like Make's. */
function bundles(res: unknown): unknown[] {
  if (res === undefined || res === null) return [{}];
  if (!Array.isArray(res)) return [res];
  return res.map((x, i) => (x && typeof x === "object" && !Array.isArray(x) ? { ...x, __IMTINDEX__: i + 1, __IMTLENGTH__: res.length } : x));
}

function aggregate(m: FlowModule, collected: Bundles[], scopeOf: (b: Bundles) => Scope): unknown {
  const kind = m.module;
  const items = collected.map((b) => render(m.mapper ?? {}, scopeOf(b)) as any);
  if (kind === "util:TextAggregator") {
    const sep = m.parameters?.rowSeparator === "other" ? m.parameters?.otherRowSeparator ?? "" : m.parameters?.rowSeparator ?? "";
    const rowSep = sep === "\\n" || sep === "newline" ? "\n" : sep === "tab" ? "\t" : sep;
    return { text: items.map((x) => toText(x.value)).join(rowSep) };
  }
  if (kind === "builtin:BasicAggregator") {
    // Each item holds the fields chosen from the source bundle.
    return { array: items, __IMTAGGLENGTH__: items.length };
  }
  if (kind === "util:NumericAggregator") {
    const ns = items.map((x) => toNum(x.value)).filter((n) => !isNaN(n));
    const fn = m.parameters?.function ?? "SUM";
    const r = fn === "COUNT" ? ns.length : fn === "AVG" ? ns.reduce((a, c) => a + c, 0) / (ns.length || 1) : fn === "MIN" ? Math.min(...ns) : fn === "MAX" ? Math.max(...ns) : ns.reduce((a, c) => a + c, 0);
    return { result: r };
  }
  if (kind === "json:AggregateToJSON") return { json: JSON.stringify(items) };
  return { array: items };
}

