import { describe, expect, it } from "vitest";
import { importBlueprint, slug } from "../src/platform/importer";

// Made-up values in the shapes real credentials have.
const PUSH_TOKEN = "azGDORePK8gMaC0QOYAMyEEuzJnyUi";
const PUSH_USER = "uQiRzpo4DXghDmr9QzzfQu27cmVRsG";
const API_KEY = "sk_live_51HxYzAbCdEf0123456789";
const TG = "7012345678:AAHkq0b3d9-ExampleExampleExample12345";

describe("importer", () => {
  it("moves inline secrets to the secrets store and leaves ordinary text alone", () => {
    const r = importBlueprint({
      makeScenarioId: 1,
      blueprint: {
        name: "Alarm · Pushover (test)",
        flow: [
          {
            id: 2,
            module: "http:MakeRequest",
            mapper: {
              url: "https://api.pushover.net/1/messages.json",
              contentType: "urlEncoded",
              urlEncodedBodyContent: [
                { name: "token", value: PUSH_TOKEN },
                { name: "user", value: PUSH_USER },
                { name: "title", value: "⏰ Meeting in {{1.data.lead}}" },
                { name: "priority", value: "2" },
              ],
            },
          },
          { id: 3, module: "http:MakeRequest", mapper: { url: `https://api.telegram.org/bot${TG}/sendMessage`, headers: [{ name: "Authorization", value: `Bearer ${API_KEY}` }] } },
          { id: 4, module: "http:ActionSendData", mapper: { url: `https://api.example.com/x?api_key=${API_KEY}&page=2`, data: `{"token":"${PUSH_TOKEN}","message":"hello world from the scenario"}` } },
          { id: 5, module: "telegram:SendReplyMessage", parameters: { __IMTCONN__: 9 }, mapper: { chatId: "846617254", text: "Order 12345678901234 confirmed" } },
        ],
      },
    });
    const text = JSON.stringify(r.scenario.blueprint);
    for (const v of [PUSH_TOKEN, PUSH_USER, API_KEY, TG]) expect(text).not.toContain(v);
    expect(Object.values(r.secrets).sort()).toEqual([PUSH_TOKEN, PUSH_USER, `Bearer ${API_KEY}`, API_KEY, TG].sort());
    expect(r.report.secrets.sort()).toEqual(Object.keys(r.secrets).sort());
    expect(text).toContain('"value":"{{secret.alarm_pushover_token}}"');
    expect(text).toContain("bot{{secret.telegram_bot_7012345678}}/sendMessage");
    expect(text).toContain('"title","value":"⏰ Meeting in {{1.data.lead}}"');
    expect(text).toContain("Order 12345678901234 confirmed");
    expect(text).toContain('"chatId":"846617254"');
    expect(r.report.connections).toEqual([{ id: "9", modules: ["telegram"] }]);
  });

  it("short ids from Make names", () => {
    expect(slug("PY 1 · Payment link (Razorpay → client group)")).toBe("py-1-payment-link");
    expect(slug("Web · 2 Book a call (website → director@ calendar)")).toBe("web-2-book-a-call");
    expect(slug("Meeting Alarm 3 - Daily 10am summary")).toBe("meeting-alarm-3-daily-10am-summary");
  });
});
