import { CONFIG } from "../config";
import type { Ctx } from "../engine/types";
import { HttpError, json } from "./http";

type Account = "calendar" | "gmail" | "sheets";
const tokenCache = new Map<Account, { token: string; exp: number }>();

/** OAuth access token from the account's refresh token. Never logged or stored. */
async function accessToken(ctx: Ctx, acct: Account): Promise<string> {
  const hit = tokenCache.get(acct);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;
  const refresh = { calendar: ctx.env.GOOGLE_REFRESH_TOKEN_CALENDAR, gmail: ctx.env.GOOGLE_REFRESH_TOKEN_GMAIL, sheets: ctx.env.GOOGLE_REFRESH_TOKEN_SHEETS }[acct];
  const r = await json<any>(ctx, "Google token", "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refresh, client_id: ctx.env.GOOGLE_CLIENT_ID, client_secret: ctx.env.GOOGLE_CLIENT_SECRET }),
  });
  tokenCache.set(acct, { token: r.access_token, exp: Date.now() + (r.expires_in ?? 3600) * 1000 });
  return r.access_token;
}
export const _clearGoogleTokens = () => tokenCache.clear();

async function g<T = any>(ctx: Ctx, acct: Account, what: string, url: string, init: RequestInit = {}): Promise<T> {
  const token = await accessToken(ctx, acct);
  return json<T>(ctx, what, url, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) } });
}

// ---------- Calendar (primary calendar of the director@ account) ----------
const CAL = "https://www.googleapis.com/calendar/v3";

export function freeBusy(ctx: Ctx, timeMin: string, timeMax: string) {
  return ctx.step("calendar.freeBusy", async () => {
    const r = await g(ctx, "calendar", "Calendar freeBusy", `${CAL}/freeBusy`, {
      method: "POST",
      body: JSON.stringify({ timeMin, timeMax, timeZone: "Asia/Kolkata", items: [{ id: "primary" }] }),
    });
    return (r?.calendars?.primary?.busy ?? []) as { start: string; end: string }[];
  });
}

export function insertEvent(ctx: Ctx, event: Record<string, unknown>) {
  return ctx.effect(
    "calendar.insertEvent",
    event,
    () => g(ctx, "calendar", "Calendar insert", `${CAL}/calendars/primary/events?conferenceDataVersion=1&sendUpdates=all`, { method: "POST", body: JSON.stringify(event) }),
    { id: "shadow_event", hangoutLink: "https://meet.google.com/shadow", htmlLink: "https://calendar.google.com/shadow" },
  );
}

export function deleteEvent(ctx: Ctx, eventId: string) {
  return ctx.effect(
    "calendar.deleteEvent",
    { eventId },
    async () => {
      try {
        await g(ctx, "calendar", "Calendar delete", `${CAL}/calendars/primary/events/${encodeURIComponent(eventId)}?sendUpdates=all`, { method: "DELETE" });
      } catch (e) {
        // Already gone (deleted by hand, or an earlier attempt): nothing left to do.
        if (e instanceof HttpError && (e.status === 404 || e.status === 410)) return false;
        throw e;
      }
      return true;
    },
    true,
  );
}

// ---------- Gmail ----------
const b64 = (s: string) => {
  const bytes = new TextEncoder().encode(s);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};
const b64url = (s: string) => b64(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export function buildMime(to: string, subject: string, html: string): string {
  return [
    `To: ${to}`,
    `Subject: =?UTF-8?B?${b64(subject)}?=`,
    "MIME-Version: 1.0",
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    b64(html).replace(/(.{76})/g, "$1\r\n"),
  ].join("\r\n");
}

export function sendEmail(ctx: Ctx, label: string, to: string, subject: string, html: string) {
  return ctx.effect(
    label,
    { to, subject, htmlLength: html.length },
    async () => {
      const r = await g(ctx, "gmail", "Gmail send", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
        method: "POST",
        body: JSON.stringify({ raw: b64url(buildMime(to, subject, html)) }),
      });
      return { id: r.id };
    },
    { id: "shadow_mail" },
  );
}

// ---------- Sheets ----------
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

export function colLetter(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export interface SheetRow {
  rowNumber: number;
  /** Cell values by 0-based column index (Make's `0`, `1`, ... fields). */
  v: string[];
}

/**
 * Make's "Search Rows": rows (after the header) where every condition matches, as formatted text.
 * `conds` maps a 0-based column index to the exact text it must equal.
 */
export function findRows(ctx: Ctx, label: string, sheet: string, conds: Record<number, string>, opts: { limit?: number; desc?: boolean; lastCol?: string } = {}) {
  return ctx.step(label, async () => {
    const range = `${sheet}!A1:${opts.lastCol ?? "BZ"}`;
    const r = await g(ctx, "sheets", "Sheets read", `${SHEETS}/${CONFIG.SHEET_ID}/values/${encodeURIComponent(range)}?valueRenderOption=FORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`);
    const rows: string[][] = r.values ?? [];
    let out: SheetRow[] = [];
    rows.forEach((v, i) => {
      if (i === 0) return; // header
      if (Object.entries(conds).every(([c, want]) => (v[Number(c)] ?? "") === want)) out.push({ rowNumber: i + 1, v });
    });
    if (opts.desc) out = out.reverse();
    return out.slice(0, opts.limit ?? 1);
  });
}

/** Make's "Add a Row": `values` maps 0-based column index to value. */
export function appendRow(ctx: Ctx, label: string, sheet: string, values: Record<number, unknown>) {
  const max = Math.max(...Object.keys(values).map(Number));
  const row = Array.from({ length: max + 1 }, (_, i) => (values[i] === undefined || values[i] === null ? "" : String(values[i])));
  return ctx.effect(
    label,
    { sheet, row },
    async () => {
      await g(ctx, "sheets", "Sheets append", `${SHEETS}/${CONFIG.SHEET_ID}/values/${encodeURIComponent(sheet + "!A1")}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, {
        method: "POST",
        body: JSON.stringify({ values: [row] }),
      });
      return true;
    },
    true,
  );
}

/**
 * Make's "Update a Row" in map mode: writes only the listed cells. Like Make, an empty
 * string leaves the cell unchanged (Make needs the keyword "erase" to clear a cell).
 */
export function updateCells(ctx: Ctx, label: string, sheet: string, rowNumber: number, values: Record<number, unknown>) {
  const data = Object.entries(values)
    .filter(([, v]) => v !== "" && v !== undefined && v !== null)
    .map(([c, v]) => ({ range: `${sheet}!${colLetter(Number(c))}${rowNumber}`, values: [[String(v)]] }));
  return ctx.effect(
    label,
    { sheet, rowNumber, data },
    async () => {
      if (!data.length) return true;
      await g(ctx, "sheets", "Sheets update", `${SHEETS}/${CONFIG.SHEET_ID}/values:batchUpdate`, {
        method: "POST",
        body: JSON.stringify({ valueInputOption: "RAW", data }),
      });
      return true;
    },
    true,
  );
}
