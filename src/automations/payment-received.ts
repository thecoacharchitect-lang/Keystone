import { CONFIG } from "../config";
import { appendRow, findRows, updateCells, type SheetRow } from "../connectors/google";
import { kvPut, pingHook } from "../connectors/misc";
import { getPaymentLink } from "../connectors/razorpay";
import { sendMessage, type Keyboard } from "../connectors/telegram";
import { addDays, addHours, addMonthsIST, extendPaidUntil, fmtIST, fmtNum, num } from "../engine/time";
import type { Automation, Ctx } from "../engine/types";
import { quiet } from "./meeting-alarm";
import { C } from "./payment-link";

const OWNER = CONFIG.TCA_OWNER_CHAT;
const has = (v: unknown) => v !== undefined && v !== null && v !== "";
const nowText = (ctx: Ctx) => fmtIST(ctx.now, "YYYY-MM-DD HH:mm");
const tg = (ctx: Ctx, chat: unknown, text: string, label: string, keyboard?: Keyboard) => sendMessage(ctx, "tca", chat as string, text, { label, keyboard });
/** ifempty(parseNumber(x); fallback) */
const monthsOr = (v: unknown, fallback: number) => (Number.isNaN(num(v)) ? fallback : num(v));

/**
 * Discount columns after a payment, as PY 2 writes them: 40 and 42 become "" when 41 is set,
 * and 41 is set to "". Empty strings leave a cell unchanged in Make, so this never clears
 * anything today. Kept as is for the parallel run; flagged in the project log.
 */
const discountCells = (v: string[]) => ({ 40: has(v[41]) ? "" : v[40], 41: "", 42: has(v[41]) ? "" : v[42] });

function studio(kind: "brand" | "website", v: string[], pkg: string) {
  const display = has(v[C.displayName]) ? v[C.displayName] : v[C.name] ?? "";
  return `${CONFIG.STUDIO_BASE}/${kind}/?c=${v[C.id]}&k=${v[C.key] ?? ""}&n=${encodeURIComponent(display)}&p=${encodeURIComponent(v[C.name] ?? "")}&pkg=${pkg}`;
}

const WELCOME =
  '🎉 Welcome aboard! To make your posts look and sound like you, please share these in the next 2 days:\n\n1) Logo files\n2) 3 to 5 headshots or solo photos\n3) Program or session photos\n\nPut them in a Google Drive folder named "Coach Architect + your name", share it with thecoacharchitect@gmail.com and paste the folder link here.\n\nAlready shared a folder during onboarding? Just add any missing photos to it.';

/** Reads the link back from Razorpay (the webhook alone is not trusted). Null after alerting Pankaj. */
async function verifiedLink(ctx: Ctx, id: string, failText: string) {
  try {
    return await getPaymentLink(ctx, id);
  } catch (e) {
    await quiet(ctx, () => tg(ctx, OWNER, failText.replace("{err}", String((e as Error).message).slice(0, 300)), "telegram.verifyFailed"));
    return null;
  }
}

async function client(ctx: Ctx, label: string, id: unknown, lastCol = "AZ"): Promise<SheetRow | undefined> {
  const rows = await findRows(ctx, label, "Clients", { 0: has(id) ? String(id) : "__none__" }, { limit: 1, lastCol });
  return rows[0];
}

/** PY 2: Razorpay says paid → verify, mark the client paid, switch the service on, tell everyone. */
export const paymentReceived: Automation = {
  id: "payment-received",
  title: "PY 2 · Payment received",
  group: "payments",
  makeScenarioId: 8112606,
  trigger: { source: "razorpay", name: "webhook" },
  async run(ctx, body) {
    const event = String(body.event ?? "");
    const pl = body.payload?.payment_link?.entity ?? {};
    const item = String(pl.notes?.item ?? "");

    // Route 1: LinkedIn plan paid by link
    if (event === "payment_link.paid" && !item.startsWith("brand") && !item.startsWith("website") && !item.startsWith("reels")) {
      const d = await verifiedLink(ctx, pl.id, `PAYMENT WEBHOOK: could not verify payment link ${pl.id}\n{err}`);
      if (d && d.status === "paid") {
        const row = await client(ctx, "sheets.findClient", d.notes?.client_id);
        if (row) {
          const v = row.v;
          const plan = has(d.notes?.plan) ? d.notes.plan : v[C.plan];
          const months = monthsOr(d.notes?.months, 3);
          const until = extendPaidUntil(v[C.paidUntil], months, ctx.now);
          await updateCells(ctx, "sheets.markPaid", "Clients", row.rowNumber, {
            2: plan, 3: "active", 5: nowText(ctx), 21: "paid", 31: "Yes", 35: "", 36: "paid", 38: until, ...discountCells(v),
          });
          await appendRow(ctx, "sheets.addPayment", "Payments", {
            0: nowText(ctx), 1: v[C.id], 2: v[C.name], 3: plan, 4: months, 5: d.amount_paid / 100, 6: d.id, 7: "payment link", 8: until, 9: has(v[C.paidUntil]) ? "renewal" : "first payment",
          });
          await pingHook(ctx, "make.py2Ping", ctx.env.MAKE_HOOK_PY2_PAID, { from: "PY2 paid" });
          await tg(ctx, v[C.group], `✅ Payment received, thank you! Your Coach Architect ${plan} plan is active.\n\nYour LinkedIn assistant keeps drafting your posts here. Type /plan anytime to see your plan.`, "telegram.paidThanks");
          if (!has(v[C.paidUntil])) await tg(ctx, v[C.group], WELCOME, "telegram.welcome");
          await tg(ctx, OWNER, `PAYMENT RECEIVED\nClient: ${v[C.id]} (${v[C.name] ?? ""})\nPlan: ${plan}, ${months} months\nAmount: Rs ${fmtNum(d.amount_paid / 100)}\nLink: ${d.id}`, "telegram.ownerPaid");
        }
      }
    }

    // Route 2: payment page (no API keys yet): trust the code typed in the form, ask Pankaj to check
    const pay = body.payload?.payment?.entity ?? {};
    const code = String(pay.notes?.["who_invited_you?_if_blank"] || pay.notes?.who_invited_you_if_blank || "").trim().toUpperCase();
    if (event === "payment.captured" && code) {
      const row = await client(ctx, "sheets.findClientByCode", code);
      if (row) {
        const v = row.v;
        const until = extendPaidUntil(v[C.paidUntil], 3, ctx.now);
        await updateCells(ctx, "sheets.markPaid", "Clients", row.rowNumber, { 3: "active", 5: nowText(ctx), 21: "paid", 31: "Yes", 35: "", 36: "paid", 38: until });
        await appendRow(ctx, "sheets.addPayment", "Payments", {
          0: nowText(ctx), 1: v[C.id], 2: v[C.name], 3: v[C.plan], 4: "3", 5: pay.amount / 100, 6: pay.id, 7: "payment page (check in Razorpay)", 8: until, 9: has(v[C.paidUntil]) ? "renewal" : "first payment",
        });
        await pingHook(ctx, "make.py2Ping", ctx.env.MAKE_HOOK_PY2_PAID, { from: "PY2 page paid" });
        await tg(ctx, v[C.group], `✅ Payment received, thank you! Your Coach Architect ${v[C.plan] ?? ""} plan is active.\n\nYour LinkedIn assistant keeps drafting your posts here. Type /plan anytime to see your plan.`, "telegram.paidThanks");
        if (!has(v[C.paidUntil])) await tg(ctx, v[C.group], WELCOME, "telegram.welcome");
        await tg(ctx, OWNER, `PAYMENT RECEIVED (payment page)\nClient: ${v[C.id]} (${v[C.name] ?? ""})\nAmount: Rs ${fmtNum(pay.amount / 100)}\nPayment: ${pay.id}\nNot API-verified (page mode): check it in Razorpay.`, "telegram.ownerPagePaid");
      } else {
        // In Make this alert never fired: an empty search ends the route. Sent here as intended.
        await tg(
          ctx,
          OWNER,
          `PAYMENT RECEIVED but client code not found\nCode entered: ${code}\nAmount: Rs ${fmtNum(pay.amount / 100)}\nEmail: ${pay.email ?? ""}\nPhone: ${pay.contact ?? ""}\nMark the right client paid in the sheet.`,
          "telegram.ownerCodeNotFound",
        );
      }
    }

    // Route 3: Brand payment
    if (event === "payment_link.paid" && item.startsWith("brand")) {
      const d = await verifiedLink(ctx, pl.id, `BRAND PAYMENT WEBHOOK: could not verify link ${pl.id}`);
      if (d && d.status === "paid") {
        const row = await client(ctx, "sheets.findClient", d.notes?.client_id);
        // Make stopped here when no Brands row was awaiting payment (an empty search ends the route),
        // so a brand payment from a client who had not filled the Studio first was not recorded. Fixed here.
        const awaiting = (await findRows(ctx, "sheets.findAwaitingBrand", "Brands", { 0: has(d.notes?.client_id) ? d.notes.client_id : "__none__", 3: "submitted - awaiting payment" }, { limit: 1, desc: true, lastCol: "Z" }))[0]?.v ?? [];
        if (row) {
          const v = row.v;
          const lead = v[C.type] === "lead";
          const pkg = has(d.notes?.package) ? d.notes.package : "book";
          const pkgName = d.notes?.package === "essentials" ? "Brand Essentials" : "Brand Book";
          const link = studio("brand", v, pkg);
          await appendRow(ctx, "sheets.addBrand", "Brands", {
            0: v[C.id], 1: has(v[C.displayName]) ? v[C.displayName] : v[C.name], 2: pkg, 3: lead ? "submitted" : "paid - studio link sent", 4: nowText(ctx), 5: d.amount_paid / 100, 6: d.id, 7: link,
            8: lead ? awaiting[8] : "", 9: lead ? fmtIST(addHours(ctx.now, 48), "YYYY-MM-DD HH:mm") : "", 10: lead ? awaiting[10] : "", 11: lead ? awaiting[11] : "", 12: lead ? awaiting[12] : "",
            14: "0", 16: "0", 17: d.notes?.package === "essentials" ? 1 : 2, 21: v[C.group],
          });
          await appendRow(ctx, "sheets.addPayment", "Payments", {
            0: nowText(ctx), 1: v[C.id], 2: v[C.name], 3: pkgName, 4: "0", 5: d.amount_paid / 100, 6: d.id, 7: "payment link", 8: v[C.paidUntil], 9: "brand (one-time)",
          });
          await updateCells(ctx, "sheets.markBrandPaid", "Clients", row.rowNumber, { 21: lead ? "client" : v[C.type], 27: "Yes", ...discountCells(v) });
          if (has(v[C.group]) && !lead) {
            await tg(
              ctx,
              v[C.group],
              `✅ Payment received, thank you! Let's build your brand.\n\nTap below to open your Brand Studio. Describe your brand in simple words (about 10 minutes, 💻 best on a laptop) and watch it come alive as you go. Your final ${pkgName} arrives right here within 48 hours of finishing.`,
              "telegram.brandStudio",
              { inline_keyboard: [[{ text: "🎨 Open my Brand Studio", url: link }]] },
            );
          }
          if (has(v[C.group]) && lead) {
            await quiet(ctx, () => tg(ctx, v[C.group], `✅ Payment received, thank you! Your brand architect is starting now, using your Brand Studio answers.\n\nYour ${pkgName} arrives right here within 48 hours.`, "telegram.brandLeadThanks"));
          }
          await tg(
            ctx,
            OWNER,
            `🎨 BRAND PAYMENT RECEIVED\nClient: ${v[C.id]} (${v[C.name] ?? ""})\nPackage: ${pkgName}, Rs ${fmtNum(d.amount_paid / 100)}\nStudio link sent to their group:\n${link}\n${lead ? "LEAD: Studio already finished (brief sent earlier). Start now, due in 48 hours." : "You'll get the CLIENT BRIEF when they finish the Studio."}`,
            "telegram.ownerBrandPaid",
          );
        }
      }
    }

    // Route 4: Website payment
    if (event === "payment_link.paid" && item.startsWith("website")) {
      const d = await verifiedLink(ctx, pl.id, `WEBSITE PAYMENT WEBHOOK: could not verify link ${pl.id}`);
      if (d && d.status === "paid") {
        const row = await client(ctx, "sheets.findClient", d.notes?.client_id);
        // Same fix as the brand route: carry on when no Websites row is awaiting payment.
        const awaiting = (await findRows(ctx, "sheets.findAwaitingWebsite", "Websites", { 0: has(d.notes?.client_id) ? d.notes.client_id : "__none__", 3: "submitted - awaiting payment" }, { limit: 1, desc: true, lastCol: "Z" }))[0]?.v ?? [];
        if (row) {
          const v = row.v;
          const lead = v[C.type] === "lead";
          const pro = d.notes?.package === "pro";
          const pkg = pro ? "pro" : "starter";
          const days = pro ? 14 : 7;
          const bundle = d.notes?.item === "website_bundle";
          const pkgName = d.notes?.item === "website_pro" ? "Website Pro" : bundle ? "Brand Book + Website Starter" : "Website Starter";
          const link = studio("website", v, pkg);
          await appendRow(ctx, "sheets.addWebsite", "Websites", {
            0: v[C.id], 1: has(v[C.displayName]) ? v[C.displayName] : v[C.name], 2: pkg, 3: lead ? "submitted" : "paid - studio link sent", 4: nowText(ctx), 5: d.amount_paid / 100, 6: d.id, 7: link,
            8: lead ? awaiting[8] : "", 9: lead ? fmtIST(addDays(ctx.now, days), "YYYY-MM-DD HH:mm") : "", 10: lead ? awaiting[10] : "", 11: lead ? awaiting[11] : "", 12: lead ? awaiting[12] : "",
            13: "0", 14: lead ? awaiting[14] : "", 16: "0", 17: pro ? 3 : 2, 20: lead ? awaiting[20] : "", 21: v[C.group], 23: fmtIST(addMonthsIST(ctx.now, 12), "YYYY-MM-DD"),
          });
          await appendRow(ctx, "sheets.addPayment", "Payments", {
            0: nowText(ctx), 1: v[C.id], 2: v[C.name], 3: pkgName, 4: "0", 5: d.amount_paid / 100, 6: d.id, 7: "payment link", 8: v[C.paidUntil], 9: "website (one-time)",
          });
          await updateCells(ctx, "sheets.markWebsitePaid", "Clients", row.rowNumber, {
            21: lead ? "client" : v[C.type], 27: bundle ? "Yes" : v[C.brand], ...discountCells(v), 45: "Yes",
          });
          if (bundle) {
            const brandLink = studio("brand", v, "book");
            await appendRow(ctx, "sheets.addBundleBrand", "Brands", {
              0: v[C.id], 1: has(v[C.displayName]) ? v[C.displayName] : v[C.name], 2: "book", 3: "paid - studio link sent", 4: nowText(ctx), 5: "0", 6: `${d.id} (bundle)`, 7: brandLink, 14: "0", 16: "0", 17: "2", 21: v[C.group],
            });
            if (has(v[C.group])) {
              await tg(
                ctx,
                v[C.group],
                "🎨 Step 1 of 2: your Brand Book (included in your package)\n\nOpen your Brand Studio and describe your brand in simple words (about 10 minutes, 💻 best on a laptop). Your Brand Book arrives here within 48 hours of finishing it.",
                "telegram.bundleBrandStudio",
                { inline_keyboard: [[{ text: "🎨 Open my Brand Studio", url: brandLink }]] },
              );
            }
          }
          if (has(v[C.group]) && !lead) {
            await tg(
              ctx,
              v[C.group],
              `✅ Payment received, thank you! Let's build your ${bundle ? "website (Step 2 of 2)" : "website"}.\n\nTap below to open your Website Studio. Describe your site in simple words (about 15 minutes, 💻 best on a laptop) and watch it build itself as you go.${bundle ? ' Tip: choose "Use my TCA brand book" in the Look step so your site matches your brand.' : ""}\n\nYour private website preview arrives right here within ${days} days of finishing the Studio. We take care of your domain and hosting.`,
              "telegram.websiteStudio",
              { inline_keyboard: [[{ text: "🌐 Open my Website Studio", url: link }]] },
            );
          }
          if (has(v[C.group]) && lead) {
            await quiet(ctx, () =>
              tg(ctx, v[C.group], `✅ Payment received, thank you! We're building your website now, using your Website Studio answers.\n\nYour private preview arrives right here within ${days} days. We take care of the domain and hosting.`, "telegram.websiteLeadThanks"),
            );
          }
          await tg(
            ctx,
            OWNER,
            `🌐 WEBSITE PAYMENT RECEIVED\nClient: ${v[C.id]} (${v[C.name] ?? ""})\nPackage: ${pkgName}, Rs ${fmtNum(d.amount_paid / 100)}\nStudio link sent to their group:\n${link}\n${lead ? `LEAD: Studio already finished (brief sent earlier). Start now, due in ${days} days.` : "You get the CLIENT BRIEF when they finish the Studio."}`,
            "telegram.ownerWebsitePaid",
          );
        }
      }
    }

    // Route 5: Reel plan payment
    if (event === "payment_link.paid" && item.startsWith("reels")) {
      const d = await verifiedLink(ctx, pl.id, `REEL PAYMENT WEBHOOK: could not verify link ${pl.id}`);
      if (d && d.status === "paid") {
        const row = await client(ctx, "sheets.findClient", d.notes?.client_id, "BZ");
        if (row) {
          const v = row.v;
          const pkg = has(d.notes?.package) ? String(d.notes.package) : "4";
          const months = monthsOr(d.notes?.months, 1);
          const until = extendPaidUntil(v[C.reelUntil], months, ctx.now);
          await updateCells(ctx, "sheets.reelPlanOn", "Clients", row.rowNumber, {
            ...discountCells(v), 48: pkg, 49: pkg, 50: until, 52: fmtIST(addMonthsIST(ctx.now, 1), "YYYY-MM-DD"),
          });
          await appendRow(ctx, "sheets.addPayment", "Payments", {
            0: nowText(ctx), 1: v[C.id], 2: v[C.name], 3: `Reels ${pkg}/month`, 4: months, 5: d.amount_paid / 100, 6: d.id, 7: "payment link", 8: until, 9: has(v[C.reelPlan]) ? "reel renewal" : "reel plan first payment",
          });
          await kvPut(ctx, `bind:${v[C.id]}`, v[C.key] ?? "", { ignoreErrors: true });
          await kvPut(ctx, `reelacct:${v[C.id]}`, `{"plan":"${pkg}","left":${pkg},"until":"${until}","sample_used":true}`, { ignoreErrors: true });
          const reelStudio = `${CONFIG.STUDIO_BASE}/reel/?c=${v[C.id]}&k=${v[C.key] ?? ""}&n=${encodeURIComponent(v[C.name] ?? "")}`;
          if (has(v[C.group])) {
            await tg(
              ctx,
              v[C.group],
              `✅ Payment received, thank you! Your reel plan is active: ${pkg} reels a month, paid until ${until}.\n\nSend a raw video here in this group any time. Your edited reel arrives here within about 12 hours.`,
              "telegram.reelPlanOn",
              { inline_keyboard: [[{ text: "🎬 Open Reel Studio", url: reelStudio }]] },
            );
          }
          await tg(ctx, OWNER, `🎬 REEL PLAN PAYMENT RECEIVED\nClient: ${v[C.id]} (${v[C.name] ?? ""})\nPlan: ${pkg} reels/month, ${months} month(s), Rs ${d.amount_paid / 100}\nPaid until ${until}`, "telegram.ownerReelPaid");

          // Videos held for lack of credit go into the edit queue, one credit each.
          const held = await findRows(ctx, "sheets.findHeldReels", "Reels", { 1: String(v[C.id]), 3: "awaiting credit" }, { limit: 12, lastCol: "Z" });
          for (const [i, h] of held.entries()) {
            const index = i + 1;
            if (index > Number(pkg)) break;
            await updateCells(ctx, "sheets.queueHeldReel", "Reels", h.rowNumber, { 3: "queued", 17: "plan" });
            await updateCells(ctx, "sheets.reelCredits", "Clients", row.rowNumber, { 49: Number(pkg) - index });
            await quiet(ctx, () => tg(ctx, v[C.group], `🎬 Your held video is now in the edit queue (#${h.v[0] ?? ""}). It arrives here within about 12 hours.`, "telegram.heldReelQueued"));
          }
        }
      }
    }
  },
};
