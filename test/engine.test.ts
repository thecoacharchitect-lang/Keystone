import { describe, expect, it } from "vitest";
import { sendMessage } from "../src/connectors/telegram";
import { verifyWebhookSignature } from "../src/connectors/razorpay";
import { md5 } from "../src/engine/md5";
import { MemoryStore } from "../src/engine/store";
import { extendPaidUntil, fmtINR, fmtIST, isoIST } from "../src/engine/time";
import type { Automation } from "../src/engine/types";
import { event, run } from "./helpers";

const NOW = "2027-01-05T06:30:00Z"; // Tue 5 Jan 2027, 12:00 IST

/** Two messages, then a failure the first time only. */
function flaky(): Automation & { failNext: boolean } {
  const a = {
    id: "flaky",
    title: "Flaky",
    trigger: { source: "web" as const, name: "flaky" },
    failNext: true,
    async run(ctx: any) {
      await sendMessage(ctx, "tca", "1", "first");
      await ctx.records.put("things", "k1", { a: 1 });
      if (a.failNext) {
        a.failNext = false;
        throw new Error("boom");
      }
      await sendMessage(ctx, "tca", "1", "second");
    },
  };
  return a;
}

describe("runner", () => {
  it("shadow mode plans outside effects without sending them, and keeps records apart", async () => {
    const a = flaky();
    a.failNext = false;
    const { res, outside, store } = await run(a, event("web", "flaky", {}), { now: NOW, mode: "shadow" });
    expect(res.status).toBe("ok");
    expect(outside).toHaveLength(0);
    expect(res.steps.filter((s) => s.status === "planned").map((s) => s.name)).toEqual(["telegram.send", "telegram.send#2"]);
    expect(await store.records.get("shadow:things", "k1")).toEqual({ a: 1 });
    expect(await store.records.get("things", "k1")).toBeNull();
  });

  it("a retry never repeats a message that already went out", async () => {
    const a = flaky();
    const store = new MemoryStore();
    const ev = event("web", "flaky", {});
    const first = await run(a, ev, { now: NOW, store });
    expect(first.res.status).toBe("error");
    expect(first.outside.map((c) => c.body.text)).toEqual(["first"]);
    const second = await run(a, ev, { now: "2027-01-05T07:00:00Z", store });
    expect(second.res.status).toBe("ok");
    expect(second.outside.map((c) => c.body.text)).toEqual(["second"]);
    // "now" stays the first attempt's time
    expect(second.res.steps.find((s) => s.name === "_start")?.output).toBe(new Date(NOW).toISOString());
  });

  it("off mode does not run", async () => {
    const { res, outside } = await run(flaky(), event("web", "flaky", {}), { now: NOW, mode: "off" });
    expect(res.status).toBe("off");
    expect(outside).toHaveLength(0);
  });
});

describe("store", () => {
  it("stores an event once per idempotency key", async () => {
    const s = new MemoryStore();
    const a = await s.insertEvent({ source: "razorpay", name: "webhook", payload: {}, receivedAt: "" }, "rzp:evt_1");
    const b = await s.insertEvent({ source: "razorpay", name: "webhook", payload: {}, receivedAt: "" }, "rzp:evt_1");
    expect(b).toEqual({ id: a.id, duplicate: true });
  });
});

describe("helpers", () => {
  it("formats IST dates like Make", () => {
    expect(fmtIST(NOW, "ddd, DD MMM YYYY, h:mm A")).toBe("Tue, 05 Jan 2027, 12:00 PM");
    expect(fmtIST(NOW, "dddd, D MMMM YYYY")).toBe("Tuesday, 5 January 2027");
    expect(fmtIST(NOW, "d")).toBe("2");
    expect(isoIST(NOW)).toBe("2027-01-05T12:00:00+05:30");
  });
  it("extends paid-until from the later of today and the current date", () => {
    expect(extendPaidUntil("2027-03-10", 3, new Date(NOW))).toBe("2027-06-10");
    expect(extendPaidUntil("2026-12-01", 3, new Date(NOW))).toBe("2027-04-05");
    expect(extendPaidUntil("", 12, new Date(NOW))).toBe("2028-01-05");
    expect(extendPaidUntil(undefined, 1, new Date("2027-01-31T06:00:00Z"))).toBe("2027-02-28");
  });
  it("groups rupees the Indian way", () => {
    expect(fmtINR(150000)).toBe("1,50,000");
    expect(fmtINR(38000)).toBe("38,000");
    expect(fmtINR(1270)).toBe("1,270");
  });
  it("md5 matches the reference", () => {
    expect(md5("")).toBe("d41d8cd98f00b204e9800998ecf8427e");
    expect(md5("abc")).toBe("900150983cd24fb0d6963f7d28e17f72");
    expect(md5("The quick brown fox jumps over the lazy dog")).toBe("9e107d9d372bb6826bd81d3542a419d6");
  });
  it("checks Razorpay signatures", async () => {
    const body = '{"event":"payment_link.paid"}';
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode("whsecret"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(await verifyWebhookSignature(body, sig, "whsecret")).toBe(true);
    expect(await verifyWebhookSignature(body + " ", sig, "whsecret")).toBe(false);
    expect(await verifyWebhookSignature(body, null, "whsecret")).toBe(false);
  });
});
