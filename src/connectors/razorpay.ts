import type { Ctx } from "../engine/types";
import { basicAuth, json } from "./http";

const API = "https://api.razorpay.com/v1";

export const keysSet = (ctx: Ctx) => !!ctx.env.RAZORPAY_KEY_ID && !ctx.env.RAZORPAY_KEY_ID.startsWith("PASTE") && !!ctx.env.RAZORPAY_KEY_SECRET;
const auth = (ctx: Ctx) => basicAuth(ctx.env.RAZORPAY_KEY_ID!, ctx.env.RAZORPAY_KEY_SECRET!);

export interface LinkRequest {
  amount: number; // paise
  description: string;
  notes: Record<string, string | number>;
}

/** Creates a payment link (same fields PY 1 sends from Make). */
export function createPaymentLink(ctx: Ctx, label: string, req: LinkRequest) {
  const body = {
    amount: req.amount,
    currency: "INR",
    accept_partial: false,
    description: req.description,
    notify: { sms: false, email: false },
    reminder_enable: false,
    notes: req.notes,
  };
  return ctx.effect(
    label,
    body,
    async () => {
      const r = await json<any>(ctx, "Razorpay create link", `${API}/payment_links`, {
        method: "POST",
        headers: { Authorization: auth(ctx), "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return { id: r.id as string, short_url: r.short_url as string, amount: r.amount as number };
    },
    { id: "plink_shadow", short_url: `https://rzp.io/shadow/${label}`, amount: req.amount },
  );
}

/** Reads a payment link back from Razorpay, to confirm it is really paid. */
export function getPaymentLink(ctx: Ctx, id: string) {
  return ctx.step("razorpay.getLink", () =>
    json<any>(ctx, "Razorpay get link", `${API}/payment_links/${encodeURIComponent(id)}`, { headers: { Authorization: auth(ctx) } }),
  );
}

/** Checks the X-Razorpay-Signature header: HMAC-SHA256 of the raw body with the webhook secret. */
export async function verifyWebhookSignature(rawBody: string, signature: string | null, secret: string): Promise<boolean> {
  if (!signature || !secret) return false;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const hex = [...mac].map((b) => b.toString(16).padStart(2, "0")).join("");
  return timingSafeEqual(hex, signature.trim().toLowerCase());
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
