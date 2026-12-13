import { describe, expect, it } from "vitest";
import { meetingAlarmDaily, meetingAlarmFire, meetingAlarmIntake } from "../src/automations/meeting-alarm";
import { MemoryAlarmScheduler } from "../src/engine/alarms";
import { MemoryStore } from "../src/engine/store";
import { event, run, tgTexts } from "./helpers";

const NOW = "2027-01-05T04:30:00Z"; // Tue 5 Jan, 10:00 IST
const claude = (out: object) =>
  ["api.anthropic.com", () => ({ id: "msg_1", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [{ type: "text", text: JSON.stringify(out) }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } })] as [string, any];

const msg = (chat: number, text: string, extra: object = {}) => ({ update_id: 1, message: { message_id: 5, chat: { id: chat }, from: { first_name: "Asha" }, text, ...extra } });

describe("Meeting Alarm 1 · intake", () => {
  it("saves a meeting: two alarms, confirmation with a cancel button", async () => {
    const { res, calls, store, alarms } = await run(meetingAlarmIntake, event("telegram", "alarm-bot", msg(8310321386, "Call with Ravi tomorrow 4pm")), {
      now: NOW,
      handlers: [claude({ action: "save", title: "Call with Ravi", start: "2027-01-06T16:00:00+05:30", location: "", reason: "" })],
    });
    expect(res.status).toBe("ok");
    const ai = calls.find((c) => c.url.includes("anthropic"))!;
    expect(ai.body.model).toBe("claude-haiku-5-5");
    expect(ai.body.output_config.effort).toBe("low");
    expect(ai.body.messages[0].content).toContain("Tuesday, 2027-01-05 10:00");

    const mid = "8310321386_5";
    expect(await store.records.get("alarms", `${mid}-60`)).toMatchObject({ lead: "1 hour", alert_time: "2027-01-06T09:30:00.000Z", meeting_time: "2027-01-06T10:30:00.000Z", chat_id: "8310321386" });
    expect(alarms.alarms.get(`${mid}-15`)?.at.toISOString()).toBe("2027-01-06T10:15:00.000Z");
    const [t] = tgTexts(calls);
    expect(t.chat).toBe("8310321386");
    expect(t.text).toBe(
      `✅ Meeting saved (ID #${mid})\n📌 Call with Ravi\n🕒 Wed, 06 Jan 2027, 4:00 PM\n📍 -\n⏰ Alarms: 3:00 PM and 3:45 PM\n\n↩️ Reschedule: reply to this message with the new time\n❌ Cancel: tap the button below`,
    );
    expect(t.kb.inline_keyboard[0][0].callback_data).toBe(`cancel:${mid}`);
    expect(calls.every((c) => !c.url.includes("api.telegram.org") || c.url.includes("ALARMBOT"))).toBe(true);
  });

  it("a reply reschedules the same ID; another person's message is copied to the owner", async () => {
    const reply = msg(846617254, "move it to 5pm", { reply_to_message: { text: "✅ Meeting saved (ID #8310321386_5)\n📌 Call with Ravi" } });
    const { calls, store } = await run(meetingAlarmIntake, event("telegram", "alarm-bot", reply), {
      now: NOW,
      handlers: [claude({ action: "save", title: "Call with Ravi", start: "2027-01-06T17:00:00+05:30", location: "Zoom", reason: "" })],
    });
    expect(await store.records.get("alarms", "8310321386_5-15")).toMatchObject({ meeting_time: "2027-01-06T11:30:00.000Z", location: "Zoom" });
    const sent = tgTexts(calls);
    expect(sent.map((s) => s.chat)).toEqual(["846617254", "8310321386"]);
    expect(sent[1].text.startsWith("👤 Added by Asha\n✅ Meeting saved (ID #8310321386_5)")).toBe(true);
  });

  it("not understood → explains; unknown chat → told its ID", async () => {
    const a = await run(meetingAlarmIntake, event("telegram", "alarm-bot", msg(8310321386, "hello")), { now: NOW, handlers: [claude({ action: "none", title: "", start: "", location: "", reason: "No date or time found." })] });
    expect(tgTexts(a.calls)[0].text).toBe("⚠️ No meeting saved. No date or time found.\nPaste a message with a clear date and time.");
    const b = await run(meetingAlarmIntake, event("telegram", "alarm-bot", msg(555, "hi")), { now: NOW });
    expect(b.calls.some((c) => c.url.includes("anthropic"))).toBe(false);
    expect(tgTexts(b.calls)[0]).toMatchObject({ chat: "555", text: "🔒 You don't have access yet.\nYour chat ID: 555\nSend this ID to the bot owner." });
  });

  it("cancel button on a website call removes the event, marks the booking and clears the alarms", async () => {
    const store = new MemoryStore();
    const alarms = new MemoryAlarmScheduler();
    await store.records.put("alarms", "web_ev1-60", { lead: "1 hour" });
    await store.records.put("bookings", "web_ev1", { status: "BOOKED" });
    await alarms.set("web_ev1-60", new Date(), { automationId: "x" });
    const cb = { update_id: 2, callback_query: { id: "cq1", data: "cancel:web_ev1", from: { first_name: "Pankaj" }, message: { message_id: 9, chat: { id: 8310321386 }, text: "📞 Website call booked" } } };
    const { calls } = await run(meetingAlarmIntake, event("telegram", "alarm-bot", cb), { now: NOW, store, alarms, handlers: [["calendar/v3/calendars/primary/events/ev1", () => new Response(null, { status: 204 })]] });
    expect(calls.find((c) => c.method === "DELETE")?.url).toContain("events/ev1?sendUpdates=all");
    expect(await store.records.get("alarms", "web_ev1-60")).toBeNull();
    expect(alarms.alarms.size).toBe(0);
    expect(await store.records.get("bookings", "web_ev1")).toEqual({ status: "CANCELLED" });
    expect(calls.find((c) => c.url.endsWith("/answerCallbackQuery"))?.body.text).toBe("Call cancelled");
    expect(calls.find((c) => c.url.endsWith("/editMessageText"))?.body.text).toBe(
      "❌ CANCELLED – call removed from the calendar, the visitor has been notified, no alarms will ring\n\n📞 Website call booked",
    );
  });
});

describe("Meeting Alarm 2 · fire", () => {
  it("rings Pushover, sends the WhatsApp reminder for a booked website call, and removes the record", async () => {
    const store = new MemoryStore();
    await store.records.put("alarms", "web_ev1-60", { lead: "1 hour", title: "Website call · Meera", chat_id: "8310321386", location: "https://meet.google.com/abc", alert_time: "2027-01-05T09:30:00Z", meeting_time: "2027-01-05T10:30:00Z" });
    await store.records.put("bookings", "web_ev1", { status: "BOOKED", name: "meera shah", whatsapp: "98765 43210", start: "2027-01-05T10:30:00Z", meet_link: "https://meet.google.com/abc" });
    const { calls } = await run(meetingAlarmFire, event("alarm", "meeting-alarm-fire", { key: "web_ev1-60" }), {
      now: "2027-01-05T09:30:00Z",
      store,
      handlers: [["graph.facebook.com", () => ({ messages: [{ id: "wamid" }] })], ["api.pushover.net", () => ({ status: 1 })]],
    });
    const wa = calls.find((c) => c.url.includes("graph.facebook.com"))!;
    expect(wa.body.to).toBe("+919876543210");
    expect(wa.body.template.name).toBe("mindhood_call_reminder");
    expect(wa.body.template.components[0].parameters.map((p: any) => p.text)).toEqual(["Meera", "4:00 PM", "https://meet.google.com/abc"]);
    const po = calls.find((c) => c.url.includes("pushover"))!;
    expect(po.body).toMatchObject({ title: "⏰ Meeting in 1 hour", message: "Website call · Meera\n🕒 Tue 05 Jan, 4:00 PM\n📍 https://meet.google.com/abc", priority: "2", retry: "30", expire: "3600", sound: "persistent" });
    expect(await store.records.get("alarms", "web_ev1-60")).toBeNull();
  });

  it("does nothing for a cancelled alarm", async () => {
    const { res, outside } = await run(meetingAlarmFire, event("alarm", "meeting-alarm-fire", { key: "gone-15" }), { now: NOW });
    expect(res.status).toBe("skipped");
    expect(outside).toHaveLength(0);
  });
});

describe("Meeting Alarm 3 · daily summary", () => {
  it("lists today's meetings in time order", async () => {
    const store = new MemoryStore();
    const rec = (title: string, at: string, location = "") => ({ lead: "15 minutes", title, location, meeting_time: at, alert_time: at, chat_id: "1" });
    await store.records.put("alarms", "b-15", rec("Team sync", "2027-01-05T11:30:00Z", "Office"));
    await store.records.put("alarms", "a-15", rec("Coffee", "2027-01-05T05:30:00Z"));
    await store.records.put("alarms", "a-60", { ...rec("Coffee", "2027-01-05T05:30:00Z"), lead: "1 hour" });
    await store.records.put("alarms", "c-15", rec("Tomorrow thing", "2027-01-06T05:30:00Z"));
    const { calls } = await run(meetingAlarmDaily, event("cron", "daily-10am", {}), { now: NOW, store });
    expect(tgTexts(calls)[0]).toEqual({ chat: "8310321386", text: "📅 Today's meetings – Tue, 05 Jan\n\n🕒 11:00 AM – Coffee\n🕒 5:00 PM – Team sync\n     📍 Office", kb: undefined });
  });
});
