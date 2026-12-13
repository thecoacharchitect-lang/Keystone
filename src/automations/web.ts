import { CONFIG } from "../config";
import { freeBusy, insertEvent, sendEmail } from "../connectors/google";
import { notifyRelay, runMakeScenario, sendWhatsAppTemplate } from "../connectors/misc";
import { sendMessage } from "../connectors/telegram";
import { md5 } from "../engine/md5";
import { addDays, addHours, addMinutes, escapeHTML, firstName, fmtINR, fmtIST, isoIST, waNumber } from "../engine/time";
import type { Automation, SyncResponse } from "../engine/types";
import { NS_BOOKINGS, quiet, saveAlarm } from "./meeting-alarm";

export const NS_ENQUIRIES = "enquiries"; // was Make data store 212730

const CORS = { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" };
const reply = (status: number, body: string, extra: Record<string, string> = {}): SyncResponse => ({ status, body, headers: { ...CORS, ...extra } });
const yes = (v: unknown) => ["on", "true", "yes"].includes(String(v ?? "") === "" ? "none" : String(v));
const s = (v: unknown) => (v === undefined || v === null ? "" : String(v));

// ---------------------------------------------------------------- Web 1
export const webAvailability: Automation = {
  id: "web-availability",
  title: "Web 1 · Availability (booking widget)",
  makeScenarioId: 7869278,
  trigger: { source: "web", name: "availability" },
  sync: true,
  async run(ctx, q) {
    try {
      const from = q.from ? new Date(q.from) : ctx.now;
      const to = q.to ? new Date(q.to) : addDays(ctx.now, 22);
      const busy = await freeBusy(ctx, from.toISOString(), to.toISOString());
      return reply(200, JSON.stringify({ busy }), { "Cache-Control": "no-store" });
    } catch {
      return reply(200, JSON.stringify({ busy: [], error: true }));
    }
  },
};

// ---------------------------------------------------------------- Web 2
/** Mon–Fri 15:00–16:45 IST, or Tue/Wed/Fri 11:00–12:45 IST (start times). */
export function inWindow(start: Date): boolean {
  const dow = Number(fmtIST(start, "d"));
  const mins = Number(fmtIST(start, "H")) * 60 + Number(fmtIST(start, "mm"));
  const afternoon = dow >= 1 && dow <= 5 && mins >= 900 && mins <= 1005;
  const morning = [2, 3, 5].includes(dow) && mins >= 660 && mins <= 765;
  return afternoon || morning;
}

export function bookingChecks(b: any, now: Date): string {
  const start = new Date(b.start);
  const end = new Date(b.end);
  const lenok = Math.floor(addMinutes(start, 15).getTime() / 1000) === Math.floor(end.getTime() / 1000);
  const noticeok = Math.floor(start.getTime() / 1000) > Math.floor(addHours(now, 12).getTime() / 1000);
  const spamok = s(b.website).length === 0;
  const emailok = s(b.email).includes("@");
  return [lenok, noticeok, yes(b.consent), spamok, emailok].map((x) => (x ? "Y" : "N")).join("");
}

function bookingEmail(b: any, first: string, meet: string) {
  return `<div style="background:#f4f4f0;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#1b1f1e"><div style="max-width:560px;margin:0 auto;background:#ffffff"><div style="background:#0b0f0e;padding:20px 28px;color:#ffffff;font-family:Georgia,serif;font-size:20px;border-bottom:4px solid #ffea00">&#208;e Pankaj&#8217;s <span style="color:#ffea00;font-style:italic">Mindhood</span></div><div style="padding:28px"><p style="font-size:16px;margin:0 0 16px">Hi ${escapeHTML(first)},</p><p style="font-size:16px;line-height:1.5;margin:0 0 20px">Your 15-minute call with <b>Pankkaj Bhadage</b> is confirmed.</p><table cellpadding="0" cellspacing="0" style="font-size:15px;line-height:1.6;margin:0 0 24px"><tr><td style="color:#6b716f;padding:0 16px 8px 0;vertical-align:top">When</td><td style="padding:0 0 8px"><b>${fmtIST(b.start, "dddd, D MMMM YYYY")}</b><br>${fmtIST(b.start, "h:mm A")} &#8211; ${fmtIST(b.end, "h:mm A")} IST</td></tr><tr><td style="color:#6b716f;padding:0 16px 0 0;vertical-align:top">Topic</td><td>${escapeHTML(b.topic)}</td></tr></table><p style="margin:0 0 24px"><a href="${meet}" style="display:inline-block;background:#ffea00;color:#0b0f0e;text-decoration:none;font-weight:bold;padding:12px 26px;border-radius:999px">Join Google Meet</a></p><p style="font-size:14px;line-height:1.6;color:#3a403e;margin:0 0 12px">Please join 5 minutes early, from a quiet place with a stable connection. A calendar invitation has also been sent to this address.</p><p style="font-size:14px;line-height:1.6;color:#3a403e;margin:0 0 24px">Need a different time? Reply to this email or WhatsApp us on <a href="https://wa.me/919075061166" style="color:#0b0f0e">+91 90750 61166</a>.</p><p style="font-size:14px;line-height:1.6;margin:0">Warm regards,<br><b>&#208;e Pankaj&#8217;s Mindhood</b><br><a href="https://pankajmindhood.com" style="color:#6b716f">pankajmindhood.com</a></p></div></div></div>`;
}

export const webBookCall: Automation = {
  id: "web-book-call",
  title: "Web 2 · Book a call",
  makeScenarioId: 7869287,
  trigger: { source: "web", name: "book-call" },
  sync: true,
  async run(ctx, b) {
    const start = new Date(b.start);
    const win = inWindow(start) ? 1 : 0;
    const checks = bookingChecks(b, ctx.now);
    if (win < 1 || checks !== "YYYYY") return reply(400, JSON.stringify({ ok: false, reason: "invalid", win: String(win), checks }));

    const busy = await freeBusy(ctx, start.toISOString(), new Date(b.end).toISOString());
    if (busy.length > 0) return reply(200, JSON.stringify({ ok: false, reason: "taken" }));

    let ev: { id: string; hangoutLink?: string; htmlLink?: string };
    try {
      ev = await insertEvent(ctx, {
        summary: `Mindhood call · ${s(b.name)}`,
        description: `Booked through the Mindhood website.\nTopic: ${s(b.topic)}\nName: ${s(b.name)}\nEmail: ${s(b.email)}\nWhatsApp: ${s(b.whatsapp)}\nNote: ${s(b.note) || "-"}`,
        start: { dateTime: isoIST(b.start), timeZone: "Asia/Kolkata" },
        end: { dateTime: isoIST(b.end), timeZone: "Asia/Kolkata" },
        attendees: [{ email: s(b.email).trim() }],
        conferenceData: { createRequest: { requestId: `web${ctx.now.getTime()}`, conferenceSolutionKey: { type: "hangoutsMeet" } } },
        reminders: { useDefault: true },
      });
    } catch {
      return reply(200, JSON.stringify({ ok: false, reason: "error" }));
    }
    const bid = `web_${ev.id}`;
    const meet = ev.hangoutLink || ev.htmlLink || "";
    const title = `Website call · ${s(b.name)}`;
    const startIso = start.toISOString();
    await saveAlarm(ctx, `${bid}-60`, { lead: "1 hour", title, chat_id: CONFIG.ALARM_OWNER_CHAT, location: meet, alert_time: addMinutes(start, -60).toISOString(), meeting_time: startIso });
    await saveAlarm(ctx, `${bid}-15`, { lead: "15 minutes", title, chat_id: CONFIG.ALARM_OWNER_CHAT, location: meet, alert_time: addMinutes(start, -15).toISOString(), meeting_time: startIso });
    await ctx.records.put(NS_BOOKINGS, bid, {
      end: s(b.end), name: s(b.name), note: s(b.note), email: s(b.email), start: s(b.start), topic: s(b.topic),
      status: "BOOKED", created: ctx.now.toISOString(), event_id: ev.id, whatsapp: s(b.whatsapp), meet_link: meet,
    });
    await quiet(ctx, () =>
      sendMessage(
        ctx,
        "alarm",
        CONFIG.ALARM_OWNER_CHAT,
        `📞 Website call booked\n👤 ${s(b.name)}\n📌 ${s(b.topic)}\n🕒 ${fmtIST(start, "ddd, DD MMM YYYY, h:mm A")} (15 min)\n📱 WhatsApp: ${s(b.whatsapp)}\n✉️ ${s(b.email)}\n🔗 ${meet}\n📝 ${s(b.note) || "-"}\n` +
          `⏰ Alarms: ${fmtIST(addMinutes(start, -60), "h:mm A")} and ${fmtIST(addMinutes(start, -15), "h:mm A")}\nRef: ${bid}\n\n` +
          `❌ Need to cancel? Tap below. The calendar event is removed, the visitor is notified by email and your alarms are cleared.`,
        { keyboard: { inline_keyboard: [[{ text: "❌ Cancel call", callback_data: `cancel:${bid}` }]] }, label: "telegram.booked" },
      ),
    );
    ctx.respond(reply(200, JSON.stringify({ ok: true, meet })));

    const first = firstName(b.name);
    await quiet(ctx, () => sendEmail(ctx, "gmail.bookingConfirmation", s(b.email).trim(), `Confirmed: your call with Pankkaj Bhadage on ${fmtIST(start, "ddd, D MMM, h:mm A")} IST`, bookingEmail(b, first, meet)));
    const wa = waNumber(b.whatsapp);
    if (wa) await quiet(ctx, () => sendWhatsAppTemplate(ctx, "whatsapp.callConfirmation", wa, "mindhood_call_confirmation::en", [first, fmtIST(start, "ddd, D MMM, h:mm A"), meet]));
  },
};

// ---------------------------------------------------------------- Web 3
export const webEnquiry: Automation = {
  id: "web-enquiry",
  title: "Web 3 · Enquiries",
  makeScenarioId: 7869297,
  trigger: { source: "web", name: "enquiry" },
  sync: true,
  async run(ctx, f) {
    const checks = [yes(f.consent), s(f.website).length === 0, s(f.email).includes("@")].map((x) => (x ? "Y" : "N")).join("");
    const wantsUpdates = yes(f.updates) ? "YES" : "NO";
    const progs = `${s(f.programs)} ${s(f.interest)}`.trim();
    const funnel = wantsUpdates === "YES" && progs.includes("Mind Sanitization") ? "YES" : "NO";
    if (checks !== "YYY") return reply(400, JSON.stringify({ ok: false, reason: "invalid", checks }));

    const form = s(f.form) || "contact";
    await ctx.records.put(NS_ENQUIRIES, `enq_${ctx.now.getTime()}`, {
      who: s(f.who), city: s(f.city), form, name: s(f.name), type: s(f.type), email: s(f.email), funnel, created: ctx.now.toISOString(),
      message: s(f.message), updates: wantsUpdates, programs: progs, timeline: s(f.timeline), whatsapp: s(f.whatsapp),
      designation: s(f.designation), organisation: s(f.organisation), participants: s(f.participants),
    });
    const text =
      `🌐 New website enquiry (${form}${f.type ? ` · ${f.type}` : ""})\n👤 ${s(f.name)}${f.organisation ? ` · ${f.organisation}` : ""}${f.designation ? ` (${f.designation})` : ""}\n` +
      `📱 ${s(f.whatsapp)}\n✉️ ${s(f.email)}\n📍 ${s(f.city) || "-"}\n🎯 ${progs || "-"}${f.who ? `\n👥 ${f.who}` : ""}${f.participants ? `\n👥 Participants: ${f.participants}` : ""}` +
      `${f.timeline ? `\n🗓 Timeline: ${f.timeline}` : ""}\n📝 ${s(f.message) || "-"}\n🔔 Updates: ${wantsUpdates} · ₹99 funnel: ${funnel}`;
    await quiet(ctx, () => notifyRelay(ctx, text));
    ctx.respond(reply(200, JSON.stringify({ ok: true, funnel })));
    if (funnel === "YES") {
      await runMakeScenario(ctx, "make.msmIntake", CONFIG.MSM_INTAKE_SCENARIO_ID, { name: s(f.name), phone: s(f.whatsapp), source: "website", consent: "yes" });
    }
  },
};

// ---------------------------------------------------------------- Web 4
const FEES: Record<string, number[]> = {
  spark: [19000, 30000, 32000, 50000, 80000],
  half: [35000, 45000, 60000, 90000, 120000],
  full: [60000, 70000, 90000, 120000, 150000],
  two: [100000, 120000, 150000, 200000, 255000],
  journey: [100000, 155000, 165000, 255000, 410000],
};
const FORMAT_LABEL: Record<string, string> = {
  spark: "90-minute Spark",
  half: "Half-day Reset (about 4 hours)",
  full: "Full-day Immersion (about 7 hours)",
  two: "2-day Deep Dive (about 14 hours)",
  journey: "6-week Journey (6 weekly sessions of 90 minutes)",
};
const MODE_F: Record<string, number> = { person: 1, online: 0.85, hybrid: 1.1 };
const MODE_LABEL: Record<string, string> = { person: "In person", online: "Live online", hybrid: "Hybrid (room + remote)" };
const FREE_DOMAINS =
  "|gmail.com|googlemail.com|yahoo.com|yahoo.co.in|ymail.com|rediffmail.com|hotmail.com|outlook.com|live.com|msn.com|icloud.com|me.com|aol.com|protonmail.com|proton.me|zohomail.com|gmx.com|mail.com|yandex.com|";

/** Make's round(): half away from zero. */
const mround = (x: number) => Math.sign(x) * Math.round(Math.abs(x));

export function quote(q: any, now: Date) {
  const people = q.participants === undefined || q.participants === "" ? 0 : Number(q.participants);
  const fees = FEES[s(q.format)] ?? [];
  const modef = MODE_F[s(q.mode)] ?? 0;
  const aud = s(q.audience);
  const senior = aud.includes("Senior leaders") || aud.includes("Founders") ? 1.25 : 1;
  const domain = s(q.email).split("@").pop()!.trim().toLowerCase();
  const free = FREE_DOMAINS.includes(`|${domain}|`);
  const tier = people <= 25 ? 0 : people <= 50 ? 1 : people <= 100 ? 2 : people <= 200 ? 3 : 4;
  const base = fees[tier] ?? NaN;
  const checks = [yes(q.consent), s(q.website).length === 0, domain.includes("."), !free, people >= 10 && people <= 500, fees.length > 0, modef > 0]
    .map((x) => (x ? "Y" : "N"))
    .join("");
  const raw = base * modef * senior;
  const fee = raw < 100000 ? mround(raw / 1000) * 1000 : mround(raw / 5000) * 5000;
  const crews = Math.ceil(people / 50);
  const r1 = mround((fee * 0.1) / 500) * 500;
  const r2 = mround((fee * 0.7) / 500) * 500;
  const r4 = fee - 2 * r1 - r2;
  const per = mround(fee / people / 10) * 10;
  const team = crews === 1 ? "Pankkaj Bhadage with 1 assistant" : `Pankkaj Bhadage, ${crews - 1}${crews > 2 ? " more coaches" : " more coach"} and ${crews} assistants`;
  return {
    people, checks, fee, r1, r2, r4, per, team, senior,
    fmtlabel: FORMAT_LABEL[s(q.format)] ?? "",
    modelabel: MODE_LABEL[s(q.mode)] ?? "",
    first: firstName(s(q.name).trim() === "" ? "there" : q.name),
    qkey: `quote_${md5(s(q.email).trim().toLowerCase())}`,
    ref: `MQ-${fmtIST(now, "YYMMDD-HHmm")}`,
    ffee: fmtINR(fee), fr1: fmtINR(r1), fr2: fmtINR(r2), fr4: fmtINR(r4), fper: fmtINR(per),
    valid: fmtIST(addDays(now, 30), "D MMMM YYYY"),
    pay: q.format === "journey" ? "50% advance to block the dates, 25% after session 3 and 25% on completion." : "30% advance to block the date; balance 70% within 7 days after the session.",
  };
}

function quoteEmail(q: any, v: ReturnType<typeof quote>, now: Date) {
  const row = (label: string, value: string, first = false) =>
    `<tr><td style="color:#6b716f;padding:9px 14px 9px 0;border-bottom:1px solid #e3dfd4;vertical-align:top${first ? ";width:130px" : ""}">${label}</td><td style="padding:9px 0;border-bottom:1px solid #e3dfd4">${value}</td></tr>`;
  const line = (label: string, amount: string) =>
    `<tr><td style="padding:8px 12px 8px 0;border-bottom:1px solid #e3dfd4">${label}</td><td align="right" style="padding:8px 0;border-bottom:1px solid #e3dfd4;white-space:nowrap">&#8377;${amount}</td></tr>`;
  const city = s(q.city).trim().length > 0 ? ` &#183; ${escapeHTML(q.city)}` : "";
  return `<div style="background:#f4f4f0;padding:24px 12px;font-family:Arial,Helvetica,sans-serif;color:#1b1f1e"><div style="max-width:600px;margin:0 auto;background:#ffffff"><div style="background:#0b0f0e;padding:20px 28px;color:#ffffff;font-family:Georgia,serif;font-size:20px;border-bottom:4px solid #ffea00">&#208;e Pankaj&#8217;s <span style="color:#ffea00;font-style:italic">Mindhood</span></div><div style="padding:28px"><p style="font-size:12px;color:#6b716f;margin:0 0 18px;letter-spacing:.04em">QUOTATION ${v.ref} &#183; ${fmtIST(now, "D MMMM YYYY")}</p><p style="font-size:16px;margin:0 0 14px">Hi ${escapeHTML(v.first)},</p><p style="font-size:16px;line-height:1.5;margin:0 0 22px">Thank you for designing your team&#8217;s experience with us. Here is your detailed quotation for <b>${escapeHTML(q.design_name)}</b> at ${escapeHTML(q.organisation)}.</p><table cellpadding="0" cellspacing="0" style="width:100%;font-size:14px;line-height:1.5;margin:0 0 22px;border-top:1px solid #e3dfd4">${row("Group", `${v.people} participants &#183; ${escapeHTML(q.audience)}`, true)}${row("Format", `${v.fmtlabel} &#183; ${v.modelabel}${city}`)}${row("Built from", escapeHTML(q.programs))}${row("Moves them to", escapeHTML(q.outcomes))}${row("Team on the day", v.team)}</table><p style="font-size:14px;line-height:1.6;color:#3a403e;margin:0 0 22px">Every Mindhood experience opens with <b>Mind Sanitization</b>, a guided reset that clears mental clutter so the rest of the work can land. It is included in this quotation.</p><table cellpadding="0" cellspacing="0" style="width:100%;font-size:14px;line-height:1.5;margin:0 0 8px">${line("Discovery call and pre-session pulse check", v.fr1)}${line(`Sessions, designed and led by ${v.team}`, v.fr2)}${line("Participant takeaways, printed tools and activity materials", v.fr1)}${line("30-day follow-up check-in with your leadership", v.fr4)}<tr><td style="padding:12px 12px 8px 0;font-size:16px"><b>Total</b></td><td align="right" style="padding:12px 0 8px;font-size:18px;white-space:nowrap"><b>&#8377;${v.ffee}</b></td></tr></table><p style="font-size:13px;color:#6b716f;margin:0 0 22px">About &#8377;${v.fper} per participant.</p><p style="font-size:14px;line-height:1.6;color:#3a403e;margin:0 0 12px"><b>Includes:</b> discovery call, customised session design, facilitation by Pankkaj Bhadage and team, participant takeaways, printed tools, materials for the experiential activities and a 30-day follow-up.</p><p style="font-size:14px;line-height:1.6;color:#3a403e;margin:0 0 24px"><b>Terms:</b> valid until ${v.valid}. ${v.pay} One free reschedule with 7+ days&#8217; notice; with less than 7 days&#8217; notice the advance is non-refundable.${q.mode === "online" ? "" : " Outside Pune: &#8377;3,000 per team member per day, plus travel and stay at actuals."}</p><p style="margin:0 0 16px"><a href="https://pankajmindhood.com/contact#book" style="display:inline-block;background:#ffea00;color:#0b0f0e;text-decoration:none;font-weight:bold;padding:12px 26px;border-radius:999px">Book a call to fix your dates</a></p><p style="font-size:14px;line-height:1.6;color:#3a403e;margin:0 0 24px">Want to adjust anything? Simply reply to this email, or WhatsApp us on <a href="https://wa.me/919075061166" style="color:#0b0f0e">+91 90750 61166</a>.</p><p style="font-size:14px;line-height:1.6;margin:0">Warm regards,<br><b>Pankkaj Bhadage</b><br>&#208;e Pankaj&#8217;s Mindhood<br><a href="https://pankajmindhood.com" style="color:#6b716f">pankajmindhood.com</a></p></div></div></div>`;
}

export const webCorporateQuote: Automation = {
  id: "web-corporate-quote",
  title: "Web 4 · Corporate quote",
  makeScenarioId: 7957088,
  trigger: { source: "web", name: "corporate-quote" },
  sync: true,
  async run(ctx, q) {
    const v = quote(q, ctx.now);
    const already = await ctx.step("quote.exists", () => ctx.records.exists(NS_ENQUIRIES, v.qkey));
    if (v.checks !== "YYYYYYY") return reply(400, JSON.stringify({ ok: false, reason: "invalid", checks: v.checks }));
    if (already) return reply(200, JSON.stringify({ ok: false, reason: "already" }));
    try {
      await sendEmail(ctx, "gmail.quotation", s(q.email).trim(), `Your quotation: ${s(q.design_name)} for ${s(q.organisation)}`, quoteEmail(q, v, ctx.now));
    } catch {
      return reply(200, JSON.stringify({ ok: false, reason: "mail" }));
    }
    if (!(await ctx.records.exists(NS_ENQUIRIES, v.qkey))) {
      await ctx.records.put(NS_ENQUIRIES, v.qkey, {
        city: s(q.city), form: "corp_quote", name: s(q.name), type: "corporate", email: s(q.email), funnel: "NO", created: ctx.now.toISOString(),
        message: `${v.ref} · ${s(q.design_name)} · ${v.fmtlabel} · ${v.modelabel} · ₹${v.ffee} · Outcomes: ${s(q.outcomes)} · Challenges: ${s(q.challenges)} · Notes: ${s(q.notes) || "-"} · Also tried: ${s(q.also_tried) || "-"}`,
        updates: "NO", programs: s(q.programs), timeline: s(q.timeline), whatsapp: s(q.whatsapp), designation: s(q.designation), organisation: s(q.organisation), participants: String(v.people),
      });
    }
    await quiet(ctx, () =>
      notifyRelay(
        ctx,
        `🏢 Corporate quotation sent (${v.ref})\n👤 ${s(q.name)}${q.designation ? ` (${q.designation})` : ""} · ${s(q.organisation)}\n✉️ ${s(q.email)}\n📱 ${s(q.whatsapp)}\n📍 ${s(q.city) || "-"}\n` +
          `✨ ${s(q.design_name)} for ${v.people} · ${s(q.audience)}\n🗂 ${v.fmtlabel} · ${v.modelabel}\n💰 ₹${v.ffee}\n🧩 ${s(q.programs)}\n🎯 ${s(q.outcomes)}\n⚠️ ${s(q.challenges)}\n🗓 ${s(q.timeline) || "-"}\n📝 ${s(q.notes) || "-"}\n🔁 Also tried: ${s(q.also_tried) || "-"}`,
      ),
    );
    return reply(200, JSON.stringify({ ok: true, fee: v.fee, ffee: v.ffee, ref: v.ref }));
  },
};

