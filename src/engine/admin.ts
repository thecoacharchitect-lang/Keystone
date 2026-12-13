import { AUTOMATIONS } from "../registry";
import { resolveAutomation } from "../platform/host";
import { timingSafeEqual } from "../connectors/razorpay";
import { modeKey, resolveMode, runAutomation } from "./runner";
import type { Platform } from "./intake";
import type { Mode } from "./types";
import { handlePlatformAdmin } from "../platform/admin";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body, null, 2), { status, headers: { "Content-Type": "application/json" } });
const MODES: Mode[] = ["live", "shadow", "off"];

/**
 * Admin API (bearer ADMIN_TOKEN). The dashboard with two-step login is built on top of it later.
 *   GET  /admin/automations                 automations with their modes
 *   PUT  /admin/modes/<key>   {"mode":...}  switch a group or automation live / shadow / off
 *   GET  /admin/runs?status=&automation=    recent runs
 *   GET  /admin/runs/<runId>                one run with its steps
 *   POST /admin/replay/<eventId>?automation=<id>&mode=<shadow|live>   run an event again
 */
export async function handleAdmin(p: Platform, req: Request, rawPath: string[]): Promise<Response> {
  let path: string[];
  try {
    path = rawPath.map(decodeURIComponent); // the dashboard encodes ids, e.g. scn%3Aweb-1 for scn:web-1
  } catch {
    return json(400, { error: "bad path" });
  }
  const auth = req.headers.get("Authorization") ?? "";
  if (!p.env.ADMIN_TOKEN || !timingSafeEqual(auth, `Bearer ${p.env.ADMIN_TOKEN}`)) return json(401, { error: "unauthorised" });
  const url = new URL(req.url);
  const [what, id] = path;

  if (what === "automations" && req.method === "GET") {
    const rows = await Promise.all(
      AUTOMATIONS.map(async (a) => ({ id: a.id, title: a.title, modeKey: modeKey(a), mode: await resolveMode(p.deps, a), trigger: a.trigger, makeScenarioId: a.makeScenarioId })),
    );
    return json(200, rows);
  }
  if (what === "modes" && id && req.method === "PUT") {
    const { mode } = (await req.json()) as { mode: Mode };
    if (!MODES.includes(mode)) return json(400, { error: "mode must be live, shadow or off" });
    const known = AUTOMATIONS.some((a) => modeKey(a) === id) || (id.startsWith("scn:") && !!(await p.scenarios.getScenario(id.slice(4))));
    if (!known) return json(404, { error: "unknown mode key" });
    await p.store.setMode(id, mode);
    return json(200, { key: id, mode });
  }
  if (what === "runs" && !id && req.method === "GET") {
    const runs = await p.store.listRuns({
      status: url.searchParams.get("status") ?? undefined,
      automationId: url.searchParams.get("automation") ?? undefined,
      limit: Number(url.searchParams.get("limit") ?? 50),
    });
    return json(200, runs);
  }
  if (what === "runs" && id && req.method === "GET") {
    const run = await p.store.getRun(id);
    if (!run) return json(404, { error: "not found" });
    return json(200, { run, steps: await p.store.getRunSteps(id) });
  }
  if (what === "replay" && id && req.method === "POST") {
    const a = await resolveAutomation(p, url.searchParams.get("automation") ?? "");
    const event = await p.store.getEvent(id);
    if (!a || !event) return json(404, { error: "unknown event or automation" });
    const m = url.searchParams.get("mode") as Mode | null;
    const res = await runAutomation(a, event, p.deps, m && MODES.includes(m) ? m : undefined);
    return json(200, { runId: res.runId, status: res.status, error: res.error?.message, response: res.response, steps: res.steps });
  }
  return (await handlePlatformAdmin(p, req, path)) ?? json(404, { error: "not found" });
}
