import { describe, expect, it } from "vitest";
import { nextRun } from "../src/platform/schedule";

const TZ = "Asia/Kolkata";
const n = (s: any, after: string) => nextRun(s, new Date(after), TZ)?.toISOString() ?? null;

describe("nextRun", () => {
  it("daily at a local time", () => {
    expect(n({ type: "daily", time: "10:00" }, "2026-12-14T03:00:00Z")).toBe("2026-12-14T04:30:00.000Z");
    expect(n({ type: "daily", time: "10:00" }, "2026-12-14T04:30:00Z")).toBe("2026-12-15T04:30:00.000Z");
  });
  it("weekly on given days (0 = Sunday)", () => {
    // 2026-12-14 is a Monday
    expect(n({ type: "weekly", days: [0], time: "18:00" }, "2026-12-14T00:00:00Z")).toBe("2026-12-20T12:30:00.000Z");
    expect(n({ type: "weekly", days: [1, 3, 5], time: "10:00" }, "2026-12-14T05:00:00Z")).toBe("2026-12-16T04:30:00.000Z");
  });
  it("indefinitely, with a restrict window", () => {
    expect(n({ type: "indefinitely", interval: 900 }, "2026-12-14T00:00:00Z")).toBe("2026-12-14T00:15:00.000Z");
    const r = { type: "indefinitely", interval: 900, restrict: [{ days: [1, 2, 3, 4, 5], time: ["15:00", "15:01"] }] };
    expect(n(r, "2026-12-14T00:00:00Z")).toBe("2026-12-14T09:30:00.000Z");
    expect(n(r, "2026-12-14T09:30:00Z")).toBe("2026-12-15T09:30:00.000Z");
    expect(n(r, "2026-12-18T09:30:00Z")).toBe("2026-12-21T09:30:00.000Z"); // Friday → Monday
  });
  it("once, between, and event-driven schedules", () => {
    expect(n({ type: "once", date: "2026-12-20T12:30:00.000Z" }, "2026-12-14T00:00:00Z")).toBe("2026-12-20T12:30:00.000Z");
    expect(n({ type: "once", date: "2026-11-01T12:30:00.000Z" }, "2026-12-14T00:00:00Z")).toBeNull();
    expect(n({ type: "daily", time: "09:15", between: ["2027-01-01T00:00:00+05:30", null] }, "2026-12-14T00:00:00Z")).toBe("2027-01-01T03:45:00.000Z");
    expect(n({ type: "daily", time: "09:15", between: [null, "2026-12-14T09:00:00+05:30"] }, "2026-12-14T00:00:00Z")).toBeNull();
    expect(n({ type: "immediately" }, "2026-12-14T00:00:00Z")).toBeNull();
  });
});
