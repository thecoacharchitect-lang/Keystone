import { CONFIG } from "../config";
import { findRows, type SheetRow } from "../connectors/google";
import { kvPut } from "../connectors/misc";
import { createPaymentLink, keysSet, type LinkRequest } from "../connectors/razorpay";
import { sendMessage, type Keyboard } from "../connectors/telegram";
import { fmtNum } from "../engine/time";
import type { Automation, Ctx } from "../engine/types";
import { quiet } from "./meeting-alarm";

/** Clients sheet columns (0-based) used by PY 1 and PY 2. */
export const C = {
  id: 0, key: 1, plan: 2, status: 3, name: 13, displayName: 14, type: 21, group: 22, brand: 27,
  paidUntil: 38, discountPct: 40, discountScope: 42, fixedPrice: 43, website: 45,
  reelPlan: 48, reelCredits: 49, reelUntil: 50, sampleUsed: 51,
} as const;

const OWNER = CONFIG.TCA_OWNER_CHAT;
const has = (v: unknown) => v !== undefined && v !== null && v !== "";
/** Make's parseNumber on a sheet cell; empty or text gives NaN. */
const pnum = (v: unknown) => (has(v) ? Number(String(v).replace(/,/g, "")) : NaN);
/** min(95; ifempty(x; 0)), the discount cap. */
const cap = (x: number) => Math.min(95, Number.isNaN(x) ? 0 : x);
/** round(price * (100 - pct) / 100) * 100 → paise. */
export const discounted = (rupees: number, pct: number) => Math.round((rupees * (100 - pct)) / 100) * 100;

const QUARTERLY: Record<string, number> = { Starter: 14999, Growth: 26999, Pro: 53999 };
const YEARLY: Record<string, number> = { Starter: 47999, Growth: 86399, Pro: 172799 };
const REGULAR_3M: Record<string, string> = { Starter: "20,997", Growth: "38,997", Pro: "74,997" };
const LAUNCH_3M: Record<string, string> = { Starter: "14,999", Growth: "26,999", Pro: "53,999" };
const REELS = [
  { n: 4, label: "4 reels", prices: [1099, 2969, 10549] },
  { n: 8, label: "8 reels", prices: [1999, 5399, 19199] },
  { n: 12, label: "12 reels", prices: [2799, 7559, 26869] },
];
const PERIODS = [
  { months: 1, word: "monthly" },
  { months: 3, word: "quarterly" },
  { months: 12, word: "yearly" },
];

const EXPLAIN_LINKEDIN =
  "💼 LinkedIn Content Engine\n\nWhat it is: we write and publish your LinkedIn posts every week, in your voice, with images.\n\nWithout it: most coaches post for a few weeks, then go quiet. The profile looks inactive, and the people they could help never find them.\n\nHow it works: we draft your week's posts → you approve each one here with one tap → they go live on your days. About 5 minutes a week for you.";
const EXPLAIN_BRAND =
  "🎨 Brand Book\n\nWhat it is: one clear guide to how your brand looks and sounds: colours, fonts, voice, photo style and your LinkedIn kit.\n\nWithout it: every post looks a little different, the message keeps shifting, and people scroll past without remembering you.\n\nHow it works: you describe your brand in simple words in our Brand Studio (about 10 minutes) → our brand architect builds your book → it arrives here within 48 hours for your approval → your posts follow it from then on.";
const EXPLAIN_WEBSITE =
  "🌐 Website\n\nWhat it is: a professional coaching website, written and designed for you, with your domain and hosting handled by us.\n\nWithout it: people who hear about you search your name and find nothing, or an old page. They don't book, and you never know they looked.\n\nHow it works: you describe your site in simple words in our Website Studio (about 15 minutes) → our website architect writes and builds it → a private preview arrives here for your approval → we connect your domain and it goes live. Enquiries from your site arrive right here.";
const EXPLAIN_REEL =
  "🎬 Reel editing\n\nWhat it is: you send a raw phone video, we send back a premium edited reel: tight cuts, bold captions, key words on screen, cinematic look.\n\nWithout it: raw videos get scrolled past in the first 2 seconds, and good ideas never reach the people who need them.\n\nHow it works: set your reel style once in the Reel Studio (5 minutes), then send raw videos here in your group → our editor cuts it → it arrives here for your approval within about 12 hours → download and post.";

/** Everything PY 1 derives from the request and the client's row. */
export function linkFacts(item: string, row: SheetRow | undefined) {
  const v = row?.v ?? [];
  const scope = has(v[C.discountScope]) ? v[C.discountScope] : "all";
  const pct = pnum(v[C.discountPct]);
  const planName = item === "plan" ? ({ Starter: "Growth", Growth: "Pro" } as Record<string, string>)[v[C.plan]] ?? "" : has(v[C.plan]) ? v[C.plan] : "Starter";
  const dLinkedin = cap(scope === "brand" ? 0 : pct);
  const dBrand = cap(scope === "linkedin" ? 0 : pct);
  const dWebsite = cap(["all", "website"].includes(scope) ? pct : 0);
  const dReels = cap(["all", "video", "reels"].includes(scope) ? pct : 0);
  const quarterly = QUARTERLY[planName] ? discounted(QUARTERLY[planName], dLinkedin) : 0;
  const yearly = YEARLY[planName] ? discounted(YEARLY[planName], dLinkedin) : 0;
  const fixedPrice = pnum(v[C.fixedPrice]);
  const fixedApplies = item.startsWith("brand") ? (v[C.discountScope] === "brand" ? "fixed" : "no") : v[C.discountScope] === "linkedin" && ["plan", "continue", ""].includes(item) ? "fixed" : "no";
  return {
    found: !!row,
    v,
    scope,
    pct,
    planName,
    dLinkedin, dBrand, dWebsite, dReels,
    quarterly,
    yearly,
    fixedPrice,
    /** Route 3: special fixed price (friends & family). */
    fixed: (fixedPrice || 0) > 0 && fixedApplies === "fixed",
    /** Excludes routes 4 and 7 when a fixed price applies to that product. */
    fixedLinkedin: (fixedPrice || 0) > 0 && v[C.discountScope] === "linkedin",
    fixedBrand: (fixedPrice || 0) > 0 && v[C.discountScope] === "brand",
    group: v[C.group] as string | undefined,
  };
}

const PLAN_ITEM = /^(plan|continue|)$/;
const REEL_ITEM = /^(video|reels.*)$/;
const KNOWN_ITEM = /^(plan|continue|brand.*|website.*|video|reels.*|)$/;

/** Creates one link; on failure tells Pankaj (as Make's error route did) and returns null to stop the branch. */
async function linkOrAlert(ctx: Ctx, label: string, req: LinkRequest, failText: string) {
  try {
    return await createPaymentLink(ctx, label, req);
  } catch (e) {
    await quiet(ctx, () => sendMessage(ctx, "tca", OWNER, `${failText.replace("{err}", String((e as Error).message).slice(0, 400))}`, { label: "telegram.linkFailed" }));
    return null;
  }
}

const tg = (ctx: Ctx, chat: unknown, text: string, label: string, keyboard?: Keyboard) => sendMessage(ctx, "tca", chat as string, text, { label, keyboard });

/** PY 1: payment link requested from a client's group → Razorpay link(s) posted in the group. */
export const paymentLink: Automation = {
  id: "payment-link",
  title: "PY 1 · Payment link",
  group: "payments",
  makeScenarioId: 8112599,
  trigger: { source: "web", name: "payment-link" },
  async run(ctx, b) {
    const item = b.item === undefined || b.item === null ? "" : String(b.item);
    const clientId = b.client_id ? String(b.client_id) : "";
    const rows = await findRows(ctx, "sheets.findClient", "Clients", { [C.id]: clientId || "__none__" }, { limit: 1, lastCol: "AZ" });
    const f = linkFacts(item, rows[0]);
    const v = f.v;
    const keys = keysSet(ctx);
    const who = `${v[C.id] ?? ""} (${v[C.name] ?? ""})`;
    const whoReq = `${clientId} (${v[C.name] ?? ""})`;

    // 1. Explainer: LinkedIn (not a renewal)
    if (f.found && PLAN_ITEM.test(item) && v[C.type] !== "paid" && has(f.group)) await tg(ctx, f.group, EXPLAIN_LINKEDIN, "telegram.explainLinkedin");
    // 2. Explainer: Brand
    if (f.found && item.startsWith("brand") && has(f.group)) await tg(ctx, f.group, EXPLAIN_BRAND, "telegram.explainBrand");

    // 3. Special fixed price (friends & family)
    if (f.found && keys && f.fixedPrice > 0 && f.fixed) {
      const brand = v[C.discountScope] === "brand";
      const link = await linkOrAlert(
        ctx,
        "razorpay.fixedPriceLink",
        {
          amount: Math.round(f.fixedPrice) * 100,
          description: `Coach Architect ${brand ? "Brand Book" : "LinkedIn Content Engine - 3 months"} (friends & family)`,
          notes: { client_id: v[C.id], plan: f.planName, item: brand ? "brand_book" : item, package: brand ? "book" : "", months: brand ? 0 : 3 },
        },
        `SPECIAL PRICE LINK FAILED\nClient: ${whoReq}\n{err}`,
      );
      if (link) {
        const what = brand ? "Your Brand Book" : `Your LinkedIn Content Engine (${f.planName} plan, 3 months)`;
        const regular = brand ? "14,999" : REGULAR_3M[f.planName] ?? "20,997";
        const launch = brand ? "6,999" : LAUNCH_3M[f.planName] ?? "14,999";
        const tail = brand
          ? "One-time payment. After paying you get your Brand Studio link: describe your brand in simple words (about 10 minutes). Your final book arrives here within 48 hours of finishing it."
          : "Your service continues the moment it's paid. Secure payment by Razorpay (UPI, cards, netbanking).";
        await tg(ctx, f.group, `🎁 ${what}\n\nRegular price: Rs ${regular}\nLaunch price: Rs ${launch}\nYour friends & family price: Rs ${fmtNum(f.fixedPrice)}\n\n${tail}`, "telegram.fixedPrice", {
          inline_keyboard: [[{ text: `Pay Rs ${fmtNum(f.fixedPrice)}`, url: link.short_url }]],
        });
        await tg(ctx, OWNER, `SPECIAL PRICE LINK SENT\nClient: ${who}\nFor: ${v[C.discountScope] ?? ""} · Rs ${v[C.fixedPrice] ?? ""}\n${link.short_url}`, "telegram.ownerFixed");
      }
    }

    // 4. API keys set, plan item → quarterly + yearly links
    if (f.found && f.quarterly > 0 && keys && PLAN_ITEM.test(item) && !f.fixedLinkedin) {
      const notes = (months: number) => ({ client_id: v[C.id], plan: f.planName, item, months });
      const fail = (what: string) => `${what}\nClient: ${clientId} (${v[C.name] ?? ""}), wants ${item}\n{err}\n\nSend the link manually in their group (check the Razorpay keys).`;
      const q = await linkOrAlert(ctx, "razorpay.quarterlyLink", { amount: f.quarterly, description: `Coach Architect ${f.planName} plan - 3 months`, notes: notes(3) }, fail("PAYMENT LINK FAILED"));
      const y = q && (await linkOrAlert(ctx, "razorpay.yearlyLink", { amount: f.yearly, description: `Coach Architect ${f.planName} plan - 12 months`, notes: notes(12) }, fail("YEARLY PAYMENT LINK FAILED")));
      if (q && y) {
        const special = f.dLinkedin > 0 ? `🎁 Your special price is applied (${cap(f.pct)}% off).\n\n` : "";
        await tg(
          ctx,
          f.group,
          `💳 Your payment link: Coach Architect ${f.planName} plan.\n\n• Quarterly: Rs ${fmtNum(f.quarterly / 100)} for 3 months\n• Yearly: Rs ${fmtNum(f.yearly / 100)} for 12 months (save 20%)\n\n${special}Your service continues the moment it's paid. Secure payment by Razorpay (UPI, cards, netbanking).`,
          "telegram.planLinks",
          { inline_keyboard: [[{ text: "Pay quarterly", url: q.short_url }], [{ text: "Pay yearly (save 20%)", url: y.short_url }]] },
        );
        await tg(ctx, OWNER, `PAYMENT LINKS SENT\nClient: ${who}\nPlan: ${f.planName}\nQuarterly Rs ${fmtNum(f.quarterly / 100)}: ${q.short_url}\nYearly Rs ${fmtNum(f.yearly / 100)}: ${y.short_url}`, "telegram.ownerPlanLinks");
      }
    }

    // 5. No API keys yet → payment page
    if (f.found && f.quarterly > 0 && !keys && PLAN_ITEM.test(item)) {
      const page = `${ctx.env.RAZORPAY_PAGE_URL ?? ""}?who_invited_you%3F_if_blank=${v[C.id]}`;
      await tg(
        ctx,
        f.group,
        `💳 Your payment link: Coach Architect ${f.planName} plan.\n\nYour service continues the moment it's paid. Secure payment by Razorpay (UPI, cards, netbanking). Please keep the code ${v[C.id]} in the form, it links the payment to your account.`,
        "telegram.paymentPage",
        { inline_keyboard: [[{ text: "Pay securely", url: page }]] },
      );
      await tg(ctx, OWNER, `PAYMENT PAGE SENT (test page)\nClient: ${who}\nPlan: ${f.planName}\n${page}`, "telegram.ownerPaymentPage");
    }

    // 6. Add-on or unknown item → manual
    if (!KNOWN_ITEM.test(item) || f.quarterly <= 0 || !f.found) {
      await tg(ctx, OWNER, `PAYMENT LINK NEEDED (manual)\nClient: ${whoReq}, plan ${v[C.plan] ?? ""}\nWants: ${item}\nNo automatic link for this item. Send a Razorpay link in their group.`, "telegram.ownerManual");
    }

    // 7. Brand item, keys set
    if (item.startsWith("brand") && f.found && keys && !f.fixedBrand) {
      const fail = `BRAND PAYMENT LINK FAILED\nClient: ${whoReq}\n{err}\nSend a Rs 4,999 / 6,999 link manually.`;
      const notes = (it: string, pkg: string) => ({ client_id: v[C.id], plan: v[C.plan] ?? "", item: it, package: pkg, months: 0 });
      const ess = await linkOrAlert(ctx, "razorpay.brandEssentials", { amount: discounted(4999, f.dBrand), description: "Coach Architect Brand Essentials (one-time)", notes: notes("brand_essentials", "essentials") }, fail);
      const book = ess && (await linkOrAlert(ctx, "razorpay.brandBook", { amount: discounted(6999, f.dBrand), description: "Coach Architect Brand Book (one-time)", notes: notes("brand_book", "book") }, fail));
      if (ess && book) {
        const special = f.dBrand > 0 ? ` 🎁 Your special price is applied (${cap(f.pct)}% off), shown on the buttons.` : "";
        await tg(
          ctx,
          f.group,
          `🎨 Your brand, done for you\n\n• Brand Essentials: Rs 4,999 (regular Rs 9,999)\nVoice and tone, 3 content pillars, colours, fonts, LinkedIn profile kit, about 10-page PDF, 1 revision round.\n\n• Brand Book: Rs 6,999 (regular Rs 14,999)\nEverything in Essentials plus brand story, audience promise, photo style, logo usage, 5 post templates, 2 revision rounds, and page-by-page comments in the Brand Studio.\n\nOne-time payment.${special} After paying you get your Brand Studio link: describe your brand in simple words (about 10 minutes). Your final book arrives here within 48 hours of finishing it.`,
          "telegram.brandLinks",
          { inline_keyboard: [[{ text: `Brand Essentials · Rs ${ess.amount / 100}`, url: ess.short_url }], [{ text: `Brand Book · Rs ${book.amount / 100}`, url: book.short_url }]] },
        );
        await tg(ctx, OWNER, `BRAND PAYMENT LINKS SENT\nClient: ${who}\nEssentials Rs 4,999: ${ess.short_url}\nBrand Book Rs 6,999: ${book.short_url}`, "telegram.ownerBrandLinks");
      }
    }
    // 8. Brand item, no keys or no client
    if (item.startsWith("brand") && (!f.found || !keys)) {
      await tg(ctx, OWNER, `BRAND PAYMENT LINK NEEDED (manual)\nClient: ${whoReq}\nSend Rs 4,999 (Essentials) / Rs 6,999 (Brand Book) links in their group, notes item brand_essentials / brand_book.`, "telegram.ownerBrandManual");
    }

    // 9. Website item, keys set (explainer first)
    if (item.startsWith("website") && f.found && keys && has(f.group)) {
      await tg(ctx, f.group, EXPLAIN_WEBSITE, "telegram.explainWebsite");
      const fail = `WEBSITE PAYMENT LINK FAILED\nClient: ${whoReq}\n{err}\nSend Rs 9,999 / 19,999 / 14,999 links manually.`;
      const notes = (it: string, pkg: string) => ({ client_id: v[C.id], plan: v[C.plan] ?? "", item: it, package: pkg, months: 0 });
      const st = await linkOrAlert(ctx, "razorpay.websiteStarter", { amount: discounted(9999, f.dWebsite), description: "Coach Architect Website Starter (one-time)", notes: notes("website_starter", "starter") }, fail);
      const pro = st && (await linkOrAlert(ctx, "razorpay.websitePro", { amount: discounted(19999, f.dWebsite), description: "Coach Architect Website Pro (one-time)", notes: notes("website_pro", "pro") }, fail));
      const bun = pro && (await linkOrAlert(ctx, "razorpay.websiteBundle", { amount: discounted(14999, f.dWebsite), description: "Coach Architect Brand Book + Website Starter (one-time)", notes: notes("website_bundle", "starter") }, fail));
      if (st && pro && bun) {
        const special = f.dWebsite > 0 ? ` 🎁 Your special price is applied (${f.dWebsite}% off), shown on the buttons.` : "";
        await tg(
          ctx,
          f.group,
          `🌐 Your website, done for you\n\n• Website Starter: Rs 9,999 (regular Rs 19,999)\nOne-page site: headline, about, offers, results, FAQ, contact form. 2 revision rounds, ready in 7 days.\n\n• Website Pro: Rs 19,999 (regular Rs 39,999)\nUp to 5 pages, free-guide download, 3 revision rounds, ready in 14 days.\n\n• Brand Book + Website Starter: Rs 14,999 (regular Rs 34,998)\nYour Brand Book first, then your site built on it.\n\nAll include your domain and 12 months of hosting, managed by us. One-time payment.${special} After paying you get your Website Studio link.`,
          "telegram.websiteLinks",
          {
            inline_keyboard: [
              [{ text: `Website Starter · Rs ${st.amount / 100}`, url: st.short_url }],
              [{ text: `Website Pro · Rs ${pro.amount / 100}`, url: pro.short_url }],
              [{ text: `Brand Book + Website · Rs ${bun.amount / 100}`, url: bun.short_url }],
            ],
          },
        );
        await tg(ctx, OWNER, `WEBSITE PAYMENT LINKS SENT\nClient: ${who}\nStarter: ${st.short_url}\nPro: ${pro.short_url}\nBundle: ${bun.short_url}`, "telegram.ownerWebsiteLinks");
      }
    }
    // 10. Website item, cannot send links
    if (item.startsWith("website") && (!f.found || !keys || !has(f.group))) {
      await tg(
        ctx,
        OWNER,
        `WEBSITE PAYMENT LINK NEEDED (manual)\nClient: ${whoReq}\nNo Telegram group, no client row or no Razorpay keys. Send Rs 9,999 (Starter) / 19,999 (Pro) / 14,999 (Brand Book + Website) links, notes item website_starter / website_pro / website_bundle.`,
        "telegram.ownerWebsiteManual",
      );
    }

    const reelStudio = () => `${CONFIG.STUDIO_BASE}/reel/?c=${v[C.id]}&k=${v[C.key] ?? ""}&n=${encodeURIComponent(v[C.name] ?? "")}`;
    const reelAcct = (sampleUsed: boolean) => `{"plan":"${v[C.reelPlan] ?? ""}","left":${has(v[C.reelCredits]) ? v[C.reelCredits] : 0},"until":"${v[C.reelUntil] ?? ""}","sample_used":${sampleUsed}}`;

    // 11. Reel item, keys set, sample used → plans
    if (v[C.sampleUsed] === "Yes" && REEL_ITEM.test(item) && f.found && keys && has(f.group)) {
      await tg(ctx, f.group, EXPLAIN_REEL + " Credits reset every month.", "telegram.explainReel");
      await kvPut(ctx, `bind:${v[C.id]}`, v[C.key] ?? "", { ignoreErrors: true });
      await kvPut(ctx, `reelacct:${v[C.id]}`, reelAcct(true), { ignoreErrors: true });
      const links: { label: string; url: string; amount: number }[] = [];
      let ok = true;
      for (const r of REELS) {
        for (const [i, p] of PERIODS.entries()) {
          if (!ok) break;
          const word = p.word[0].toUpperCase() + p.word.slice(1);
          const l = await linkOrAlert(
            ctx,
            `razorpay.reels${r.n}.${p.word}`,
            { amount: discounted(r.prices[i], f.dReels), description: `Coach Architect Reels: ${r.n} reels a month, ${p.word}`, notes: { client_id: v[C.id], plan: v[C.plan] ?? "", item: `reels_${r.n}`, package: String(r.n), months: p.months } },
            `REEL PAYMENT LINK FAILED (${r.n} reels, ${word})\nClient: ${who}\n{err}`,
          );
          if (!l) ok = false;
          else links.push({ label: `${r.label} ${p.word}`, url: l.short_url, amount: l.amount });
        }
      }
      if (ok) {
        const free = v[C.sampleUsed] !== "Yes" ? "\n\n🎁 Your first reel is FREE: set your style in the Reel Studio, then send a video here." : "";
        const special = f.dReels > 0 ? `\n\n🎁 Your special price is applied (${f.dReels}% off), shown on the buttons.` : "";
        await tg(
          ctx,
          f.group,
          `🎬 Reel plans (credits usable any time in the month)\n\n• 4 reels a month (1 a week): Rs 1,099/month\n• 8 reels a month (2 a week): Rs 1,999/month\n• 12 reels a month (3 a week): Rs 2,799/month\n\nPay quarterly to save 10%, yearly to save 20%. Need more? Ask us for a custom package (extra reels Rs 299 each).${free}${special}`,
          "telegram.reelLinks",
          { inline_keyboard: [[{ text: "🎬 Open Reel Studio", url: reelStudio() }], ...links.map((l) => [{ text: `${l.label} · Rs ${l.amount / 100}`, url: l.url }])] },
        );
        await tg(ctx, OWNER, `REEL PLAN LINKS SENT\nClient: ${who} · sample used: ${has(v[C.sampleUsed]) ? v[C.sampleUsed] : "No"} · credits left: ${has(v[C.reelCredits]) ? v[C.reelCredits] : 0}`, "telegram.ownerReelLinks");
      }
    }
    // 12. Reel item, cannot send links
    if (REEL_ITEM.test(item) && (!f.found || !keys || !has(f.group))) {
      await tg(
        ctx,
        OWNER,
        `REEL PAYMENT LINK NEEDED (manual)\nClient: ${whoReq}\nNo group, no client row or no Razorpay keys. Reel plans: 4/8/12 reels a month Rs 1,099/1,999/2,799 (notes item reels_4/8/12, months 1/3/12).`,
        "telegram.ownerReelManual",
      );
    }
    // 13. Reel item, free sample not used yet
    if (REEL_ITEM.test(item) && f.found && v[C.sampleUsed] !== "Yes" && has(f.group)) {
      await tg(ctx, f.group, EXPLAIN_REEL, "telegram.explainReelSample");
      await kvPut(ctx, `bind:${v[C.id]}`, v[C.key] ?? "");
      await kvPut(ctx, `reelacct:${v[C.id]}`, reelAcct(false));
      await tg(
        ctx,
        f.group,
        "🎁 Your first reel is FREE.\n\nOpen the Reel Studio and set your reel style (5 minutes). Then send one raw video here in this group. We send you the edited reel here. If you like it, you pick a reel plan after that.",
        "telegram.reelSample",
        { inline_keyboard: [[{ text: "🎬 Open Reel Studio", url: reelStudio() }]] },
      );
      await tg(ctx, OWNER, `🎬 REEL STUDIO LINK SENT (free sample)\nClient: ${who}`, "telegram.ownerReelSample");
    }
  },
};
