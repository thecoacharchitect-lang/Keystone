import { CONFIG } from "../config";
import type { Ctx } from "../engine/types";
import { json } from "./http";

/** WhatsApp Cloud API template message from our own number. `template` is "name::lang". */
export function sendWhatsAppTemplate(ctx: Ctx, label: string, to: string, template: string, params: string[]) {
  const [name, lang] = template.split("::");
  const body = {
    messaging_product: "whatsapp",
    to,
    type: "template",
    template: { name, language: { code: lang }, components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }] },
  };
  return ctx.effect(
    label,
    { to, template, params },
    async () => {
      const r = await json<any>(ctx, "WhatsApp send", `https://graph.facebook.com/${CONFIG.WA_GRAPH_VERSION}/${CONFIG.WA_PHONE_NUMBER_ID}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${ctx.env.WHATSAPP_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      return { id: r.messages?.[0]?.id ?? null };
    },
    { id: "shadow_wa" },
  );
}

/** Pushover emergency alarm: repeats every 30 s for up to an hour until acknowledged. */
export function pushoverEmergency(ctx: Ctx, title: string, message: string) {
  return ctx.effect(
    "pushover.alarm",
    { title, message },
    async () => {
      await json(ctx, "Pushover", "https://api.pushover.net/1/messages.json", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          token: ctx.env.PUSHOVER_APP_TOKEN,
          user: ctx.env.PUSHOVER_USER_KEY,
          title,
          message,
          priority: "2",
          retry: "30",
          expire: "3600",
          sound: "persistent",
        }),
      });
      return true;
    },
    true,
  );
}

/** Writes a key to the Studio KV namespace (bind: and reelacct: keys the Studio pages read). */
export function kvPut(ctx: Ctx, key: string, value: string, opts: { ignoreErrors?: boolean } = {}) {
  return ctx.effect(
    `kv.put ${key.split(":")[0]}`,
    { key, value },
    async () => {
      try {
        await ctx.env.STUDIO_KV.put(key, value);
      } catch (e) {
        if (!opts.ignoreErrors) throw e;
        ctx.log("KV write failed, continuing (as Make did)", String(e));
      }
      return true;
    },
    true,
  );
}

/**
 * Pankaj's alert relay that Web 3 and Web 4 call today (a Make webhook that forwards text).
 * Kept until the alerts move to a bot of our own; skipped when not configured.
 */
export function notifyRelay(ctx: Ctx, text: string) {
  return ctx.effect(
    "notify.relay",
    { text },
    async () => {
      if (!ctx.env.MAKE_NOTIFY_HOOK_URL) return false;
      const res = await ctx.fetch(ctx.env.MAKE_NOTIFY_HOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ key: ctx.env.MAKE_NOTIFY_HOOK_KEY ?? "", text }),
      });
      return res.ok;
    },
    true,
  );
}

/** Starts a Make scenario with input data (used for MSM 2 until MSM moves). */
export function runMakeScenario(ctx: Ctx, label: string, scenarioId: number, data: Record<string, unknown>) {
  return ctx.effect(
    label,
    { scenarioId, data },
    async () => {
      if (!ctx.env.MAKE_API_TOKEN) throw new Error("MAKE_API_TOKEN not set: cannot start Make scenario " + scenarioId);
      await json(ctx, "Make run scenario", `${CONFIG.MAKE_API_BASE}/scenarios/${scenarioId}/run`, {
        method: "POST",
        headers: { Authorization: `Token ${ctx.env.MAKE_API_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ data, responsive: false }),
      });
      return true;
    },
    true,
  );
}

/** Fire-and-forget POST to a Make webhook; errors are ignored, as in Make. */
export function pingHook(ctx: Ctx, label: string, url: string | undefined, body: unknown) {
  return ctx.effect(
    label,
    { url: url ? "(set)" : "(not set)", body },
    async () => {
      if (!url) return false;
      try {
        const res = await ctx.fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
        return res.ok;
      } catch {
        return false;
      }
    },
    true,
  );
}
