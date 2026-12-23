import { googleCallback } from "./platform/oauth-google";
import { signInCallback, signInPick } from "./platform/client-oauth";
import { publicPage } from "./public-pages";
import type { Env, QueueMessage } from "./env";
import { handleAdmin } from "./engine/admin";
import { alert, handleCron, handleQueueMessage, handleRazorpay, handleTelegram, handleWeb, platformFor } from "./engine/intake";
import { handleHook, handleSchedule } from "./platform/host";
import { checkClientConnections } from "./platform/client-connections";
import { handlePlatformApi } from "./platform/platform-api";
import { serveDashboard } from "./dashboard/assets";

export { AlarmTimer } from "./engine/alarms";

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const p = platformFor(env, (x) => ctx.waitUntil(x));
    const parts = new URL(req.url).pathname.split("/").filter(Boolean);
    try {
      if (parts[0] === "in" && parts[1] === "web" && parts[2]) return await handleWeb(p, req, parts[2]);
      if (parts[0] === "in" && parts[1] === "telegram" && parts[2] && req.method === "POST") return await handleTelegram(p, req, parts[2]);
      if (parts[0] === "in" && parts[1] === "razorpay" && req.method === "POST") return await handleRazorpay(p, req);
      if (parts[0] === "app" && req.method === "GET") return serveDashboard(parts) ?? new Response("not found", { status: 404 });
      if (parts[0] === "hook" && parts[1] && parts.length <= 3) return await handleHook(p, req, parts.slice(1).join("/"));
      if (parts[0] === "oauth" && parts[1] === "google" && parts[2] === "callback" && req.method === "GET") return await googleCallback(p, req);
      if (parts[0] === "oauth" && parts[1] === "connect" && parts[2] === "callback" && req.method === "GET") return await signInCallback(p, req);
      if (parts[0] === "oauth" && parts[1] === "connect" && parts[2] === "pick" && req.method === "POST") return await signInPick(p, req);
      if (parts[0] === "platform") return await handlePlatformApi(p, req, parts.slice(1));
      if (parts[0] === "admin") return await handleAdmin(p, req, parts.slice(1));
      if (req.method === "GET" && parts.length <= 1) { const pg = publicPage(parts[0] ?? ""); if (pg) return pg; }
      if (parts[0] === "health") return new Response(JSON.stringify({ ok: true, env: env.ENVIRONMENT }), { headers: { "Content-Type": "application/json" } });
      return new Response("not found", { status: 404 });
    } catch (e) {
      console.error("Intake error", "/" + parts.join("/"), e instanceof Error ? e.stack ?? e.message : String(e));
      ctx.waitUntil(alert(p, `Intake error on /${parts.join("/")}: ${String(e)}`));
      return new Response(JSON.stringify({ ok: false, reason: "error" }), { status: 500, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } });
    }
  },

  async queue(batch: MessageBatch<QueueMessage>, env: Env, ctx: ExecutionContext): Promise<void> {
    const p = platformFor(env, (x) => ctx.waitUntil(x));
    for (const msg of batch.messages) {
      try {
        await handleQueueMessage(p, msg);
      } catch (e) {
        // Store unreachable and the like: let the queue retry, and say so.
        await alert(p, `Queue error (${msg.body.automationId}, attempt ${msg.attempts}): ${String(e)}`);
        msg.retry({ delaySeconds: 120 });
      }
    }
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const p = platformFor(env, (x) => ctx.waitUntil(x));
    // Every minute: saved scenarios on a schedule. Other crons: the Phase 1 automations.
    if (controller.cron === "* * * * *") await handleSchedule(p, new Date(controller.scheduledTime));
    else {
      await handleCron(p, controller.cron, new Date(controller.scheduledTime));
      // Daily: test every client's connection.
      if (controller.cron === "30 4 * * *") ctx.waitUntil(checkClientConnections(p));
    }
  },
} satisfies ExportedHandler<Env, QueueMessage>;
