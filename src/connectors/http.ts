import type { Ctx } from "../engine/types";

export class HttpError extends Error {
  constructor(public status: number, public body: string, what: string) {
    super(`${what}: HTTP ${status} ${body.slice(0, 300)}`);
  }
}

/** fetch + JSON, throwing on a non-2xx reply (so the run retries). */
export async function json<T = any>(ctx: Pick<Ctx, "fetch">, what: string, url: string, init: RequestInit = {}): Promise<T> {
  const res = await ctx.fetch(url, init);
  const text = await res.text();
  if (!res.ok) throw new HttpError(res.status, text, what);
  return (text ? JSON.parse(text) : null) as T;
}

export const basicAuth = (user: string, pass: string) => "Basic " + btoa(`${user}:${pass}`);
