/** Telegram, WhatsApp Cloud, Claude, Razorpay, Make, Zoom. */
import Anthropic from "@anthropic-ai/sdk";
import { CONFIG } from "../../config";
import { toNum, toText } from "../expr";
import { ModuleError, type ModuleIO, type ModuleImpl, type Schedule } from "../types";
import { apiCallModule, isFile, request, toBytes } from "./net";

// ---------- Telegram ----------
const tgToken = async (io: ModuleIO) => {
  const c = await io.connection();
  if (!c.secret.token) throw new Error(`${io.label}: connection ${c.label} has no bot token`);
  return c.secret.token;
};

async function tg(io: ModuleIO, method: string, body: Record<string, unknown> | FormData) {
  const isForm = body instanceof FormData;
  const r = await request(
    io,
    `https://api.telegram.org/bot${await tgToken(io)}/${method}`,
    { method: "POST", headers: isForm ? {} : { "Content-Type": "application/json" }, body: isForm ? body : JSON.stringify(clean(body)) },
  );
  const b = r.body as any;
  if (!b?.ok) throw new ModuleError(`${io.label}: Telegram ${method}: ${b?.description ?? "failed"}`, b);
  return b.result;
}

/** Drops empty optional fields so Telegram does not reject them. */
const clean = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ""));

function markup(v: unknown): unknown {
  if (!v) return undefined;
  if (typeof v === "string") {
    try {
      return JSON.parse(v);
    } catch {
      return undefined;
    }
  }
  return v;
}

const common = (i: Record<string, any>) => ({
  chat_id: i.chatId,
  message_thread_id: i.messageThreadId,
  parse_mode: i.parseMode,
  disable_notification: i.disableNotification || undefined,
  reply_to_message_id: i.replyToMessageId || i.messageId || undefined,
  reply_markup: markup(i.replyMarkup ?? i.reply_markup ?? i.keyboard),
});

/** Photo/document/video: a file from an earlier module, a Telegram file id, or a URL. */
async function sendMedia(io: ModuleIO, method: string, field: "photo" | "document" | "video") {
  const i = io.input;
  const src = i[field] ?? i.file ?? (i.data !== undefined ? { fileName: i.fileName, data: i.data } : undefined) ?? i.fileId ?? i.url;
  const base = { ...common(i), caption: i.caption };
  const file = src && typeof src === "object" ? (src.data !== undefined ? src : isFile(src) ? { data: src } : null) : null;
  if (file) {
    const fd = new FormData();
    for (const [k, v] of Object.entries(clean(base))) fd.append(k, typeof v === "object" ? JSON.stringify(v) : String(v));
    fd.append(field, new Blob([toBytes(file.data)]), toText(file.fileName || field));
    return tg(io, method, fd);
  }
  const ref = toText(src?.fileId ?? src?.url ?? src);
  if (!ref) throw new ModuleError(`${io.label}: no ${field} given`);
  return tg(io, method, { ...base, [field]: ref });
}

const tgShadow = (io: ModuleIO) => ({ message_id: 0, chat: { id: io.input.chatId }, text: io.input.text, shadow: true });

const telegram: Record<string, ModuleImpl> = {
  "telegram:SendReplyMessage": {
    effect: true,
    shadow: tgShadow,
    async run(io) {
      if (io.input.chatId === undefined || io.input.chatId === "") throw new ModuleError(`${io.label}: no chat id`);
      return tg(io, "sendMessage", { ...common(io.input), text: toText(io.input.text), disable_web_page_preview: io.input.disableWebPagePreview || undefined });
    },
  },
  "telegram:SendPhoto": { effect: true, shadow: tgShadow, run: (io) => sendMedia(io, "sendPhoto", "photo") },
  "telegram:SendDocument": { effect: true, shadow: tgShadow, run: (io) => sendMedia(io, "sendDocument", "document") },
  "telegram:SendVideo": { effect: true, shadow: tgShadow, run: (io) => sendMedia(io, "sendVideo", "video") },
  "telegram:EditMessageText": {
    effect: true,
    shadow: tgShadow,
    run: (io) => tg(io, "editMessageText", { chat_id: io.input.chatId, message_id: io.input.messageId, text: io.input.text, parse_mode: io.input.parseMode, reply_markup: markup(io.input.replyMarkup) }),
  },
  "telegram:DeleteMessage": { effect: true, run: (io) => tg(io, "deleteMessage", { chat_id: io.input.chatId, message_id: io.input.messageId }) },
  "telegram:createChatInviteLink": {
    effect: true,
    shadow: () => ({ invite_link: "https://t.me/+shadow" }),
    run: (io) =>
      tg(io, "createChatInviteLink", {
        chat_id: io.input.chatId,
        name: io.input.name,
        expire_date: io.input.expireDate ? Math.floor(new Date(io.input.expireDate).getTime() / 1000) : undefined,
        member_limit: io.input.memberLimit ? toNum(io.input.memberLimit) : undefined,
        creates_join_request: io.input.createsJoinRequest || undefined,
      }),
  },
  "telegram:DownloadFile": {
    async run(io) {
      const token = await tgToken(io);
      const f = await tg(io, "getFile", { file_id: io.input.fileId });
      const r = await request(io, `https://api.telegram.org/file/bot${token}/${f.file_path}`, {}, { binary: true });
      return { fileName: toText(f.file_path).split("/").pop(), fileSize: f.file_size, data: r.body };
    },
  },
  "telegram:UniversalAPICall": apiCallModule(async (io) => `https://api.telegram.org/bot${await tgToken(io)}`, async () => ({})),
};
// The bot API uses POST for reads too: only the get* methods (getChat, getFile...) are reads.
telegram["telegram:UniversalAPICall"].effect = (io) => !/^\/?get/i.test(toText(io.input.url));

// ---------- WhatsApp Cloud API ----------
async function wa(io: ModuleIO, body: Record<string, unknown>) {
  const c = await io.connection();
  const from = toText(io.input.fromId || io.input.phoneNumberId || c.config?.phone_number_id);
  const r = await request(io, `https://graph.facebook.com/${CONFIG.WA_GRAPH_VERSION}/${from}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${c.secret.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: toText(io.input.to).replace(/^\+/, ""), ...body }),
  });
  const b = r.body as any;
  return { ...b, messageId: b?.messages?.[0]?.id, id: b?.messages?.[0]?.id };
}

/** { body_0: "x", body_1: "y" } → [{type:text,text:x},...] in index order. */
const params = (o: unknown) =>
  Object.entries((o as Record<string, unknown>) ?? {})
    .sort(([a], [b]) => Number(a.split("_").pop()) - Number(b.split("_").pop()))
    .map(([, v]) => ({ type: "text", text: toText(v) }));

const whatsapp: Record<string, ModuleImpl> = {
  "whatsapp-business-cloud:sendTemplateMessage": {
    effect: true,
    shadow: () => ({ messageId: "shadow_wa", id: "shadow_wa" }),
    run(io) {
      const [name, lang] = toText(io.input.messageTemplate).split("::");
      const components: unknown[] = [];
      if (io.input.header && Object.keys(io.input.header).length) components.push({ type: "header", parameters: params(io.input.header) });
      if (io.input.body && Object.keys(io.input.body).length) components.push({ type: "body", parameters: params(io.input.body) });
      for (const [k, v] of Object.entries((io.input.buttons as Record<string, unknown>) ?? {}))
        components.push({ type: "button", sub_type: "url", index: String(Number(k.split("_").pop()) || 0), parameters: [{ type: "text", text: toText(v) }] });
      return wa(io, { type: "template", template: { name, language: { code: lang || "en" }, components } });
    },
  },
  "whatsapp-business-cloud:sendMessage": {
    effect: true,
    shadow: () => ({ messageId: "shadow_wa", id: "shadow_wa" }),
    run(io) {
      const i = io.input;
      const type = i.type || "text";
      if (type === "text") return wa(io, { type: "text", text: { body: toText(i.text ?? i.body ?? i.message), preview_url: !!i.previewUrl } });
      const media = i[type] ?? { link: i.link ?? i.url, caption: i.caption };
      return wa(io, { type, [type]: media });
    },
  },
};

// ---------- Claude ----------
async function claudeClient(io: ModuleIO) {
  let key = io.ctx.env.ANTHROPIC_API_KEY;
  try {
    const c = await io.connection();
    key = c.secret.api_key ?? c.secret.key ?? key;
  } catch {
    /* no connection on the module: use the platform's key */
  }
  return new Anthropic({ apiKey: key, fetch: io.ctx.fetch, maxRetries: 2 });
}

const textOf = (msg: any) => (msg.content ?? []).filter((b: any) => b.type === "text").map((b: any) => b.text).join("");

function checkStop(io: ModuleIO, msg: any) {
  if (msg.stop_reason === "refusal") throw new ModuleError(`${io.label}: Claude declined this request`, { result: "", stop_reason: "refusal" });
}

const claude: Record<string, ModuleImpl> = {
  "anthropic-claude:simpleTextPrompt": {
    async run(io) {
      const i = io.input;
      const client = await claudeClient(io);
      const msg: any = await client.messages.create({
        model: i.model || io.ctx.env.CLAUDE_MODEL,
        max_tokens: toNum(i.max_tokens ?? i.maxTokens) || 1024,
        ...(i.systemPrompt || i.system ? { system: toText(i.systemPrompt ?? i.system) } : {}),
        ...(i.temperature !== undefined && i.temperature !== "" ? { temperature: toNum(i.temperature) } : {}),
        messages: [{ role: "user", content: toText(i.textPrompt ?? i.prompt) }],
      } as any);
      checkStop(io, msg);
      return { result: textOf(msg), stop_reason: msg.stop_reason, usage: msg.usage, model: msg.model };
    },
  },
  "anthropic-claude:createAMessage": {
    async run(io) {
      const { model, max_tokens, maxTokens, messages, system, temperature, ...rest } = io.input;
      const client = await claudeClient(io);
      const msg: any = await client.messages.create({
        ...rest,
        model: model || io.ctx.env.CLAUDE_MODEL,
        max_tokens: toNum(max_tokens ?? maxTokens) || 1024,
        messages: (messages ?? []).map((m: any) => ({ role: m.role, content: m.content })),
        ...(system ? { system } : {}),
        ...(temperature !== undefined && temperature !== "" ? { temperature: toNum(temperature) } : {}),
      } as any);
      checkStop(io, msg);
      return { ...msg, textResponse: textOf(msg) };
    },
  },
  "anthropic-claude:makeAnApiCall": {
    effect: false,
    async run(io) {
      const client = await claudeClient(io);
      const method = toText(io.input.method || "GET").toLowerCase() as "get" | "post" | "delete";
      const path = "/" + toText(io.input.url).replace(/^\/+/, "");
      const body = typeof io.input.body === "string" && io.input.body ? JSON.parse(io.input.body) : io.input.body || undefined;
      const r = await (client as any)[method](path, body ? { body } : {});
      return { statusCode: 200, headers: {}, body: r };
    },
  },
  /** Make's own "AI: Ask" step; answered by Claude here. */
  "ai-tools:Ask": {
    async run(io) {
      const i = io.input;
      const client = await claudeClient(io);
      const prompt = [i.instructions, i.question ?? i.prompt ?? i.text, i.context].filter(Boolean).map(toText).join("\n\n");
      const msg: any = await client.messages.create({ model: io.ctx.env.CLAUDE_MODEL, max_tokens: 2048, messages: [{ role: "user", content: prompt }] } as any);
      checkStop(io, msg);
      const text = textOf(msg);
      return { result: text, answer: text, response: text };
    },
  },
};

// ---------- Razorpay, Make, Zoom ----------
const razorpay: Record<string, ModuleImpl> = {
  "razorpay:makeAPICall": apiCallModule(
    () => "https://api.razorpay.com",
    async (io) => {
      const c = await io.connection();
      return { Authorization: "Basic " + btoa(`${c.secret.key_id}:${c.secret.key_secret}`) };
    },
  ),
};

const makeApi = apiCallModule(
  async (io) => (await io.connection()).config?.base_url ?? "https://eu1.make.com",
  async (io) => ({ Authorization: `Token ${(await io.connection()).secret.token}` }),
);

/**
 * "Set scenario X's schedule" (PATCH /v2/scenarios/X {scheduling}) and "start X" (POST .../start)
 * as a native one-shot run when X is already on the platform. Anything else still goes to Make.
 */
export function makeScenarioAction(input: Record<string, any>): { ref: string; action: { schedule: Schedule } | { start: true } } | null {
  const m = /^(?:https?:\/\/[^/]+)?\/?(?:api\/)?v2\/scenarios\/(\d+)(\/start|\/run)?\/?$/.exec(toText(input.url).split("?")[0]);
  if (!m) return null;
  const method = toText(input.method || "GET").toUpperCase();
  if (m[2] && method === "POST") return { ref: m[1], action: { start: true } };
  if (!m[2] && method === "PATCH") {
    let body: any = input.body;
    try {
      if (typeof body === "string") body = JSON.parse(body);
      let sched = body?.scheduling;
      if (typeof sched === "string") sched = JSON.parse(sched);
      if (sched?.type) return { ref: m[1], action: { schedule: sched } };
    } catch {
      return null;
    }
  }
  return null;
}

const make: Record<string, ModuleImpl> = {
  "make:makeApiCall": {
    effect: makeApi.effect,
    shadow: makeApi.shadow,
    async run(io) {
      const a = makeScenarioAction(io.input);
      if (a && io.services.scenarioControl) {
        const r = await io.services.scenarioControl(a.ref, a.action, io.ctx.mode === "live" ? "live" : "shadow");
        if (r) return { statusCode: 200, headers: {}, body: { scenario: { id: r.id, scheduling: r.schedule, nextExec: r.nextRunAt }, native: true } };
      }
      return makeApi.run(io);
    },
  },
};

const zoomTokens = new Map<string, { token: string; exp: number }>();
const zoom: Record<string, ModuleImpl> = {
  "zoom-user:universal": apiCallModule(
    () => "https://api.zoom.us/v2",
    async (io) => {
      const c = await io.connection();
      if (c.secret.access_token) return { Authorization: `Bearer ${c.secret.access_token}` };
      const hit = zoomTokens.get(c.id);
      if (hit && hit.exp > Date.now() + 60_000) return { Authorization: `Bearer ${hit.token}` };
      const r = await request(io, `https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(c.secret.account_id)}`, {
        method: "POST",
        headers: { Authorization: "Basic " + btoa(`${c.secret.client_id}:${c.secret.client_secret}`) },
      });
      const b = r.body as any;
      zoomTokens.set(c.id, { token: b.access_token, exp: Date.now() + (b.expires_in ?? 3600) * 1000 });
      return { Authorization: `Bearer ${b.access_token}` };
    },
  ),
};

export const APPS: Record<string, ModuleImpl> = { ...telegram, ...whatsapp, ...claude, ...razorpay, ...make, ...zoom };
