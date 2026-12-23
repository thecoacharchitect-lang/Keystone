import type { Scenario } from "./types";

/** A connection as stored: the secret part is sealed (AES-GCM). */
export interface StoredConnection {
  id: string;
  app: string;
  label: string;
  secret: string;
  config?: Record<string, string>;
  /** Platform workspace id when this is one client's connection; empty = agency connection. */
  owner?: string | null;
  status?: "ok" | "broken" | null;
  checked_at?: string | null;
  detail?: string | null;
}

export interface DataStoreInfo {
  id: string;
  name: string;
  structure?: unknown;
}

export interface PlatformStore {
  listScenarios(): Promise<Scenario[]>;
  getScenario(id: string): Promise<Scenario | null>;
  scenarioByHook(hook: string): Promise<Scenario | null>;
  scenarioByMakeId(makeId: number): Promise<Scenario | null>;
  /** Saves a new version (version = previous + 1) and keeps the old one in the history. */
  saveScenario(s: Omit<Scenario, "version">, note?: string): Promise<Scenario>;
  versions(id: string): Promise<{ version: number; note: string | null; createdAt: string }[]>;
  /** Scheduled scenarios whose next run is due. */
  dueScenarios(now: Date): Promise<Scenario[]>;
  setNextRun(id: string, at: string | null): Promise<void>;

  getConnection(id: string): Promise<StoredConnection | null>;
  putConnection(c: StoredConnection): Promise<void>;
  listConnections(): Promise<Omit<StoredConnection, "secret">[]>;
  deleteConnection(id: string): Promise<void>;

  /** name → sealed value */
  getSecrets(): Promise<Record<string, string>>;
  putSecret(name: string, sealed: string): Promise<void>;
  secretNames(): Promise<string[]>;

  listDataStores(): Promise<DataStoreInfo[]>;
  putDataStore(d: DataStoreInfo): Promise<void>;
}

export class MemoryPlatformStore implements PlatformStore {
  scenarios = new Map<string, Scenario>();
  history: { id: string; version: number; blueprint: unknown; note: string | null; createdAt: string }[] = [];
  connections = new Map<string, StoredConnection>();
  secrets = new Map<string, string>();
  dataStores = new Map<string, DataStoreInfo>();

  async listScenarios() {
    return [...this.scenarios.values()].filter((s) => !s.archived);
  }
  async getScenario(id: string) {
    return this.scenarios.get(id) ?? null;
  }
  async scenarioByHook(hook: string) {
    return [...this.scenarios.values()].find((s) => s.hook === hook && !s.archived) ?? null;
  }
  async scenarioByMakeId(makeId: number) {
    return [...this.scenarios.values()].find((s) => s.makeScenarioId === makeId) ?? null;
  }
  async saveScenario(s: Omit<Scenario, "version">, note?: string) {
    const clash = s.hook ? [...this.scenarios.values()].find((x) => x.hook === s.hook && x.id !== s.id) : undefined;
    if (clash) throw new Error(`Webhook path ${s.hook} is used by ${clash.id}`);
    const version = (this.scenarios.get(s.id)?.version ?? 0) + 1;
    const saved = { ...s, version } as Scenario;
    this.scenarios.set(s.id, saved);
    this.history.push({ id: s.id, version, blueprint: s.blueprint, note: note ?? null, createdAt: new Date().toISOString() });
    return saved;
  }
  async versions(id: string) {
    return this.history.filter((h) => h.id === id).map(({ version, note, createdAt }) => ({ version, note, createdAt }));
  }
  async dueScenarios(now: Date) {
    return [...this.scenarios.values()].filter((s) => !s.archived && s.nextRunAt && new Date(s.nextRunAt) <= now);
  }
  async setNextRun(id: string, at: string | null) {
    const s = this.scenarios.get(id);
    if (s) s.nextRunAt = at;
  }
  async getConnection(id: string) {
    return this.connections.get(id) ?? null;
  }
  async putConnection(c: StoredConnection) {
    this.connections.set(c.id, c);
  }
  async listConnections() {
    return [...this.connections.values()].map(({ secret: _s, ...rest }) => rest);
  }
  async deleteConnection(id: string) {
    this.connections.delete(id);
  }
  async getSecrets() {
    return Object.fromEntries(this.secrets);
  }
  async putSecret(name: string, sealed: string) {
    this.secrets.set(name, sealed);
  }
  async secretNames() {
    return [...this.secrets.keys()];
  }
  async listDataStores() {
    return [...this.dataStores.values()];
  }
  async putDataStore(d: DataStoreInfo) {
    this.dataStores.set(d.id, d);
  }
}

type Row = Record<string, any>;
const toScenario = (r: Row): Scenario => ({
  id: r.id,
  name: r.name,
  description: r.description ?? undefined,
  blueprint: r.blueprint,
  hook: r.hook,
  schedule: r.schedule,
  tz: r.tz,
  relaySecret: r.relay_secret,
  makeScenarioId: r.make_scenario_id,
  version: r.version,
  nextRunAt: r.next_run_at,
  archived: r.archived,
});

export class SupabasePlatformStore implements PlatformStore {
  constructor(private url: string, private key: string, private f: typeof fetch = (...a) => fetch(...a)) {} // unbound fetch throws "Illegal invocation" on Workers

  private async req(path: string, init: RequestInit & { prefer?: string } = {}) {
    const headers: Record<string, string> = { apikey: this.key, Authorization: `Bearer ${this.key}`, "Content-Type": "application/json" };
    if (init.prefer) headers.Prefer = init.prefer;
    const res = await this.f(`${this.url}/rest/v1/${path}`, { ...init, headers });
    if (!res.ok) throw new Error(`Supabase ${init.method ?? "GET"} ${path.split("?")[0]}: ${res.status} ${await res.text()}`);
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }
  private one = async (path: string) => ((await this.req(path)) as Row[])[0] ?? null;
  private upsert = (table: string, row: Row, conflict = "id") =>
    this.req(`${table}?on_conflict=${conflict}`, { method: "POST", prefer: "resolution=merge-duplicates", body: JSON.stringify(row) });

  async listScenarios() {
    return ((await this.req("scenarios?archived=is.false&select=*&order=name")) as Row[]).map(toScenario);
  }
  async getScenario(id: string) {
    const r = await this.one(`scenarios?id=eq.${encodeURIComponent(id)}&select=*`);
    return r ? toScenario(r) : null;
  }
  async scenarioByHook(hook: string) {
    const r = await this.one(`scenarios?hook=eq.${encodeURIComponent(hook)}&archived=is.false&select=*`);
    return r ? toScenario(r) : null;
  }
  async scenarioByMakeId(makeId: number) {
    const r = await this.one(`scenarios?make_scenario_id=eq.${makeId}&select=*`);
    return r ? toScenario(r) : null;
  }
  async saveScenario(s: Omit<Scenario, "version">, note?: string) {
    const prev = await this.one(`scenarios?id=eq.${encodeURIComponent(s.id)}&select=version`);
    const version = (prev?.version ?? 0) + 1;
    await this.upsert("scenarios", {
      id: s.id,
      name: s.name,
      description: s.description ?? null,
      blueprint: s.blueprint,
      hook: s.hook ?? null,
      schedule: s.schedule,
      tz: s.tz,
      relay_secret: s.relaySecret ?? null,
      make_scenario_id: s.makeScenarioId ?? null,
      version,
      next_run_at: s.nextRunAt ?? null,
      archived: s.archived ?? false,
      updated_at: new Date().toISOString(),
    });
    await this.req("scenario_versions", { method: "POST", body: JSON.stringify({ scenario_id: s.id, version, blueprint: s.blueprint, note: note ?? null }) });
    return { ...s, version } as Scenario;
  }
  async versions(id: string) {
    const rows = (await this.req(`scenario_versions?scenario_id=eq.${encodeURIComponent(id)}&select=version,note,created_at&order=version.desc`)) as Row[];
    return rows.map((r) => ({ version: r.version, note: r.note, createdAt: r.created_at }));
  }
  async dueScenarios(now: Date) {
    return ((await this.req(`scenarios?archived=is.false&next_run_at=lte.${encodeURIComponent(now.toISOString())}&select=*`)) as Row[]).map(toScenario);
  }
  async setNextRun(id: string, at: string | null) {
    await this.req(`scenarios?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify({ next_run_at: at }) });
  }
  async getConnection(id: string) {
    const r = await this.one(`connections?id=eq.${encodeURIComponent(id)}&select=*`);
    return r ? { id: r.id, app: r.app, label: r.label, secret: r.secret, config: r.config, owner: r.owner, status: r.status, checked_at: r.checked_at, detail: r.detail } : null;
  }
  async putConnection(c: StoredConnection) {
    await this.upsert("connections", { ...c, config: c.config ?? {}, updated_at: new Date().toISOString() });
  }
  async listConnections() {
    // select=* so the list keeps working whichever migrations have run; the sealed secret is dropped here.
    return ((await this.req("connections?select=*&order=app,label")) as Row[]).map(({ secret: _s, ...rest }) => rest) as Omit<StoredConnection, "secret">[];
  }
  async deleteConnection(id: string) {
    await this.req(`connections?id=eq.${encodeURIComponent(id)}`, { method: "DELETE" });
  }
  async getSecrets() {
    return Object.fromEntries(((await this.req("secrets?select=name,value")) as Row[]).map((r) => [r.name, r.value]));
  }
  async putSecret(name: string, sealed: string) {
    await this.upsert("secrets", { name, value: sealed, updated_at: new Date().toISOString() }, "name");
  }
  async secretNames() {
    return ((await this.req("secrets?select=name&order=name")) as Row[]).map((r) => r.name);
  }
  async listDataStores() {
    return (await this.req("data_stores?select=id,name,structure&order=name")) as DataStoreInfo[];
  }
  async putDataStore(d: DataStoreInfo) {
    await this.upsert("data_stores", d);
  }
}
