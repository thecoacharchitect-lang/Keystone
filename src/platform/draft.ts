/**
 * "Describe it, Claude drafts it": turns a plain-language description into a scenario in the
 * same blueprint shape as everything else. The draft is saved switched off; it runs only after
 * someone tests it (shadow) and switches it on.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Platform } from "../engine/intake";
import { CATALOG, FILTER_OPERATORS } from "./catalog";
import { slug } from "./importer";
import type { Blueprint, Schedule } from "./types";

export interface Draft {
  name: string;
  hook: string | null;
  schedule: Schedule;
  blueprint: Blueprint;
  /** What the person still has to do (connections, sheet ids, questions). */
  notes: string[];
}

const EXAMPLE = {
  name: "Contact form → sheet + alert",
  hook: "contact-form",
  schedule: { type: "immediately" },
  blueprint: {
    flow: [
      { id: 1, module: "gateway:CustomWebHook" },
      { id: 2, module: "util:SetVariables", mapper: { variables: [{ name: "ok", value: '{{if(contains(1.email; "@"); "Y"; "N")}}' }] } },
      {
        id: 3,
        module: "builtin:BasicRouter",
        routes: [
          { flow: [{ id: 4, module: "gateway:WebhookRespond", filter: { name: "Bad email", conditions: [[{ a: "{{2.ok}}", b: "N", o: "text:equal" }]] }, mapper: { status: 400, body: '{"ok":false}' } }] },
          {
            flow: [
              { id: 5, module: "google-sheets:addRow", filter: { name: "Good email", conditions: [[{ a: "{{2.ok}}", b: "Y", o: "text:equal" }]] }, parameters: { __IMTCONN__: "<connection id>" }, mapper: { spreadsheetId: "<sheet id>", sheetId: "Leads", tableFirstRow: "A1:Z1", values: { "0": '{{formatDate(now; "YYYY-MM-DD HH:mm"; "Asia/Kolkata")}}', "1": "{{1.name}}", "2": "{{trim(1.email)}}" } } },
              { id: 6, module: "telegram:SendReplyMessage", parameters: { __IMTCONN__: "<connection id>" }, mapper: { chatId: "846617254", text: "New lead: {{1.name}} ({{1.email}})" }, onerror: [{ id: 7, module: "builtin:Ignore" }] },
              { id: 8, module: "gateway:WebhookRespond", mapper: { status: 200, body: '{"ok":true}' } },
            ],
          },
        ],
      },
    ],
  },
  notes: ["Set the Leads sheet id.", "Connect the Google account that owns the sheet."],
};

export function draftPrompt(description: string, connections: { id: string; app: string; label: string }[], dataStores: { id: string; name: string }[]): string {
  const modules = Object.entries(CATALOG)
    .map(([k, d]) => `- ${k}: ${d.title}. Input: ${d.input}.${d.params ? ` Parameters: ${d.params}.` : ""}${d.connection ? ` Needs a ${d.connection} connection.` : ""} Output: ${d.output}.`)
    .join("\n");
  return `You design automation scenarios for The Coach Architect's own automation platform. A scenario is a list of modules run in order, in the same format Make.com uses for blueprints.

Write the scenario for this request:
<request>
${description}
</request>

How scenarios work:
- flow is a list of modules {id, module, parameters?, mapper?, filter?, routes?, onerror?}. ids are unique numbers.
- The first module is the trigger (a webhook, a Telegram update, or a call from another scenario). For timed scenarios, leave out the trigger and set schedule.
- Fields use formulas inside {{ }}: {{1.email}} is field "email" of module 1's output; functions take arguments separated by semicolons, e.g. {{formatDate(now; "D MMM, h:mm A"; "Asia/Kolkata")}}, {{if(1.x = "y"; "a"; "b")}}, {{ifempty(1.a; "none")}}, {{trim(lower(1.email))}}, {{addDays(now; 3)}}, {{get(1.items; 1)}} (1-based), {{length(1.list)}}, {{replace(1.phone; "/[^0-9]/g"; emptystring)}}. Text and formulas mix freely: "Hi {{1.name}}".
- A filter on a module stops that route when it fails: {name, conditions: [[{a, b, o}]]} (outer list = OR, inner = AND). Operators: ${FILTER_OPERATORS}.
- A router runs every route whose first module's filter passes, in order.
- A module that outputs several bundles (search rows, iterator) runs the rest of its route once per bundle; an aggregator collects them back into one.
- onerror on a module is its error route, ending with builtin:Ignore, builtin:Resume or builtin:Break.
- Credentials are never written in the scenario. Use parameters.__IMTCONN__ with one of the connections listed below; if none fits, put "<connection id>" and say so in notes. Other secrets: {{secret.<name>}}, and say in notes which to add.
- Time zone Asia/Kolkata. Messages to participants must never repeat and must respect quiet hours (no messages 21:00 to 08:00 unless the request says so).
- Prefer events (webhooks) to timed runs; a timed run at most twice a day unless the request needs more.

Modules you can use (only these):
${modules}

Connections already set up:
${connections.length ? connections.map((c) => `- ${c.id}: ${c.app} (${c.label})`).join("\n") : "- none yet"}

Data stores:
${dataStores.length ? dataStores.map((d) => `- ${d.id}: ${d.name}`).join("\n") : "- none yet"}

schedule is one of: {"type":"immediately"} (event-driven), {"type":"daily","time":"HH:mm"}, {"type":"weekly","days":[0-6, 0 = Sunday],"time":"HH:mm"}, {"type":"indefinitely","interval":<seconds>}, {"type":"on-demand"}.

Example of a complete answer:
${JSON.stringify(EXAMPLE)}

Reply with one JSON object only, no other text: {"name", "hook" (lowercase-dashes path for webhook-started scenarios, else null), "schedule", "blueprint": {"flow": [...]}, "notes": [what the person must set up or decide, in plain words]}.`;
}

/** The first {...} JSON object in the reply (tolerates a code fence around it). */
export function parseDraft(text: string): Draft {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) throw new Error("The draft did not contain a scenario");
  const d = JSON.parse(text.slice(start, end + 1));
  if (!d.name || !Array.isArray(d.blueprint?.flow) || !d.blueprint.flow.length) throw new Error("The draft is missing its name or modules");
  return {
    name: String(d.name),
    hook: d.hook ? slug(String(d.hook)) : null,
    schedule: d.schedule?.type ? d.schedule : { type: "immediately" },
    blueprint: { flow: d.blueprint.flow },
    notes: Array.isArray(d.notes) ? d.notes.map(String) : [],
  };
}

export async function draftScenario(p: Platform, description: string): Promise<Draft> {
  const client = new Anthropic({ apiKey: p.env.ANTHROPIC_API_KEY, fetch: p.fetch, maxRetries: 2 });
  const prompt = draftPrompt(description, (await p.scenarios.listConnections()).filter((c) => !c.owner), await p.scenarios.listDataStores());
  const stream = (client.beta.messages as any).stream({
    model: p.env.DRAFT_MODEL || "claude-opus-5-5",
    max_tokens: 32000,
    output_config: { effort: "high" },
    // If the model declines, the API retries on a fallback model within the same call.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content: prompt }],
  });
  const msg = await stream.finalMessage();
  if (msg.stop_reason === "refusal") throw new Error("Claude declined to draft this scenario. Try describing it differently.");
  if (msg.stop_reason === "max_tokens") throw new Error("The draft was too long. Split the request into smaller scenarios.");
  const text = (msg.content as any[]).filter((b) => b.type === "text").map((b) => b.text).join("");
  return parseDraft(text);
}
