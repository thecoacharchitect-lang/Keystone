/**
 * Make's formula language: "text {{function(a; b)}} more" with module references such as
 * 1.message.text, 2.`22`, 100.`__IMTINDEX__`. Scenarios keep the formulas they had in Make.
 */
import { createHash, createHmac } from "node:crypto";
import { md5 } from "../engine/md5";
import { addMonths, DEFAULT_TZ, formatDate, parseDate, toDate } from "./dates";

export interface Scope {
  /** Output bundle of module `id` for the current branch, or undefined. */
  ref(id: number): unknown;
  now: Date;
  tz?: string;
  vars?: Record<string, unknown>;
}

// ---------------------------------------------------------------- tokens
type Tok =
  | { t: "str"; v: string }
  | { t: "num"; v: number }
  | { t: "id"; v: string }
  | { t: "ref"; id: number; path: (string | number)[] }
  | { t: "op"; v: string };

const OPS = ["<=", ">=", "!=", "<>", "=", "<", ">", "+", "-", "*", "/", "%", "(", ")", ";", ","];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  const readPath = (): (string | number)[] => {
    const path: (string | number)[] = [];
    for (;;) {
      if (src[i] === "[") {
        const j = src.indexOf("]", i);
        const inner = src.slice(i + 1, j).trim();
        path.push(inner === "" ? "[]" : /^\d+$/.test(inner) ? Number(inner) : inner);
        i = j + 1;
        continue;
      }
      if (src[i] !== ".") break;
      i++;
      if (src[i] === "`") {
        const j = src.indexOf("`", i + 1);
        path.push(src.slice(i + 1, j));
        i = j + 1;
      } else {
        const m = /^[A-Za-z0-9_$@#]+/.exec(src.slice(i));
        if (!m) break;
        path.push(m[0]);
        i += m[0].length;
      }
    }
    return path;
  };
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    if (c === '"') {
      let s = "";
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === "\\" && (src[i + 1] === '"' || src[i + 1] === "\\")) i++;
        s += src[i++];
      }
      i++;
      out.push({ t: "str", v: s });
      continue;
    }
    const ref = /^(\d+)(?=\.[A-Za-z_$`@#]|\[)/.exec(src.slice(i));
    if (ref) {
      i += ref[1].length;
      out.push({ t: "ref", id: Number(ref[1]), path: readPath() });
      continue;
    }
    const num = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (num) {
      i += num[0].length;
      out.push({ t: "num", v: Number(num[0]) });
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) {
      i += id[0].length;
      // variables like var.scenario.id, or keyword paths
      const path = src[i] === "." ? readPath() : [];
      out.push(path.length ? { t: "ref", id: -1, path: [id[0], ...path] } : { t: "id", v: id[0] });
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new Error(`Formula: unexpected "${c}" in ${src}`);
    out.push({ t: "op", v: op });
    i += op.length;
  }
  return out;
}

// ---------------------------------------------------------------- parse
type Node =
  | { k: "lit"; v: unknown }
  | { k: "kw"; v: string }
  | { k: "ref"; id: number; path: (string | number)[] }
  | { k: "call"; name: string; args: Node[] }
  | { k: "bin"; op: string; a: Node; b: Node }
  | { k: "neg"; a: Node };

const PREC: [string[], number][] = [
  [["or"], 1],
  [["and"], 2],
  [["=", "!=", "<>", "<", ">", "<=", ">="], 3],
  [["+", "-"], 4],
  [["*", "/", "%"], 5],
];
const precOf = (t: Tok | undefined) => {
  if (!t) return 0;
  const v = t.t === "op" ? t.v : t.t === "id" && (t.v === "and" || t.v === "or") ? t.v : null;
  if (!v) return 0;
  return PREC.find(([ops]) => ops.includes(v))?.[1] ?? 0;
};

function parse(toks: Tok[]): Node {
  let p = 0;
  const peek = () => toks[p];
  const expect = (v: string) => {
    const t = toks[p++];
    if (!t || t.t !== "op" || t.v !== v) throw new Error(`Formula: expected "${v}"`);
  };
  function primary(): Node {
    const t = toks[p++];
    if (!t) return { k: "lit", v: "" };
    if (t.t === "str" || t.t === "num") return { k: "lit", v: t.v };
    if (t.t === "ref") return { k: "ref", id: t.id, path: t.path };
    if (t.t === "op" && t.v === "(") {
      const e = expr(1);
      expect(")");
      return e;
    }
    if (t.t === "op" && t.v === "-") return { k: "neg", a: primary() };
    if (t.t === "id") {
      const nx = peek();
      if (nx && nx.t === "op" && nx.v === "(") {
        p++;
        const args: Node[] = [];
        if (!(peek()?.t === "op" && (peek() as any).v === ")")) {
          for (;;) {
            // an empty argument: f(a; ; b)
            if (peek()?.t === "op" && [";", ")"].includes((peek() as any).v)) args.push({ k: "lit", v: undefined });
            else args.push(expr(1));
            const sep = toks[p++];
            if (!sep || sep.t !== "op") throw new Error("Formula: bad arguments");
            if (sep.v === ")") break;
            if (sep.v !== ";" && sep.v !== ",") throw new Error(`Formula: unexpected "${sep.v}"`);
          }
        } else p++;
        return { k: "call", name: t.v, args };
      }
      return { k: "kw", v: t.v };
    }
    throw new Error(`Formula: unexpected ${JSON.stringify(t)}`);
  }
  function expr(min: number): Node {
    let left = primary();
    for (;;) {
      const t = peek();
      const pr = precOf(t);
      if (!pr || pr < min) return left;
      p++;
      const op = t!.t === "op" ? t!.v : (t as any).v;
      left = { k: "bin", op, a: left, b: expr(pr + 1) };
    }
  }
  const n = expr(1);
  if (p < toks.length) {
    // Make concatenates adjacent values only inside templates; anything left over is an error.
    throw new Error("Formula: unexpected text after expression");
  }
  return n;
}

const cache = new Map<string, Node>();
function compile(src: string): Node {
  let n = cache.get(src);
  if (!n) {
    n = parse(tokenize(src));
    if (cache.size > 5000) cache.clear();
    cache.set(src, n);
  }
  return n;
}

// ---------------------------------------------------------------- values
export const isEmpty = (v: unknown) => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);
export const truthy = (v: unknown) => !(isEmpty(v) || v === false || v === "false" || v === 0);

export function toText(v: unknown): string {
  if (v === undefined || v === null) return "";
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map(toText).join(", ");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

export function toNum(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v instanceof Date) return v.getTime();
  if (isEmpty(v)) return NaN;
  return Number(String(v).trim());
}

const numeric = (v: unknown) => typeof v === "number" || (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v)));

function compare(a: unknown, b: unknown): number {
  if (a instanceof Date || b instanceof Date) {
    const x = toDate(a)?.getTime() ?? NaN, y = toDate(b)?.getTime() ?? NaN;
    return x < y ? -1 : x > y ? 1 : 0;
  }
  if ((typeof a === "number" || typeof b === "number") && numeric(a) && numeric(b)) return toNum(a) - toNum(b);
  const x = toText(a), y = toText(b);
  return x < y ? -1 : x > y ? 1 : 0;
}

function binop(op: string, a: unknown, b: unknown): unknown {
  switch (op) {
    case "+":
      if (typeof a === "number" && typeof b === "number") return a + b;
      if (a instanceof Date && typeof b === "number") return new Date(a.getTime() + b);
      if ((typeof a === "number" && numeric(b) && typeof b !== "string") || (typeof b === "number" && typeof a !== "string" && numeric(a))) return toNum(a) + toNum(b);
      return toText(a) + toText(b);
    case "-": return toNum(a) - toNum(b);
    case "*": return toNum(a) * toNum(b);
    case "/": return toNum(a) / toNum(b);
    case "%": return toNum(a) % toNum(b);
    case "=": return compare(a, b) === 0;
    case "!=":
    case "<>": return compare(a, b) !== 0;
    case "<": return compare(a, b) < 0;
    case ">": return compare(a, b) > 0;
    case "<=": return compare(a, b) <= 0;
    case ">=": return compare(a, b) >= 0;
    case "and": return truthy(a) && truthy(b);
    case "or": return truthy(a) || truthy(b);
  }
  throw new Error(`Formula: unknown operator ${op}`);
}

/** Follows a path into a value; over an array without an index, collects from every item. */
export function walk(v: unknown, path: (string | number)[]): unknown {
  let cur: any = v;
  for (const seg of path) {
    if (cur === undefined || cur === null) return undefined;
    if (seg === "[]") continue;
    if (typeof seg === "number") cur = Array.isArray(cur) ? cur[seg - 1] : cur[seg];
    else if (Array.isArray(cur) && !(seg in cur)) cur = cur.map((x: any) => x?.[seg]);
    else cur = cur[seg];
  }
  return cur;
}

/** Make's sha1/sha256/sha512(text; [hex|base64]; [key]): with a key it is an HMAC. */
function hash(alg: string, v: unknown, enc: unknown, key: unknown): string {
  const h = key !== undefined && key !== "" ? createHmac(alg, toText(key)) : createHash(alg);
  return h.update(toText(v)).digest(enc === "base64" ? "base64" : "hex");
}

function regexFrom(s: string): RegExp | null {
  const m = /^\/(.*)\/([gimsuy]*)$/s.exec(s);
  return m ? new RegExp(m[1], m[2]) : null;
}

const KEYWORDS: Record<string, (s: Scope) => unknown> = {
  now: (s) => s.now,
  timestamp: (s) => Math.floor(s.now.getTime() / 1000),
  emptystring: () => "",
  emptyarray: () => [],
  newline: () => "\n",
  space: () => " ",
  tab: () => "\t",
  nbsp: () => " ",
  true: () => true,
  false: () => false,
  null: () => null,
  pi: () => Math.PI,
  random: () => Math.random(),
  uuid: () => crypto.randomUUID(),
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const roundTo = (n: number, d = 0) => {
  const f = 10 ** d;
  return (Math.sign(n) * Math.round(Math.abs(n) * f)) / f;
};

type Fn = (args: unknown[], s: Scope) => unknown;
const FN: Record<string, Fn> = {
  if: ([c, a, b]) => (truthy(c) ? a : b),
  ifempty: ([a, b]) => (isEmpty(a) ? b : a),
  switch: ([v, ...rest]) => {
    for (let i = 0; i + 1 < rest.length; i += 2) if (compare(v, rest[i]) === 0) return rest[i + 1];
    return rest.length % 2 === 1 ? rest[rest.length - 1] : undefined;
  },
  omit: ([o, ...keys]) => Object.fromEntries(Object.entries((o as object) ?? {}).filter(([k]) => !keys.includes(k))),
  pick: ([o, ...keys]) => Object.fromEntries(Object.entries((o as object) ?? {}).filter(([k]) => keys.includes(k))),

  // text
  length: ([v]) => (Array.isArray(v) ? v.length : toText(v).length),
  lower: ([v]) => toText(v).toLowerCase(),
  upper: ([v]) => toText(v).toUpperCase(),
  capitalize: ([v]) => capitalize(toText(v)),
  startcase: ([v]) => toText(v).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()),
  trim: ([v]) => toText(v).trim(),
  substring: ([v, a, b]) => toText(v).substring(toNum(a) || 0, b === undefined ? undefined : toNum(b)),
  indexOf: ([v, x, from]) => toText(v).indexOf(toText(x), toNum(from) || 0),
  contains: ([v, x]) => (Array.isArray(v) ? v.some((i) => compare(i, x) === 0) : toText(v).includes(toText(x))),
  startsWith: ([v, x]) => toText(v).startsWith(toText(x)),
  endsWith: ([v, x]) => toText(v).endsWith(toText(x)),
  replace: ([v, find, rep]) => {
    const re = regexFrom(toText(find));
    const r = toText(rep);
    return re ? toText(v).replace(re, r) : toText(v).split(toText(find)).join(r);
  },
  split: ([v, sep]) => toText(v).split(regexFrom(toText(sep)) ?? toText(sep)),
  toString: (a: unknown[]) => toText(a[0]),
  encodeURL: ([v]) => encodeURIComponent(toText(v)),
  decodeURL: ([v]) => decodeURIComponent(toText(v)),
  escapeHTML: ([v]) => toText(v).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!),
  stripHTML: ([v]) => toText(v).replace(/<[^>]*>/g, ""),
  escapeMarkdown: ([v]) => toText(v).replace(/([\\`*_{}\[\]()#+\-.!|>~])/g, "\\$1"),
  md5: ([v]) => md5(toText(v)),
  sha1: ([v, enc, key]) => hash("sha1", v, enc, key),
  sha256: ([v, enc, key]) => hash("sha256", v, enc, key),
  sha512: ([v, enc, key]) => hash("sha512", v, enc, key),
  base64: ([v]) => {
    const bytes = new TextEncoder().encode(toText(v));
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin);
  },
  toBinary: ([v]) => toText(v),
  ascii: ([v]) => toText(v).replace(/[^\x00-\x7F]/g, ""),

  // numbers
  parseNumber: ([v, dec]) => {
    let s = toText(v).trim();
    if (!s) return undefined;
    if (dec === ",") s = s.replace(/\./g, "").replace(",", ".");
    else s = s.replace(/,/g, "");
    const n = Number(s);
    return isNaN(n) ? undefined : n;
  },
  formatNumber: ([v, d, dec, th]) => {
    const n = toNum(v);
    if (isNaN(n)) return "";
    const digits = toNum(d) || 0;
    const [i, f] = Math.abs(roundTo(n, digits)).toFixed(digits).split(".");
    const grouped = i.replace(/\B(?=(\d{3})+(?!\d))/g, th === undefined ? "," : toText(th));
    return (n < 0 ? "-" : "") + grouped + (f ? (dec === undefined ? "." : toText(dec)) + f : "");
  },
  round: ([v, d]) => roundTo(toNum(v), toNum(d) || 0),
  ceil: ([v]) => Math.ceil(toNum(v)),
  floor: ([v]) => Math.floor(toNum(v)),
  abs: ([v]) => Math.abs(toNum(v)),
  min: (a) => Math.min(...a.flat().map(toNum).filter((n) => !isNaN(n))),
  max: (a) => Math.max(...a.flat().map(toNum).filter((n) => !isNaN(n))),
  sum: (a) => a.flat().map(toNum).filter((n) => !isNaN(n)).reduce((x, y) => x + y, 0),
  average: (a) => {
    const ns = a.flat().map(toNum).filter((n) => !isNaN(n));
    return ns.length ? ns.reduce((x, y) => x + y, 0) / ns.length : 0;
  },

  // dates
  formatDate: ([v, f, tz], s) => formatDate(v, toText(f), tz ? toText(tz) : s.tz ?? DEFAULT_TZ),
  parseDate: ([v, f, tz], s) => parseDate(v, f === undefined ? undefined : toText(f), tz ? toText(tz) : s.tz ?? DEFAULT_TZ),
  addSeconds: ([v, n]) => shift(v, toNum(n) * 1000),
  addMinutes: ([v, n]) => shift(v, toNum(n) * 60000),
  addHours: ([v, n]) => shift(v, toNum(n) * 3600000),
  addDays: ([v, n]) => shift(v, toNum(n) * 86400000),
  addMonths: ([v, n], s) => addMonths(v, toNum(n), s.tz),
  addYears: ([v, n], s) => addMonths(v, toNum(n) * 12, s.tz),
  dateDifference: ([a, b, unit]) => {
    const ms = (toDate(a)?.getTime() ?? NaN) - (toDate(b)?.getTime() ?? NaN);
    const div = { seconds: 1e3, minutes: 6e4, hours: 36e5, days: 864e5 }[toText(unit)] ?? 1;
    return ms / div;
  },

  // arrays and collections
  get: ([v, path]) => (typeof path === "number" ? walk(v, [path]) : walk(v, toText(path).split(".").map((x) => (/^\d+$/.test(x) && Array.isArray(v) ? Number(x) : x)))),
  first: ([v]) => (Array.isArray(v) ? v[0] : v),
  last: ([v]) => (Array.isArray(v) ? v[v.length - 1] : v),
  join: ([v, sep]) => (Array.isArray(v) ? v.map(toText).join(toText(sep)) : toText(v)),
  slice: ([v, a, b]) => (Array.isArray(v) ? v.slice(toNum(a) || 0, b === undefined ? undefined : toNum(b)) : toText(v).slice(toNum(a) || 0, b === undefined ? undefined : toNum(b))),
  reverse: ([v]) => (Array.isArray(v) ? [...v].reverse() : v),
  distinct: ([v, key]) => {
    if (!Array.isArray(v)) return v;
    const seen = new Set<string>();
    return v.filter((x) => {
      const k = toText(key ? walk(x, toText(key).split(".")) : x);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  },
  deduplicate: ([v]) => (Array.isArray(v) ? [...new Set(v)] : v),
  flatten: ([v]) => (Array.isArray(v) ? v.flat() : v),
  add: ([v, ...items]) => [...(Array.isArray(v) ? v : []), ...items],
  remove: ([v, ...items]) => (Array.isArray(v) ? v.filter((x) => !items.some((i) => compare(i, x) === 0)) : v),
  merge: (a) => a.flatMap((x) => (Array.isArray(x) ? x : x === undefined ? [] : [x])),
  keys: ([v]) => Object.keys((v as object) ?? {}),
  toArray: ([v]) => (Array.isArray(v) ? v : v && typeof v === "object" ? Object.entries(v).map(([key, value]) => ({ key, value })) : []),
  toCollection: ([v, k, val]) => Object.fromEntries((Array.isArray(v) ? v : []).map((x: any) => [toText(x?.[toText(k)]), x?.[toText(val)]])),
  sort: ([v, order, key]) => {
    if (!Array.isArray(v)) return v;
    const out = [...v].sort((a, b) => compare(key ? walk(a, toText(key).split(".")) : a, key ? walk(b, toText(key).split(".")) : b));
    return toText(order).startsWith("desc") ? out.reverse() : out;
  },
  map: ([v, key, fkey, fvals]) => {
    if (!Array.isArray(v)) return [];
    const allowed = fvals === undefined ? null : toText(fvals).split(",");
    return v.filter((x) => !fkey || !allowed || allowed.includes(toText(walk(x, toText(fkey).split("."))))).map((x) => walk(x, toText(key).split(".")));
  },
  isEmpty: ([v]) => isEmpty(v),
  not: ([v]) => !truthy(v),
};
FN["if"] = FN.if;

const shift = (v: unknown, ms: number) => {
  const d = toDate(v);
  return d ? new Date(d.getTime() + ms) : null;
};
const FN_LOWER = Object.fromEntries(Object.entries(FN).map(([k, f]) => [k.toLowerCase(), f]));

function evaluate(n: Node, s: Scope): unknown {
  switch (n.k) {
    case "lit": return n.v;
    case "kw": {
      const k = KEYWORDS[n.v] ?? KEYWORDS[n.v.toLowerCase()];
      return k ? k(s) : n.v; // unknown bare words read as text, as Make does
    }
    case "ref":
      if (n.id === -1) return walk(s.vars ?? {}, n.path);
      return walk(s.ref(n.id), n.path);
    case "neg": return -toNum(evaluate(n.a, s));
    case "bin": return binop(n.op, evaluate(n.a, s), evaluate(n.b, s));
    case "call": {
      const f = FN[n.name] ?? FN_LOWER[n.name.toLowerCase()];
      if (!f) throw new Error(`Formula: unknown function ${n.name}()`);
      return f(n.args.map((a) => evaluate(a, s)), s);
    }
  }
}

/** Evaluates one formula (the text between {{ and }}). */
export function evalFormula(src: string, s: Scope): unknown {
  return evaluate(compile(src), s);
}

/** Splits a template into text and {{formula}} parts. */
export function splitTemplate(tpl: string): (string | { f: string })[] {
  const parts: (string | { f: string })[] = [];
  let i = 0;
  let text = "";
  while (i < tpl.length) {
    if (tpl.startsWith("{{", i)) {
      let j = i + 2, inStr = false, depth = 0;
      for (; j < tpl.length; j++) {
        const c = tpl[j];
        if (inStr) {
          if (c === "\\") j++;
          else if (c === '"') inStr = false;
        } else if (c === '"') inStr = true;
        else if (c === "(") depth++;
        else if (c === ")") depth--;
        else if (depth <= 0 && tpl.startsWith("}}", j)) break;
      }
      if (j >= tpl.length) {
        text += tpl.slice(i);
        break;
      }
      if (text) parts.push(text);
      text = "";
      parts.push({ f: tpl.slice(i + 2, j) });
      i = j + 2;
    } else text += tpl[i++];
  }
  if (text) parts.push(text);
  return parts;
}

/**
 * Renders a mapped value. A field that is exactly one {{formula}} keeps the formula's type
 * (number, date, array); anything else becomes text, as in Make.
 */
export function render(v: unknown, s: Scope): unknown {
  if (typeof v === "string") {
    if (!v.includes("{{")) return v;
    const parts = splitTemplate(v);
    if (parts.length === 1 && typeof parts[0] !== "string") return evalFormula(parts[0].f, s);
    return parts.map((p) => (typeof p === "string" ? p : toText(evalFormula(p.f, s)))).join("");
  }
  if (Array.isArray(v)) return v.map((x) => render(x, s));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, render(x, s)]));
  return v;
}
