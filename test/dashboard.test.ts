import { describe, expect, it } from "vitest";
import { serveDashboard } from "../src/dashboard/assets";

describe("dashboard", () => {
  it("serves the page, script and styles with strict headers", async () => {
    const page = serveDashboard(["app"])!;
    expect(page.headers.get("Content-Type")).toContain("text/html");
    const csp = page.headers.get("Content-Security-Policy") ?? "";
    expect(csp).toContain("default-src 'none'");
    expect(csp).toContain("script-src 'self'");
    expect(page.headers.get("X-Content-Type-Options")).toBe("nosniff");
    const html = await page.text();
    expect(html).toContain('src="/app/app.js"');
    expect(html).not.toMatch(/<script>[^<]/);
    expect(serveDashboard(["app", "app.js"])!.headers.get("Content-Type")).toContain("javascript");
    expect(serveDashboard(["app", "app.css"])!.headers.get("Content-Type")).toContain("css");
    expect(serveDashboard(["app", "nope"])).toBeNull();
  });

  it("never puts the admin token anywhere but session storage", async () => {
    const js = await serveDashboard(["app", "app.js"])!.text();
    expect(js).toContain("sessionStorage");
    expect(js).not.toMatch(/localStorage\.setItem\("adminToken"/);
    expect(js).toContain("const esc =");
    const csp = serveDashboard(["app"])!.headers.get("Content-Security-Policy") ?? "";
    expect(csp).not.toContain("unsafe-eval");
    expect(csp.split(";").find((d) => d.trim().startsWith("script-src"))).not.toContain("unsafe-inline");
  });
});
