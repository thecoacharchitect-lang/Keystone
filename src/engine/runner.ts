import type { Env } from "../env";
import type { RecordStore, Store, StoredStep } from "./store";
import { SkipRun, type AlarmScheduler, type Automation, type Ctx, type EngineEvent, type Mode, type SyncResponse } from "./types";

export interface RunDeps {
  env: Env;
  store: Store;
  alarms: AlarmScheduler;
  fetch?: typeof fetch;
  /** Test hook: fixes "now". */
  clock?: () => Date;
  /** Called once when the automation replies to a waiting caller. */
  onRespond?: (r: SyncResponse) => void;
}

export interface RunResult {
  runId: string;
  status: "ok" | "skipped" | "error" | "off";
  response?: SyncResponse | void;
  error?: Error;
  steps: StoredStep[];
}

/** Automations in one group (e.g. the three Meeting Alarm parts) share one mode. */
export const modeKey = (a: Pick<Automation, "id" | "group">) => a.group ?? a.id;

export async function resolveMode(deps: Pick<RunDeps, "env" | "store">, a: Pick<Automation, "id" | "group">): Promise<Mode> {
  return (await deps.store.getMode(modeKey(a))) ?? deps.env.DEFAULT_MODE ?? "shadow";
}

type Logged = <T>(name: string, fn: () => Promise<T>) => Promise<T>;

/**
 * Shadow runs keep their records apart ("shadow:alarms" and so on), so a parallel run never
 * mixes with live data. Writes are logged as steps, so a retry does not repeat them.
 */
export function scopedRecords(r: RecordStore, mode: Mode, logged: Logged): RecordStore {
  const ns = (n: string) => (mode === "live" ? n : `shadow:${n}`);
  return {
    get: (n, k) => r.get(ns(n), k),
    exists: (n, k) => r.exists(ns(n), k),
    list: (n) => r.list(ns(n)),
    put: async (n, k, d) => void (await logged(`records.put ${n}`, async () => (await r.put(ns(n), k, d), { key: k }))),
    update: async (n, k, p) => void (await logged(`records.update ${n}`, async () => (await r.update(ns(n), k, p), { key: k }))),
    delete: async (n, k) => void (await logged(`records.delete ${n}`, async () => (await r.delete(ns(n), k), { key: k }))),
  };
}

/** Alarms set by a shadow run ring as shadow runs (and so only plan the Pushover call). */
export function scopedAlarms(a: AlarmScheduler, mode: Mode, logged: Logged): AlarmScheduler {
  const key = (k: string) => (mode === "live" ? k : `shadow:${k}`);
  return {
    set: async (k, at, p) => void (await logged("alarm.set", async () => (await a.set(key(k), at, { ...p, shadow: mode !== "live" }), { key: k, at: at.toISOString() }))),
    cancel: async (k) => void (await logged("alarm.cancel", async () => (await a.cancel(key(k)), { key: k }))),
  };
}

/**
 * Runs one automation for one event. Steps that succeeded in an earlier attempt of the same
 * event are not run again: their stored output is reused, so a retry never sends a message,
 * email or payment link twice.
 */
export async function runAutomation(a: Automation, event: EngineEvent, deps: RunDeps, modeOverride?: Mode): Promise<RunResult> {
  const mode = modeOverride ?? (await resolveMode(deps, a));
  if (mode === "off") return { runId: "", status: "off", steps: [] };

  const run = await deps.store.startRun(event.id, a.id, mode);
  const done = await deps.store.completedSteps(event.id, a.id);
  const steps: StoredStep[] = [];
  const seen = new Map<string, number>();
  let seq = 0;
  const now = deps.clock?.() ?? earliestStart(done) ?? new Date();

  const uniqueName = (name: string) => {
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name}#${n}`;
  };

  const record = async (s: Omit<StoredStep, "runId" | "seq">) => {
    const full = { ...s, runId: run.id, seq: ++seq };
    steps.push(full);
    await deps.store.addStep(full);
  };

  async function exec<T>(kind: "step" | "effect", rawName: string, detail: unknown, fn: () => Promise<T>, shadowResult?: T): Promise<T> {
    const name = uniqueName(rawName);
    const prior = done.get(name);
    if (prior && (prior.status === "ok" || (prior.status === "planned" && mode === "shadow"))) {
      await record({ name, kind, status: prior.status, detail, output: prior.output, ms: 0 });
      return prior.output as T;
    }
    const t0 = Date.now();
    if (kind === "effect" && mode !== "live") {
      await record({ name, kind, status: "planned", detail, output: shadowResult as unknown, ms: 0 });
      return shadowResult as T;
    }
    try {
      const out = await fn();
      await record({ name, kind, status: "ok", detail, output: jsonSafe(out), ms: Date.now() - t0 });
      return out;
    } catch (e) {
      await record({ name, kind, status: "error", detail, error: String((e as Error)?.message ?? e), ms: Date.now() - t0 });
      throw e;
    }
  }

  let replied: SyncResponse | undefined;
  const ctx: Ctx = {
    env: deps.env,
    mode,
    event,
    now,
    fetch: deps.fetch ?? ((...a: Parameters<typeof fetch>) => fetch(...a)), // keep fetch bound on Workers
    step: (name, fn) => exec("step", name, undefined, fn),
    effect: (name, detail, fn, shadowResult) => exec("effect", name, detail, fn, shadowResult),
    records: scopedRecords(deps.store.records, mode, (name, fn) => exec("step", name, undefined, fn)),
    alarms: scopedAlarms(deps.alarms, mode, (name, fn) => exec("step", name, undefined, fn)),
    log: (message, data) => console.log(`[${a.id}] ${message}`, data ?? ""),
    respond: (r) => {
      if (replied) return;
      replied = r;
      deps.onRespond?.(r);
    },
  };

  try {
    await ctx.step("_start", async () => now.toISOString());
    const returned = await a.run(ctx, event.payload);
    if (returned) ctx.respond(returned);
    const response = replied;
    await deps.store.finishRun(run.id, "ok");
    return { runId: run.id, status: "ok", response, steps };
  } catch (e) {
    if (e instanceof SkipRun) {
      await deps.store.finishRun(run.id, "skipped", e.message);
      return { runId: run.id, status: "skipped", response: replied, steps };
    }
    const err = e instanceof Error ? e : new Error(String(e));
    await deps.store.finishRun(run.id, "error", err.message);
    return { runId: run.id, status: "error", response: replied, error: err, steps };
  }
}

/** On a retry, "now" stays the time of the first attempt (stored as the "_start" step). */
function earliestStart(done: Map<string, StoredStep>): Date | undefined {
  const s = done.get("_start");
  return s ? new Date(String(s.output)) : undefined;
}

function jsonSafe(v: unknown): unknown {
  if (v === undefined) return null;
  try {
    return JSON.parse(JSON.stringify(v));
  } catch {
    return String(v);
  }
}
