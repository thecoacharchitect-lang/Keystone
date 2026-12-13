/** Next run time for a scheduled scenario (Make's scheduling rules, in the scenario time zone). */
import { tzOffset } from "./dates";
import type { Schedule } from "./types";

interface Wall {
  y: number;
  mo: number; // 0-11
  d: number;
  dow: number; // 0 = Sunday
  min: number; // minutes since local midnight
}

function wall(t: Date, tz: string): Wall {
  const l = new Date(t.getTime() + tzOffset(t, tz) * 60000);
  return { y: l.getUTCFullYear(), mo: l.getUTCMonth(), d: l.getUTCDate(), dow: l.getUTCDay(), min: l.getUTCHours() * 60 + l.getUTCMinutes() };
}

/** The instant of local y-mo-d at `min` minutes past midnight in tz. */
function at(y: number, mo: number, d: number, min: number, tz: string): Date {
  const guess = Date.UTC(y, mo, d, 0, min);
  const first = guess - tzOffset(new Date(guess), tz) * 60000;
  return new Date(guess - tzOffset(new Date(first), tz) * 60000);
}

const hm = (s: string | undefined) => {
  const [h, m] = (s ?? "00:00").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** First local day (from `after`'s day, up to a year on) matching `ok`, at `min`, later than `after`. */
function nextDay(after: Date, tz: string, min: number, ok: (w: Wall) => boolean): Date | null {
  const w0 = wall(after, tz);
  for (let k = 0; k < 400; k++) {
    const t = at(w0.y, w0.mo, w0.d + k, min, tz);
    if (t > after && ok(wall(t, tz))) return t;
  }
  return null;
}

function inWindow(s: Schedule, t: Date, tz: string): boolean {
  if (!s.restrict?.length) return true;
  const w = wall(t, tz);
  return s.restrict.some(
    (r) =>
      (!r.days?.length || r.days.includes(w.dow)) &&
      (!r.months?.length || r.months.includes(w.mo + 1)) &&
      (!r.time || (w.min >= hm(r.time[0]) && w.min < Math.max(hm(r.time[1]), hm(r.time[0]) + 1))),
  );
}

/** Next run strictly after `after`, or null when the scenario has no (more) timed runs. */
export function nextRun(s: Schedule, after: Date, tz: string): Date | null {
  const from = s.between?.[0] ? new Date(s.between[0]) : null;
  const to = s.between?.[1] ? new Date(s.between[1]) : null;
  const base = from && from > after ? new Date(from.getTime() - 1) : after;
  let t: Date | null = null;
  switch (s.type) {
    case "indefinitely": {
      const step = Math.max(60, s.interval ?? 900) * 1000;
      t = new Date(base.getTime() + step);
      // Move forward to the next minute inside a restrict window (up to 8 days).
      for (let k = 0; !inWindow(s, t, tz) && k < 8 * 24 * 60; k++) t = new Date(Math.ceil((t.getTime() + 1) / 60000) * 60000);
      if (!inWindow(s, t, tz)) t = null;
      break;
    }
    case "daily":
      t = nextDay(base, tz, hm(s.time), () => true);
      break;
    case "weekly":
      t = nextDay(base, tz, hm(s.time), (w) => (s.days ?? []).includes(w.dow));
      break;
    case "monthly":
      t = nextDay(base, tz, hm(s.time), (w) => (s.dates ?? []).includes(w.d));
      break;
    case "once": {
      const d = s.date ? new Date(s.date) : null;
      t = d && d > after ? d : null;
      break;
    }
    default:
      return null;
  }
  return t && (!to || t <= to) ? t : null;
}
