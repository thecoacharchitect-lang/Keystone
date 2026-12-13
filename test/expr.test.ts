import { describe, expect, it } from "vitest";
import { render, splitTemplate } from "../src/platform/expr";
import { parseDate } from "../src/platform/dates";

const NOW = new Date("2027-01-05T04:30:00Z"); // Tue 10:00 IST
const bundles: Record<number, unknown> = {
  1: { message: { text: "hi", chat: { id: 846617254 }, reply_to_message: { text: "✅ Meeting saved (ID #8310321386_5)\n📌 x" } }, start: "2027-01-08T09:30:00.000Z", end: "2027-01-08T09:45:00.000Z", consent: "on", email: "A@Acme.in ", name: " meera SHAH", item: "brand", payload: { payment: { entity: { notes: { "who_invited_you?_if_blank": " tca9 " } } } } },
  2: { "0": "TCA7", "2": "Growth", "22": "-100", "38": "2027-03-10", "40": "10", "42": "", __ROW_NUMBER__: 5, dow: 5, mins: 900, people: 30 },
  4: { fee: 38000, action: "save", start: "2027-01-06T16:00:00+05:30" },
};
const s = { ref: (id: number) => bundles[id], now: NOW };
const r = (t: string) => render(t, s);

describe("formulas", () => {
  it("references, text and types", () => {
    expect(r("{{1.message.text}}")).toBe("hi");
    expect(r("{{2.`22`}}")).toBe("-100");
    expect(r("{{2.`__ROW_NUMBER__`}}")).toBe(5);
    expect(r("Hi {{1.message.chat.id}}!")).toBe("Hi 846617254!");
    expect(r("{{1.payload.payment.entity.notes.`who_invited_you?_if_blank`}}")).toBe(" tca9 ");
    expect(r('{"busy":{{ifempty(3.json; "[]")}}}')).toBe('{"busy":[]}');
  });

  it("Meeting Alarm 1: id from the replied message", () => {
    expect(r('{{if(contains(ifempty(1.message.reply_to_message.text; emptystring); "ID #"); replace(1.message.reply_to_message.text; "/^[\\s\\S]*ID #([0-9_]+)[\\s\\S]*$/"; "$1"); 1.message.chat.id + "_" + 1.message.message_id)}}')).toBe("8310321386_5");
  });

  it("Web 2: window and checks", () => {
    expect(r('{{parseNumber(formatDate(1.start; "d"; "Asia/Kolkata"))}}')).toBe(5);
    expect(r('{{if(formatDate(addMinutes(1.start; 15); "X") = formatDate(1.end; "X"); "Y"; "N")}}')).toBe("Y");
    expect(r('{{if(parseNumber(formatDate(1.start; "X")) > parseNumber(formatDate(addHours(now; 12); "X")); "Y"; "N")}}')).toBe("Y");
    expect(r('{{if(contains("|on|true|yes|"; "|" + ifempty(1.consent; "none") + "|"); "Y"; "N")}}')).toBe("Y");
    expect(r("{{if(2.dow >= 1; 1; 0) * if(2.dow <= 5; 1; 0) * if(2.mins >= 900; 1; 0) * if(2.mins <= 1005; 1; 0) + if(2.dow = 2; 1; if(2.dow = 3; 1; if(2.dow = 5; 1; 0))) * if(2.mins >= 660; 1; 0) * if(2.mins <= 765; 1; 0)}}")).toBe(1);
    expect(r('{{formatDate(1.start; "ddd, DD MMM YYYY, h:mm A"; "Asia/Kolkata")}}')).toBe("Fri, 08 Jan 2027, 3:00 PM");
    expect(r('{{formatDate(1.start; "YYYY-MM-DDTHH:mm:ssZ"; "Asia/Kolkata")}}')).toBe("2027-01-08T15:00:00+05:30");
    expect(r('{{capitalize(lower(first(split(trim(1.name); " "))))}}')).toBe("Meera");
  });

  it("Web 4 and PY 1 maths", () => {
    expect(r('{{replace(toString(4.fee); "/(\\d)(?=(\\d\\d)+\\d$)/g"; "$1,")}}')).toBe("38,000");
    expect(r('{{lower(trim(last(split(ifempty(1.email; emptystring); "@"))))}}')).toBe("acme.in");
    expect(r("{{ceil(2.people / 50)}}")).toBe(1);
    expect(r('{{switch(2.`2`; "Starter"; round(14999 * (100 - min(95; ifempty(if(ifempty(2.`42`; "all") = "brand"; 0; parseNumber(2.`40`)); 0))) / 100) * 100; "Growth"; round(26999 * (100 - min(95; ifempty(if(ifempty(2.`42`; "all") = "brand"; 0; parseNumber(2.`40`)); 0))) / 100) * 100; 0)}}')).toBe(2429900);
    expect(r('{{formatNumber(2429900 / 100; 0; "."; ",")}}')).toBe("24,299");
    expect(r("{{md5(lower(trim(1.email)))}}")).toHaveLength(32);
    expect(r('{{base64("a" + ":" + "b")}}')).toBe("YTpi");
    expect(r('{{upper(trim(ifempty(1.payload.payment.entity.notes.`who_invited_you?_if_blank`; 1.payload.payment.entity.notes.who_invited_you_if_blank)))}}')).toBe("TCA9");
    expect(r('{{if(substring(1.item; 0; 5) = "brand"; "fixed"; "no")}}')).toBe("fixed");
  });

  it("PY 2: paid-until", () => {
    const f = '{{formatDate(addMonths(if(ifempty(2.`38`; "") > formatDate(now; "YYYY-MM-DD"; "Asia/Kolkata"); parseDate(2.`38`; "YYYY-MM-DD"; "Asia/Kolkata"); now); 3); "YYYY-MM-DD"; "Asia/Kolkata")}}';
    expect(r(f)).toBe("2027-06-10");
  });

  it("dates", () => {
    expect(r('{{formatDate(now; "dddd, YYYY-MM-DD HH:mm"; "Asia/Kolkata")}}')).toBe("Tuesday, 2027-01-05 10:00");
    expect(r("{{addMinutes(4.start; -60)}}")).toEqual(new Date("2027-01-06T09:30:00Z"));
    expect(parseDate("2027-03-10 14:05", "YYYY-MM-DD HH:mm")?.toISOString()).toBe("2027-03-10T08:35:00.000Z");
    expect(r('MQ-{{formatDate(now; "YYMMDD-HHmm"; "Asia/Kolkata")}}')).toBe("MQ-270105-1000");
  });

  it("splits templates with braces in text", () => {
    expect(splitTemplate('{"a":"{{1.x}}"}')).toEqual(['{"a":"', { f: "1.x" }, '"}']);
  });
});

describe("hashes", () => {
  it("sha1/sha256/sha512 in hex or base64, HMAC with a key", async () => {
    const { evalFormula } = await import("../src/platform/expr");
    const s = { ref: () => undefined, now: new Date() };
    expect(evalFormula('sha256("abc")', s)).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(evalFormula('sha1("abc"; "base64")', s)).toBe("qZk+NkcGgWq6PiVxeFDCbJzQ2J0=");
    expect(evalFormula('sha256("msg"; "hex"; "key")', s)).toBe("2d93cbc1be167bcb1637a4a23cbff01a7878f0c50ee833954ea5221bb1b8c628");
  });
});
