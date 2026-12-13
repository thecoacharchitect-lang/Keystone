/**
 * Runs the importer over the Make blueprints saved in .private/bp/ and prints what each one
 * needs. Prints secret NAMES only, never values.  npx tsx scripts/import-check.ts
 */
import { readdirSync, readFileSync } from "node:fs";
import { importBlueprint } from "../src/platform/importer";

const dir = ".private/bp";
for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
  const d = JSON.parse(readFileSync(`${dir}/${f}`, "utf8"));
  const bp = d.blueprint ?? d;
  const r = importBlueprint({ blueprint: bp, scheduling: d.scheduling, makeScenarioId: Number(f.replace(".json", "")), hookUrl: null });
  console.log(`\n${f}  ${r.scenario.name}  →  id=${r.scenario.id} hook=${r.scenario.hook ?? "-"} schedule=${JSON.stringify(r.scenario.schedule)}`);
  for (const [k, v] of Object.entries(r.report)) if ((v as unknown[]).length) console.log(`  ${k}: ${JSON.stringify(v)}`);
}
