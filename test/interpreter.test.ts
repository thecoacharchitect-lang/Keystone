import { describe, expect, it } from "vitest";
import { MemoryStore } from "../src/engine/store";
import { _clearTokens } from "../src/platform/modules/google";
import { scenarioAutomation } from "../src/platform/scenario";
import type { Connection, FlowModule, Scenario, Services } from "../src/platform/types";
import { event, run, tgTexts } from "./helpers";

const CONNS: Record<string, Connection> = {
  "1": { id: "1", app: "telegram", label: "TCA bot", secret: { token: "BOT1" } },
  "2": { id: "2", app: "google", label: "sheets", secret: { refresh_token: "rt" } },
};

function scenario(flow: FlowModule[], extra: Partial<Scenario> = {}): Scenario {
  return { id: "s1", name: "Test", blueprint: { flow }, hook: "test", schedule: { type: "immediately" }, tz: "Asia/Kolkata", version: 1, ...extra };
}

function services(over: Partial<Services> = {}): Services {
  return {
    connection: async (id) => {
      const c = CONNS[id];
      if (!c) throw new Error(`no connection ${id}`);
      return c;
    },
    callScenario: async () => ({}),
    secrets: async () => ({ bot_token: "123456789:AAsecretsecretsecretsecretsecretsecret" }),
    ...over,
  };
}

const hook = (id = 1): FlowModule => ({ id, module: "gateway:CustomWebHook", parameters: { hook: 1 } });
const tg = (id: number, text: string, filter?: FlowModule["filter"]): FlowModule => ({ id, module: "telegram:SendReplyMessage", parameters: { __IMTCONN__: 1 }, mapper: { chatId: "42", text }, filter });
const NOW = "2026-12-14T04:30:00Z";

async function go(flow: FlowModule[], payload: any, opts: Parameters<typeof run>[2] extends infer O ? Partial<O> : never = {}, svc = services()) {
  _clearTokens();
  return run(scenarioAutomation(scenario(flow), svc), event("hook" as any, "test", payload), { now: NOW, ...opts });
}

describe("scenario runner", () => {
  it("runs every router route whose filter passes, in order", async () => {
    const flow: FlowModule[] = [
      hook(),
      {
        id: 2,
        module: "builtin:BasicRouter",
        routes: [
          { flow: [tg(3, "A {{1.n}}", { conditions: [[{ a: "{{1.n}}", b: "5", o: "number:greater" }]] })] },
          { flow: [tg(4, "B", { conditions: [[{ a: "{{1.kind}}", b: "x", o: "text:equal" }]] })] },
          { flow: [tg(5, "C")] },
        ],
      },
    ];
    const { res, calls } = await go(flow, { n: 9, kind: "y" });
    expect(res.status).toBe("ok");
    expect(tgTexts(calls).map((t) => t.text)).toEqual(["A 9", "C"]);
    expect(calls[0].url).toContain("/botBOT1/sendMessage");
  });

  it("OR groups of AND conditions, exist/notexist", async () => {
    const f = { conditions: [[{ a: "{{1.a}}", o: "exist" }, { a: "{{1.b}}", o: "notexist" }], [{ a: "{{1.c}}", b: "ok", o: "text:equal:ci" }]] };
    expect(tgTexts((await go([hook(), tg(2, "x", f)], { a: "1" })).calls)).toHaveLength(1);
    expect(tgTexts((await go([hook(), tg(2, "x", f)], { a: "1", b: "2" })).calls)).toHaveLength(0);
    expect(tgTexts((await go([hook(), tg(2, "x", f)], { c: "OK" })).calls)).toHaveLength(1);
  });

  it("a search with no rows ends the route; several rows run the rest once per row", async () => {
    const search: FlowModule = {
      id: 2,
      module: "google-sheets:filterRows",
      parameters: { __IMTCONN__: 2 },
      mapper: { spreadsheetId: "SHEET", sheetId: "Clients", tableFirstRow: "A1:C1", includesHeaders: true, filter: [[{ a: "B", b: "{{1.who}}", o: "text:equal" }]] },
    };
    const rows = { values: [["r1", "ann", "x"], ["r2", "bob", "y"], ["r3", "ann", "z"]] };
    const flow = [hook(), search, tg(3, "{{2.`0`}} row {{2.__ROW_NUMBER__}} of {{2.__IMTLENGTH__}}")];
    const a = await go(flow, { who: "ann" }, { handlers: [["sheets.googleapis.com", () => rows]] });
    expect(tgTexts(a.calls).map((t) => t.text)).toEqual(["r1 row 2 of 2", "r3 row 4 of 2"]);
    expect(decodeURIComponent(a.calls.find((c) => c.url.includes("sheets"))!.url)).toContain("'Clients'!A2:C");
    const b = await go(flow, { who: "zed" }, { handlers: [["sheets.googleapis.com", () => rows]] });
    expect(b.res.status).toBe("ok");
    expect(tgTexts(b.calls)).toHaveLength(0);
  });

  it("updateRow leaves cells with empty values untouched", async () => {
    const flow: FlowModule[] = [
      hook(),
      { id: 2, module: "google-sheets:updateRow", parameters: { __IMTCONN__: 2 }, mapper: { spreadsheetId: "S", sheetId: "Clients", rowNumber: "{{1.row}}", tableFirstRow: "A1:AZ1", valueInputOption: "RAW", values: { "0": "a", "3": "", "27": "{{1.v}}" } } },
    ];
    const { calls } = await go(flow, { row: 7, v: "z" });
    const upd = calls.find((c) => c.url.includes("batchUpdate"))!;
    expect(upd.body).toEqual({ valueInputOption: "RAW", data: [{ range: "'Clients'!A7", values: [["a"]] }, { range: "'Clients'!AB7", values: [["z"]] }] });
  });

  it("addRow fills gaps and returns the new row number", async () => {
    const flow: FlowModule[] = [
      hook(),
      { id: 2, module: "google-sheets:addRow", parameters: { __IMTCONN__: 2 }, mapper: { spreadsheetId: "S", sheetId: "Payments", tableFirstRow: "A1:Z1", values: { "0": "x", "2": 5 } } },
      tg(3, "row {{2.__ROW_NUMBER__}}"),
    ];
    const { calls } = await go(flow, {}, { handlers: [[":append", () => ({ updates: { updatedRange: "Payments!A57:C57" } })]] });
    expect(calls.find((c) => c.url.includes(":append"))!.body).toEqual({ values: [["x", "", 5]] });
    expect(tgTexts(calls)[0].text).toBe("row 57");
  });

  it("aggregates bundles from the feeder, then carries on once", async () => {
    const flow: FlowModule[] = [
      hook(),
      { id: 2, module: "builtin:BasicFeeder", mapper: { array: "{{1.items}}" } },
      { id: 3, module: "util:TextAggregator", parameters: { feeder: 2, rowSeparator: "\n" }, mapper: { value: "- {{2.name}}" } },
      { id: 4, module: "builtin:BasicAggregator", parameters: { feeder: 2 }, mapper: { n: "{{2.name}}" } },
      tg(5, "{{3.text}}|{{length(4.array)}}"),
    ];
    const { calls } = await go(flow, { items: [{ name: "a" }, { name: "b" }, { name: "c" }] });
    // TextAggregator feeds off 2; 4 is a second aggregator off the same feeder, reached once with the last bundle.
    expect(tgTexts(calls).map((t) => t.text)).toEqual(["- a\n- b\n- c|1"]);
  });

  it("error handlers: Ignore stops the branch, Resume carries on with its output, the failed output is visible", async () => {
    const failing = (onerror: FlowModule[]): FlowModule => ({
      id: 2,
      module: "http:MakeRequest",
      mapper: { url: "https://api.example.com/x", method: "get", stopOnHttpError: true },
      onerror,
    });
    const handlers: [string, any][] = [["api.example.com", () => new Response('{"error":"nope"}', { status: 404, headers: { "Content-Type": "application/json" } })]];
    const ignore = await go([hook(), failing([tg(10, "failed: {{2.data.error}}"), { id: 11, module: "builtin:Ignore" }]), tg(3, "after")], {}, { handlers });
    expect(ignore.res.status).toBe("ok");
    expect(tgTexts(ignore.calls).map((t) => t.text)).toEqual(["failed: nope"]);

    const resume = await go([hook(), failing([{ id: 11, module: "builtin:Resume", mapper: { data: "fallback" } }]), tg(3, "after {{2.data}}")], {}, { handlers });
    expect(tgTexts(resume.calls).map((t) => t.text)).toEqual(["after fallback"]);

    const none = await go([hook(), failing([]), tg(3, "after")], {}, { handlers });
    expect(none.res.status).toBe("error");
  });

  it("webhook response replies to the caller; a scenario without one answers Accepted", async () => {
    const flow: FlowModule[] = [
      hook(),
      { id: 2, module: "util:SetVariables", mapper: { scope: "roundtrip", variables: [{ name: "ok", value: "{{if(1.email; \"yes\"; \"no\")}}" }] } },
      { id: 3, module: "gateway:WebhookRespond", mapper: { status: "201", body: '{"ok":"{{2.ok}}"}', headers: [{ key: "Content-Type", value: "application/json" }] } },
      tg(4, "later"),
    ];
    const { res, calls } = await go(flow, { email: "a@b" });
    expect(res.response).toEqual({ status: 201, body: '{"ok":"yes"}', headers: { "Content-Type": "application/json" } });
    expect(tgTexts(calls)).toHaveLength(1);
  });

  it("data stores: add, exist, search, update, get, delete", async () => {
    const store = new MemoryStore();
    const flow: FlowModule[] = [
      hook(),
      { id: 2, module: "datastore:AddRecord", parameters: { datastore: 9 }, mapper: { key: "k1", data: { title: "{{1.t}}", at: "2026-12-14T05:00:00Z" }, overwrite: true } },
      { id: 3, module: "datastore:ExistRecord", parameters: { datastore: 9 }, mapper: { key: "k1" } },
      { id: 4, module: "datastore:SearchRecord", parameters: { datastore: 9 }, mapper: { filter: [[{ a: "at", b: "{{addMinutes(now; 60)}}", o: "date:lessorequal" }]] } },
      { id: 5, module: "datastore:UpdateRecord", parameters: { datastore: 9 }, mapper: { key: "{{4.key}}", data: { status: "done" } } },
      { id: 6, module: "datastore:GetRecord", parameters: { datastore: 9 }, mapper: { key: "k1" } },
      tg(7, "{{3.exist}} {{4.data.title}} {{6.status}} {{6.title}}"),
      { id: 8, module: "datastore:DeleteRecord", parameters: { datastore: 9 }, mapper: { key: "k1" } },
    ];
    const { calls } = await go(flow, { t: "Call" }, { store });
    expect(tgTexts(calls)[0].text).toBe("true Call done Call");
    expect(await store.records.exists("ds:9", "k1")).toBe(false);
  });

  it("shadow mode plans effects, sends nothing and keeps data stores apart", async () => {
    const store = new MemoryStore();
    const flow: FlowModule[] = [
      hook(),
      { id: 2, module: "datastore:AddRecord", parameters: { datastore: 9 }, mapper: { key: "k", data: { a: 1 }, overwrite: true } },
      tg(3, "hello"),
      { id: 4, module: "http:ActionSendData", parameters: { handleErrors: false }, mapper: { url: "https://hook.example/x", method: "post", data: "{}", bodyType: "raw", contentType: "application/json" } },
    ];
    const { res, outside } = await go(flow, {}, { mode: "shadow", store });
    expect(res.status).toBe("ok");
    expect(outside).toHaveLength(0);
    expect(res.steps.filter((s) => s.status === "planned").map((s) => s.name)).toEqual(["#3 telegram:SendReplyMessage", "#4 http:ActionSendData"]);
    expect(await store.records.exists("shadow:ds:9", "k")).toBe(true);
    expect(await store.records.exists("ds:9", "k")).toBe(false);
  });

  it("a retry does not repeat messages that already went out", async () => {
    const store = new MemoryStore();
    const flow = [hook(), tg(2, "once"), { id: 3, module: "http:MakeRequest", mapper: { url: "https://api.example.com/y", method: "get" } } as FlowModule];
    let fail = true;
    const handlers: [string, any][] = [["api.example.com", () => (fail ? new Response("down", { status: 503 }) : { ok: 1 })]];
    const ev = event("hook" as any, "test", {});
    const a = scenarioAutomation(scenario(flow), services());
    const first = await run(a, ev, { now: NOW, store, handlers });
    expect(first.res.status).toBe("error");
    fail = false;
    const second = await run(a, ev, { now: NOW, store, handlers });
    expect(second.res.status).toBe("ok");
    expect(tgTexts(first.calls)).toHaveLength(1);
    expect(tgTexts(second.calls)).toHaveLength(0);
  });

  it("parses JSON, calls subscenarios and returns their output", async () => {
    const seen: unknown[] = [];
    const svc = services({ callScenario: async (id, input, wait, mode) => (seen.push({ id, input, wait, mode }), { answer: 42 }) });
    const flow: FlowModule[] = [
      hook(),
      { id: 2, module: "json:ParseJSON", mapper: { json: "{{1.value}}" } },
      { id: 3, module: "scenario-service:CallSubscenario", parameters: { scenario: "SCN_7742430" }, mapper: { data: { name: "{{2.name}}" } } },
      tg(4, "{{2.name}} {{3.answer}}"),
    ];
    const { calls } = await go(flow, { value: '{"name":"Asha"}' }, {}, svc);
    expect(seen).toEqual([{ id: "7742430", input: { name: "Asha" }, wait: true, mode: "live" }]);
    expect(tgTexts(calls)[0].text).toBe("Asha 42");
  });

  it("fails clearly on a module that is not available yet", async () => {
    const { res } = await go([hook(), { id: 2, module: "example-app:NotBuiltYet" }], {});
    expect(res.status).toBe("error");
    expect(res.error?.message).toContain("example-app:NotBuiltYet is not available yet");
  });
});

describe("secrets", () => {
  it("are available as {{secret.name}} and kept out of the run log", async () => {
    const flow: FlowModule[] = [
      hook(),
      { id: 2, module: "http:ActionSendData", parameters: {}, mapper: { url: "https://api.telegram.org/bot{{secret.bot_token}}/sendMessage", method: "post", bodyType: "raw", contentType: "application/json", data: '{"chat_id":1,"text":"hi"}' } },
    ];
    const { res, calls } = await go(flow, {});
    expect(calls[0].url).toBe("https://api.telegram.org/bot123456789:AAsecretsecretsecretsecretsecretsecret/sendMessage");
    expect(JSON.stringify(res.steps)).not.toContain("AAsecret");
    expect(JSON.stringify(res.steps)).toContain("bot‹secret›/sendMessage");
  });
});
