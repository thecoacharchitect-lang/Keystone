/**
 * Admin API for the scenario platform (same bearer token as the engine admin):
 *   GET    /admin/scenarios                       list, with mode and next run
 *   GET    /admin/scenarios/<id>                  one scenario, its versions and setup check
 *   PUT    /admin/scenarios/<id>                  save (new version)
 *   DELETE /admin/scenarios/<id>                  archive
 *   POST   /admin/scenarios/<id>/run?mode=shadow  run now with the JSON body as the trigger bundle
 *   POST   /admin/scenarios/<id>/run?draft=1      run an unsaved draft {payload, blueprint} in shadow
 *   POST   /admin/import/make/<makeId>?data=1     import from Make (data=1 also copies data store records)
 *   GET    /admin/connections                     list (no credentials)
 *   GET    /admin/connections/needed              connections scenarios use that are not added yet
 *   PUT    /admin/connections/<id>                {app, label, secret:{...}, config:{...}}
 *   POST   /admin/oauth/google                    {id, label, kind}: Google sign-in URL for a connection
 *   GET    /admin/secrets                         names only
 *   PUT    /admin/secrets/<name>                  {value}
 *   GET    /admin/data-stores[/<id>]              data stores, or one store's records
 *   POST   /admin/draft                           {description}: Claude drafts a scenario, saved switched off
 *   GET    /admin/catalog                         the modules a scenario can use
 */
import type { Platform } from "../engine/intake";
import { store as storeEvent } from "../engine/intake";
import { resolveMode, runAutomation } from "../engine/runner";
import type { Mode } from "../engine/types";
import { CATALOG, fieldsOf } from "./catalog";
import { encrypt } from "./crypto";
import { HOOK_PATH, isPlatformHook } from "./keystone-link";
import { startGoogle } from "./oauth-google";
import { draftScenario } from "./draft";
import { services } from "./host";
import { TRIGGERS } from "./interpreter";
import { slug } from "./importer";
import { importFromMake, withNextRun } from "./make-import";
import { MODULES } from "./modules";
import { automationId, modulesOf, scenarioAutomation } from "./scenario";
import type { Blueprint, Scenario } from "./types";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body, null, 2), { status, headers: { "Content-Type": "application/json" } });
const MODES: Mode[] = ["live", "shadow", "off"];
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** What a scenario still needs before it can run: modules, connections, secrets. */
export async function setupCheck(p: Platform, bp: Blueprint, hook?: string | null) {
  const unsupported = new Set<string>();
  const connIds = new Set<string>();
  for (const m of modulesOf(bp.flow ?? [])) {
    if (!MODULES[m.module] && !TRIGGERS.has(m.module)) unsupported.add(m.module);
    const c = m.parameters?.__IMTCONN__ ?? m.parameters?.__IMTKEY__ ?? m.parameters?.apiKeyAccount ?? m.parameters?.apiKeyCredential;
    if (c !== undefined && c !== null && c !== "") connIds.add(String(c));
  }
  const have = new Set((await p.scenarios.listConnections()).map((c) => c.id));
  const secretRefs = new Set([...JSON.stringify(bp.flow ?? []).matchAll(/secret\.([a-z0-9_]+)/g)].map((m) => m[1]));
  const secrets = new Set(await p.scenarios.secretNames());
  // Worker secrets (set in Cloudflare, not in Keystone) that some modules and platform hooks need.
  const needEnv = new Set<keyof Platform["env"]>();
  for (const m of modulesOf(bp.flow ?? [])) {
    if (m.module.startsWith("anthropic-claude:") && !m.parameters?.__IMTCONN__) needEnv.add("ANTHROPIC_API_KEY");
    if (m.module === "tca-platform:call") (needEnv.add("PLATFORM_URL"), needEnv.add("KEYSTONE_SHARED_SECRET"));
  }
  if (hook && isPlatformHook(hook)) needEnv.add("KEYSTONE_SHARED_SECRET");
  const missingWorkerSecrets = [...needEnv].filter((k) => !p.env[k]).map(String);
  return {
    ready: !unsupported.size && [...connIds].every((c) => have.has(c) || c.startsWith("client:")) && [...secretRefs].every((s) => secrets.has(s)) && !missingWorkerSecrets.length,
    unsupportedModules: [...unsupported],
    missingConnections: [...connIds].filter((c) => !have.has(c) && !c.startsWith("client:")),
    missingSecrets: [...secretRefs].filter((s) => !secrets.has(s)),
    missingWorkerSecrets,
  };
}

export async function handlePlatformAdmin(p: Platform, req: Request, path: string[]): Promise<Response | null> {
  const url = new URL(req.url);
  const [what, id, action] = path;
  const m = req.method;

  if (what === "scenarios" && !id && m === "GET") {
    const list = await p.scenarios.listScenarios();
    const rows = await Promise.all(
      list.map(async (s) => ({
        id: s.id,
        name: s.name,
        mode: await resolveMode(p.deps, { id: automationId(s.id) }),
        modeKey: automationId(s.id),
        hook: s.hook,
        schedule: s.schedule,
        nextRunAt: s.nextRunAt,
        makeScenarioId: s.makeScenarioId,
        version: s.version,
        modules: [...modulesOf(s.blueprint.flow)].length,
        apps: [...new Set([...modulesOf(s.blueprint.flow)].map((x) => x.module.split(":")[0]))].filter((a) => a !== "builtin"),
      })),
    );
    return json(200, rows);
  }

  if (what === "scenarios" && id && !action && m === "GET") {
    const s = await p.scenarios.getScenario(id);
    if (!s) return json(404, { error: "not found" });
    return json(200, { scenario: s, mode: await resolveMode(p.deps, { id: automationId(s.id) }), versions: await p.scenarios.versions(id), setup: await setupCheck(p, s.blueprint, s.hook) });
  }

  if (what === "scenarios" && id && !action && m === "PUT") {
    if (!ID.test(id)) return json(400, { error: "id: lowercase letters, digits and dashes" });
    const body = (await req.json()) as Partial<Scenario> & { note?: string };
    if (!body.name || !Array.isArray(body.blueprint?.flow)) return json(400, { error: "name and blueprint.flow are required" });
    if (body.hook && !HOOK_PATH.test(body.hook)) return json(400, { error: "hook: lowercase letters, digits and dashes, with at most one / (pack/flow)" });
    const prev = await p.scenarios.getScenario(id);
    const s = withNextRun(
      {
        id,
        name: body.name,
        description: body.description,
        blueprint: body.blueprint,
        hook: body.hook ?? null,
        schedule: body.schedule ?? { type: "immediately" },
        tz: body.tz ?? "Asia/Kolkata",
        relaySecret: body.relaySecret ?? prev?.relaySecret ?? null,
        makeScenarioId: body.makeScenarioId ?? prev?.makeScenarioId ?? null,
        archived: false,
      },
      new Date(),
    );
    try {
      const saved = await p.scenarios.saveScenario(s, body.note);
      return json(200, { scenario: saved, setup: await setupCheck(p, saved.blueprint, saved.hook) });
    } catch (e) {
      return json(409, { error: (e as Error).message });
    }
  }

  if (what === "scenarios" && id && !action && m === "DELETE") {
    const s = await p.scenarios.getScenario(id);
    if (!s) return json(404, { error: "not found" });
    await p.scenarios.saveScenario({ ...s, archived: true, nextRunAt: null }, "archived");
    await p.store.setMode(automationId(id), "off");
    return json(200, { archived: id });
  }

  if (what === "scenarios" && id && action === "run" && m === "POST") {
    const s = await p.scenarios.getScenario(id);
    if (!s) return json(404, { error: "not found" });
    const draft = url.searchParams.get("draft") === "1";
    const mode = draft ? "shadow" : ((url.searchParams.get("mode") as Mode | null) ?? "shadow");
    if (!MODES.includes(mode) || mode === "off") return json(400, { error: "mode must be shadow or live" });
    let text = await req.text();
    let target = s;
    if (draft) {
      // An unsaved draft from the editor: { payload, blueprint }. Always shadow; nothing is saved.
      const body = text ? JSON.parse(text) : {};
      if (!Array.isArray(body.blueprint?.flow)) return json(400, { error: "blueprint.flow is required" });
      target = { ...s, blueprint: body.blueprint, schedule: body.schedule ?? s.schedule };
      text = JSON.stringify(body.payload ?? {});
    }
    const payload = text ? JSON.parse(text) : {};
    const ev = await storeEvent(p, "manual", s.id, payload, text, `manual:${crypto.randomUUID()}`);
    const event = (await p.store.getEvent(ev.id))!;
    const res = await runAutomation(scenarioAutomation(target, services(p)), event, p.deps, mode);
    return json(200, { runId: res.runId, status: res.status, error: res.error?.message, response: res.response, steps: res.steps });
  }

  if (what === "import" && id === "make" && action && m === "POST") {
    if (!/^\d+$/.test(action)) return json(400, { error: "Make scenario id must be a number" });
    const r = await importFromMake(p, Number(action), { copyData: url.searchParams.get("data") === "1" });
    return json(200, { ...r, setup: await setupCheck(p, r.scenario.blueprint, r.scenario.hook) });
  }

  if (what === "connections" && !id && m === "GET") return json(200, await p.scenarios.listConnections());
  if (what === "connections" && id === "needed" && m === "GET") {
    const [list, have] = await Promise.all([p.scenarios.listScenarios(), p.scenarios.listConnections()]);
    const known = new Set(have.map((c) => c.id));
    const need = new Map<string, { id: string; app: string; scenarios: string[] }>();
    for (const sc of list) {
      for (const mod of modulesOf(sc.blueprint.flow)) {
        const pr = (mod.parameters ?? {}) as Record<string, unknown>;
        const cid = pr.__IMTCONN__ ?? pr.__IMTKEY__ ?? pr.apiKeyAccount ?? pr.account;
        if (cid === undefined || cid === null || cid === "" || known.has(String(cid)) || String(cid).startsWith("client:")) continue;
        const e = need.get(String(cid)) ?? { id: String(cid), app: mod.module.split(":")[0], scenarios: [] };
        if (!e.scenarios.includes(sc.name)) e.scenarios.push(sc.name);
        need.set(String(cid), e);
      }
    }
    return json(200, [...need.values()]);
  }
  if (what === "connections" && id && m === "PUT") {
    const b = (await req.json()) as { app: string; label: string; secret: Record<string, string>; config?: Record<string, string> };
    if (!b.app || !b.label || !b.secret || typeof b.secret !== "object") return json(400, { error: "app, label and secret are required" });
    if ((await p.scenarios.getConnection(id))?.owner || id.startsWith("w-")) return json(409, { error: "that id belongs to a client's connection (manage it on the platform)" });
    await p.scenarios.putConnection({ id, app: b.app, label: b.label, config: b.config, secret: await encrypt(p.env.CONNECTIONS_KEY, JSON.stringify(b.secret)) });
    return json(200, { id, app: b.app, label: b.label });
  }

  if (what === "oauth" && id === "google" && m === "POST") return startGoogle(p, req);

  if (what === "secrets" && !id && m === "GET") return json(200, await p.scenarios.secretNames());
  if (what === "secrets" && id && m === "PUT") {
    if (!/^[a-z0-9_]{1,64}$/.test(id)) return json(400, { error: "name: lowercase letters, digits and _" });
    const { value } = (await req.json()) as { value: string };
    if (typeof value !== "string" || !value) return json(400, { error: "value is required" });
    await p.scenarios.putSecret(id, await encrypt(p.env.CONNECTIONS_KEY, value));
    return json(200, { name: id });
  }

  if (what === "catalog" && m === "GET") {
    const out: Record<string, unknown> = {};
    for (const [k, d] of Object.entries(CATALOG)) out[k] = { ...d, fields: fieldsOf(d), trigger: TRIGGERS.has(k), available: !!MODULES[k] || TRIGGERS.has(k) };
    return json(200, out);
  }

  if (what === "draft" && m === "POST") {
    const { description } = (await req.json()) as { description?: string };
    if (!description || description.trim().length < 10) return json(400, { error: "describe what the scenario should do" });
    let d;
    try {
      d = await draftScenario(p, description.trim());
    } catch (e) {
      return json(422, { error: (e as Error).message });
    }
    let id = slug(d.name);
    for (let k = 2; await p.scenarios.getScenario(id); k++) id = `${slug(d.name).slice(0, 36)}-${k}`;
    let hook = d.hook;
    if (hook && (await p.scenarios.scenarioByHook(hook))) hook = id;
    const saved = await p.scenarios.saveScenario(
      withNextRun({ id, name: d.name, description: description.trim(), blueprint: d.blueprint, hook, schedule: d.schedule, tz: "Asia/Kolkata", archived: false }, new Date()),
      "drafted by Claude",
    );
    await p.store.setMode(automationId(id), "off"); // a draft never runs until someone switches it on
    return json(200, { scenario: saved, notes: d.notes, setup: await setupCheck(p, saved.blueprint, saved.hook) });
  }

  if (what === "data-stores" && !id && m === "GET") return json(200, await p.scenarios.listDataStores());
  if (what === "data-stores" && id && m === "GET") return json(200, await p.store.records.list(`ds:${id}`));

  return null;
}
