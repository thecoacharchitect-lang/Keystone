import { CONFIG } from "../config";
import { parseMeeting } from "../connectors/claude";
import { deleteEvent } from "../connectors/google";
import { pushoverEmergency, sendWhatsAppTemplate } from "../connectors/misc";
import { answerCallback, editMessageText, sendMessage } from "../connectors/telegram";
import { addMinutes, firstName, fmtIST, waNumber } from "../engine/time";
import { SkipRun, type Automation, type Ctx } from "../engine/types";

/** Record namespaces (were Make data stores 199746 and 212729). */
export const NS_ALARMS = "alarms";
export const NS_BOOKINGS = "bookings";
export const FIRE_ID = "meeting-alarm-fire";

export interface AlarmRecord {
  lead: "1 hour" | "15 minutes";
  title: string;
  chat_id: string;
  location: string;
  alert_time: string;
  meeting_time: string;
}

const OWNER = CONFIG.ALARM_OWNER_CHAT;
const allowed = (chatId: unknown) => (CONFIG.ALARM_ALLOWED_CHATS as readonly string[]).includes(String(chatId));

/** Saves an alarm record and sets its timer. Used by Meeting Alarm 1 and Web 2. */
export async function saveAlarm(ctx: Ctx, key: string, rec: AlarmRecord) {
  await ctx.records.put(NS_ALARMS, key, rec);
  await ctx.alarms.set(key, new Date(rec.alert_time), { automationId: FIRE_ID, data: { key } });
}

export async function clearAlarm(ctx: Ctx, key: string) {
  await ctx.records.delete(NS_ALARMS, key);
  await ctx.alarms.cancel(key);
}

function savedText(mid: string, p: { title: string; start: string; location: string }) {
  return (
    `✅ Meeting saved (ID #${mid})\n📌 ${p.title}\n🕒 ${fmtIST(p.start, "ddd, DD MMM YYYY, h:mm A")}\n📍 ${p.location || "-"}\n` +
    `⏰ Alarms: ${fmtIST(addMinutes(p.start, -60), "h:mm A")} and ${fmtIST(addMinutes(p.start, -15), "h:mm A")}\n\n` +
    `↩️ Reschedule: reply to this message with the new time\n❌ Cancel: tap the button below`
  );
}

/** Meeting Alarm 1: Telegram intake (save, reschedule, cancel). */
export const meetingAlarmIntake: Automation = {
  id: "meeting-alarm-intake",
  title: "Meeting Alarm 1 · Telegram intake",
  group: "meeting-alarm",
  makeScenarioId: 7647678,
  trigger: { source: "telegram", name: "alarm-bot" },
  async run(ctx, u) {
    // Route 1: Cancel button pressed (allowed chats)
    const cb = u.callback_query;
    if (cb && String(cb.data ?? "").includes("cancel:") && allowed(cb.message?.chat?.id)) {
      const mid = String(cb.data).replace("cancel:", "");
      const web = String(cb.data).includes("cancel:web_");
      await clearAlarm(ctx, `${mid}-60`);
      await clearAlarm(ctx, `${mid}-15`);
      if (web) {
        await deleteEvent(ctx, mid.replace(/^web_/, ""));
        await ctx.records.update(NS_BOOKINGS, mid, { status: "CANCELLED" });
      }
      const done = web ? "call removed from the calendar, the visitor has been notified, no alarms will ring" : "no alarms will ring";
      // These three ignored HTTP errors in Make.
      await quiet(ctx, () => answerCallback(ctx, cb.id, web ? "Call cancelled" : "Alarms cancelled"));
      await quiet(ctx, () => editMessageText(ctx, cb.message.chat.id, cb.message.message_id, `❌ CANCELLED – ${done}\n\n${cb.message.text ?? ""}`));
      if (String(cb.message.chat.id) !== OWNER) {
        await quiet(ctx, () => sendMessage(ctx, "alarm", OWNER, `❌ Cancelled by ${cb.from?.first_name ?? ""} – ${done}\n\n${cb.message.text ?? ""}`, { label: "telegram.toOwner" }));
      }
    }

    const m = u.message;
    // Route 2: text message (allowed chats)
    if (m?.text !== undefined && m?.text !== null && allowed(m.chat?.id)) {
      const replyText: string = m.reply_to_message?.text ?? "";
      const mid = replyText.includes("ID #") ? replyText.replace(/^[\s\S]*ID #([0-9_]+)[\s\S]*$/, "$1") : `${m.chat.id}_${m.message_id}`;
      const p = await parseMeeting(ctx, replyText, m.text);
      const chat = String(m.chat.id);
      const other = chat !== OWNER;
      const who = m.from?.first_name ?? "";

      if (p.action === "save" || p.action === "cancel") {
        await clearAlarm(ctx, `${mid}-60`);
        await clearAlarm(ctx, `${mid}-15`);
      }
      if (p.action === "save") {
        for (const [lead, mins, suffix] of [["1 hour", -60, "-60"], ["15 minutes", -15, "-15"]] as const) {
          const alert = addMinutes(p.start, mins);
          if (alert.getTime() > ctx.now.getTime()) {
            await saveAlarm(ctx, `${mid}${suffix}`, { lead, title: p.title, chat_id: chat, location: p.location, alert_time: alert.toISOString(), meeting_time: new Date(p.start).toISOString() });
          }
        }
        const keyboard = { inline_keyboard: [[{ text: "❌ Cancel alarms", callback_data: `cancel:${mid}` }]] };
        await sendMessage(ctx, "alarm", chat, savedText(mid, p), { keyboard, label: "telegram.saved" });
        if (other) await quiet(ctx, () => sendMessage(ctx, "alarm", OWNER, `👤 Added by ${who}\n` + savedText(mid, p), { keyboard, label: "telegram.toOwner" }));
      }
      if (p.action === "cancel") {
        await sendMessage(ctx, "alarm", chat, `❌ Cancelled: ${p.title}. No alarms will ring.`, { label: "telegram.cancelled" });
        if (other) await quiet(ctx, () => sendMessage(ctx, "alarm", OWNER, `❌ Cancelled by ${who}: ${p.title}. No alarms will ring.`, { label: "telegram.toOwner" }));
      }
      if (p.action !== "save" && p.action !== "cancel") {
        await sendMessage(ctx, "alarm", chat, `⚠️ No meeting saved. ${p.reason}\nPaste a message with a clear date and time.`, { label: "telegram.notUnderstood" });
      }
    }

    // Route 3: unknown chat
    if (m?.chat?.id !== undefined && !allowed(m.chat.id)) {
      await quiet(ctx, () => sendMessage(ctx, "alarm", m.chat.id, `🔒 You don't have access yet.\nYour chat ID: ${m.chat.id}\nSend this ID to the bot owner.`, { label: "telegram.noAccess" }));
    }
  },
};

/** Meeting Alarm 2: rings an alarm at its time. Make polled every 2 minutes (and is switched off); this rings exactly. */
export const meetingAlarmFire: Automation = {
  id: FIRE_ID,
  title: "Meeting Alarm 2 · Fire alarm",
  group: "meeting-alarm",
  makeScenarioId: 7647681,
  trigger: { source: "alarm", name: FIRE_ID },
  async run(ctx, { key }: { key: string }) {
    const rec = await ctx.step("alarm.load", () => ctx.records.get<AlarmRecord>(NS_ALARMS, key));
    if (!rec) throw new SkipRun("alarm was cancelled");
    const notOver = new Date(rec.meeting_time).getTime() > ctx.now.getTime();

    // Route 1: website booking, 1-hour alarm, call not over → WhatsApp reminder to the visitor
    if (key.startsWith("web_") && key.endsWith("-60") && notOver) {
      const b = await ctx.step("booking.load", () => ctx.records.get(NS_BOOKINGS, key.replace(/-60$/, "")));
      const wa = waNumber(b?.whatsapp);
      if (b?.status === "BOOKED" && wa) {
        await sendWhatsAppTemplate(ctx, "whatsapp.callReminder", wa, "mindhood_call_reminder::en", [firstName(b.name), fmtIST(b.start, "h:mm A"), b.meet_link ?? ""]);
      }
    }
    // Route 2: meeting not over → Pushover alarm, then remove the record
    if (notOver) {
      await pushoverEmergency(ctx, `⏰ Meeting in ${rec.lead}`, `${rec.title}\n🕒 ${fmtIST(rec.meeting_time, "ddd DD MMM, h:mm A")}\n📍 ${rec.location || "-"}`);
    }
    // Make left records of meetings already over in place (polled again every 2 minutes); we remove them.
    await ctx.records.delete(NS_ALARMS, key);
  },
};

/** Meeting Alarm 3: today's meetings at 10:00 IST. */
export const meetingAlarmDaily: Automation = {
  id: "meeting-alarm-daily",
  title: "Meeting Alarm 3 · Daily 10am summary",
  group: "meeting-alarm",
  makeScenarioId: 7720785,
  trigger: { source: "cron", name: "daily-10am" },
  async run(ctx) {
    const all = await ctx.step("alarms.list", () => ctx.records.list<AlarmRecord>(NS_ALARMS));
    const today = fmtIST(ctx.now, "YYYY-MM-DD");
    const lines = all
      .filter((r) => r.data.lead === "15 minutes")
      .sort((a, b) => a.data.meeting_time.localeCompare(b.data.meeting_time))
      .filter((r) => fmtIST(r.data.meeting_time, "YYYY-MM-DD") === today)
      .map((r) => `🕒 ${fmtIST(r.data.meeting_time, "h:mm A")} – ${r.data.title}${r.data.location ? `\n     📍 ${r.data.location}` : ""}`);
    const body = lines.join("\n").trim() || "No meetings scheduled for the rest of today.";
    await sendMessage(ctx, "alarm", OWNER, `📅 Today's meetings – ${fmtIST(ctx.now, "ddd, DD MMM")}\n\n${body}`, { label: "telegram.daily" });
  },
};

/** Runs a step whose failure Make ignored (stopOnHttpError off, or an Ignore error handler). */
export async function quiet(ctx: Ctx, fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (e) {
    ctx.log("ignored error (as in Make)", String((e as Error)?.message ?? e));
  }
}
