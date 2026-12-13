import { describe, expect, it } from "vitest";
import { quote, webAvailability, webBookCall, webCorporateQuote, webEnquiry } from "../src/automations/web";
import { MemoryStore } from "../src/engine/store";
import { event, run, tgTexts } from "./helpers";

const NOW = "2027-01-05T04:30:00Z"; // Tue 5 Jan 2027, 10:00 IST
const free = ["calendar/v3/freeBusy", () => ({ calendars: { primary: { busy: [] } } })] as [string, any];

describe("Web 1 · availability", () => {
  it("returns busy slots for the next 22 days", async () => {
    const { res, calls } = await run(webAvailability, event("web", "availability", {}), { now: NOW, handlers: [["freeBusy", () => ({ calendars: { primary: { busy: [{ start: "a", end: "b" }] } } })]] });
    expect(res.response).toMatchObject({ status: 200, body: '{"busy":[{"start":"a","end":"b"}]}' });
    expect(calls.find((c) => c.url.includes("freeBusy"))!.body).toMatchObject({ timeMin: "2027-01-05T04:30:00.000Z", timeMax: "2027-01-27T04:30:00.000Z" });
  });
  it("answers an empty list on error", async () => {
    const { res } = await run(webAvailability, event("web", "availability", {}), { now: NOW, handlers: [["freeBusy", () => new Response("x", { status: 500 })]] });
    expect(res.response?.body).toBe('{"busy":[],"error":true}');
  });
});

describe("Web 2 · book a call", () => {
  const booking = (over: object = {}) => ({
    start: "2027-01-08T09:30:00.000Z", // Fri 3:00 PM IST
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

  it("rejects a time outside the window or a bad form", async () => {
    const a = await run(webBookCall, event("web", "book-call", booking({ start: "2027-01-08T02:30:00.000Z", end: "2027-01-08T02:45:00.000Z" })), { now: NOW });
    expect(a.res.response).toMatchObject({ status: 400, body: '{"ok":false,"reason":"invalid","win":"0","checks":"YYYYY"}' });
    const b = await run(webBookCall, event("web", "book-call", booking({ website: "spam", consent: "" })), { now: NOW });
    expect(b.res.response?.body).toBe('{"ok":false,"reason":"invalid","win":"1","checks":"YYNNY"}');
    expect(a.outside.length + b.outside.length).toBe(0);
  });

  it("says taken when the calendar is busy", async () => {
    const { res } = await run(webBookCall, event("web", "book-call", booking()), { now: NOW, handlers: [["freeBusy", () => ({ calendars: { primary: { busy: [{}] } } })]] });
    expect(res.response?.body).toBe('{"ok":false,"reason":"taken"}');
  });

  it("books: Meet event, alarms, booking record, alert, reply, then email and WhatsApp", async () => {
    const store = new MemoryStore();
    const { res, calls, alarms } = await run(webBookCall, event("web", "book-call", booking()), {
      now: NOW,
      store,
      handlers: [
        free,
        ["calendar/v3/calendars/primary/events", () => ({ id: "ev42", hangoutLink: "https://meet.google.com/xyz" })],
        ["gmail.googleapis.com", () => ({ id: "m1" })],
        ["graph.facebook.com", () => ({ messages: [{ id: "w" }] })],
      ],
    });
    expect(res.status).toBe("ok");
    expect(res.response?.body).toBe('{"ok":true,"meet":"https://meet.google.com/xyz"}');
    const ins = calls.find((c) => c.url.includes("/events?"))!;
    expect(ins.url).toContain("conferenceDataVersion=1&sendUpdates=all");
    expect(ins.body).toMatchObject({ summary: "Mindhood call · meera shah", start: { dateTime: "2027-01-08T15:00:00+05:30" }, attendees: [{ email: "meera@example.com" }] });
    expect([...alarms.alarms.keys()]).toEqual(["web_ev42-60", "web_ev42-15"]);
    expect(await store.records.get("bookings", "web_ev42")).toMatchObject({ status: "BOOKED", meet_link: "https://meet.google.com/xyz" });
    const [alert] = tgTexts(calls);
    expect(alert.text).toContain("📞 Website call booked\n👤 meera shah\n📌 Burnout\n🕒 Fri, 08 Jan 2027, 3:00 PM (15 min)");
    expect(alert.kb.inline_keyboard[0][0].callback_data).toBe("cancel:web_ev42");
    const mail = calls.find((c) => c.url.includes("gmail"))!;
    const mime = atob(mail.body.raw.replace(/-/g, "+").replace(/_/g, "/"));
    expect(mime).toContain("To: meera@example.com");
    const wa = calls.find((c) => c.url.includes("graph.facebook.com"))!;
    expect(wa.body.template.components[0].parameters.map((p: any) => p.text)).toEqual(["Meera", "Fri, 8 Jan, 3:00 PM", "https://meet.google.com/xyz"]);
    // The reply was given before the email went out
    const order = res.steps.map((s) => s.name);
    expect(order.indexOf("gmail.bookingConfirmation")).toBeGreaterThan(order.indexOf("telegram.booked"));
  });

  it("an email failure does not fail the booking", async () => {
    const { res } = await run(webBookCall, event("web", "book-call", booking({ whatsapp: "" })), {
      now: NOW,
      handlers: [free, ["calendar/v3/calendars/primary/events", () => ({ id: "e", htmlLink: "https://cal/e" })], ["gmail", () => new Response("no", { status: 500 })]],
    });
    expect(res.status).toBe("ok");
    expect(res.response?.body).toBe('{"ok":true,"meet":"https://cal/e"}');
  });
});

describe("Web 3 · enquiries", () => {
  it("records, alerts, replies and starts the ₹99 funnel", async () => {
    const store = new MemoryStore();
    const { res, calls } = await run(
      webEnquiry,
      event("web", "enquiry", { name: "Ravi", email: "r@x.in", whatsapp: "9999999999", consent: "yes", updates: "on", programs: "Mind Sanitization", form: "program" }),
      { now: NOW, store, handlers: [["hook.make.test/notify", () => "Accepted"], ["eu1.make.com/api/v2/scenarios/7742430/run", () => ({})]] },
    );
    expect(res.response?.body).toBe('{"ok":true,"funnel":"YES"}');
    expect(await store.records.get("enquiries", `enq_${new Date(NOW).getTime()}`)).toMatchObject({ funnel: "YES", updates: "YES", form: "program" });
    expect(calls.find((c) => c.url.includes("notify"))!.body.text).toContain("🔔 Updates: YES · ₹99 funnel: YES");
    expect(calls.find((c) => c.url.includes("/run"))!.body).toEqual({ data: { name: "Ravi", phone: "9999999999", source: "website", consent: "yes" }, responsive: false });
  });
  it("rejects without consent", async () => {
    const { res } = await run(webEnquiry, event("web", "enquiry", { email: "a@b.c" }), { now: NOW });
    expect(res.response).toMatchObject({ status: 400, body: '{"ok":false,"reason":"invalid","checks":"NYY"}' });
  });
});

describe("Web 4 · corporate quote", () => {
  const q = { name: "anita rao", email: "Anita@Acme.in", organisation: "Acme", design_name: "Calm Leaders", participants: "30", format: "spark", mode: "person", audience: "Senior leaders", consent: "on", programs: "P", outcomes: "O", challenges: "C" };

  it("prices like the Make formulas", () => {
    const v = quote(q, new Date(NOW));
    expect(v).toMatchObject({ checks: "YYYYYYY", fee: 38000, r1: 4000, r2: 26500, r4: 3500, per: 1270, ffee: "38,000", team: "Pankkaj Bhadage with 1 assistant", ref: "MQ-270105-1000" });
    expect(quote({ ...q, participants: "120", format: "two", mode: "hybrid", audience: "Managers" }, new Date(NOW))).toMatchObject({ fee: 220000, ffee: "2,20,000", team: "Pankkaj Bhadage, 2 more coaches and 3 assistants" });
    expect(quote({ ...q, email: "a@gmail.com" }, new Date(NOW)).checks).toBe("YYYNYYY");
  });

  it("emails one quotation per address", async () => {
    const store = new MemoryStore();
    const handlers: any = [["gmail", () => ({ id: "m" })], ["notify", () => "ok"]];
    const first = await run(webCorporateQuote, event("web", "corporate-quote", q), { now: NOW, store, handlers });
    expect(first.res.response?.body).toBe('{"ok":true,"fee":38000,"ffee":"38,000","ref":"MQ-270105-1000"}');
    const second = await run(webCorporateQuote, event("web", "corporate-quote", q), { now: NOW, store, handlers });
    expect(second.res.response?.body).toBe('{"ok":false,"reason":"already"}');
    expect(second.outside).toHaveLength(0);
  });
});
