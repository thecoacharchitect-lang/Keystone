import type { EngineEvent, Mode } from "./types";

export interface StoredStep {
  runId: string;
  seq: number;
  name: string;
  kind: "step" | "effect";
  status: "ok" | "planned" | "error";
  detail?: unknown;
  output?: unknown;
  error?: string;
  ms: number;
}

export interface RunRow {
  id: string;
  eventId: string;
  automationId: string;
  mode: Mode;
  status: "running" | "ok" | "skipped" | "error";
  attempt: number;
  error?: string;
  startedAt: string;
  finishedAt?: string;
}

/** Key-value records that replace Make data stores (alarms, bookings, enquiries). */
export interface RecordStore {
  get<T = any>(ns: string, key: string): Promise<T | null>;
  put(ns: string, key: string, data: unknown): Promise<void>;
  /** Writes many records in one request (bulk copies stay within the Worker's request limits). */
  putMany?(ns: string, rows: { key: string; data: unknown }[]): Promise<void>;
  /** Shallow-merge into an existing record; no-op when the record is missing. */
  update(ns: string, key: string, patch: Record<string, unknown>): Promise<void>;
  delete(ns: string, key: string): Promise<void>;
  exists(ns: string, key: string): Promise<boolean>;
  list<T = any>(ns: string): Promise<{ key: string; data: T }[]>;
}

export interface Store {
  /** Stores the event once. `duplicate` is true when the idempotency key was seen before. */
  insertEvent(e: Omit<EngineEvent, "id">, idempotencyKey: string): Promise<{ id: string; duplicate: boolean }>;
  getEvent(id: string): Promise<EngineEvent | null>;
  getMode(automationId: string): Promise<Mode | null>;
  setMode(automationId: string, mode: Mode): Promise<void>;
  startRun(eventId: string, automationId: string, mode: Mode): Promise<RunRow>;
  finishRun(runId: string, status: RunRow["status"], error?: string): Promise<void>;
  addStep(step: StoredStep): Promise<void>;
  /** Successful steps from earlier attempts of the same event + automation, by step name. */
  completedSteps(eventId: string, automationId: string): Promise<Map<string, StoredStep>>;
  listRuns(filter: { status?: string; automationId?: string; limit?: number }): Promise<RunRow[]>;
  getRunSteps(runId: string): Promise<StoredStep[]>;
  getRun(runId: string): Promise<RunRow | null>;
  records: RecordStore;
}

const uid = () => crypto.randomUUID();

/** In-memory store for tests and local runs. */
export class MemoryStore implements Store {
  events = new Map<string, EngineEvent>();
  idem = new Map<string, string>();
  modes = new Map<string, Mode>();
  runs = new Map<string, RunRow>();
  steps: StoredStep[] = [];
  data = new Map<string, Map<string, unknown>>();

  async insertEvent(e: Omit<EngineEvent, "id">, key: string) {
    const seen = this.idem.get(key);
    if (seen) return { id: seen, duplicate: true };
    const id = uid();
    this.events.set(id, { ...e, id });
    this.idem.set(key, id);
    return { id, duplicate: false };
  }
  async getEvent(id: string) {
    return this.events.get(id) ?? null;
  }
  async getMode(a: string) {
    return this.modes.get(a) ?? null;
  }
  async setMode(a: string, m: Mode) {
    this.modes.set(a, m);
  }
  async startRun(eventId: string, automationId: string, mode: Mode) {
    const attempt = [...this.runs.values()].filter((r) => r.eventId === eventId && r.automationId === automationId).length + 1;
    const run: RunRow = { id: uid(), eventId, automationId, mode, status: "running", attempt, startedAt: new Date().toISOString() };
    this.runs.set(run.id, run);
    return run;
  }
  async finishRun(id: string, status: RunRow["status"], error?: string) {
    const r = this.runs.get(id)!;
    Object.assign(r, { status, error, finishedAt: new Date().toISOString() });
  }
  async addStep(s: StoredStep) {
    this.steps.push(structuredClone(s));
  }
  async completedSteps(eventId: string, automationId: string) {
    const runIds = new Set([...this.runs.values()].filter((r) => r.eventId === eventId && r.automationId === automationId).map((r) => r.id));
    const out = new Map<string, StoredStep>();
    for (const s of this.steps) if (runIds.has(s.runId) && s.status !== "error") out.set(s.name, s);
    return out;
  }
  async listRuns(f: { status?: string; automationId?: string; limit?: number }) {
    return [...this.runs.values()]
      .filter((r) => (!f.status || r.status === f.status) && (!f.automationId || r.automationId === f.automationId))
      .reverse()
      .slice(0, f.limit ?? 50);
  }
  async getRunSteps(runId: string) {
    return this.steps.filter((s) => s.runId === runId);
  }
  async getRun(runId: string) {
    return this.runs.get(runId) ?? null;
  }
  records: RecordStore = {
    get: async (ns, key) => ((this.data.get(ns)?.get(key) as any) ?? null),
    put: async (ns, key, d) => {
      if (!this.data.has(ns)) this.data.set(ns, new Map());
      this.data.get(ns)!.set(key, structuredClone(d));
    },
    putMany: async (ns, rows) => {
      for (const r of rows) await this.records.put(ns, r.key, r.data);
    },
    update: async (ns, key, patch) => {
      const cur = this.data.get(ns)?.get(key);
      if (cur) this.data.get(ns)!.set(key, { ...(cur as object), ...patch });
    },
    delete: async (ns, key) => {
      this.data.get(ns)?.delete(key);
    },
    exists: async (ns, key) => this.data.get(ns)?.has(key) ?? false,
    list: async (ns) => [...(this.data.get(ns) ?? new Map()).entries()].map(([key, data]) => ({ key, data: data as any })),
  };
}

/** Supabase (Postgres) through its REST API, with the service role key. Tables: supabase/migrations. */
export class SupabaseStore implements Store {
  constructor(private url: string, private key: string, private f: typeof fetch = (...a) => fetch(...a)) {} // unbound fetch throws "Illegal invocation" on Workers

  private async req(path: string, init: RequestInit & { prefer?: string } = {}) {
    const headers: Record<string, string> = {
      apikey: this.key,
      Authorization: `Bearer ${this.key}`,
      "Content-Type": "application/json",
    };
    if (init.prefer) headers.Prefer = init.prefer;
    const res = await this.f(`${this.url}/rest/v1/${path}`, { ...init, headers });
    if (!res.ok) throw new Error(`Supabase ${init.method ?? "GET"} ${path.split("?")[0]}: ${res.status} ${await res.text()}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  async insertEvent(e: Omit<EngineEvent, "id">, key: string) {
    const rows = await this.req("events?on_conflict=idempotency_key", {
      method: "POST",
      prefer: "resolution=ignore-duplicates,return=representation",
      body: JSON.stringify({ idempotency_key: key, source: e.source, name: e.name, payload: e.payload, raw: e.raw ?? null, received_at: e.receivedAt }),
    });
    if (rows?.length) return { id: rows[0].id as string, duplicate: false };
    const seen = await this.req(`events?idempotency_key=eq.${encodeURIComponent(key)}&select=id`);
    return { id: seen[0].id as string, duplicate: true };
  }
  async getEvent(id: string) {
    const r = (await this.req(`events?id=eq.${id}&select=*`))[0];
    return r ? { id: r.id, source: r.source, name: r.name, payload: r.payload, raw: r.raw ?? undefined, receivedAt: r.received_at } : null;
  }
  async getMode(a: string) {
    const r = (await this.req(`automations?id=eq.${encodeURIComponent(a)}&select=mode`))[0];
    return (r?.mode as Mode) ?? null;
  }
  async setMode(a: string, mode: Mode) {
    await this.req("automations?on_conflict=id", { method: "POST", prefer: "resolution=merge-duplicates", body: JSON.stringify({ id: a, mode, updated_at: new Date().toISOString() }) });
  }
  async startRun(eventId: string, automationId: string, mode: Mode) {
    const prior = await this.req(`runs?event_id=eq.${eventId}&automation_id=eq.${encodeURIComponent(automationId)}&select=id`);
    const rows = await this.req("runs", {
      method: "POST",
      prefer: "return=representation",
      body: JSON.stringify({ event_id: eventId, automation_id: automationId, mode, status: "running", attempt: prior.length + 1 }),
    });
    return toRun(rows[0]);
  }
  async finishRun(id: string, status: RunRow["status"], error?: string) {
    await this.req(`runs?id=eq.${id}`, { method: "PATCH", body: JSON.stringify({ status, error: error ?? null, finished_at: new Date().toISOString() }) });
  }
  async addStep(s: StoredStep) {
    await this.req("run_steps", {
      method: "POST",
      body: JSON.stringify({ run_id: s.runId, seq: s.seq, name: s.name, kind: s.kind, status: s.status, detail: s.detail ?? null, output: s.output ?? null, error: s.error ?? null, ms: s.ms }),
    });
  }
  async completedSteps(eventId: string, automationId: string) {
    const rows = await this.req(
      `run_steps?select=*,runs!inner(event_id,automation_id)&runs.event_id=eq.${eventId}&runs.automation_id=eq.${encodeURIComponent(automationId)}&status=neq.error`,
    );
    const out = new Map<string, StoredStep>();
    for (const r of rows) out.set(r.name, toStep(r));
    return out;
  }
  async listRuns(f: { status?: string; automationId?: string; limit?: number }) {
    let q = `runs?select=*&order=started_at.desc&limit=${f.limit ?? 50}`;
    if (f.status) q += `&status=eq.${f.status}`;
    if (f.automationId) q += `&automation_id=eq.${encodeURIComponent(f.automationId)}`;
    return (await this.req(q)).map(toRun);
  }
  async getRunSteps(runId: string) {
    return (await this.req(`run_steps?run_id=eq.${runId}&order=seq`)).map(toStep);
  }
  async getRun(runId: string) {
    const r = (await this.req(`runs?id=eq.${runId}`))[0];
    return r ? toRun(r) : null;
  }
  records: RecordStore = {
    get: async (ns, key) => (await this.req(`records?ns=eq.${ns}&key=eq.${encodeURIComponent(key)}&select=data`))[0]?.data ?? null,
    put: async (ns, key, data) => {
      await this.req("records?on_conflict=ns,key", { method: "POST", prefer: "resolution=merge-duplicates", body: JSON.stringify({ ns, key, data, updated_at: new Date().toISOString() }) });
    },
    putMany: async (ns, rows) => {
      if (!rows.length) return;
      const at = new Date().toISOString();
      await this.req("records?on_conflict=ns,key", { method: "POST", prefer: "resolution=merge-duplicates", body: JSON.stringify(rows.map((r) => ({ ns, key: r.key, data: r.data, updated_at: at }))) });
    },
    update: async (ns, key, patch) => {
      const cur = await this.records.get(ns, key);
      if (cur) await this.records.put(ns, key, { ...cur, ...patch });
    },
    delete: async (ns, key) => {
      await this.req(`records?ns=eq.${ns}&key=eq.${encodeURIComponent(key)}`, { method: "DELETE" });
    },
    exists: async (ns, key) => (await this.req(`records?ns=eq.${ns}&key=eq.${encodeURIComponent(key)}&select=key`)).length > 0,
    list: async (ns) => (await this.req(`records?ns=eq.${ns}&select=key,data`)).map((r: any) => ({ key: r.key, data: r.data })),
  };
}

const toRun = (r: any): RunRow => ({
  id: r.id,
  eventId: r.event_id,
  automationId: r.automation_id,
  mode: r.mode,
  status: r.status,
  attempt: r.attempt,
  error: r.error ?? undefined,
  startedAt: r.started_at,
  finishedAt: r.finished_at ?? undefined,
});
const toStep = (r: any): StoredStep => ({
  runId: r.run_id,
  seq: r.seq,
  name: r.name,
  kind: r.kind,
  status: r.status,
  detail: r.detail ?? undefined,
  output: r.output ?? undefined,
  error: r.error ?? undefined,
  ms: r.ms,
});
