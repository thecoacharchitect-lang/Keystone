/** Built-in modules: flow control, variables, JSON, data stores, subscenarios. */
import { toNum, toText } from "../expr";
import { check } from "../filters";
import { ModuleError, type ModuleImpl, type ModuleIO } from "../types";

const marker = (special: ModuleImpl["special"]): ModuleImpl => ({ special, run: async () => ({}) });

/** Iterator: one bundle per item. Objects keep their fields; plain values come as { value }. */
export function itemsToBundles(arr: unknown): unknown[] {
  const list = Array.isArray(arr) ? arr : arr === undefined || arr === null || arr === "" ? [] : [arr];
  return list.map((x) => (x && typeof x === "object" && !Array.isArray(x) ? x : { value: x }));
}

const sleep = (io: ModuleIO, seconds: number) =>
  io.ctx.env.ENVIRONMENT === "test" ? Promise.resolve() : new Promise((r) => setTimeout(r, Math.min(Math.max(seconds, 0), 300) * 1000));

// ---------- data stores: kept as records in our database, namespace ds:<data store id> ----------
const dsNs = (io: ModuleIO) => `ds:${io.params.datastore}`;

function dsKey(io: ModuleIO): string {
  const k = io.input.key;
  if (k === undefined || k === null || k === "") throw new ModuleError(`${io.label}: no key`);
  return toText(k);
}

const datastore: Record<string, ModuleImpl> = {
  "datastore:GetRecord": {
    async run(io) {
      const data = await io.ctx.records.get(dsNs(io), dsKey(io));
      if (data === null) return io.input.returnWrapped ? { key: dsKey(io), data: null } : {};
      return io.input.returnWrapped ? { key: dsKey(io), data } : data;
    },
  },
  "datastore:ExistRecord": {
    async run(io) {
      return { exist: await io.ctx.records.exists(dsNs(io), dsKey(io)) };
    },
  },
  "datastore:SearchRecord": {
    async run(io) {
      const rows = await io.ctx.records.list(dsNs(io));
      const groups: { a: string; b?: unknown; o: string }[][] = io.input.filter ?? [];
      const field = (r: { key: string; data: any }, a: string) => (a === "key" ? r.key : r.data?.[a]);
      let hits = rows.filter((r) => !groups.length || groups.some((g) => g.every((c) => check(c.o, field(r, c.a), c.b))));
      const sort = io.input.sort as { field?: string; order?: string }[] | undefined;
      if (sort?.length && sort[0].field) {
        const f = sort[0].field, dir = sort[0].order === "desc" ? -1 : 1;
        hits = hits.sort((x, y) => (toText(field(x, f)) < toText(field(y, f)) ? -dir : toText(field(x, f)) > toText(field(y, f)) ? dir : 0));
      }
      const limit = toNum(io.input.limit);
      if (limit > 0) hits = hits.slice(0, limit);
      return hits.map((r) => ({ key: r.key, data: r.data }));
    },
  },
  "datastore:AddRecord": {
    async run(io) {
      const key = io.input.key === undefined || io.input.key === "" ? crypto.randomUUID() : toText(io.input.key);
      if (!io.input.overwrite && (await io.ctx.records.exists(dsNs(io), key))) throw new ModuleError(`${io.label}: record ${key} already exists`);
      await io.ctx.records.put(dsNs(io), key, io.input.data ?? {});
      return { key, data: io.input.data ?? {} };
    },
  },
  "datastore:UpdateRecord": {
    async run(io) {
      const key = dsKey(io);
      const old = await io.ctx.records.get(dsNs(io), key);
      if (old === null && !io.input.upsert) throw new ModuleError(`${io.label}: record ${key} not found`);
      const data = { ...(old ?? {}), ...(io.input.data ?? {}) };
      await io.ctx.records.put(dsNs(io), key, data);
      return { key, data };
    },
  },
  "datastore:DeleteRecord": {
    async run(io) {
      await io.ctx.records.delete(dsNs(io), dsKey(io));
      return {};
    },
  },
  "datastore:DeleteAll": {
    async run(io) {
      for (const r of await io.ctx.records.list(dsNs(io))) await io.ctx.records.delete(dsNs(io), r.key);
      return {};
    },
  },
  "datastore:CountRecords": {
    async run(io) {
      return { count: (await io.ctx.records.list(dsNs(io))).length };
    },
  },
};

function parseJson(io: ModuleIO, text: unknown): unknown {
  if (typeof text !== "string") return text ?? {};
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new ModuleError(`${io.label}: not valid JSON (${(e as Error).message})`);
  }
}

export const CORE: Record<string, ModuleImpl> = {
  // flow control
  "builtin:BasicRouter": marker("router"),
  "builtin:BasicAggregator": marker("aggregator"),
  "util:TextAggregator": marker("aggregator"),
  "util:NumericAggregator": marker("aggregator"),
  "json:AggregateToJSON": marker("aggregator"),
  "gateway:WebhookRespond": marker("respond"),
  "builtin:Ignore": marker("ignore"),
  "builtin:Resume": marker("resume"),
  "builtin:Break": marker("break"),
  "builtin:Commit": marker("commit"),
  "builtin:Rollback": marker("rollback"),
  "builtin:BasicFeeder": { run: async (io) => itemsToBundles(io.input.array) },
  "builtin:BasicRepeater": {
    async run(io) {
      const start = toNum(io.input.start ?? 1), n = toNum(io.input.repeats ?? 1), step = toNum(io.input.step ?? 1);
      return Array.from({ length: Math.max(0, Math.min(n, 10_000)) }, (_, k) => ({ i: start + k * step }));
    },
  },
  "util:FunctionSleep": {
    async run(io) {
      await sleep(io, toNum(io.input.duration ?? io.input.delay ?? 0));
      return {};
    },
  },

  // variables
  "util:SetVariables": {
    async run(io) {
      const out: Record<string, unknown> = {};
      for (const v of io.input.variables ?? []) out[v.name] = v.value;
      if (io.input.scope === "execution") Object.assign(io.state.vars, out);
      return out;
    },
  },
  "util:SetVariable2": {
    async run(io) {
      if (io.input.scope === "execution") io.state.vars[io.input.name] = io.input.value;
      return { [io.input.name]: io.input.value };
    },
  },
  "util:SetVariable": {
    async run(io) {
      return { [io.input.name]: io.input.value };
    },
  },
  "util:GetVariable2": { run: async (io) => ({ [io.input.name]: io.state.vars[io.input.name] }) },
  "util:GetVariables": {
    async run(io) {
      const names: string[] = (io.input.variables ?? []).map((v: any) => v.name ?? v);
      return Object.fromEntries(names.map((n) => [n, io.state.vars[n]]));
    },
  },
  "util:ComposeTransformer": { run: async (io) => ({ value: toText(io.input.value) }) },
  "util:Switcher": {
    async run(io) {
      const hit = (io.input.casesTable ?? []).find((c: any) => toText(c.pattern) === toText(io.input.input));
      return { output: hit ? hit.output : io.input.elseOutput ?? "" };
    },
  },

  // JSON
  "json:ParseJSON": {
    async run(io) {
      const v = parseJson(io, io.input.json);
      return Array.isArray(v) ? itemsToBundles(v) : v && typeof v === "object" ? v : { value: v };
    },
  },
  "json:TransformToJSON": { run: async (io) => ({ json: JSON.stringify(io.input.object ?? null) }) },
  "json:CreateJSON": {
    async run(io) {
      const { type: _t, ...fields } = io.input;
      return { json: JSON.stringify(fields) };
    },
  },

  // subscenarios
  /** Call a scenario: waits for its output unless the module says not to. */
  "scenario-service:CallSubscenario": {
    async run(io) {
      const r = await io.services.callScenario(scenarioRef(io.params.scenario), io.input.data ?? io.input, waitFor(io.params), io.ctx.mode);
      return r ?? {};
    },
  },
  "scenario-service:ReturnData": {
    async run(io) {
      io.state.returned = io.input.data ?? io.input;
      return {};
    },
  },

  /** A credential from the encrypted secrets store: mapper { value: "{{secret.name}}" }. Not logged. */
  "platform:GetSecret": { inline: true, run: async (io) => ({ value: io.input.value }) },

  ...datastore,
};

/** Make stores "wait for the result" as a yes/no parameter next to the scenario id. */
function waitFor(params: Record<string, any>): boolean {
  for (const k of ["shouldWaitForExecutionEnd", "waitForCompletion", "wait", "synchronous"]) if (typeof params[k] === "boolean") return params[k];
  const flags = Object.values(params).filter((v) => typeof v === "boolean");
  return flags.length === 1 ? (flags[0] as boolean) : true;
}

/** "SCN_7742430" → "7742430" (Make scenario id); our own ids pass through. */
export const scenarioRef = (v: unknown) => toText(v).replace(/^SCN_/, "");
