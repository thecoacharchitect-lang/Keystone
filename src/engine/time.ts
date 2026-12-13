/**
 * Date and number helpers that reproduce Make's formatDate / formatNumber output for
 * Asia/Kolkata, so messages read exactly as they do today. IST has no daylight saving,
 * so a fixed +05:30 offset is exact.
 */
const IST_MS = 330 * 60 * 1000;
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const pad = (n: number, w = 2) => String(n).padStart(w, "0");

/** Make-style pattern in IST. Tokens: YYYY YY MMMM MMM MM DD D dddd ddd d HH H hh h mm ss A X x */
export function fmtIST(date: Date | string | number, pattern: string): string {
  const d = new Date(new Date(date).getTime() + IST_MS);
  const h = d.getUTCHours();
  const map: Record<string, string> = {
    YYYY: String(d.getUTCFullYear()),
    YY: pad(d.getUTCFullYear() % 100),
    MMMM: MONTHS[d.getUTCMonth()],
    MMM: MONTHS[d.getUTCMonth()].slice(0, 3),
    MM: pad(d.getUTCMonth() + 1),
    DD: pad(d.getUTCDate()),
    D: String(d.getUTCDate()),
    dddd: DAYS[d.getUTCDay()],
    ddd: DAYS[d.getUTCDay()].slice(0, 3),
    d: String(d.getUTCDay()),
    HH: pad(h),
    H: String(h),
    hh: pad(h % 12 || 12),
    h: String(h % 12 || 12),
    mm: pad(d.getUTCMinutes()),
    ss: pad(d.getUTCSeconds()),
    A: h < 12 ? "AM" : "PM",
    X: String(Math.floor(new Date(date).getTime() / 1000)),
    x: String(new Date(date).getTime()),
  };
  return pattern.replace(/YYYY|YY|MMMM|MMM|MM|DD|D|dddd|ddd|d|HH|H|hh|h|mm|ss|A|X|x/g, (t) => map[t]);
}

/** ISO string with +05:30 offset, as Make's "YYYY-MM-DDTHH:mm:ssZ" gives for Asia/Kolkata. */
export function isoIST(date: Date | string | number): string {
  return fmtIST(date, "YYYY-MM-DDTHH:mm:ss") + "+05:30";
}

export const addMinutes = (d: Date | string, m: number) => new Date(new Date(d).getTime() + m * 60_000);
export const addHours = (d: Date | string, h: number) => addMinutes(d, h * 60);
export const addDays = (d: Date | string, n: number) => addMinutes(d, n * 1440);

/** Calendar-month add in IST (Make's addMonths), clamping to the month's last day. */
export function addMonthsIST(date: Date, months: number): Date {
  const d = new Date(date.getTime() + IST_MS);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return new Date(d.getTime() - IST_MS);
}

/** "YYYY-MM-DD" read as midnight IST. */
export function parseDateIST(s: string): Date {
  return new Date(`${s.slice(0, 10)}T00:00:00+05:30`);
}

/**
 * New "paid until" date: extend from the current one if it is still in the future,
 * else from now. Same rule as PY 2's Make formula.
 */
export function extendPaidUntil(current: string | undefined, months: number, now: Date): string {
  const today = fmtIST(now, "YYYY-MM-DD");
  const base = current && current > today ? parseDateIST(current) : now;
  return fmtIST(addMonthsIST(base, months), "YYYY-MM-DD");
}

/** Make parseNumber: "" and non-numbers give NaN. */
export function num(v: unknown): number {
  if (v === null || v === undefined || v === "") return NaN;
  const n = Number(String(v).replace(/,/g, "").trim());
  return Number.isFinite(n) ? n : NaN;
}
/** ifempty(parseNumber(v); fallback) */
export const numOr = (v: unknown, fallback: number) => (Number.isNaN(num(v)) ? fallback : num(v));

/** formatNumber(n; 0; "."; ","): western thousands, e.g. 14999 -> "14,999". */
export function fmtNum(n: number): string {
  return Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Indian grouping used in the quotation email, e.g. 150000 -> "1,50,000". */
export function fmtINR(n: number): string {
  return String(n).replace(/(\d)(?=(\d\d)+\d$)/g, "$1,");
}

export const escapeHTML = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const empty = (v: unknown) => v === undefined || v === null || v === "";
export const ifempty = <T>(v: T | undefined | null | "", fallback: T): T => (empty(v) ? fallback : (v as T));

/** First word of a name, capitalised (Make: capitalize(lower(first(split(trim(name); " "))))). */
export function firstName(name: unknown): string {
  const w = String(name ?? "").trim().split(" ")[0].toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** Digits only, then +91 for a 10-digit number, else + in front. Empty when too short. */
export function waNumber(raw: unknown): string {
  const d = String(raw ?? "").replace(/[^0-9]/g, "");
  if (d.length < 10) return "";
  return (d.length === 10 ? "+91" : "+") + d;
}
