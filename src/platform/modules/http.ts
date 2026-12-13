/** HTTP app: "Make a request" (v4), "Make a request" (v3, ActionSendData), "Get a file". */
import { toText } from "../expr";
import type { ModuleIO, ModuleImpl } from "../types";
import { isWrite, pairs, request, withQuery } from "./net";

const headerList = (h: Record<string, string>) => Object.entries(h).map(([name, value]) => ({ name, value }));
const shadowReply = () => ({ statusCode: 200, headers: [], data: "" });

async function authHeaders(io: ModuleIO): Promise<Record<string, string>> {
  const t = io.params.authenticationType;
  if (!t || t === "noAuth") return {};
  const c = await io.connection();
  if (t === "basicAuth") return { Authorization: "Basic " + btoa(`${c.secret.username ?? ""}:${c.secret.password ?? ""}`) };
  if (t === "apiKey" || t === "apiKeyConnection") {
    const name = c.config?.header ?? "Authorization";
    return { [name]: (c.config?.prefix ? c.config.prefix + " " : "") + (c.secret.key ?? c.secret.token ?? "") };
  }
  if (c.secret.access_token || c.secret.token) return { Authorization: `Bearer ${c.secret.access_token ?? c.secret.token}` };
  throw new Error(`${io.label}: authentication type ${t} needs a connection with a token`);
}

function v4Body(io: ModuleIO, headers: Record<string, string>): BodyInit | undefined {
  const i = io.input;
  const setType = (t: string) => {
    if (!Object.keys(headers).some((h) => h.toLowerCase() === "content-type")) headers["Content-Type"] = t;
  };
  switch (i.contentType) {
    case "json": {
      setType("application/json");
      if (i.inputMethod === "dataStructure") return JSON.stringify(i.dataStructureBodyContent ?? {});
      const s = i.jsonStringBodyContent ?? i.bodyContent ?? "";
      return typeof s === "string" ? s : JSON.stringify(s);
    }
    case "urlEncoded":
    case "x_www_form_urlencoded":
      setType("application/x-www-form-urlencoded");
      return new URLSearchParams(pairs(i.urlEncodedBodyContent ?? i.formBodyContent ?? i.bodyContent ?? [])).toString();
    case "multipart": {
      const fd = new FormData();
      for (const f of i.multipartBodyContent ?? []) fd.append(f.key ?? f.name, toText(f.value));
      return fd;
    }
    case "custom":
    case "text":
    case "raw":
      if (i.customContentType || i.contentTypeValue) setType(i.customContentType ?? i.contentTypeValue);
      return toText(i.rawBodyContent ?? i.bodyContent ?? i.data ?? "");
    default:
      return i.bodyContent !== undefined ? toText(i.bodyContent) : undefined;
  }
}

function v3Body(io: ModuleIO, headers: Record<string, string>): BodyInit | undefined {
  const i = io.input;
  if (i.bodyType === "x_www_form_urlencoded") {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    return new URLSearchParams(pairs(i.data ?? [])).toString();
  }
  if (i.bodyType === "multipart_form_data") {
    const fd = new FormData();
    for (const f of i.data ?? []) fd.append(f.key ?? f.name, toText(f.value));
    return fd;
  }
  if (i.data === undefined || i.data === null) return undefined;
  if (i.contentType && !Object.keys(headers).some((h) => h.toLowerCase() === "content-type")) headers["Content-Type"] = i.contentType;
  return toText(i.data);
}

export const HTTP: Record<string, ModuleImpl> = {
  "http:MakeRequest": {
    effect: (io) => isWrite(io.input.method),
    shadow: shadowReply,
    async run(io) {
      const headers = { ...pairs(io.input.headers), ...(await authHeaders(io)) };
      const body = v4Body(io, headers);
      const url = withQuery(toText(io.input.url), pairs(io.input.queryParameters ?? io.input.qs));
      const r = await request(io, url, { method: io.input.method || "GET", headers, body }, { parse: io.input.parseResponse !== false, stopOnError: io.input.stopOnHttpError !== false });
      return { statusCode: r.statusCode, headers: headerList(r.headers), data: r.body };
    },
  },
  "http:ActionSendData": {
    effect: (io) => isWrite(io.input.method),
    shadow: shadowReply,
    async run(io) {
      const headers = pairs(io.input.headers);
      const body = v3Body(io, headers);
      const url = withQuery(toText(io.input.url), pairs(io.input.qs));
      const r = await request(io, url, { method: io.input.method || "GET", headers, body }, { parse: !!io.input.parseResponse, stopOnError: io.params.handleErrors !== false });
      return { statusCode: r.statusCode, headers: headerList(r.headers), data: r.body };
    },
  },
  "http:DownloadFile": {
    async run(io) {
      const url = withQuery(toText(io.input.url), pairs(io.input.queryParameters ?? io.input.qs));
      const r = await request(io, url, { method: io.input.method || "GET", headers: { ...pairs(io.input.headers), ...(await authHeaders(io)) } }, { binary: true });
      const name = /filename="?([^";]+)/i.exec(r.headers["content-disposition"] ?? "")?.[1] ?? decodeURIComponent(new URL(url).pathname.split("/").pop() || "file");
      return { statusCode: r.statusCode, headers: headerList(r.headers), data: r.body, fileName: name, fileSize: Math.floor(((r.body as any).$binary.length * 3) / 4) };
    },
  },
};
HTTP["http:ActionSendDataBasicAuth"] = HTTP["http:ActionSendData"];
HTTP["http:ActionGetFile"] = HTTP["http:DownloadFile"];
