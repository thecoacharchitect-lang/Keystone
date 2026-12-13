/** Shared HTTP plumbing for modules: requests, files, API-call modules. */
import { toText } from "../expr";
import { ModuleError, type ModuleIO } from "../types";

/** A file passed between modules (downloaded, then uploaded). Kept as base64 so it can be logged and replayed. */
export interface FileData {
  $binary: string; // base64
}
export const isFile = (v: unknown): v is FileData => !!v && typeof v === "object" && typeof (v as any).$binary === "string";

export function toBytes(v: unknown): Uint8Array {
  if (isFile(v)) return Uint8Array.from(atob(v.$binary), (c) => c.charCodeAt(0));
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  return new TextEncoder().encode(toText(v));
}

export function fromBytes(buf: ArrayBuffer): FileData {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { $binary: btoa(s) };
}

/** [{key|name, value}] (Make's header/query lists) → object. */
export function pairs(list: unknown): Record<string, string> {
  if (!Array.isArray(list)) return list && typeof list === "object" ? Object.fromEntries(Object.entries(list).map(([k, v]) => [k, toText(v)])) : {};
  const out: Record<string, string> = {};
  for (const p of list) {
    const k = p?.key ?? p?.name;
    if (k !== undefined && k !== "") out[toText(k)] = toText(p.value);
  }
  return out;
}

export function withQuery(url: string, qs: Record<string, string>): string {
  const q = new URLSearchParams(qs).toString();
  return q ? url + (url.includes("?") ? "&" : "?") + q : url;
}

export function joinUrl(base: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const b = base.replace(/\/+$/, "");
  let p = path.replace(/^\/+/, "");
  const lastSeg = b.split("/").pop()!;
  if (p.startsWith(lastSeg + "/")) p = p.slice(lastSeg.length + 1); // ".../v4" + "v4/spreadsheets" → no double v4
  return `${b}/${p}`;
}

export interface HttpResult {
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
}

function parseBody(text: string, contentType: string): unknown {
  if (/json/i.test(contentType) || /^\s*[[{]/.test(text)) {
    try {
      return JSON.parse(text);
    } catch {
      /* not JSON after all */
    }
  }
  return text;
}

/** One HTTP call. Throws a ModuleError (with the reply as its output) on 4xx/5xx when `stopOnError`. */
export async function request(
  io: ModuleIO,
  url: string,
  init: { method?: string; headers?: Record<string, string>; body?: BodyInit | null },
  opts: { parse?: boolean; stopOnError?: boolean; binary?: boolean } = {},
): Promise<HttpResult> {
  const method = (init.method ?? "GET").toUpperCase();
  const res = await io.ctx.fetch(url, { method, headers: init.headers, body: method === "GET" || method === "HEAD" ? undefined : init.body });
  const headers: Record<string, string> = {};
  res.headers.forEach((v, k) => (headers[k] = v));
  let body: unknown;
  if (opts.binary && res.ok) body = fromBytes(await res.arrayBuffer());
  else {
    const text = await res.text();
    body = opts.parse === false ? text : parseBody(text, headers["content-type"] ?? "");
  }
  const out = { statusCode: res.status, headers, body };
  if ((opts.stopOnError ?? true) && res.status >= 400) {
    throw new ModuleError(`${io.label}: HTTP ${res.status} ${toText(body).slice(0, 300)}`, { statusCode: res.status, headers, data: body, body });
  }
  return out;
}

const isWrite = (m: unknown) => !["GET", "HEAD", "OPTIONS"].includes(toText(m || "GET").toUpperCase());

/**
 * A "Make an API call" module: { url, method, headers, qs, body } relative to `base`,
 * with auth headers from the connection. Output { statusCode, headers, body } like Make's.
 */
export function apiCallModule(base: (io: ModuleIO) => Promise<string> | string, auth: (io: ModuleIO) => Promise<Record<string, string>>) {
  return {
    effect: (io: ModuleIO) => isWrite(io.input.method),
    shadow: () => ({ statusCode: 200, headers: {}, body: {} }),
    async run(io: ModuleIO) {
      const url = withQuery(joinUrl(await base(io), toText(io.input.url)), pairs(io.input.qs));
      const headers = { ...pairs(io.input.headers), ...(await auth(io)) };
      let body = io.input.body;
      if (body !== undefined && body !== null && body !== "" && typeof body !== "string") body = JSON.stringify(body);
      if (body && !Object.keys(headers).some((h) => h.toLowerCase() === "content-type")) headers["Content-Type"] = "application/json";
      const r = await request(io, url, { method: io.input.method || "GET", headers, body: body || undefined });
      return { statusCode: r.statusCode, headers: r.headers, body: r.body };
    },
  };
}

export { isWrite };
