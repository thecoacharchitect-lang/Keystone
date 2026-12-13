import { CONFIG } from "../config";
import { appendRow } from "../connectors/google";
import { kvPut } from "../connectors/misc";
import { sendMessage } from "../connectors/telegram";
import { fmtIST } from "../engine/time";
import { SkipRun, type Automation } from "../engine/types";

const s = (v: unknown) => (v === undefined || v === null ? "" : String(v));
const has = (v: unknown) => v !== undefined && v !== null && v !== "";
const cut = (v: unknown, n: number) => s(v).slice(0, n);
const SERVICE: Record<string, string> = { brand: "Brand book", website: "Website", reel: "Reels", linkedin: "LinkedIn" };
const serviceName = (v: unknown) => SERVICE[s(v)] ?? s(v);

/** LG 1: trial and landing page leads → Leads sheet (+ Clients row and Studio key) + alert to Pankaj. */
export const leadCapture: Automation = {
  id: "lead-capture",
  title: "LG 1 · Lead capture",
  makeScenarioId: 8110463,
  trigger: { source: "web", name: "lead" },
  async run(ctx, _payload) {
    // The pages post a JSON text body; Make read it as raw text and parsed it.
    const raw = ctx.event.raw ?? "";
    if (!(raw.startsWith("{") && raw.includes("lead_id"))) throw new SkipRun("not a JSON body with a lead id");
    const b = JSON.parse(raw);
    const now = fmtIST(ctx.now, "YYYY-MM-DD HH:mm");
    const source = s(b.source) || "direct";
    const service = s(b.service) || "linkedin";

    await appendRow(ctx, "sheets.addLead", "Leads", {
      0: b.lead_id, 1: now, 2: source, 3: cut(b.name, 100), 4: cut(b.email, 120), 5: cut(b.whatsapp, 30), 6: cut(has(b.linkedin) ? b.linkedin : b.social, 200),
      8: has(b.client_id) ? "studio_opened" : "new", 9: service, 10: cut(b.campaign, 60), 11: cut(b.goal, 300), 13: s(b.client_id),
    });

    // Trial page lead (Telegram first)
    if (!has(b.client_id)) {
      await sendMessage(
        ctx,
        "tca",
        CONFIG.TCA_OWNER_CHAT,
        `NEW TRIAL LEAD (${source}${b.campaign ? ` / ${b.campaign}` : ""})\nService: ${service}\nName: ${s(b.name)}\nLinkedIn: ${s(b.linkedin)}\nEmail: ${s(b.email) || "-"}\nWhatsApp: ${s(b.whatsapp) || "-"}\nGoal: ${s(b.goal) || "-"}\nLead id: ${s(b.lead_id)}\n\nThey get their onboarding link automatically when they tap Start on Telegram.`,
        { label: "telegram.trialLead" },
      );
    }
    // Landing page lead (Studio first)
    if (has(b.client_id) && has(b.bind_code)) {
      const cid = s(b.client_id).toUpperCase();
      await appendRow(ctx, "sheets.addClient", "Clients", {
        0: cid, 1: b.bind_code, 3: "studio_started", 4: now, 11: cut(b.linkedin, 200), 13: cut(b.name, 100), 21: "lead",
        23: `Lead ${s(b.lead_id)} · ${serviceName(b.service)} · ${s(b.email)} · ${s(b.whatsapp)} · ${s(b.social)}${b.package ? ` · package ${b.package}` : ""}`,
      });
      await kvPut(ctx, `bind:${cid}`, s(b.bind_code), { ignoreErrors: true });
      await sendMessage(
        ctx,
        "tca",
        CONFIG.TCA_OWNER_CHAT,
        `🆕 NEW LEAD · ${serviceName(b.service)} (${source}${b.campaign ? ` / ${b.campaign}` : ""})\nName: ${s(b.name)}\nEmail: ${s(b.email) || "-"}\nWhatsApp: ${s(b.whatsapp) || "-"}\nProfile: ${s(b.social) || s(b.linkedin) || "-"}${b.package ? `\nPackage: ${b.package}` : ""}\nClient: ${cid} (lead ${s(b.lead_id)})\n\nTheir Studio is open now. You get the brief when they finish.`,
        { label: "telegram.studioLead" },
      );
    }
  },
};
