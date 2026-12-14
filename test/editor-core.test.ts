import { describe, expect, it } from "vitest";
import { EDITOR_CORE, EDITOR_CORE_NAMES } from "../src/dashboard/editor-core";

// The same text the browser runs, loaded the same way.
const ed: Record<string, (...a: any[]) => any> = new Function(EDITOR_CORE + "\nreturn {" + EDITOR_CORE_NAMES.join(",") + "};")();

const CAT: Record<string, any> = {
  "gateway:CustomWebHook": { trigger: true, available: true },
  "telegram:SendReplyMessage": { connection: "telegram", available: true },
  "builtin:BasicRouter": { available: true },
  "util:SetVariables": { available: true },
  "builtin:Ignore": { available: true },
};

function sample() {
  return [
    { id: 1, module: "gateway:CustomWebHook" },
    { id: 2, module: "util:SetVariables", mapper: { variables: [{ name: "n", value: "{{1.name}}" }] } },
    {
      id: 3,
      module: "builtin:BasicRouter",
      routes: [
        { flow: [{ id: 4, module: "telegram:SendReplyMessage", parameters: { __IMTCONN__: "7" }, mapper: { text: "{{2.n}}" }, onerror: [{ id: 6, module: "builtin:Ignore" }] }] },
        { flow: [{ id: 5, module: "telegram:SendReplyMessage", parameters: { __IMTCONN__: "7" }, mapper: { text: "{{4.message_id}}" } }] },
      ],
    },
  ];
}

describe("editor core", () => {
  it("finds steps anywhere and names the list they are in", () => {
    const f = sample();
    expect(ed.edFind(f, 5)).toMatchObject({ key: "3.r1", index: 0 });
    expect(ed.edFind(f, 6)).toMatchObject({ key: "4.e", index: 0 });
    expect(ed.edGetList(f, "3.r0")).toHaveLength(1);
    expect(ed.edGetList(f, "nope")).toBeNull();
    expect(ed.edNextId(f)).toBe(7);
  });

  it("inserts, removes, moves and duplicates", () => {
    const f = sample();
    const s = ed.edNewStep(f, "telegram:SendReplyMessage", CAT["telegram:SendReplyMessage"]);
    expect(s).toMatchObject({ id: 7, parameters: { __IMTCONN__: "" }, mapper: {} });
    expect(ed.edInsert(f, "3.r1", 5, s)).toBe(true);
    expect(ed.edGetList(f, "3.r1").map((m: any) => m.id)).toEqual([5, 7]);
    expect(ed.edMove(f, 7, -1)).toBe(true);
    expect(ed.edGetList(f, "3.r1").map((m: any) => m.id)).toEqual([7, 5]);
    expect(ed.edMove(f, 7, -1)).toBe(false);
    expect(ed.edMove(f, 2, -1, (m: string) => !!CAT[m]?.trigger)).toBe(false);
    const copy = ed.edDuplicate(f, 3);
    expect(copy.id).toBe(8);
    expect(ed.edAll([copy]).map((m: any) => m.id)).toEqual([8, 9, 10, 11, 12]);
    expect(ed.edRemove(f, 8).module).toBe("builtin:BasicRouter");
    expect(ed.edFind(f, 9)).toBeNull();
    const router = ed.edNewStep(f, "builtin:BasicRouter", {});
    expect(router.routes).toHaveLength(2);
    expect(router.mapper).toBeUndefined();
  });

  it("knows which steps run before a position", () => {
    const f = sample();
    expect(ed.edEarlierThan(f, 5).map((m: any) => m.id)).toEqual([1, 2, 3]);
    expect(ed.edEarlierThan(f, 6).map((m: any) => m.id)).toEqual([1, 2, 3, 4]);
    expect(ed.edEarlier(f, "", 3).map((m: any) => m.id)).toEqual([1, 2, 3]);
    expect(ed.edEarlier(f, "", 1).map((m: any) => m.id)).toEqual([1]);
  });

  it("reads step references from formulas, ignoring numbers and text", () => {
    expect(ed.edRefs("{{3.name}} and {{ifempty(4.`21`; 5.b)}}").sort()).toEqual([3, 4, 5]);
    expect(ed.edRefs("{{1.n * 2.5}} {{formatDate(now; \"1.x\")}} 6.a")).toEqual([1]);
    expect(ed.edRefs({ conditions: [[{ a: "{{102.`__ROW_NUMBER__`}}" }]] })).toEqual([102]);
  });

  it("reports problems: later steps used, missing connections, misplaced triggers", () => {
    const f = sample();
    const p = ed.edProblems(f, CAT, [{ id: "7" }]);
    expect(p).toEqual([{ id: 5, level: "error", text: "Uses step 4, which does not run before it." }]);
    const g: any[] = sample();
    ed.edInsert(g, "3.r0", 0, { id: 9, module: "gateway:CustomWebHook" });
    ed.edInsert(g, "", 1, { id: 10, module: "telegram:SendReplyMessage", parameters: { __IMTCONN__: "" } });
    ed.edInsert(g, "", 1, { id: 11, module: "nope:Missing" });
    const texts = ed.edProblems(g, CAT, []).map((x: any) => x.id + ": " + x.text);
    expect(texts).toContain("9: A trigger can only be the first step.");
    expect(texts).toContain("10: Choose a connection.");
    expect(texts).toContain("11: nope:Missing is not available here yet.");
    expect(texts).toContain("4: Connection 7 is not set up yet.");
    expect(ed.edProblems([], CAT, [])[0].level).toBe("error");
  });

  it("lists the paths in a sample output, Make style", () => {
    const paths = ed.edPaths({ message: { chat: { id: 5 }, photo: [{ file_id: "a" }] }, "0": "Asha", f: { $binary: "x" } }).map((p: any) => p.path);
    expect(paths).toEqual(["`0`", "message.chat.id", "message.photo", "message.photo[1].file_id", "f"]);
  });

  it("makes unique ids from names", () => {
    expect(ed.edSlug("Daily sales report!", [])).toBe("daily-sales-report");
    expect(ed.edSlug("Daily sales report", ["daily-sales-report"])).toBe("daily-sales-report-2");
    expect(ed.edSlug("₹99", [])).toBe("99");
    expect(ed.edSlug("!!!", [])).toBe("scenario");
  });
});

describe("editor core: references inside quoted text", () => {
  it("ignores step-like numbers inside quoted strings in a formula", () => {
    const mapper = { variables: [{ name: "x", value: '{{replace(1.text; "/[^0-9.]a/g"; "")}} {{if(2.kind = "9.b"; 1; 0)}}' }] };
    expect(ed.edRefs({ mapper }).sort()).toEqual([1, 2]);
  });
});
