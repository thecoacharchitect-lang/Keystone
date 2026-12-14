import { describe, expect, it } from "vitest";
import { _clearPageTokens, liEscape } from "../src/platform/modules/social";
import { scenarioAutomation } from "../src/platform/scenario";
import type { Connection, FlowModule, Scenario, Services } from "../src/platform/types";
import { event, run } from "./helpers";

const CONNS: Record<string, Connection> = {
  fb: { id: "fb", app: "facebook", label: "Meta", secret: { access_token: "USERTOKEN" } },
  li: { id: "li", app: "linkedin", label: "LinkedIn", secret: { access_token: "LITOKEN" } },
  ap: { id: "ap", app: "apify", label: "Apify", secret: { token: "APIFY" } },
  tg: { id: "tg", app: "telegram", label: "bot", secret: { token: "BOT" } },
};
const svc: Services = { connection: async (id) => CONNS[id], callScenario: async () => ({}), secrets: async () => ({}) };
const NOW = "2026-12-14T04:30:00Z";
const hook: FlowModule = { id: 1, module: "gateway:CustomWebHook", parameters: { hook: 1 } };
const note = (id: number, text: string): FlowModule => ({ id, module: "telegram:SendReplyMessage", parameters: { __IMTCONN__: "tg" }, mapper: { chatId: "1", text } });

async function go(flow: FlowModule[], payload: any, handlers: any[], mode: any = "live") {
  _clearPageTokens();
  const s: Scenario = { id: "s", name: "T", blueprint: { flow: [hook, ...flow] }, hook: "t", schedule: { type: "immediately" }, tz: "Asia/Kolkata", version: 1 };
  return run(scenarioAutomation(s, svc), event("hook" as any, "t", payload), { now: NOW, handlers, mode });
}
const texts = (calls: any[]) => calls.filter((c) => c.url.endsWith("/sendMessage")).map((c) => c.body.text);

describe("Meta modules", () => {
  it("posts a photo to a Page with a page token, reads the post, then publishes it to Instagram", async () => {
    const flow: FlowModule[] = [
      { id: 4, module: "facebook-pages:CreatePostWithPhotos", parameters: { __IMTCONN__: "fb" }, mapper: { page_id: "P1", message: "{{1.msg}}", photos: [{ type: "data", data: "{{1.img}}", fileName: "a.jpg" }] } },
      { id: 5, module: "facebook-pages:GetPost", parameters: { __IMTCONN__: "fb" }, mapper: { id: "{{4.id}}", page_id: "P1" } },
      { id: 6, module: "instagram-business:CreatePostPhoto", parameters: { __IMTCONN__: "fb" }, mapper: { accountId: "IG1", image_url: "{{5.full_picture}}", caption: "hi" } },
      note(7, "{{4.id}} {{6.id}}"),
    ];
    const { res, calls } = await go(flow, { msg: "Hello", img: "bytes" }, [
      ["/P1/photos", () => ({ id: "PH9", post_id: "P1_77" })],
      ["/P1?fields=access_token", () => ({ access_token: "PAGETOKEN" })],
      ["/P1_77?", () => ({ id: "P1_77", full_picture: "https://cdn/x.jpg" })],
      ["/IG1/media_publish", () => ({ id: "IGPOST" })],
      ["/IG1/media", () => ({ id: "C1" })],
      ["/C1?fields=status_code", () => ({ status_code: "FINISHED" })],
    ]);
    expect(res.status).toBe("ok");
    expect(texts(calls)).toEqual(["P1_77 IGPOST"]);
    const photo = calls.find((c) => c.url.includes("/P1/photos"))!;
    expect(photo.headers.Authorization).toBe("Bearer PAGETOKEN");
    expect(photo.body).toBeInstanceOf(FormData);
    expect((photo.body as FormData).get("message")).toBe("Hello");
    expect(calls.find((c) => c.url.includes("/IG1/media_publish"))!.body).toEqual({ creation_id: "C1" });
    expect(calls.every((c) => c.url.startsWith("https://graph.facebook.com/v21.0/") || c.url.includes("telegram"))).toBe(true);
  });

  it("shadow mode does not post", async () => {
    const flow: FlowModule[] = [{ id: 4, module: "facebook-pages:CreatePostWithPhotos", parameters: { __IMTCONN__: "fb" }, mapper: { page_id: "P1", photos: [{ data: "x" }] } }];
    const { res, outside } = await go(flow, {}, [], "shadow");
    expect(res.status).toBe("ok");
    expect(outside.filter((c) => c.url.includes("graph.facebook"))).toEqual([]);
  });

  it("looks up a public profile and its latest post (Business Discovery)", async () => {
    const flow: FlowModule[] = [
      { id: 3, module: "instagram-business:GetUserData", parameters: { __IMTCONN__: "fb" }, mapper: { accountId: "IG1", username: "@coach" } },
      { id: 5, module: "instagram-business:GetUserDataMedia", parameters: { __IMTCONN__: "fb" }, mapper: { accountId: "IG1", username: "{{3.username}}", limit: 1 } },
      note(6, "{{3.name}} {{3.followers_count}} {{5.permalink}}"),
    ];
    const { res, calls } = await go(flow, {}, [
      ["media.limit", () => ({ business_discovery: { media: { data: [{ permalink: "https://ig/p/1" }, { permalink: "https://ig/p/2" }] } } })],
      ["business_discovery", () => ({ business_discovery: { username: "coach", name: "A Coach", followers_count: 1200 } })],
    ]);
    expect(res.status).toBe("ok");
    expect(texts(calls)).toEqual(["A Coach 1200 https://ig/p/1"]);
    expect(decodeURIComponent(calls[0].url)).toContain("business_discovery.username(coach)");
  });

  it("replies to a comment when the id is a comment, not a media item", async () => {
    const flow: FlowModule[] = [{ id: 2, module: "instagram-business:CreateComment", parameters: { __IMTCONN__: "fb" }, mapper: { id: "CM1", message: "done" } }, note(3, "{{2.id}}")];
    const { res, calls } = await go(flow, {}, [
      ["/CM1/comments", () => new Response(JSON.stringify({ error: { message: "Unsupported post request" } }), { status: 400 })],
      ["/CM1/replies", () => ({ id: "R1" })],
    ]);
    expect(res.status).toBe("ok");
    expect(texts(calls)).toEqual(["R1"]);
  });

  it("ad insights: one bundle per row, following pages", async () => {
    const flow: FlowModule[] = [
      { id: 2, module: "facebook-insights:GetAdAccountInsights", parameters: { __IMTCONN__: "fb" }, mapper: { adAccount: "act_9", level: "ad", fields: ["ad_name", "spend"], date_preset: "yesterday", time_increment: "1", limit: 200 } },
      note(3, "{{2.ad_name}}={{2.spend}}"),
    ];
    const { res, calls } = await go(flow, {}, [
      ["after=X", () => ({ data: [{ ad_name: "B", spend: "2" }] })],
      ["/act_9/insights", () => ({ data: [{ ad_name: "A", spend: "1" }], paging: { next: "https://graph.facebook.com/v21.0/act_9/insights?after=X" } })],
    ]);
    expect(res.status).toBe("ok");
    expect(texts(calls)).toEqual(["A=1", "B=2"]);
    expect(calls[0].url).toContain("fields=ad_name%2Cspend");
    expect(calls[0].url).toContain("date_preset=yesterday");
  });
});

describe("LinkedIn and Apify", () => {
  it("uploads the image, then posts it with escaped text", async () => {
    const flow: FlowModule[] = [{ id: 2, module: "linkedin:ShareImage", parameters: { __IMTCONN__: "li" }, mapper: { data: "{{1.img}}", method: "upload", content: "{{1.text}}", visibility: "PUBLIC", feedDistribution: "MAIN_FEED" } }, note(3, "{{2.id}}")];
    const { res, calls } = await go(flow, { img: "PNG", text: "Hi (you) #1" }, [
      ["/v2/userinfo", () => ({ sub: "abc" })],
      ["action=initializeUpload", () => ({ value: { uploadUrl: "https://upload.linkedin/x", image: "urn:li:image:9" } })],
      ["upload.linkedin", () => ({})],
      ["/rest/posts", () => new Response("", { status: 201, headers: { "x-restli-id": "urn:li:share:5" } })],
    ]);
    expect(res.status).toBe("ok");
    expect(texts(calls)).toEqual(["urn:li:share:5"]);
    const post = calls.find((c) => c.url.endsWith("/rest/posts"))!;
    expect(post.body.author).toBe("urn:li:person:abc");
    expect(post.body.commentary).toBe("Hi \\(you\\) \\#1");
    expect(post.body.content.media.id).toBe("urn:li:image:9");
    expect(post.headers["LinkedIn-Version"]).toMatch(/^\d{6}$/);
    expect(liEscape("a_b*c")).toBe("a\\_b\\*c");
  });

  it("Apify API call sends the token and the body", async () => {
    const flow: FlowModule[] = [{ id: 2, module: "apify:apifyApiCall", parameters: { __IMTCONN__: "ap" }, mapper: { url: "/v2/acts/x~y/runs", method: "POST", body: '{"a":1}', headers: [{ key: "Content-Type", value: "application/json" }] } }, note(3, "{{2.body.data.id}}")];
    const { res, calls } = await go(flow, {}, [["api.apify.com/v2/acts/x~y/runs", () => ({ data: { id: "RUN1" } })]]);
    expect(res.status).toBe("ok");
    expect(texts(calls)).toEqual(["RUN1"]);
    expect(calls[0].headers.Authorization).toBe("Bearer APIFY");
    expect(calls[0].body).toEqual({ a: 1 });
  });
});

import { GOOGLE } from "../src/platform/modules/google";
describe("Google Calendar API call in shadow", () => {
  it("treats the free/busy query as a read, other POSTs as changes", () => {
    const eff = GOOGLE["google-calendar:makeApiCall"].effect as (io: any) => boolean;
    expect(eff({ input: { method: "POST", url: "/v3/freeBusy" } })).toBe(false);
    expect(eff({ input: { method: "POST", url: "/v3/calendars/primary/events" } })).toBe(true);
    expect(eff({ input: { method: "GET", url: "/v3/calendars/primary/events" } })).toBe(false);
  });
});
