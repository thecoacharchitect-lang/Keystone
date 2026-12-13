/**
 * The Phase 1 Make blueprints, imported as saved scenarios, run on the same inputs as the
 * hand-written versions (web.test.ts, payments.test.ts, ...) and must give the same results.
 * The blueprints live in .private/ (not in git), so this suite only runs where they are.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MemoryStore } from "../src/engine/store";
import { importBlueprint } from "../src/platform/importer";
import { _clearTokens } from "../src/platform/modules/google";
import { scenarioAutomation } from "../src/platform/scenario";
import type { Scenario, Services } from "../src/platform/types";
import { clientRow, event, kv, run, tgTexts, type Call } from "./helpers";

const DIR = ".private/bp";
const have = existsSync(DIR);

const subcalls: unknown[] = [];

function load(makeId: number, secrets: Record<string, string> = {}) {
  const d = JSON.parse(readFileSync(`${DIR}/${makeId}.json`, "utf8"));
  const r = importBlueprint({ blueprint: d.blueprint ?? d, scheduling: d.scheduling, makeScenarioId: makeId });
  const s: Scenario = { ...r.scenario, version: 1 };
  const all = { ...r.secrets, ...secrets };
  const services: Services = {
    connection: async (id) => ({ id, app: "any", label: id, secret: { token: `BOT${id}`, refresh_token: "rt", api_key: "sk" } }),
    secrets: async () => all,
    callScenario: async (id, input, wait, mode) => (subcalls.push({ id, input, wait, mode }), {}),
  };
  return { scenario: s, report: r.report, automation: scenarioAutomation(s, services) };
}

/** Make hooks the scenarios call are pointed at a test URL. */
const TEST_SECRETS: Record<string, string> = {
  make_hook_oi6u1f: "https://hook.make.test/notify",
  make_hook_hejg62: "https://hook.make.test/py2",
  razorpay_key_id: "rzp_test_1",
  razorpay_key_secret: "rzpsecret",
};

const go = (makeId: number, payload: any, opts: Parameters<typeof run>[2], secrets: Record<string, string> = {}) => {
  _clearTokens();
  subcalls.length = 0;
  return run(load(makeId, { ...TEST_SECRETS, ...secrets }).automation, event("hook", String(makeId), payload), opts);
};

/** A "Search rows" reply: data rows only (the search starts below the header row). */
const rows = (sheet: string, r: string[][]) => [`'${sheet}'!A2`, () => ({ values: r })] as [string, any];
/** Keyboards go out as JSON or, from HTTP modules, as a form-encoded JSON string. */
const kbOf = (kb: any) => (typeof kb === "string" ? JSON.parse(kb) : kb);
const GROUP = "-100777";
const row = (cells: Record<number, string> = {}) => clientRow({ 0: "TCA7", 1: "key7", 2: "Starter", 13: "Asha Rao", 22: GROUP, ...cells });
let linkNo = 0;
const razorpayCreate = ["api.razorpay.com/v1/payment_links", (c: Call) => ({ id: `plink_${++linkNo}`, short_url: `https://rzp.io/l/${linkNo}`, amount: c.body.amount })] as [string, any];
const links = (calls: Call[]) => calls.filter((c) => c.url.endsWith("/v1/payment_links") && c.method === "POST").map((c) => c.body);
const writes = (calls: Call[]) =>
  calls
    .filter((c) => c.method === "POST" && c.url.includes("sheets.googleapis.com"))
    .map((c) => (c.url.includes(":append") ? { append: decodeURIComponent(c.url.split("/values/")[1].split("!")[0]).replace(/'/g, ""), row: c.body.values[0] } : { update: c.body.data }));
const kvPuts = (calls: Call[]) => Object.fromEntries(calls.filter((c) => c.url.includes("storage/kv")).map((c) => [decodeURIComponent(c.url.split("/values/")[1]), c.body]));

const NOW = "2027-01-05T04:30:00Z"; // Tue 5 Jan 2027, 10:00 IST

describe.skipIf(!have)("imported Phase 1 scenarios match the hand-written versions", () => {
  it("every Phase 1 scenario imports with all modules available", () => {
    for (const id of [7647678, 7647681, 7720785, 7869278, 7869287, 7869297, 7957088, 8110463, 8112599, 8112606]) expect(load(id).report.unsupported, String(id)).toEqual([]);
  });

  describe("Web 1 · availability", () => {
    it("returns busy slots for the next 22 days", async () => {
      const { res, calls } = await go(7869278, {}, { now: NOW, handlers: [["freeBusy", () => ({ calendars: { primary: { busy: [{ start: "a", end: "b" }] } } })]] });
      expect(res.response).toMatchObject({ status: 200 });
      expect(JSON.parse(res.response!.body)).toEqual({ busy: [{ start: "a", end: "b" }] });
      const fb = calls.find((c) => c.url.includes("freeBusy"))!;
      expect(fb.url).toBe("https://www.googleapis.com/calendar/v3/freeBusy");
      expect(new Date(fb.body.timeMin).toISOString()).toBe("2027-01-05T04:30:00.000Z");
      expect(new Date(fb.body.timeMax).toISOString()).toBe("2027-01-27T04:30:00.000Z");
    });
    it("answers an empty list on error", async () => {
      const { res } = await go(7869278, {}, { now: NOW, handlers: [["freeBusy", () => new Response("x", { status: 500 })]] });
      expect(res.response?.body).toBe('{"busy":[],"error":true}');
    });
  });

  describe("Web 2 · book a call", () => {
    const booking = (over: object = {}) => ({
      start: "2027-01-08T09:30:00.000Z",
      end: "2027-01-08T09:45:00.000Z",
      name: "meera shah",
      email: " meera@example.com ",
      whatsapp: "98765 43210",
      topic: "Burnout",
      note: "",
      consent: "on",
      website: "",
      ...over,
    });

    it("rejects a time outside the window or a bad form, without outside calls", async () => {
      const a = await go(7869287, booking({ start: "2027-01-08T02:30:00.000Z", end: "2027-01-08T02:45:00.000Z" }), { now: NOW });
      expect(a.res.response).toMatchObject({ status: 400, body: '{"ok":false,"reason":"invalid","win":"0","checks":"YYYYY"}' });
      const b = await go(7869287, booking({ website: "spam", consent: "" }), { now: NOW });
      expect(b.res.response?.body).toBe('{"ok":false,"reason":"invalid","win":"1","checks":"YYNNY"}');
      expect(a.outside.length + b.outside.length).toBe(0);
    });

    it("says taken when the calendar is busy", async () => {
      const { res } = await go(7869287, booking(), { now: NOW, handlers: [["freeBusy", () => ({ calendars: { primary: { busy: [{}] } } })]] });
      expect(res.response?.body).toBe('{"ok":false,"reason":"taken"}');
    });

    it("books: Meet event, alarms in the data store, alert, reply, email and WhatsApp", async () => {
      const store = new MemoryStore();
      const { res, calls } = await go(7869287, booking(), {
        now: NOW,
        store,
        handlers: [
          ["freeBusy", () => ({ calendars: { primary: { busy: [] } } })],
          ["calendar/v3/calendars/primary/events", () => ({ id: "ev42", hangoutLink: "https://meet.google.com/xyz" })],
          ["gmail.googleapis.com", () => ({ id: "m1" })],
          ["graph.facebook.com", () => ({ messages: [{ id: "w" }] })],
        ],
      });
      expect(res.status, res.error?.message).toBe("ok");
      expect(JSON.parse(res.response!.body)).toEqual({ ok: true, meet: "https://meet.google.com/xyz" });
      const ins = calls.find((c) => c.url.includes("/calendars/primary/events"))!;
      expect(ins.url).toContain("conferenceDataVersion=1");
      expect(ins.url).toContain("sendUpdates=all");
      expect(ins.body).toMatchObject({ summary: "Mindhood call · meera shah", attendees: [{ email: "meera@example.com" }] });
      expect(new Date(ins.body.start.dateTime).toISOString()).toBe("2027-01-08T09:30:00.000Z");
      // Make keeps the alarms in data store 199746 (Meeting Alarm 2 fires them) and the booking in 212729.
      expect((await store.records.list("ds:199746")).map((r) => r.key).sort()).toEqual(["web_ev42-15", "web_ev42-60"]);
      expect(await store.records.get("ds:212729", "web_ev42")).toMatchObject({ status: "BOOKED", meet_link: "https://meet.google.com/xyz" });
      const [alert] = tgTexts(calls);
      expect(alert.text).toContain("📞 Website call booked\n👤 meera shah\n📌 Burnout\n🕒 Fri, 08 Jan 2027, 3:00 PM (15 min)");
      expect(kbOf(alert.kb).inline_keyboard[0][0].callback_data).toBe("cancel:web_ev42"); // sent form-encoded, as Make does
      const mail = calls.find((c) => c.url.includes("gmail"))!;
      const mime = atob(mail.body.raw.replace(/-/g, "+").replace(/_/g, "/"));
      expect(mime).toContain("To: meera@example.com");
      const wa = calls.find((c) => c.url.includes("graph.facebook.com"))!;
      expect(wa.body.template.components[0].parameters.map((p: any) => p.text)).toEqual(["Meera", "Fri, 8 Jan, 3:00 PM", "https://meet.google.com/xyz"]);
    });
  });

  describe("Meeting Alarm 3 · daily summary", () => {
    it("lists today's meetings, or says there are none", async () => {
      const store = new MemoryStore();
      const put = (k: string, d: object) => store.records.put("ds:199746", k, d);
      await put("a-15", { lead: "15 minutes", meeting_time: "2027-01-05T09:30:00Z", title: "Review", location: "Zoom" });
      await put("a-60", { lead: "60 minutes", meeting_time: "2027-01-05T09:30:00Z", title: "Review", location: "Zoom" });
      await put("b-15", { lead: "15 minutes", meeting_time: "2027-01-06T09:30:00Z", title: "Tomorrow", location: "" });
      const { calls } = await go(7720785, {}, { now: NOW, store });
      const sent = calls.find((c) => c.url.includes("sendMessage"))!;
      expect(sent.body.chat_id).toBe("8310321386");
      expect(sent.body.text).toBe("📅 Today's meetings – Tue, 05 Jan\n\n🕒 3:00 PM – Review\n     📍 Zoom");
      const none = await go(7720785, {}, { now: NOW, store: new MemoryStore() });
      expect(none.calls.find((c) => c.url.includes("sendMessage"))!.body.text).toBe("📅 Today's meetings – Tue, 05 Jan\n\nNo meetings scheduled for the rest of today.");
    });
  });

  describe("Web 3 · enquiries", () => {
    it("records, alerts, replies and starts the ₹99 funnel", async () => {
      const store = new MemoryStore();
      const { res, calls } = await go(7869297, { name: "Ravi", email: "r@x.in", whatsapp: "9999999999", consent: "yes", updates: "on", programs: "Mind Sanitization", form: "program" }, { now: NOW, store, handlers: [["hook.make.test/notify", () => "Accepted"]] });
      expect(res.status, res.error?.message).toBe("ok");
      expect(res.response?.body).toBe('{"ok":true,"funnel":"YES"}');
      expect(await store.records.get("ds:212730", `enq_${new Date(NOW).getTime()}`)).toMatchObject({ funnel: "YES", updates: "YES", form: "program" });
      expect(JSON.stringify(calls.find((c) => c.url.includes("notify"))!.body)).toContain("🔔 Updates: YES · ₹99 funnel: YES");
      expect(subcalls).toEqual([{ id: "7742430", input: { name: "Ravi", phone: "9999999999", source: "website", consent: "yes" }, wait: false, mode: "live" }]);
    });
    it("rejects without consent", async () => {
      const { res, outside } = await go(7869297, { email: "a@b.c" }, { now: NOW });
      expect(res.response).toMatchObject({ status: 400, body: '{"ok":false,"reason":"invalid","checks":"NYY"}' });
      expect(outside).toHaveLength(0);
    });
  });

  describe("Web 4 · corporate quote", () => {
    const q = { name: "anita rao", email: "Anita@Acme.in", organisation: "Acme", design_name: "Calm Leaders", participants: "30", format: "spark", mode: "person", audience: "Senior leaders", consent: "on", programs: "P", outcomes: "O", challenges: "C" };
    it("prices like the hand-written version and emails one quotation per address", async () => {
      const store = new MemoryStore();
      const handlers: any = [["gmail", () => ({ id: "m" })], ["notify", () => "ok"]];
      const first = await go(7957088, q, { now: NOW, store, handlers });
      expect(first.res.status, first.res.error?.message).toBe("ok");
      expect(JSON.parse(first.res.response!.body)).toEqual({ ok: true, fee: 38000, ffee: "38,000", ref: "MQ-270105-1000" });
      expect(first.calls.filter((c) => c.url.includes("gmail"))).toHaveLength(1);
      const second = await go(7957088, q, { now: NOW, store, handlers });
      expect(second.res.response?.body).toBe('{"ok":false,"reason":"already"}');
      expect(second.outside).toHaveLength(0);
    });
    it("bigger groups and personal emails", async () => {
      const big = await go(7957088, { ...q, participants: "120", format: "two", mode: "hybrid", audience: "Managers" }, { now: NOW, handlers: [["gmail", () => ({ id: "m" })], ["notify", () => "ok"]] });
      expect(JSON.parse(big.res.response!.body)).toMatchObject({ fee: 220000, ffee: "2,20,000" });
      const gmail = await go(7957088, { ...q, email: "a@gmail.com" }, { now: NOW });
      expect(gmail.res.response?.body).toContain("YYYNYYY");
    });
  });

  describe("LG 1 · lead capture", () => {
    it("landing page lead: Leads row, Clients row, Studio key, alert", async () => {
      const body = JSON.stringify({ lead_id: "L1", name: "Asha", email: "a@x.in", client_id: "tca8", bind_code: "BC", service: "brand", source: "ads", campaign: "jan" });
      const { res, calls } = await go(8110463, { value: body }, { now: NOW, handlers: [["api.cloudflare.com", () => ({ success: true })]] });
      expect(res.status, res.error?.message).toBe("ok");
      const w = writes(calls);
      expect(w.map((x: any) => x.append)).toEqual(["Leads", "Clients"]);
      expect((w[0] as any).row.slice(0, 3)).toEqual(["L1", "2027-01-05 10:00", "ads"]);
      expect((w[1] as any).row[23]).toBe("Lead L1 · Brand book · a@x.in ·  · ");
      expect(kvPuts(calls)).toEqual({ "bind:TCA8": "BC" });
      expect(tgTexts(calls)[0].text.startsWith("🆕 NEW LEAD · Brand book (ads / jan)")).toBe(true);
    });
  });

  describe("PY 1 · payment link", () => {
    it("plan item: quarterly and yearly links with the discount, posted in the group", async () => {
      const { res, calls } = await go(8112599, { client_id: "TCA7", item: "continue" }, { now: NOW, handlers: [rows("Clients", [row({ 21: "paid", 40: "10" })]), razorpayCreate] });
      expect(res.status, res.error?.message).toBe("ok");
      expect(links(calls).map((l) => [l.amount, l.description, Number(l.notes.months)])).toEqual([
        [1349900, "Coach Architect Starter plan - 3 months", 3],
        [4319900, "Coach Architect Starter plan - 12 months", 12],
      ]);
      const msgs = tgTexts(calls);
      expect(msgs.map((m) => m.chat)).toEqual([GROUP, "846617254"]);
      expect(msgs[0].text).toContain("• Quarterly: Rs 13,499 for 3 months\n• Yearly: Rs 43,199 for 12 months (save 20%)\n\n🎁 Your special price is applied (10% off).");
    });
    it("brand item: Essentials and Book links; brand scope discount applies", async () => {
      const { calls } = await go(8112599, { client_id: "TCA7", item: "brand" }, { now: NOW, handlers: [rows("Clients", [row({ 40: "20", 42: "brand" })]), razorpayCreate] });
      expect(links(calls).map((l) => [l.amount, l.notes.item])).toEqual([
        [399900, "brand_essentials"],
        [559900, "brand_book"],
      ]);
      expect(tgTexts(calls)[0].text.startsWith("🎨 Brand Book\n")).toBe(true);
    });
    it("unknown item → Pankaj sends it by hand", async () => {
      const { calls } = await go(8112599, { client_id: "TCA7", item: "addon_x" }, { now: NOW, handlers: [rows("Clients", [row()])] });
      expect(tgTexts(calls)).toEqual([expect.objectContaining({ chat: "846617254", text: expect.stringContaining("PAYMENT LINK NEEDED (manual)\nClient: TCA7 (Asha Rao), plan Starter\nWants: addon_x") })]);
    });
    it("a failed link tells Pankaj and stops that branch", async () => {
      const { res, calls } = await go(8112599, { client_id: "TCA7", item: "continue" }, { now: NOW, handlers: [rows("Clients", [row({ 21: "paid" })]), ["api.razorpay.com", () => new Response('{"error":"bad key"}', { status: 401 })]] });
      expect(res.status).toBe("ok");
      expect(tgTexts(calls).map((m) => m.text.split("\n")[0])).toEqual(["PAYMENT LINK FAILED"]);
    });
    it("reel item before the free sample: Studio link and KV keys", async () => {
      const { calls } = await go(8112599, { client_id: "TCA7", item: "video" }, { now: NOW, handlers: [rows("Clients", [row({ 48: "", 49: "" })]), ["api.cloudflare.com", () => ({ success: true })]] });
      expect(kvPuts(calls)).toEqual({ "bind:TCA7": "key7", "reelacct:TCA7": { plan: "", left: 0, until: "", sample_used: false } });
      expect(kbOf(tgTexts(calls)[1].kb).inline_keyboard[0][0].url).toBe("https://coach-architect.pages.dev/reel/?c=TCA7&k=key7&n=Asha%20Rao");
    });
  });

  describe("PY 2 · payment received", () => {
    const paid = (item: string, notes: object = {}) => ({ event: "payment_link.paid", payload: { payment_link: { entity: { id: "plink_9", notes: { item, ...notes } } } } });
    const verified = (notes: object, amount = 1499900) => ["api.razorpay.com/v1/payment_links/plink_9", () => ({ id: "plink_9", status: "paid", amount_paid: amount, notes: { client_id: "TCA7", ...notes } })] as [string, any];

    it("LinkedIn plan: verifies, marks paid until +3 months, logs the payment, thanks and welcomes", async () => {
      const { res, calls } = await go(8112606, paid("continue"), { now: NOW, handlers: [verified({ plan: "Starter", months: 3 }), rows("Clients", [row({ 41: "", 40: "10" })]), ["hook.make.test/py2", () => "ok"]] });
      expect(res.status, res.error?.message).toBe("ok");
      const w = writes(calls);
      const upd = Object.fromEntries((w[0] as any).update.map((d: any) => [d.range.replace(/'/g, ""), d.values[0][0]]));
      expect(upd).toMatchObject({ "Clients!C2": "Starter", "Clients!D2": "active", "Clients!V2": "paid", "Clients!AM2": "2027-04-05", "Clients!AO2": "10" });
      expect(Object.keys(upd)).not.toContain("Clients!AP2"); // "" leaves the cell alone, as in Make
      expect(w[1]).toMatchObject({ append: "Payments" });
      expect((w[1] as any).row.map(String)).toEqual(["2027-01-05 10:00", "TCA7", "Asha Rao", "Starter", "3", "14999", "plink_9", "payment link", "2027-04-05", "first payment"]);
      expect(tgTexts(calls).map((m) => m.text.split("\n")[0])).toEqual(["✅ Payment received, thank you! Your Coach Architect Starter plan is active.", "🎉 Welcome aboard! To make your posts look and sound like you, please share these in the next 2 days:", "PAYMENT RECEIVED"]);
    });
    it("an unpaid or unverifiable link does nothing but alert", async () => {
      const { calls } = await go(8112606, paid("continue"), { now: NOW, handlers: [["api.razorpay.com", () => new Response("x", { status: 500 })]] });
      expect(tgTexts(calls)).toEqual([expect.objectContaining({ chat: "846617254", text: expect.stringContaining("PAYMENT WEBHOOK: could not verify payment link plink_9") })]);
    });
  });

  describe("Meeting Alarm 1 · intake", () => {
    const claude = (out: object) =>
      ["api.anthropic.com", () => ({ id: "msg_1", type: "message", role: "assistant", model: "m", content: [{ type: "text", text: "```json\n" + JSON.stringify(out) + "\n```" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } })] as [string, any];
    const msg = (chat: number, text: string, extra: object = {}) => ({ update_id: 1, message: { message_id: 5, chat: { id: chat }, from: { first_name: "Asha" }, text, ...extra } });

    it("saves a meeting: two alarms, confirmation with a cancel button", async () => {
      const store = new MemoryStore();
      const { res, calls } = await go(7647678, msg(8310321386, "Call with Ravi tomorrow 4pm"), {
        now: NOW,
        store,
        handlers: [claude({ action: "save", title: "Call with Ravi", start: "2027-01-06T16:00:00+05:30", location: "", reason: "" })],
      });
      expect(res.status, res.error?.message).toBe("ok");
      expect(calls.find((c) => c.url.includes("anthropic"))!.body.messages[0].content).toContain("Tuesday, 2027-01-05 10:00");
      const mid = "8310321386_5";
      const a60 = await store.records.get("ds:199746", `${mid}-60`);
      expect(a60).toMatchObject({ lead: "1 hour", chat_id: 8310321386 });
      expect(new Date(a60.alert_time).toISOString()).toBe("2027-01-06T09:30:00.000Z");
      expect(new Date((await store.records.get("ds:199746", `${mid}-15`)).alert_time).toISOString()).toBe("2027-01-06T10:15:00.000Z");
      const [t] = tgTexts(calls);
      expect(t.chat).toBe("8310321386");
      expect(t.text).toBe(
        `✅ Meeting saved (ID #${mid})\n📌 Call with Ravi\n🕒 Wed, 06 Jan 2027, 4:00 PM\n📍 -\n⏰ Alarms: 3:00 PM and 3:45 PM\n\n↩️ Reschedule: reply to this message with the new time\n❌ Cancel: tap the button below`,
      );
      expect(kbOf(t.kb).inline_keyboard[0][0].callback_data).toBe(`cancel:${mid}`);
    });

    it("not understood → explains; unknown chat → told its ID, without asking Claude", async () => {
      const a = await go(7647678, msg(8310321386, "hello"), { now: NOW, handlers: [claude({ action: "none", title: "", start: "", location: "", reason: "No date or time found." })] });
      expect(tgTexts(a.calls)[0].text).toBe("⚠️ No meeting saved. No date or time found.\nPaste a message with a clear date and time.");
      const b = await go(7647678, msg(555, "hi"), { now: NOW });
      expect(b.calls.some((c) => c.url.includes("anthropic"))).toBe(false);
      expect(tgTexts(b.calls)[0]).toMatchObject({ chat: "555", text: "🔒 You don't have access yet.\nYour chat ID: 555\nSend this ID to the bot owner." });
    });
  });

  describe("Meeting Alarm 2 · fire alarms", () => {
    it("rings due alarms on Pushover, sends the WhatsApp reminder for website calls, and clears them", async () => {
      const store = new MemoryStore();
      const ds = (k: string, d: object) => store.records.put("ds:199746", k, d);
      await ds("web_ev1-60", { lead: "1 hour", title: "Mindhood call", alert_time: "2027-01-05T04:30:00Z", meeting_time: "2027-01-05T05:30:00Z", location: "" });
      await ds("m_9-15", { lead: "15 minutes", title: "Review", alert_time: "2027-01-05T04:29:00Z", meeting_time: "2027-01-05T04:44:00Z", location: "Zoom" });
      await ds("later-15", { lead: "15 minutes", title: "Later", alert_time: "2027-01-05T09:00:00Z", meeting_time: "2027-01-05T09:15:00Z", location: "" });
      await store.records.put("ds:212729", "web_ev1", { status: "BOOKED", name: "meera shah", whatsapp: "98765 43210", start: "2027-01-05T05:30:00Z", meet_link: "https://meet.google.com/xyz" });
      const { res, calls } = await go(7647681, {}, { now: NOW, store, handlers: [["api.pushover.net", () => ({ status: 1 })], ["graph.facebook.com", () => ({ messages: [{ id: "w" }] })]] });
      expect(res.status, res.error?.message).toBe("ok");
      const pushes = calls.filter((c) => c.url.includes("pushover"));
      expect(pushes.map((c) => c.body.title).sort()).toEqual(["⏰ Meeting in 1 hour", "⏰ Meeting in 15 minutes"].sort());
      const wa = calls.find((c) => c.url.includes("graph.facebook.com"))!;
      expect(wa.body.to).toBe("919876543210");
      expect(wa.body.template.components[0].parameters.map((p: any) => p.text)).toEqual(["Meera", "11:00 AM", "https://meet.google.com/xyz"]);
      expect((await store.records.list("ds:199746")).map((r) => r.key)).toEqual(["later-15"]);
    });
  });
});
