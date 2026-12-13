import { render, toNum, toText, type Scope } from "./expr";
import { toDate } from "./dates";
import type { Filter } from "./types";

/** Make filter operators. */
export function passes(f: Filter, s: Scope): boolean {
  return (f.conditions ?? []).some((group) => group.every((c) => check(c.o, render(c.a, s), c.b === undefined ? undefined : render(c.b, s))));
}

const exists = (v: unknown) => !(v === undefined || v === null || v === "");

export function check(op: string, a: unknown, b: unknown): boolean {
  const [type, name, ci] = op.split(":");
  if (op === "exist") return exists(a);
  if (op === "notexist") return !exists(a);
  if (type === "text") {
    let x = toText(a), y = toText(b);
    if (ci === "ci") (x = x.toLowerCase()), (y = y.toLowerCase());
    switch (name) {
      case "equal": return x === y;
      case "notequal": return x !== y;
      case "contain": return x.includes(y);
      case "notcontain": return !x.includes(y);
      case "startwith": return x.startsWith(y);
      case "notstartwith": return !x.startsWith(y);
      case "endwith": return x.endsWith(y);
      case "notendwith": return !x.endsWith(y);
      case "pattern": return new RegExp(y, ci === "ci" ? "i" : "").test(x);
      case "notpattern": return !new RegExp(y, ci === "ci" ? "i" : "").test(x);
    }
  }
  if (type === "number" || type === "date") {
    const x = type === "date" ? toDate(a)?.getTime() ?? NaN : toNum(a);
    const y = type === "date" ? toDate(b)?.getTime() ?? NaN : toNum(b);
    if (isNaN(x) || isNaN(y)) return name === "notequal";
    switch (name) {
      case "equal": return x === y;
      case "notequal": return x !== y;
      case "greater": return x > y;
      case "less": return x < y;
      case "greaterorequal": return x >= y;
      case "lessorequal": return x <= y;
    }
  }
  if (type === "boolean") {
    const x = a === true || toText(a) === "true", y = b === true || toText(b) === "true";
    return name === "equal" ? x === y : x !== y;
  }
  if (type === "array") {
    const arr = Array.isArray(a) ? a : exists(a) ? [a] : [];
    switch (name) {
      case "contain": return arr.some((v) => toText(v) === toText(b) || (ci === "ci" && toText(v).toLowerCase() === toText(b).toLowerCase()));
      case "notcontain": return !arr.some((v) => toText(v) === toText(b));
      case "equal": return arr.length === toNum(b);
      case "notequal": return arr.length !== toNum(b);
      case "greater": return arr.length > toNum(b);
      case "less": return arr.length < toNum(b);
      case "greaterorequal": return arr.length >= toNum(b);
      case "lessorequal": return arr.length <= toNum(b);
    }
  }
  throw new Error(`Filter operator ${op} is not available yet`);
}
