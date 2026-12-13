import type { Ctx } from "../engine/types";
import { json } from "./http";

export type Bot = "alarm" | "tca";
export type Keyboard = { inline_keyboard: { text: string; url?: string; callback_data?: string }[][] };

const token = (ctx: Ctx, bot: Bot) => (bot === "alarm" ? ctx.env.TELEGRAM_ALARM_BOT_TOKEN : ctx.env.TELEGRAM_TCA_BOT_TOKEN);

async function api(ctx: Ctx, bot: Bot, method: string, body: Record<string, unknown>) {
  const res = await json<{ ok: boolean; result: any; description?: string }>(ctx, `Telegram ${method}`, `https://api.telegram.org/bot${token(ctx, bot)}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Telegram ${method}: ${res.description}`);
  return res.result;
}

/** Sends a text message. A missing chat id fails the step, as it does in Make. */
export function sendMessage(ctx: Ctx, bot: Bot, chatId: string | number | undefined, text: string, opts: { keyboard?: Keyboard; label?: string } = {}) {
  const detail = { bot, chat_id: chatId, text, keyboard: opts.keyboard };
  return ctx.effect(
    opts.label ?? "telegram.send",
    detail,
    async () => {
      if (chatId === undefined || chatId === null || chatId === "") throw new Error("Telegram send: no chat id");
      const r = await api(ctx, bot, "sendMessage", {
        chat_id: chatId,
        text,
        disable_web_page_preview: true,
        ...(opts.keyboard ? { reply_markup: opts.keyboard } : {}),
      });
      return { message_id: r.message_id };
    },
    { message_id: 0 },
  );
}

export function answerCallback(ctx: Ctx, callbackId: string, text: string) {
  return ctx.effect("telegram.answerCallback", { callbackId, text }, () => api(ctx, "alarm", "answerCallbackQuery", { callback_query_id: callbackId, text }), true);
}

export function editMessageText(ctx: Ctx, chatId: string | number, messageId: number, text: string) {
  return ctx.effect(
    "telegram.editMessage",
    { chatId, messageId, text },
    async () => {
      await api(ctx, "alarm", "editMessageText", { chat_id: chatId, message_id: messageId, text });
      return true;
    },
    true,
  );
}
