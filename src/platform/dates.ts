/**
 * Dates as Make handles them: moment.js format tokens and IANA time zones.
 * The scenario time zone defaults to Asia/Kolkata (the TCA organisation setting).
 */
export const DEFAULT_TZ = "Asia/Kolkata";

const offsetCache = new Map<string, Intl.DateTimeFormat>();

/** Minutes east of UTC for `tz` at instant `d`. */
export function tzOffset(d: Date, tz: string): number {
  if (tz === "UTC" || tz === "Etc/UTC" || tz === "GMT") return 0;
  if (tz === "Asia/Kolkata" || tz === "Asia/Calcutta") return 330;
  let f = offsetCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    offsetCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - Math.floor(d.getTime() / 1000) * 1000) / 60000);
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const pad = (n: number, w = 2) => String(Math.abs(n)).padStart(w, "0");
const TOKENS = /\[([^\]]*)]|YYYY|YY|MMMM|MMM|MM|M|Do|DDDD|DD|D|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|SSS|A|a|X|x|ZZ|Z|Q|E/g;

export function toDate(v: unknown): Date | null {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v;
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return new Date(v);
  const d = new Date(String(v));
  return isNaN(d.getTime()) ? null : d;
}

export function formatDate(v: unknown, fmt: string, tz = DEFAULT_TZ): string {
  const date = toDate(v);
  if (!date) return "";
  const off = tzOffset(date, tz);
  const l = new Date(date.getTime() + off * 60000); // read with getUTC*
  const Y = l.getUTCFullYear(), M = l.getUTCMonth(), D = l.getUTCDate(), w = l.getUTCDay(), H = l.getUTCHours(), m = l.getUTCMinutes(), s = l.getUTCSeconds();
  const h12 = H % 12 === 0 ? 12 : H % 12;
  const z = (sep: string) => `${off >= 0 ? "+" : "-"}${pad(Math.floor(Math.abs(off) / 60))}${sep}${pad(Math.abs(off) % 60)}`;
  const ord = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
  return fmt.replace(TOKENS, (t, lit) => {
    if (lit !== undefined) return lit;
    switch (t) {
      case "YYYY": return String(Y);
      case "YY": return pad(Y % 100);
      case "MMMM": return MONTHS[M];
      case "MMM": return MONTHS[M].slice(0, 3);
      case "MM": return pad(M + 1);
      case "M": return String(M + 1);
      case "Do": return ord(D);
      case "DD": return pad(D);
      case "D": return String(D);
      case "DDDD": return pad(Math.floor((Date.UTC(Y, M, D) - Date.UTC(Y, 0, 0)) / 864e5), 3);
      case "dddd": return DAYS[w];
      case "ddd": return DAYS[w].slice(0, 3);
      case "dd": return DAYS[w].slice(0, 2);
      case "d": return String(w);
      case "E": return String(w === 0 ? 7 : w);
      case "HH": return pad(H);
      case "H": return String(H);
      case "hh": return pad(h12);
      case "h": return String(h12);
      case "mm": return pad(m);
      case "m": return String(m);
      case "ss": return pad(s);
      case "s": return String(s);
      case "SSS": return pad(date.getUTCMilliseconds(), 3);
      case "A": return H < 12 ? "AM" : "PM";
      case "a": return H < 12 ? "am" : "pm";
      case "X": return String(Math.floor(date.getTime() / 1000));
      case "x": return String(date.getTime());
      case "Z": return z(":");
      case "ZZ": return z("");
      case "Q": return String(Math.floor(M / 3) + 1);
    }
    return t;
  });
}

/** parseDate(text; format; tz). Unknown formats fall back to the built-in parser. */
export function parseDate(text: unknown, fmt?: string, tz = DEFAULT_TZ): Date | null {
  const s = String(text ?? "").trim();
  if (!s) return null;
  if (!fmt) return toDate(s);
  if (fmt === "X") return new Date(Number(s) * 1000);
  if (fmt === "x") return new Date(Number(s));
  const parts: string[] = [];
  const re = fmt.replace(/[.*+?^${}()|\\]/g, "\\$&").replace(TOKENS, (t, lit) => {
    if (lit !== undefined) return lit;
    parts.push(t);
    if (t === "MMMM" || t === "MMM" || t === "dddd" || t === "ddd") return "([A-Za-z]+)";
    if (t === "A" || t === "a") return "([AaPp][Mm])";
    if (t === "Z" || t === "ZZ") return "([+-]\\d\\d:?\\d\\d|Z)";
    return "(\\d+)";
  });
  const m = new RegExp("^" + re).exec(s);
  if (!m) return toDate(s);
  let Y = 1970, Mo = 0, D = 1, H = 0, Mi = 0, S = 0, pm: boolean | null = null, off: number | null = null;
  parts.forEach((t, i) => {
    const v = m[i + 1];
    if (t === "YYYY") Y = +v;
    else if (t === "YY") Y = 2000 + +v;
    else if (t === "MM" || t === "M") Mo = +v - 1;
    else if (t === "MMMM" || t === "MMM") Mo = MONTHS.findIndex((x) => x.toLowerCase().startsWith(v.toLowerCase().slice(0, 3)));
    else if (t === "DD" || t === "D") D = +v;
    else if (t === "HH" || t === "H" || t === "hh" || t === "h") H = +v;
    else if (t === "mm" || t === "m") Mi = +v;
    else if (t === "ss" || t === "s") S = +v;
    else if (t === "A" || t === "a") pm = v.toLowerCase() === "pm";
    else if (t === "Z" || t === "ZZ") off = v === "Z" ? 0 : (v[0] === "-" ? -1 : 1) * (+v.slice(1, 3) * 60 + +v.slice(-2));
  });
  if (pm === true && H < 12) H += 12;
  if (pm === false && H === 12) H = 0;
  const utc = Date.UTC(Y, Mo, D, H, Mi, S);
  const o = off ?? tzOffset(new Date(utc), tz);
  return new Date(utc - o * 60000);
}

export function addMonths(v: unknown, n: number, tz = DEFAULT_TZ): Date | null {
  const d = toDate(v);
  if (!d) return null;
  const off = tzOffset(d, tz);
  const l = new Date(d.getTime() + off * 60000);
  const day = l.getUTCDate();
  l.setUTCDate(1);
  l.setUTCMonth(l.getUTCMonth() + n);
  const last = new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth() + 1, 0)).getUTCDate();
  l.setUTCDate(Math.min(day, last));
  return new Date(l.getTime() - off * 60000);
}
