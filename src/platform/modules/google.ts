/** Google apps: Sheets, Calendar, Gmail. Each connection holds one account's refresh token. */
import { toNum, toText } from "../expr";
import { check } from "../filters";
import { ModuleError, type Connection, type ModuleIO, type ModuleImpl } from "../types";
import { apiCallModule, isWrite, request, toBytes } from "./net";

const tokens = new Map<string, { token: string; exp: number }>();
export const _clearTokens = () => tokens.clear();

async function accessToken(io: ModuleIO, c: Connection): Promise<string> {
  const hit = tokens.get(c.id);
  if (hit && hit.exp > Date.now() + 60_000) return hit.token;
  const r = await request(io, "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: c.secret.refresh_token,
      client_id: c.secret.client_id ?? io.ctx.env.GOOGLE_CLIENT_ID,
      client_secret: c.secret.client_secret ?? io.ctx.env.GOOGLE_CLIENT_SECRET,
    }),
  });
  const b = r.body as any;
  tokens.set(c.id, { token: b.access_token, exp: Date.now() + (b.expires_in ?? 3600) * 1000 });
  return b.access_token;
}

const bearer = async (io: ModuleIO) => ({ Authorization: `Bearer ${await accessToken(io, await io.connection())}` });

async function g(io: ModuleIO, url: string, method = "GET", body?: unknown) {
  const headers: Record<string, string> = { ...(await bearer(io)), "Content-Type": "application/json" };
  return (await request(io, url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })).body as any;
}

// ---------- Sheets ----------
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";

export function colIndex(letters: string): number {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
export function colLetter(i: number): string {
  let s = "";
  for (i += 1; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(65 + ((i - 1) % 26)) + s;
  return s;
}
const q = (sheet: string) => `'${toText(sheet).replace(/'/g, "''")}'`;

/** "A1:AZ1" → first column, last column, header row. */
function table(io: ModuleIO) {
  const m = /^([A-Z]+)(\d+):([A-Z]+)\d*$/i.exec(toText(io.input.tableFirstRow || "A1:Z1"))!;
  return { from: m[1].toUpperCase(), to: m[3].toUpperCase(), headerRow: Number(m[2]) };
}

const sheetUrl = (io: ModuleIO) => `${SHEETS}/${encodeURIComponent(toText(io.input.spreadsheetId))}`;

function rowBundle(values: unknown[], first: number, rowNumber: number) {
  const b: Record<string, unknown> = { __ROW_NUMBER__: rowNumber };
  values.forEach((v, k) => (b[String(first + k)] = v));
  return b;
}

/** Values keyed by column index → [values], with "" for gaps. */
function rowArray(values: Record<string, unknown>, first: number): unknown[] {
  const idx = Object.keys(values).map(Number).filter((n) => !isNaN(n));
  const max = Math.max(first - 1, ...idx);
  return Array.from({ length: max - first + 1 }, (_, k) => {
    const v = values[String(first + k)];
    return v === undefined || v === null ? "" : typeof v === "object" ? JSON.stringify(v) : v;
  });
}

const sheets: Record<string, ModuleImpl> = {
  /** Search rows: one bundle per matching row; none = the route stops here. */
  "google-sheets:filterRows": {
    async run(io) {
      const t = table(io);
      const start = t.headerRow + (io.input.includesHeaders === false ? 0 : 1);
      const range = `${q(io.input.sheetId)}!${t.from}${start}:${t.to}`;
      const url = `${sheetUrl(io)}/values/${encodeURIComponent(range)}?valueRenderOption=${io.input.valueRenderOption || "FORMATTED_VALUE"}&dateTimeRenderOption=${io.input.dateTimeRenderOption || "FORMATTED_STRING"}`;
      const r = await g(io, url);
      const first = colIndex(t.from);
      let rows = ((r?.values ?? []) as unknown[][])
        .map((vals, k) => rowBundle(vals, first, start + k))
        .filter((b) => Object.keys(b).length > 1 && Object.entries(b).some(([k, v]) => k !== "__ROW_NUMBER__" && v !== ""));
      const groups: { a: string; b?: unknown; o: string }[][] = io.input.filter ?? [];
      if (groups.length) rows = rows.filter((row) => groups.some((grp) => grp.every((c) => check(c.o, row[String(colIndex(toText(c.a)))], c.b))));
      if (io.input.sortOrder === "desc") rows.reverse();
      const limit = toNum(io.input.limit);
      return limit > 0 ? rows.slice(0, limit) : rows;
    },
  },
  "google-sheets:addRow": {
    effect: true,
    shadow: (io) => ({ ...io.input.values, __ROW_NUMBER__: 0 }),
    async run(io) {
      const t = table(io);
      const first = colIndex(t.from);
      const row = rowArray(io.input.values ?? {}, first);
      const range = `${q(io.input.sheetId)}!${t.from}${t.headerRow}`;
      const r = await g(
        io,
        `${sheetUrl(io)}/values/${encodeURIComponent(range)}:append?valueInputOption=${io.input.valueInputOption || "USER_ENTERED"}&insertDataOption=${io.input.insertDataOption || "INSERT_ROWS"}`,
        "POST",
        { values: [row] },
      );
      const n = Number(/(\d+)(?::[A-Z]+\d+)?$/.exec(r?.updates?.updatedRange ?? "")?.[1] ?? 0);
      return rowBundle(row, first, n);
    },
  },
  /** Update a row. Empty values leave the cell as it is (Make does the same). */
  "google-sheets:updateRow": {
    effect: true,
    shadow: (io) => ({ ...io.input.values, __ROW_NUMBER__: toNum(io.input.rowNumber) }),
    async run(io) {
      const row = toNum(io.input.rowNumber);
      if (!(row > 0)) throw new ModuleError(`${io.label}: no row number`);
      const set = Object.entries(io.input.values ?? {}).filter(([k, v]) => !isNaN(Number(k)) && v !== "" && v !== undefined && v !== null);
      const data = set.map(([k, v]) => ({ range: `${q(io.input.sheetId)}!${colLetter(Number(k))}${row}`, values: [[typeof v === "object" ? JSON.stringify(v) : v]] }));
      if (data.length) await g(io, `${sheetUrl(io)}/values:batchUpdate`, "POST", { valueInputOption: io.input.valueInputOption || "USER_ENTERED", data });
      return { ...Object.fromEntries(set), __ROW_NUMBER__: row };
    },
  },
  "google-sheets:clearRow": {
    effect: true,
    async run(io) {
      const t = table(io);
      const row = toNum(io.input.rowNumber);
      if (!(row > 0)) throw new ModuleError(`${io.label}: no row number`);
      await g(io, `${sheetUrl(io)}/values/${encodeURIComponent(`${q(io.input.sheetId)}!${t.from}${row}:${t.to}${row}`)}:clear`, "POST", {});
      return {};
    },
  },
  "google-sheets:getCell": {
    async run(io) {
      const r = await g(io, `${sheetUrl(io)}/values/${encodeURIComponent(`${q(io.input.sheetId)}!${io.input.cell}`)}`);
      return { value: r?.values?.[0]?.[0] ?? "" };
    },
  },
  "google-sheets:updateCell": {
    effect: true,
    async run(io) {
      await g(io, `${sheetUrl(io)}/values/${encodeURIComponent(`${q(io.input.sheetId)}!${io.input.cell}`)}?valueInputOption=${io.input.valueInputOption || "USER_ENTERED"}`, "PUT", { values: [[io.input.value]] });
      return { value: io.input.value };
    },
  },
  "google-sheets:makeAPICall": apiCallModule(() => "https://sheets.googleapis.com/v4", bearer),
};

// ---------- Gmail ----------
const b64url = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const b64 = (bytes: Uint8Array) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/(.{76})/g, "$1\r\n");
};
const encWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(new TextEncoder().encode(s)).replace(/\r\n/g, "")}?=`);
const list = (v: unknown) => (Array.isArray(v) ? v : v ? [v] : []).map((x: any) => toText(x?.address ?? x)).filter(Boolean);

export function buildMail(i: Record<string, any>): string {
  const html = i.bodyType !== "text";
  const headers = [
    `To: ${list(i.to).join(", ")}`,
    ...(list(i.cc).length ? [`Cc: ${list(i.cc).join(", ")}`] : []),
    ...(list(i.bcc).length ? [`Bcc: ${list(i.bcc).join(", ")}`] : []),
    ...(i.from ? [`From: ${i.from}`] : []),
    ...(i.replyTo ? [`Reply-To: ${i.replyTo}`] : []),
    `Subject: ${encWord(toText(i.subject))}`,
    "MIME-Version: 1.0",
  ];
  const body = `Content-Type: text/${html ? "html" : "plain"}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(new TextEncoder().encode(toText(i.content)))}`;
  const files: any[] = i.attachments ?? [];
  if (!files.length) return [...headers, body].join("\r\n");
  const boundary = "b_" + crypto.randomUUID().replace(/-/g, "");
  const parts = files.map(
    (f) =>
      `--${boundary}\r\nContent-Type: ${f.contentType || "application/octet-stream"}; name="${f.fileName}"\r\nContent-Disposition: attachment; filename="${f.fileName}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(toBytes(f.data))}`,
  );
  return [...headers, `Content-Type: multipart/mixed; boundary="${boundary}"`, "", `--${boundary}\r\n${body}`, ...parts, `--${boundary}--`].join("\r\n");
}

const gmail: Record<string, ModuleImpl> = {
  "google-email:sendAnEmail": {
    effect: true,
    shadow: () => ({ id: "shadow_email", threadId: "shadow_thread" }),
    async run(io) {
      if (!list(io.input.to).length) throw new ModuleError(`${io.label}: no recipient`);
      return g(io, "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", "POST", { raw: b64url(new TextEncoder().encode(buildMail(io.input))) });
    },
  },
  "google-email:makeAnApiCall": apiCallModule(() => "https://www.googleapis.com/gmail", bearer),
};

// ---------- Calendar ----------
const calendar: Record<string, ModuleImpl> = {
  "google-calendar:makeApiCall": apiCallModule(() => "https://www.googleapis.com/calendar", bearer),
};

// The free/busy query is a POST but only reads, so shadow runs it for real (website availability).
calendar["google-calendar:makeApiCall"].effect = (io) => isWrite(io.input.method) && !/\/freeBusy\/?(\?|$)/i.test(toText(io.input.url));

export const GOOGLE: Record<string, ModuleImpl> = { ...sheets, ...gmail, ...calendar };
