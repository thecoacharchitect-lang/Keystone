import { describe, expect, it } from "vitest";
import { leadCapture } from "../src/automations/lead-capture";
import { linkFacts, paymentLink } from "../src/automations/payment-link";
import { paymentReceived } from "../src/automations/payment-received";
import { clientRow, event, kv, run, sheet, tgTexts, type Call } from "./helpers";

const NOW = "2027-01-05T04:30:00Z"; // 10:00 IST
const GROUP = "-100777";
const row = (cells: Record<number, string> = {}) => clientRow({ 0: "TCA7", 1: "key7", 2: "Starter", 13: "Asha Rao", 22: GROUP, ...cells });
const clients = (r: string[] | null) => ["Clients", () => sheet(r ? [r] : [])] as [string, any];
let linkNo = 0;
const razorpayCreate = ["api.razorpay.com/v1/payment_links", (c: Call) => ({ id: `plink_${++linkNo}`, short_url: `https://rzp.io/l/${linkNo}`, amount: c.body.amount })] as [string, any];
const links = (calls: Call[]) => calls.filter((c) => c.url.endsWith("/v1/payment_links") && c.method === "POST").map((c) => c.body);

describe("PY 1 · payment link", () => {
  it("plan item: quarterly and yearly links with the discount, posted in the group", async () => {
    const { calls } = await run(paymentLink, event("web", "payment-link", { client_id: "TCA7", item: "continue" }), {
      now: NOW,
      handlers: [clients(row({ 21: "paid", 40: "10" })), razorpayCreate],
    });
    expect(links(calls).map((l) => [l.amount, l.description, l.notes.months])).toEqual([
      [1349900, "Coach Architect Starter plan - 3 months", 3],
      [4319900, "Coach Architect Starter plan - 12 months", 12],
    ]);
    const msgs = tgTexts(calls);
    expect(msgs.map((m) => m.chat)).toEqual([GROUP, "846617254"]); // no explainer: already a paid client
    expect(msgs[0].text).toContain("• Quarterly: Rs 13,499 for 3 months\n• Yearly: Rs 43,199 for 12 months (save 20%)\n\n🎁 Your special price is applied (10% off).");
    expect(calls.every((c) => !c.url.includes("api.telegram.org") || c.url.includes("TCABOT"))).toBe(true);
  });

  it("item 'plan' upgrades to the next tier; a new client gets the explainer first", async () => {
    const { calls } = await run(paymentLink, event("web", "payment-link", { client_id: "TCA7", item: "plan" }), { now: NOW, handlers: [clients(row({ 2: "Growth" })), razorpayCreate] });
    expect(links(calls)[0]).toMatchObject({ amount: 5399900, notes: { plan: "Pro", item: "plan" } });
    expect(tgTexts(calls)[0].text.startsWith("💼 LinkedIn Content Engine")).toBe(true);
  });

  it("no Razorpay keys: sends the payment page with the client code", async () => {
    const { calls } = await run(paymentLink, event("web", "payment-link", { client_id: "TCA7", item: "" }), { now: NOW, env: { RAZORPAY_KEY_ID: "PASTE_HERE" }, handlers: [clients(row())] });
    expect(links(calls)).toHaveLength(0);
    expect(tgTexts(calls)[1].kb.inline_keyboard[0][0].url).toBe("https://pages.razorpay.com/tca?who_invited_you%3F_if_blank=TCA7");
  });

  it("brand item: explainer, Essentials and Book links; brand scope discount applies", async () => {
    const { calls } = await run(paymentLink, event("web", "payment-link", { client_id: "TCA7", item: "brand" }), { now: NOW, handlers: [clients(row({ 40: "20", 42: "brand" })), razorpayCreate] });
    expect(links(calls).map((l) => [l.amount, l.notes.item])).toEqual([
      [399900, "brand_essentials"],
      [559900, "brand_book"],
    ]);
    const msgs = tgTexts(calls);
    expect(msgs[0].text.startsWith("🎨 Brand Book\n")).toBe(true);
    expect(msgs[1].kb.inline_keyboard[1][0].text).toBe("Brand Book · Rs 5599");
  });

  it("friends & family fixed price replaces the normal links", async () => {
    const { calls } = await run(paymentLink, event("web", "payment-link", { client_id: "TCA7", item: "" }), { now: NOW, handlers: [clients(row({ 21: "paid", 42: "linkedin", 43: "9999" })), razorpayCreate] });
    expect(links(calls)).toEqual([expect.objectContaining({ amount: 999900, description: "Coach Architect LinkedIn Content Engine - 3 months (friends & family)" })]);
    expect(tgTexts(calls)[0].text).toContain("Regular price: Rs 20,997\nLaunch price: Rs 14,999\nYour friends & family price: Rs 9,999");
  });

  it("unknown item → Pankaj sends it by hand", async () => {
    const { calls } = await run(paymentLink, event("web", "payment-link", { client_id: "TCA7", item: "addon_x" }), { now: NOW, handlers: [clients(row())] });
    expect(tgTexts(calls)).toEqual([expect.objectContaining({ chat: "846617254", text: expect.stringContaining("PAYMENT LINK NEEDED (manual)\nClient: TCA7 (Asha Rao), plan Starter\nWants: addon_x") })]);
  });

  it("a failed link tells Pankaj and stops that branch", async () => {
    const { res, calls } = await run(paymentLink, event("web", "payment-link", { client_id: "TCA7", item: "continue" }), {
      now: NOW,
      handlers: [clients(row({ 21: "paid" })), ["api.razorpay.com", () => new Response('{"error":"bad key"}', { status: 401 })]],
    });
    expect(res.status).toBe("ok");
    expect(tgTexts(calls).map((m) => m.text.split("\n")[0])).toEqual(["PAYMENT LINK FAILED"]);
  });

  it("reel item before the free sample: Studio link and KV keys", async () => {
    const store = kv();
    const { calls } = await run(paymentLink, event("web", "payment-link", { client_id: "TCA7", item: "video" }), { now: NOW, env: { STUDIO_KV: store.binding }, handlers: [clients(row({ 48: "", 49: "" }))] });
    expect(store.m.get("bind:TCA7")).toBe("key7");
    expect(store.m.get("reelacct:TCA7")).toBe('{"plan":"","left":0,"until":"","sample_used":false}');
    expect(tgTexts(calls)[1].kb.inline_keyboard[0][0].url).toBe("https://coach-architect.pages.dev/reel/?c=TCA7&k=key7&n=Asha%20Rao");
  });

  it("discount scopes", () => {
    const f = linkFacts("brand", { rowNumber: 2, v: row({ 40: "150", 42: "website" }) });
    expect([f.dLinkedin, f.dBrand, f.dWebsite, f.dReels]).toEqual([95, 95, 95, 0]);
  });
});

const paid = (item: string, notes: object = {}) => ({ event: "payment_link.paid", payload: { payment_link: { entity: { id: "plink_9", notes: { item, ...notes } } } } });
const verified = (notes: object, amount = 1499900) => ["api.razorpay.com/v1/payment_links/plink_9", () => ({ id: "plink_9", status: "paid", amount_paid: amount, notes: { client_id: "TCA7", ...notes } })] as [string, any];
const writes = (calls: Call[]) =>
  calls.filter((c) => c.method === "POST" && c.url.includes("sheets.googleapis.com")).map((c) => (c.url.includes(":append") ? { append: decodeURIComponent(c.url.split("/values/")[1].split("!")[0]), row: c.body.values[0] } : { update: c.body.data }));

describe("PY 2 · payment received", () => {
  it("LinkedIn plan: verifies, marks paid until +3 months, logs the payment, thanks and welcomes", async () => {
    const { calls } = await run(paymentReceived, event("razorpay", "webhook", paid("continue")), {
      now: NOW,
      handlers: [verified({ plan: "Starter", months: 3 }), clients(row({ 41: "", 40: "10" })), ["hook.make.test/py2", () => "ok"]],
    });
    const w = writes(calls);
    const upd = Object.fromEntries((w[0] as any).update.map((d: any) => [d.range, d.values[0][0]]));
    expect(upd).toMatchObject({ "Clients!C2": "Starter", "Clients!D2": "active", "Clients!V2": "paid", "Clients!AM2": "2027-04-05", "Clients!AO2": "10" });
    expect(Object.keys(upd)).not.toContain("Clients!AP2"); // "" leaves the cell alone, as in Make
    expect(w[1]).toMatchObject({ append: "Payments", row: ["2027-01-05 10:00", "TCA7", "Asha Rao", "Starter", "3", "14999", "plink_9", "payment link", "2027-04-05", "first payment"] });
    expect(tgTexts(calls).map((m) => m.text.split("\n")[0])).toEqual(["✅ Payment received, thank you! Your Coach Architect Starter plan is active.", "🎉 Welcome aboard! To make your posts look and sound like you, please share these in the next 2 days:", "PAYMENT RECEIVED"]);
  });

  it("an unpaid or unverifiable link does nothing but alert", async () => {
    const { calls } = await run(paymentReceived, event("razorpay", "webhook", paid("continue")), { now: NOW, handlers: [["api.razorpay.com", () => new Response("x", { status: 500 })]] });
    expect(tgTexts(calls)).toEqual([expect.objectContaining({ chat: "846617254", text: expect.stringContaining("PAYMENT WEBHOOK: could not verify payment link plink_9") })]);
  });

  it("payment page with an unknown code tells Pankaj", async () => {
    const body = { event: "payment.captured", payload: { payment: { entity: { id: "pay_1", amount: 1499900, email: "a@b.c", contact: "+91999", notes: { "who_invited_you?_if_blank": " tca99 " } } } } };
    const { calls } = await run(paymentReceived, event("razorpay", "webhook", body), { now: NOW, handlers: [clients(null)] });
    expect(tgTexts(calls)[0].text).toBe("PAYMENT RECEIVED but client code not found\nCode entered: TCA99\nAmount: Rs 14,999\nEmail: a@b.c\nPhone: +91999\nMark the right client paid in the sheet.");
  });

  it("reel plan: credits on, KV account updated, held videos queued one credit each", async () => {
    const store = kv();
    const { calls } = await run(paymentReceived, event("razorpay", "webhook", paid("reels_4")), {
      now: NOW,
      env: { STUDIO_KV: store.binding },
      handlers: [
        verified({ item: "reels_4", package: "4", months: 1 }, 109900),
        ["Reels", () => sheet([["R1", "TCA7", "", "awaiting credit"], ["R2", "TCA7", "", "awaiting credit"]])],
        clients(row()),
      ],
    });
    expect(store.m.get("reelacct:TCA7")).toBe('{"plan":"4","left":4,"until":"2027-02-05","sample_used":true}');
    const updates = writes(calls).filter((w: any) => w.update).map((w: any) => w.update.map((d: any) => `${d.range}=${d.values[0][0]}`).join(","));
    expect(updates.slice(1)).toEqual(["Reels!D2=queued,Reels!R2=plan", "Clients!AX2=3", "Reels!D3=queued,Reels!R3=plan", "Clients!AX2=2"]);
    expect(tgTexts(calls).at(-1)?.text).toBe("🎬 Your held video is now in the edit queue (#R2). It arrives here within about 12 hours.");
  });

  it("brand payment from a client with no Studio row still records it and sends the Studio link", async () => {
    const { calls } = await run(paymentReceived, event("razorpay", "webhook", paid("brand_book")), {
      now: NOW,
      handlers: [verified({ item: "brand_book", package: "book" }, 699900), ["Brands", () => sheet([])], clients(row({ 14: "Asha" }))],
    });
    const w = writes(calls);
    expect(w[0]).toMatchObject({ append: "Brands" });
    expect((w[0] as any).row[7]).toBe("https://coach-architect.pages.dev/brand/?c=TCA7&k=key7&n=Asha&p=Asha%20Rao&pkg=book");
    expect(tgTexts(calls).map((m) => m.chat)).toEqual([GROUP, "846617254"]);
  });
});

describe("LG 1 · lead capture", () => {
  it("landing page lead: Leads row, Clients row, Studio key, alert", async () => {
    const store = kv();
    const body = JSON.stringify({ lead_id: "L1", name: "Asha", email: "a@x.in", client_id: "tca8", bind_code: "BC", service: "brand", source: "ads", campaign: "jan" });
    const { calls } = await run(leadCapture, event("web", "lead", {}, body), { now: NOW, env: { STUDIO_KV: store.binding }, handlers: [["sheets.googleapis.com", () => ({})]] });
    const w = writes(calls);
    expect(w.map((x: any) => x.append)).toEqual(["Leads", "Clients"]);
    expect((w[0] as any).row.slice(0, 3)).toEqual(["L1", "2027-01-05 10:00", "ads"]);
    expect((w[1] as any).row[23]).toBe("Lead L1 · Brand book · a@x.in ·  · ");
    expect(store.m.get("bind:TCA8")).toBe("BC");
    expect(tgTexts(calls)[0].text.startsWith("🆕 NEW LEAD · Brand book (ads / jan)")).toBe(true);
  });
  it("ignores a body without a lead id", async () => {
    const { res, outside } = await run(leadCapture, event("web", "lead", {}, "hello"), { now: NOW });
    expect(res.status).toBe("skipped");
    expect(outside).toHaveLength(0);
  });
});
