import { describe, expect, it } from "vitest";
import { handleAdmin } from "../src/engine/admin";
import { draftPrompt, parseDraft } from "../src/platform/draft";
import { testPlatform } from "./helpers";

/** A streamed Messages API reply carrying `text`. */
function sse(text: string, stop = "end_turn") {
  const ev = (type: string, data: object) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  const body =
    ev("message_start", { message: { id: "m1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 0 } } }) +
    ev("content_block_start", { index: 0, content_block: { type: "text", text: "" } }) +
    ev("content_block_delta", { index: 0, delta: { type: "text_delta", text } }) +
    ev("content_block_stop", { index: 0 }) +
    ev("message_delta", { delta: { stop_reason: stop }, usage: { output_tokens: 10 } }) +
    ev("message_stop", {});
  return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
}

const DRAFT = {
  name: "Contact form → sheet + alert",
  hook: "contact-form",
  schedule: { type: "immediately" },
  blueprint: { flow: [{ id: 1, module: "gateway:CustomWebHook" }, { id: 2, module: "telegram:SendReplyMessage", parameters: { __IMTCONN__: "77" }, mapper: { chatId: "846617254", text: "New: {{1.name}}" } }] },
  notes: ["Nothing else to set up."],
};

describe("draft from a description", () => {
  it("the prompt lists the modules, the connections and the house rules", () => {
    const p = draftPrompt("When the contact form is sent, alert me", [{ id: "77", app: "telegram", label: "TCA bot" }], []);
    expect(p).toContain("google-sheets:filterRows: Sheets: search rows");
    expect(p).toContain("- 77: telegram (TCA bot)");
    expect(p).toContain("quiet hours");
    expect(p).toContain("<request>\nWhen the contact form is sent, alert me\n</request>");
  });

  it("parses a reply inside a code fence and rejects one without modules", () => {
    expect(parseDraft("```json\n" + JSON.stringify(DRAFT) + "\n```").hook).toBe("contact-form");
    expect(() => parseDraft('{"name":"x","blueprint":{"flow":[]}}')).toThrow("missing");
  });

  it("saves the draft switched off and reports what it still needs", async () => {
    const t = testPlatform({ handlers: [["api.anthropic.com", (c: any) => (expect(c.body.model).toBe("claude-opus-5-5"), expect(c.body.fallbacks).toBe("default"), sse(JSON.stringify(DRAFT)))]] });
    const r = await handleAdmin(t.p, new Request("https://w.test/admin/draft", { method: "POST", headers: { Authorization: "Bearer admin-secret" }, body: JSON.stringify({ description: "When the contact form is sent, alert me on Telegram" }) }), ["draft"]);
    const body = (await r.json()) as any;
    expect(r.status).toBe(200);
    expect(body.scenario).toMatchObject({ id: "contact-form", hook: "contact-form", version: 1 });
    expect(body.setup.missingConnections).toEqual(["77"]);
    expect(await t.store.getMode("scn:contact-form")).toBe("off");
  });

  it("a refusal becomes a clear error", async () => {
    const t = testPlatform({ handlers: [["api.anthropic.com", () => sse("", "refusal")]] });
    const r = await handleAdmin(t.p, new Request("https://w.test/admin/draft", { method: "POST", headers: { Authorization: "Bearer admin-secret" }, body: JSON.stringify({ description: "Something it will not do here" }) }), ["draft"]);
    expect(r.status).toBe(422);
    expect(((await r.json()) as any).error).toContain("declined");
  });
});
