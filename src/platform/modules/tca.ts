/**
 * Calls from Keystone to The Coach Architect platform: POST {PLATFORM_URL}/keystone/w/<workspace>/<endpoint>,
 * signed with KEYSTONE_SHARED_SECRET. Only the endpoints the platform offers are allowed (no deletes,
 * no approval decisions). A shadow run plans the call instead of making it.
 */
import { toText } from "../expr";
import { isAllowedEndpoint, signedHeaders, WORKSPACE_ID } from "../keystone-link";
import { ModuleError, type ModuleImpl, type ModuleIO } from "../types";

const RETRY_WAITS_MS = [1000, 3000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function bodyText(io: ModuleIO): string {
  const b = io.input.body;
  if (b === undefined || b === null || b === "") return "{}";
  if (typeof b === "string") {
    try {
      JSON.parse(b);
    } catch {
      throw new ModuleError(`${io.label}: body is not valid JSON`);
    }
    return b;
  }
  return JSON.stringify(b);
}

export async function callPlatform(io: ModuleIO): Promise<{ statusCode: number; body: unknown }> {
  const env = io.ctx.env;
  if (!env.PLATFORM_URL || !env.KEYSTONE_SHARED_SECRET) throw new ModuleError(`${io.label}: PLATFORM_URL and KEYSTONE_SHARED_SECRET must be set`);
  const workspace = toText(io.input.workspace_id).trim();
  const endpoint = toText(io.input.endpoint).trim().replace(/^\/+|\/+$/g, "");
  if (!WORKSPACE_ID.test(workspace)) throw new ModuleError(`${io.label}: workspace_id is missing or invalid`);
  if (!isAllowedEndpoint(endpoint)) throw new ModuleError(`${io.label}: "${endpoint}" is not a platform call Keystone may make`);
  const url = `${env.PLATFORM_URL.replace(/\/+$/, "")}/keystone/w/${encodeURIComponent(workspace)}/${endpoint}`;
  const raw = bodyText(io);
  // Same key on every retry of this step, so the platform can tell a retry from a new call.
  const idem = `${io.ctx.event.id}:${io.scenario.id}:${io.module.id}`;

  let last = "";
  for (let attempt = 0; attempt <= RETRY_WAITS_MS.length; attempt++) {
    if (attempt) await sleep(RETRY_WAITS_MS[attempt - 1]);
    let res: Response;
    try {
      const headers = { "Content-Type": "application/json", "Idempotency-Key": idem, ...(await signedHeaders(env.KEYSTONE_SHARED_SECRET, raw)) };
      res = await io.ctx.fetch(url, { method: "POST", headers, body: raw });
    } catch (e) {
      last = `network error: ${String(e)}`;
      continue;
    }
    const text = await res.text();
    let body: unknown = text;
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      /* keep the text */
    }
    if (res.ok) return { statusCode: res.status, body };
    last = `HTTP ${res.status} ${text.slice(0, 300)}`;
    if (res.status < 500 && res.status !== 429) break; // the platform refused it: retrying won't help
  }
  throw new ModuleError(`${io.label}: platform call ${endpoint} failed (${last})`);
}

export const TCA: Record<string, ModuleImpl> = {
  "tca-platform:call": {
    effect: true,
    shadow: () => ({ statusCode: 200, body: {} }),
    run: callPlatform,
  },
};
