/**
 * The link with The Coach Architect platform (a separate Worker). Both directions are signed:
 *   X-Keystone-Timestamp  Unix seconds; anything more than 5 minutes off is refused
 *   X-Keystone-Signature  hex HMAC-SHA256 of "<timestamp>.<raw body>" with KEYSTONE_SHARED_SECRET
 * Platform → Keystone calls also carry Idempotency-Key: the same key on every retry of one call.
 */
import { timingSafeEqual } from "../connectors/razorpay";

export const MAX_SKEW_SECONDS = 300;

/** Hook paths the platform calls look like "<workspace pack>/<flow>", e.g. "traveleo/lead-welcome". */
export const isPlatformHook = (hook: string) => hook.includes("/");

/** A webhook path: one segment ("web-1-availability") or two for platform flows ("traveleo/quote-send"). */
export const HOOK_PATH = /^[a-z0-9][a-z0-9-]{0,63}(\/[a-z0-9][a-z0-9-]{0,63})?$/;

async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text)));
  return [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signature(secret: string, timestamp: string, rawBody: string): Promise<string> {
  return hmacHex(secret, `${timestamp}.${rawBody}`);
}

/** Headers for a signed call to the platform. */
export async function signedHeaders(secret: string, rawBody: string, now = Date.now()): Promise<Record<string, string>> {
  const ts = String(Math.floor(now / 1000));
  return { "X-Keystone-Timestamp": ts, "X-Keystone-Signature": await signature(secret, ts, rawBody) };
}

export type VerifyResult = { ok: true } | { ok: false; reason: "not configured" | "missing signature" | "stale timestamp" | "bad signature" };

/** Checks a signed call from the platform. */
export async function verifySigned(secret: string | undefined, headers: Headers, rawBody: string, now = Date.now()): Promise<VerifyResult> {
  if (!secret) return { ok: false, reason: "not configured" };
  const ts = headers.get("X-Keystone-Timestamp")?.trim() ?? "";
  const sig = headers.get("X-Keystone-Signature")?.trim().toLowerCase() ?? "";
  if (!ts || !sig) return { ok: false, reason: "missing signature" };
  if (!/^\d{1,12}$/.test(ts) || Math.abs(now / 1000 - Number(ts)) > MAX_SKEW_SECONDS) return { ok: false, reason: "stale timestamp" };
  return timingSafeEqual(await signature(secret, ts, rawBody), sig) ? { ok: true } : { ok: false, reason: "bad signature" };
}

/**
 * The calls Keystone may make to the platform, under {PLATFORM_URL}/keystone/w/<workspace_id>/.
 * Automations cannot delete records or decide approvals, so nothing else is allowed.
 */
export const PLATFORM_ENDPOINTS: RegExp[] = [
  /^leads$/,
  /^contacts\/upsert$/,
  /^activities$/,
  /^memberships\/[A-Za-z0-9_-]{1,80}\/(move|exit)$/,
  /^approvals$/,
  /^payments$/,
  /^metrics$/,
  /^notify$/,
];

export const isAllowedEndpoint = (endpoint: string) => PLATFORM_ENDPOINTS.some((r) => r.test(endpoint));

export const WORKSPACE_ID = /^[A-Za-z0-9_-]{1,80}$/;
