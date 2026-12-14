/**
 * Pulls a scenario from Make (blueprint, schedule, webhook URL, data stores) and saves it here.
 * Uses the Make API token (MAKE_API_TOKEN); reads only, never changes anything in Make.
 */
import { CONFIG } from "../config";
import type { Platform } from "../engine/intake";
import { encrypt } from "./crypto";
import { importBlueprint, type ImportReport } from "./importer";
import { nextRun } from "./schedule";
import type { Scenario } from "./types";

async function make<T = any>(p: Platform, path: string): Promise<T> {
  if (!p.env.MAKE_API_TOKEN) throw new Error("MAKE_API_TOKEN is not set");
  const res = await p.fetch(`${CONFIG.MAKE_API_BASE}${path}`, { headers: { Authorization: `Token ${p.env.MAKE_API_TOKEN}` } });
  const text = await res.text();
  if (!res.ok) throw new Error(`Make API ${path.split("?")[0]}: ${res.status} ${text.slice(0, 200)}`);
  return JSON.parse(text) as T;
}

/** Make's API returns at most 100 data store records per page. */
const PAGE = 100;

export interface MakeImportResult {
  scenario: Scenario;
  report: ImportReport;
  dataStoresCopied: { id: string; name: string; records: number }[];
}

/** Saves a time-based scenario's first run time; event-driven ones have none. */
export function withNextRun<T extends Pick<Scenario, "schedule" | "tz">>(s: T, now: Date): T & { nextRunAt: string | null } {
  return { ...s, nextRunAt: nextRun(s.schedule, now, s.tz)?.toISOString() ?? null };
}

export async function importFromMake(p: Platform, makeId: number, opts: { copyData?: boolean; now?: Date } = {}): Promise<MakeImportResult> {
  const { scenario: meta } = await make<{ scenario: any }>(p, `/scenarios/${makeId}`);
  const { response } = await make<{ response: { blueprint: any; scheduling: any } }>(p, `/scenarios/${makeId}/blueprint`);
  const hookUrl = meta.hookId ? (await make<{ hook: { url: string } }>(p, `/hooks/${meta.hookId}`)).hook.url : null;
  const existing = await p.scenarios.scenarioByMakeId(makeId);

  const r = importBlueprint({
    blueprint: response.blueprint,
    scheduling: response.scheduling ?? meta.scheduling,
    makeScenarioId: makeId,
    name: meta.name,
    hookUrl,
    id: existing?.id,
  });

  for (const [name, value] of Object.entries(r.secrets)) await p.scenarios.putSecret(name, await encrypt(p.env.CONNECTIONS_KEY, value));

  // Credentials Make kept in a data store go to the secrets store; nothing else is copied from them.
  for (const s of r.report.secretsFromDataStores) {
    let hit: { key: string; data: any } | undefined;
    for (let offset = 0; !hit; offset += PAGE) {
      const rec = await make<{ records: { key: string; data: any }[] }>(p, `/data-stores/${s.dataStore}/data?pg[limit]=${PAGE}&pg[offset]=${offset}`);
      hit = rec.records.find((x) => x.key === s.key);
      if (rec.records.length < PAGE) break;
    }
    if (hit) await p.scenarios.putSecret(s.secret, await encrypt(p.env.CONNECTIONS_KEY, String(hit.data?.value ?? Object.values(hit.data ?? {})[0] ?? "")));
  }

  const copied: MakeImportResult["dataStoresCopied"] = [];
  const credentialStores = new Set(r.report.secretsFromDataStores.map((s) => s.dataStore));
  for (const ds of r.report.dataStores) {
    if (credentialStores.has(ds)) continue;
    const { dataStore } = await make<{ dataStore: { name: string } }>(p, `/data-stores/${ds}`);
    await p.scenarios.putDataStore({ id: ds, name: dataStore.name });
    if (!opts.copyData) continue;
    let n = 0;
    for (let offset = 0; ; offset += PAGE) {
      const page = await make<{ records: { key: string; data: unknown }[] }>(p, `/data-stores/${ds}/data?pg[limit]=${PAGE}&pg[offset]=${offset}`);
      const rows = page.records.map((x) => ({ key: x.key, data: x.data }));
      if (p.store.records.putMany) await p.store.records.putMany(`ds:${ds}`, rows);
      else for (const x of rows) await p.store.records.put(`ds:${ds}`, x.key, x.data);
      n += rows.length;
      if (page.records.length < PAGE) break;
    }
    copied.push({ id: ds, name: dataStore.name, records: n });
  }

  const saved = await p.scenarios.saveScenario(
    withNextRun({ ...r.scenario, description: meta.description || undefined, archived: false }, opts.now ?? new Date()),
    existing ? "re-imported from Make" : "imported from Make",
  );
  return { scenario: saved, report: r.report, dataStoresCopied: copied };
}
