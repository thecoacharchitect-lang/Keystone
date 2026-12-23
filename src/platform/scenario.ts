import type { Automation, SyncResponse } from "../engine/types";
import { runScenario } from "./interpreter";
import { isPlatformHook, WORKSPACE_ID } from "./keystone-link";
import type { FlowModule, Scenario, Services } from "./types";

export function* modulesOf(flow: FlowModule[]): Generator<FlowModule> {
  for (const m of flow) {
    yield m;
    for (const r of m.routes ?? []) yield* modulesOf(r.flow);
    yield* modulesOf(m.onerror ?? []);
  }
}

/** True when the caller waits for the reply (the scenario has a "Webhook response" module). */
export const repliesToCaller = (s: Scenario) => [...modulesOf(s.blueprint.flow)].some((m) => m.module === "gateway:WebhookRespond");

export const automationId = (scenarioId: string) => `scn:${scenarioId}`;

/**
 * A saved scenario as an engine automation, so it gets the same intake, queue, retries,
 * shadow mode and run log as everything else.
 */
export function scenarioAutomation(s: Scenario, services: Services, onReturn?: (v: unknown) => void): Automation {
  const sync = repliesToCaller(s);
  return {
    id: automationId(s.id),
    title: s.name,
    makeScenarioId: s.makeScenarioId ?? undefined,
    trigger: { source: "hook", name: s.hook ?? s.id },
    sync,
    async run(ctx, payload): Promise<SyncResponse | void> {
      // Only a signed platform call says which client a run is for; subscenarios inherit it.
      const ws = ctx.event.source === "hook" && s.hook && isPlatformHook(s.hook) ? (payload as { workspace_id?: unknown } | null)?.workspace_id : undefined;
      const forRun = typeof ws === "string" && WORKSPACE_ID.test(ws) && services.forWorkspace ? services.forWorkspace(ws) : services;
      const returned = await runScenario(ctx, s, payload, forRun);
      onReturn?.(returned);
      // Make answers "Accepted" when a scenario ends without a Webhook response module running.
      if (sync) return { status: 200, body: "Accepted", headers: { "Content-Type": "text/plain" } };
    },
  };
}
