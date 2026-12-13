import Anthropic from "@anthropic-ai/sdk";
import type { Ctx } from "../engine/types";
import { fmtIST } from "../engine/time";

export interface MeetingParse {
  action: "save" | "cancel" | "none";
  title: string;
  /** "YYYY-MM-DDTHH:mm:00+05:30" */
  start: string;
  location: string;
  reason: string;
}

const SCHEMA = {
  type: "object",
  properties: {
    action: { type: "string", enum: ["save", "cancel", "none"] },
    title: { type: "string", description: "short title of the event" },
    start: { type: "string", description: "YYYY-MM-DDTHH:mm:00+05:30, or empty string when action is none" },
    location: { type: "string", description: "place or meeting link, or empty string" },
    reason: { type: "string", description: "if action is none, a short reason; otherwise empty string" },
  },
  required: ["action", "title", "start", "location", "reason"],
  additionalProperties: false,
} as const;

/** The Meeting Alarm 1 prompt, unchanged apart from the output format (now enforced by a schema). */
export function meetingPrompt(now: Date, replyTo: string, text: string): string {
  return `You manage meeting reminders from messages the user sends (pasted from WhatsApp/email, or typed).
Current date and time in India (IST, UTC+05:30): ${fmtIST(now, "dddd, YYYY-MM-DD HH:mm")}

Earlier saved meeting the user is replying to (empty = none):
<<<
${replyTo}
>>>

User's message:
<<<
${text}
>>>

Return one JSON object: action ("save", "cancel" or "none"), title (short title of the event), start ("YYYY-MM-DDTHH:mm:00+05:30"), location (place or meeting link, or empty string), reason (if action is none, a short reason).

Rules:
- If replying to an earlier meeting and the user wants to cancel/delete/drop it: action = cancel (fill title from the earlier meeting).
- If replying to an earlier meeting with a change (new time, date, or place): action = save, with the FULL updated details; keep anything not changed from the earlier meeting.
- Otherwise: ANY event, meeting, call, appointment, task or personal/self time counts, including events with only the user. Never reject because it is personal.
- action = none ONLY if you cannot find both a date (or relative day like today/tomorrow) and a time.
- Resolve relative dates from the current date above. Dates like 28/09/2026 are DD/MM/YYYY.
- If the message gives another timezone, convert the start to IST. If a date has no year, pick the next upcoming one.`;
}

/** Reads a pasted or typed message into a meeting. A read (no outside effect), so it runs in shadow mode too. */
export function parseMeeting(ctx: Ctx, replyTo: string, text: string): Promise<MeetingParse> {
  return ctx.step("claude.parseMeeting", async () => {
    const client = new Anthropic({ apiKey: ctx.env.ANTHROPIC_API_KEY, fetch: ctx.fetch, maxRetries: 2 });
    const msg = await client.messages.create({
      model: ctx.env.CLAUDE_MODEL || "claude-haiku-5-5",
      max_tokens: 2000,
      output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA as any } },
      messages: [{ role: "user", content: meetingPrompt(ctx.now, replyTo, text) }],
    } as any);
    if ((msg as any).stop_reason === "refusal") {
      return { action: "none", title: "", start: "", location: "", reason: "The message could not be read." } satisfies MeetingParse;
    }
    const block = (msg as any).content.find((b: any) => b.type === "text");
    if (!block) throw new Error(`Claude: no text in reply (stop_reason ${(msg as any).stop_reason})`);
    return JSON.parse(block.text) as MeetingParse;
  });
}
