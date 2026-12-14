/**
 * The step editor screen (#/s/<id>?edit=1): settings, an editable pipeline, a module picker,
 * a step panel (connection, fields, conditions, failure handling), a data picker for earlier
 * steps' outputs, a shadow test of the unsaved draft, undo/redo, and save as a new version.
 * Plain browser JavaScript; it uses the helpers in app.js ($, api, esc, badge, catalog, ...)
 * and the functions in EDITOR_CORE.
 */
export const EDITOR_DIALOGS = `
<dialog id="mpick" class="plist-d"><div class="pal-in"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg><input id="mpQ" placeholder="Find a module: app or action" autocomplete="off" aria-label="Find a module"><kbd>Esc</kbd></div><ul id="mpL" class="plist"></ul></dialog>
<dialog id="refs" class="plist-d"><div class="pal-in"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4H6v16h2M16 4h2v16h-2"/></svg><input id="rfQ" placeholder="Insert data from an earlier step" autocomplete="off" aria-label="Find data"><kbd>Esc</kbd></div><ul id="rfL" class="plist"></ul></dialog>
<dialog id="dlgIn"><p class="kicker" id="dlgInK">New scenario</p><h3 id="dlgInT">Name it</h3><input id="dlgInV" autocomplete="off" aria-label="Name"><p class="muted small" id="dlgInH" style="margin:8px 0 18px"></p><div class="row end"><button type="button" class="ghost" id="dlgInN">Cancel</button><button type="button" class="primary go" id="dlgInY">Create</button></div></dialog>`;

export const EDITOR_JS = String.raw`
// ---------- Step editor ----------
let ED = null;
const isTrig = (m) => !!(catalog[m] && catalog[m].trigger);
const OPS = [
  ["exist", "exists"], ["notexist", "does not exist"],
  ["text:equal", "equals"], ["text:equal:ci", "equals (any case)"], ["text:notequal", "is not"], ["text:notequal:ci", "is not (any case)"],
  ["text:contain", "contains"], ["text:contain:ci", "contains (any case)"], ["text:notcontain", "does not contain"], ["text:notcontain:ci", "does not contain (any case)"],
  ["text:startwith", "starts with"], ["text:startwith:ci", "starts with (any case)"], ["text:endwith", "ends with"],
  ["text:pattern", "matches pattern"], ["text:pattern:ci", "matches pattern (any case)"], ["text:notpattern", "does not match pattern"], ["text:notpattern:ci", "does not match (any case)"],
  ["number:equal", "= (number)"], ["number:notequal", "≠ (number)"], ["number:greater", "> (number)"], ["number:less", "< (number)"], ["number:greaterorequal", "≥ (number)"], ["number:lessorequal", "≤ (number)"],
  ["date:greater", "is after (date)"], ["date:less", "is before (date)"], ["date:equal", "is (date)"],
  ["boolean:equal", "is (yes/no)"], ["boolean:notequal", "is not (yes/no)"],
  ["array:contain", "list contains"], ["array:notcontain", "list does not contain"],
];
const NOB = new Set(["exist", "notexist"]);
const ERRH = [["", "Stop the run, retry it and alert"], ["builtin:Ignore", "Skip it and end this route"], ["builtin:Resume", "Carry on with a fallback output"], ["builtin:Break", "Retry this step later"], ["builtin:Rollback", "Stop and roll the run back"]];
const FUNCS = [
  ["now", "the time now"], ['formatDate(now; "YYYY-MM-DD HH:mm"; "Asia/Kolkata")', "date as text, IST"], ["addDays(now; 1)", "a day later"],
  ["ifempty(a; b)", "a, or b when a is empty"], ["if(a = b; yes; no)", "choose by a condition"], ["lower(text)", "lower case"], ["upper(text)", "UPPER CASE"],
  ["trim(text)", "without outer spaces"], ['replace(text; "find"; "with")', "replace text"], ["substring(text; 0; 100)", "the first 100 characters"],
  ["length(text)", "length of text or list"], ['split(text; ",")', "text to list"], ['join(list; ", ")', "list to text"], ["parseNumber(text)", "text to number"],
];
/** Search words: every one must match, so "telegram send" finds "Telegram: send message". */
const words = (q) => q.split(/\s+/).filter(Boolean);
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const edFlowOf = () => ED.s.blueprint.flow;
function edSnap() { const s = ED.s; return JSON.stringify({ n: s.name, d: s.description || "", f: s.blueprint.flow, h: s.hook || null, sc: s.schedule }); }
function edRestore(snap) { const o = JSON.parse(snap); ED.s.name = o.n; ED.s.description = o.d; ED.s.blueprint.flow = o.f; ED.s.hook = o.h; ED.s.schedule = o.sc; }
const edDirty = () => !!ED && ED.ready && edSnap() !== ED.base;
function edCheckpoint() { const now = edSnap(); if (ED.undo[ED.undo.length - 1] !== now) { ED.undo.push(now); if (ED.undo.length > 80) ED.undo.shift(); ED.redo = []; } }
function edUndo() { if (!ED.undo.length) return; const cur = edSnap(); let prev = ED.undo.pop(); if (prev === cur && ED.undo.length) prev = ED.undo.pop(); else if (prev === cur) return; ED.redo.push(cur); edRestore(prev); edAll2(); toast("Undone", "info"); }
function edRedo() { if (!ED.redo.length) return; ED.undo.push(edSnap()); edRestore(ED.redo.pop()); edAll2(); toast("Redone", "info"); }
function edAll2() { if (ED.sel && !edFind(edFlowOf(), ED.sel)) ED.sel = null; edRenderSettings(); edRenderPipe(); edRenderInsp(); }

function edTakeSamples(steps, payload) {
  for (const s of steps || []) {
    const m = /^#(\d+)/.exec(s.name || "");
    if (m && s.output !== undefined && s.output !== null) ED.samples[m[1]] = Array.isArray(s.output) ? s.output[0] : s.output;
  }
  const first = edFlowOf()[0];
  if (payload && first && isTrig(first.module)) ED.samples[first.id] = payload;
}

function connMatches(c, app) { return !!app && (c.app === app || c.app.startsWith(app) || app.startsWith(c.app)); }

async function openEditor(d, runList) {
  const [conns, secretNames] = await Promise.all([api("connections").catch(() => []), api("secrets").catch(() => [])]);
  ED = { id: d.scenario.id, s: JSON.parse(JSON.stringify(d.scenario)), version: d.scenario.version, mode: d.mode, conns: conns, secretNames: secretNames, undo: [], redo: [], sel: null, samples: {}, probs: [], ready: false };
  ED.s.blueprint = ED.s.blueprint || { flow: [] }; ED.s.blueprint.flow = ED.s.blueprint.flow || [];
  ED.base = edSnap();
  const last = (runList || []).find((r) => r.status === "ok") || (runList || [])[0];
  if (last) { try { const rd = await api("runs/" + encodeURIComponent(last.id)); edTakeSamples(rd.steps, null); } catch (e) { /* no samples */ } }
  const s = ED.s;
  await paint(
    '<a class="back" href="#/s/' + esc(s.id) + '">' + ICON.back + "Back to the scenario</a>" +
    '<div class="edbar" id="edBar"></div>' +
    pageHead("Sheet 02 · Editing · v" + s.version + " · " + ED.mode, s.name, "Changes stay a draft until you save. Saving makes a new version; the mode does not change.", "", "", true) +
    '<section class="panel edset reveal" id="edSet"></section>' +
    '<div class="split ed-split"><section><h2>Steps</h2><div class="panel" id="edPipe"></div>' +
    '<h2>Test this draft</h2><div class="panel"><p class="muted small" style="margin-top:0">Runs the unsaved draft in shadow: it reads for real, but messages and changes are only planned. Afterwards the data picker shows what each step gave. The trigger data as JSON:</p>' +
    '<textarea id="edPayload" spellcheck="false" aria-label="Trigger data"></textarea><div class="row" style="margin-top:10px"><button class="primary" id="edRun">Test draft <span class="arrow">→</span></button></div><div id="edRunOut"></div></div></section>' +
    '<aside><div class="ed-side" id="edInsp"></div></aside></div>');
  const first = s.blueprint.flow[0];
  $("#edPayload").value = JSON.stringify(first && ED.samples[first.id] ? ED.samples[first.id] : {}, null, 2);
  edRenderSettings(); edRenderPipe(); edRenderInsp();
  edWire();
  ED.ready = true;
  edSync();
}

// ----- the bar: status, problems, undo/redo, save -----
function edRenderBar() {
  const n = ED.probs.filter((p) => p.level === "error").length, w = ED.probs.length - n;
  const dirty = edDirty();
  $("#edBar").innerHTML =
    '<span class="ed-dot' + (dirty ? " on" : "") + '"></span><span class="ed-st">' + (dirty ? "Unsaved changes" : "No changes") + "</span>" +
    (ED.probs.length ? '<button type="button" class="ed-pr' + (n ? " bad" : "") + '" id="edProbs">' + ICON.alert + (n ? n + " to fix" : "") + (n && w ? " · " : "") + (w ? w + " to check" : "") + "</button>" : '<span class="ed-ok">' + ICON.check + "Ready to run</span>") +
    '<input id="edNote" placeholder="What changed? (optional)" aria-label="Version note" value="' + esc(ED.note || "") + '">' +
    '<button type="button" class="ghost" id="edUndo" title="Undo (Ctrl Z)"' + (ED.undo.length ? "" : " disabled") + ">Undo</button>" +
    '<button type="button" class="ghost" id="edRedo" title="Redo (Ctrl Shift Z)"' + (ED.redo.length ? "" : " disabled") + ">Redo</button>" +
    '<button type="button" class="ghost" id="edDiscard">Discard</button>' +
    '<button type="button" class="primary" id="edSave"' + (dirty ? "" : " disabled") + ">Save v" + (ED.version + 1) + "</button>";
}

// Cheap refresh after an edit: problems, the bar, and the selected step's card.
let edSyncT = null;
function edSync(soon) {
  if (soon) { clearTimeout(edSyncT); edSyncT = setTimeout(() => edSync(), 180); return; }
  ED.probs = edProblems(edFlowOf(), catalog, ED.conns);
  edRenderBar();
  $$(".ed-node").forEach((li) => {
    const ps = ED.probs.filter((p) => String(p.id) === li.dataset.id);
    li.classList.toggle("bad", ps.some((p) => p.level === "error"));
    li.classList.toggle("warn", ps.length > 0 && !ps.some((p) => p.level === "error"));
    const pr = li.querySelector(":scope > .nb > .nprob");
    if (pr) pr.innerHTML = ps.map((p) => "<span>" + esc(p.text) + "</span>").join("");
  });
  if (ED.sel) {
    const f = edFind(edFlowOf(), ED.sel), card = $('.ed-node[data-id="' + ED.sel + '"] > .nb > .nsel');
    if (f && card) card.innerHTML = edCard(f.mod);
    const ip = $("#edInspProbs");
    if (ip) ip.innerHTML = ED.probs.filter((p) => String(p.id) === String(ED.sel)).map((p) => '<div class="msg ' + (p.level === "error" ? "bad" : "warn") + '">' + esc(p.text) + "</div>").join("");
  }
}

// ----- scenario settings: name, how it starts -----
function edStartKind() { const s = ED.s; if (s.hook) return "webhook"; return ["daily", "weekly", "monthly", "indefinitely", "once"].includes((s.schedule || {}).type) ? "schedule" : "demand"; }
function edRenderSettings() {
  const s = ED.s, k = edStartKind(), sc = s.schedule || {};
  let h = '<div class="edgrid"><label class="field">Name<input id="edName" value="' + esc(s.name) + '"></label><label class="field">Description<input id="edDesc" value="' + esc(s.description || "") + '" placeholder="What it does, in one line"></label></div>' +
    '<div class="edgrid"><label class="field">Starts<select id="edStart"><option value="webhook"' + (k === "webhook" ? " selected" : "") + '>When an event arrives (webhook or app)</option><option value="schedule"' + (k === "schedule" ? " selected" : "") + '>On a schedule</option><option value="demand"' + (k === "demand" ? " selected" : "") + ">Only when started (by hand or by another scenario)</option></select></label>";
  if (k === "webhook") h += '<label class="field">Webhook address<span class="pre-in"><span class="mono dim">/hook/</span><input id="edHook" value="' + esc(s.hook || "") + '" pattern="[a-z0-9][a-z0-9-]{0,63}"></span></label>';
  if (k === "schedule") {
    const t = sc.type || "daily";
    h += '<label class="field">Repeats<select id="edSType">' + [["daily", "Every day"], ["weekly", "On some weekdays"], ["monthly", "On some dates each month"], ["indefinitely", "Every few minutes"], ["once", "Once"]].map((o) => '<option value="' + o[0] + '"' + (t === o[0] ? " selected" : "") + ">" + o[1] + "</option>").join("") + "</select></label>";
    h += "</div><div class=\"edgrid\">";
    if (["daily", "weekly", "monthly"].includes(t)) h += '<label class="field">At (IST)<input id="edSTime" type="time" value="' + esc(sc.time || "09:00") + '"></label>';
    if (t === "weekly") h += '<div class="field">Days<div class="days">' + WEEK.map((d, i) => '<label class="check"><input type="checkbox" data-day="' + i + '"' + ((sc.days || []).includes(i) ? " checked" : "") + "> " + d + "</label>").join("") + "</div></div>";
    if (t === "monthly") h += '<label class="field">Dates (e.g. 1, 15)<input id="edSDates" value="' + esc((sc.dates || [1]).join(", ")) + '"></label>';
    if (t === "indefinitely") h += '<label class="field">Every (minutes)<input id="edSEvery" type="number" min="1" value="' + Math.max(1, Math.round((sc.interval || 900) / 60)) + '"></label>';
    if (t === "once") h += '<label class="field">On (IST)<input id="edSDate" type="datetime-local" value="' + esc(sc.date ? new Date(new Date(sc.date).getTime() + 330 * 60000).toISOString().slice(0, 16) : "") + '"></label>';
    h += '<p class="muted small edhint">Timed runs are a last resort: an event, or a one-off alarm set by another scenario, is better when there is one.</p>';
  }
  h += "</div>";
  $("#edSet").innerHTML = h;
}
function edReadSettings() {
  const s = ED.s, k = $("#edStart").value;
  s.name = $("#edName").value; s.description = $("#edDesc").value;
  if (k === "webhook") { s.hook = ($("#edHook") ? $("#edHook").value.trim() : "") || s.hook || ED.id; s.schedule = { type: "immediately" }; }
  else if (k === "demand") { s.hook = null; s.schedule = { type: "on-demand" }; }
  else {
    s.hook = null;
    const t = $("#edSType") ? $("#edSType").value : "daily";
    const sc = { type: t };
    if (["daily", "weekly", "monthly"].includes(t)) sc.time = ($("#edSTime") && $("#edSTime").value) || "09:00";
    if (t === "weekly") { sc.days = $$("[data-day]").filter((x) => x.checked).map((x) => Number(x.dataset.day)); if (!sc.days.length) sc.days = [1]; }
    if (t === "monthly") sc.dates = (($("#edSDates") && $("#edSDates").value) || "1").split(/[ ,]+/).map(Number).filter((n) => n >= 1 && n <= 31);
    if (t === "indefinitely") sc.interval = Math.max(1, Number(($("#edSEvery") && $("#edSEvery").value) || 15)) * 60;
    if (t === "once") { const v = $("#edSDate") && $("#edSDate").value; if (v) sc.date = new Date(v + ":00+05:30").toISOString(); }
    s.schedule = sc;
  }
}

// ----- the pipeline -----
function edCard(m) {
  const doc = catalog[m.module];
  const mp = m.mapper || {};
  const preview = mp.text || mp.url || mp.subject || mp.caption || mp.message || mp.sheetId || mp.key || mp.value || mp.json;
  return '<span class="nt"><span class="nid">' + esc(m.id) + "</span>" + esc(doc ? doc.title : m.module) + '</span><span class="mono dim">' + esc(m.module) + "</span>" +
    (preview ? '<span class="preview">' + esc(String(typeof preview === "string" ? preview : JSON.stringify(preview)).slice(0, 140)) + "</span>" : "") +
    (m.filter ? '<span class="fchip">' + ICON.filter + "only if: " + esc(m.filter.name || edCondText(m.filter)) + "</span>" : "");
}
function edCondText(f) { return (f.conditions || []).map((g) => g.map((c) => (c.a || "?") + " " + ((OPS.find((o) => o[0] === c.o) || [0, c.o])[1]) + (NOB.has(c.o) ? "" : " " + (c.b || ""))).join(" and ")).join(" or ").slice(0, 90); }
function edIns(key, i) { return '<li class="ins"><button type="button" data-ins="' + esc(key) + "|" + i + '" title="Add a step here" aria-label="Add a step here"><span>+</span></button></li>'; }
function edFlowHtml(list, key) {
  if (!list.length && key) return '<ol class="pipe-l ed-l empty-l"><li><button type="button" class="addstep" data-ins="' + esc(key) + '|0"><span class="plus">+</span>Add a step</button></li></ol>';
  return '<ol class="pipe-l ed-l">' + edIns(key, 0) + list.map((m, i) => edNode(m, key, i, list.length) + edIns(key, i + 1)).join("") + "</ol>"; }
function edNode(m, key, i, n) {
  const trig = isTrig(m.module);
  let h = '<li class="node ed-node' + (String(ED.sel) === String(m.id) ? " sel" : "") + (ED.fresh === m.id ? " fresh" : "") + '" data-id="' + esc(m.id) + '">' + badge(appOf(m.module)) +
    '<div class="nb"><button type="button" class="nsel" data-sel="' + esc(m.id) + '">' + edCard(m) + '</button><div class="nprob"></div>' +
    '<div class="tools">' +
    '<button type="button" data-act="up" data-id="' + esc(m.id) + '" title="Move up"' + (i === 0 || trig || (key === "" && i === 1 && isTrig(edFlowOf()[0].module)) ? " disabled" : "") + ">↑</button>" +
    '<button type="button" data-act="down" data-id="' + esc(m.id) + '" title="Move down"' + (i === n - 1 || trig ? " disabled" : "") + ">↓</button>" +
    (trig ? "" : '<button type="button" data-act="dup" data-id="' + esc(m.id) + '" title="Duplicate">⧉</button>') +
    '<button type="button" data-act="del" data-id="' + esc(m.id) + '" title="Delete">✕</button></div></div>';
  if (m.routes) {
    h += '<div class="routes">' + m.routes.map((r, k) => {
      const f0 = (r.flow || [])[0];
      const cond = f0 && f0.filter ? "if " + (f0.filter.name || edCondText(f0.filter)) : "always";
      return '<div class="route ed-route"><div class="rhead"><span>Route ' + (k + 1) + '</span><span class="dim small">' + esc(cond) + '</span><button type="button" class="link" data-act="rmroute" data-id="' + esc(m.id) + '" data-k="' + k + '">Remove</button></div>' + edFlowHtml(r.flow || [], m.id + ".r" + k) + "</div>";
    }).join("") + '<button type="button" class="ghost tiny" data-act="addroute" data-id="' + esc(m.id) + '">+ Add route</button></div>';
  }
  if (m.onerror && m.onerror.length) h += '<div class="routes"><div class="route err ed-route"><div class="rhead"><span>If it fails</span><span></span><button type="button" class="link" data-act="rmerr" data-id="' + esc(m.id) + '">Remove</button></div>' + edFlowHtml(m.onerror, m.id + ".e") + "</div></div>";
  return h + "</li>";
}
function edRenderPipe() {
  const flow = edFlowOf();
  $("#edPipe").innerHTML = (flow.length ? "" : '<p class="muted" style="margin-top:0">No steps yet. Start with a trigger: what makes this scenario run?</p>') + edFlowHtml(flow, "");
  ED.fresh = null;
  if (ED.ready) edSync();
}

// ----- module picker -----
let mpItems = [], mpSel = 0, mpResolve = null, mpTrig = false;
function mpRender() {
  const q = $("#mpQ").value.trim().toLowerCase();
  const all = Object.entries(catalog).filter(([k, d]) => d.available !== false && (mpTrig ? true : !d.trigger)).filter(([k, d]) => words(q).every((w) => (k + " " + d.title + " " + (d.input || "")).toLowerCase().includes(w)));
  all.sort((a, b) => (mpTrig ? Number(!!b[1].trigger) - Number(!!a[1].trigger) : 0) || a[0].localeCompare(b[0]));
  mpItems = all.map((x) => x[0]);
  mpSel = Math.max(0, Math.min(mpSel, mpItems.length - 1));
  let prev = "";
  $("#mpL").innerHTML = all.map(([k, d], i) => {
    const grp = d.trigger ? "Triggers" : appOf(k);
    const head = grp !== prev ? '<li class="grp">' + esc(grp) + "</li>" : "";
    prev = grp;
    return head + '<li data-m="' + esc(k) + '"' + (i === mpSel ? ' class="on"' : "") + ">" + badge(appOf(k)) + '<span class="pl-t"><b>' + esc(d.title) + '</b><span class="mono dim">' + esc(k) + "</span></span></li>";
  }).join("") || '<li class="grp">Nothing matches.</li>';
  const on = $("#mpL li.on"); if (on) on.scrollIntoView({ block: "nearest" });
}
function pickModule(allowTrig) {
  mpTrig = allowTrig; mpSel = 0; $("#mpQ").value = ""; mpRender();
  $("#mpick").showModal(); $("#mpQ").focus();
  return new Promise((res) => { mpResolve = res; });
}
function mpDone(v) { const r = mpResolve; mpResolve = null; if ($("#mpick").open) $("#mpick").close(); if (r) r(v || null); }
$("#mpQ").oninput = () => { mpSel = 0; mpRender(); };
$("#mpQ").onkeydown = (e) => {
  if (e.key === "ArrowDown") { mpSel = Math.min(mpSel + 1, mpItems.length - 1); mpRender(); e.preventDefault(); }
  else if (e.key === "ArrowUp") { mpSel = Math.max(mpSel - 1, 0); mpRender(); e.preventDefault(); }
  else if (e.key === "Enter") { e.preventDefault(); mpDone(mpItems[mpSel]); }
};
$("#mpL").onclick = (e) => { const li = e.target.closest("li[data-m]"); if (li) mpDone(li.dataset.m); };
$("#mpick").onclick = (e) => { if (e.target === $("#mpick")) mpDone(null); };
$("#mpick").onclose = () => mpDone(null);

async function edAdd(key, index) {
  const flow = edFlowOf();
  const allowTrig = key === "" && index === 0 && !(flow[0] && isTrig(flow[0].module));
  const mod = await pickModule(allowTrig);
  if (!mod || !ED) return;
  edCheckpoint();
  const doc = catalog[mod];
  const step = edNewStep(flow, mod, doc);
  if (doc && doc.connection) {
    const fits = ED.conns.filter((c) => connMatches(c, doc.connection));
    if (fits.length === 1) step.parameters.__IMTCONN__ = fits[0].id;
  }
  edInsert(flow, key, index, step);
  if (doc && doc.trigger && key === "" && index === 0) {
    if (mod === "scenario-service:StartSubscenario") { ED.s.hook = null; ED.s.schedule = { type: "on-demand" }; }
    else if (!ED.s.hook) { ED.s.hook = ED.id; ED.s.schedule = { type: "immediately" }; }
    edRenderSettings();
  }
  ED.sel = step.id; ED.fresh = step.id;
  edRenderPipe(); edRenderInsp();
  toast("Added " + (doc ? doc.title : mod), "good");
}

// ----- data picker: earlier steps' outputs, secrets, functions -----
let rfItems = [], rfSel = 0, rfTarget = null, rfRange = null;
function rfRender() {
  const q = $("#rfQ").value.trim().toLowerCase();
  const f = edFind(edFlowOf(), ED.sel);
  const earlier = f ? edEarlier(edFlowOf(), f.key, f.index).filter((m) => !["builtin:BasicRouter"].includes(m.module)).reverse() : [];
  const groups = [];
  for (const m of earlier) {
    const doc = catalog[m.module], title = "#" + m.id + " " + (doc ? doc.title : m.module);
    const sample = ED.samples[m.id];
    const rows = sample !== undefined ? edPaths(sample, 120).map((p) => ({ ins: "{{" + m.id + "." + p.path + "}}", t: p.path, d: p.sample }))
      : [{ ins: "{{" + m.id + ".}}", t: m.id + ".…", d: "type the field after the dot · " + ((doc && doc.output) || "no test run yet") }];
    groups.push([title, rows]);
  }
  if (ED.secretNames.length) groups.push(["Secrets", ED.secretNames.map((n) => ({ ins: "{{secret." + n + "}}", t: "secret." + n, d: "kept out of run logs" }))]);
  groups.push(["Functions", FUNCS.map((x) => ({ ins: "{{" + x[0] + "}}", t: x[0], d: x[1] }))]);
  rfItems = [];
  let h = "";
  for (const [title, rows] of groups) {
    const hits = rows.filter((r) => words(q).every((w) => (title + " " + r.t + " " + r.d).toLowerCase().includes(w)));
    if (!hits.length) continue;
    h += '<li class="grp">' + esc(title) + "</li>";
    for (const r of hits) { h += '<li data-i="' + rfItems.length + '"' + (rfItems.length === rfSel ? ' class="on"' : "") + '><span class="pl-t"><b class="mono">' + esc(r.t) + '</b><span class="dim small">' + esc(r.d) + "</span></span></li>"; rfItems.push(r); }
  }
  $("#rfL").innerHTML = h || '<li class="grp">Nothing matches. Run a test to see the data each step gives.</li>';
  const on = $("#rfL li.on"); if (on) on.scrollIntoView({ block: "nearest" });
}
function openRefs(target) {
  rfTarget = target; rfRange = [target.selectionStart != null ? target.selectionStart : target.value.length, target.selectionEnd != null ? target.selectionEnd : target.value.length];
  rfSel = 0; $("#rfQ").value = ""; rfRender(); $("#refs").showModal(); $("#rfQ").focus();
}
function rfDone(i) {
  const r = rfItems[i]; $("#refs").close();
  if (!r || !rfTarget) return;
  const t = rfTarget, v = t.value;
  t.focus();
  t.value = v.slice(0, rfRange[0]) + r.ins + v.slice(rfRange[1]);
  const end = rfRange[0] + r.ins.length - (r.ins.endsWith(".}}") ? 2 : 0);
  t.setSelectionRange(end, end);
  t.dispatchEvent(new Event("input", { bubbles: true }));
}
$("#rfQ").oninput = () => { rfSel = 0; rfRender(); };
$("#rfQ").onkeydown = (e) => {
  if (e.key === "ArrowDown") { rfSel = Math.min(rfSel + 1, rfItems.length - 1); rfRender(); e.preventDefault(); }
  else if (e.key === "ArrowUp") { rfSel = Math.max(rfSel - 1, 0); rfRender(); e.preventDefault(); }
  else if (e.key === "Enter") { e.preventDefault(); rfDone(rfSel); }
};
$("#rfL").onclick = (e) => { const li = e.target.closest("li[data-i]"); if (li) rfDone(Number(li.dataset.i)); };
$("#refs").onclick = (e) => { if (e.target === $("#refs")) $("#refs").close(); };

// ----- the step panel -----
const REF = '<button type="button" class="ref" title="Insert data from an earlier step" aria-label="Insert data">{ }</button>';
function edField(m, name, fd) {
  const v = (m.mapper || {})[name];
  const json = (v !== undefined && v !== null && typeof v === "object") || (v === undefined && fd && fd.list);
  let ctl;
  if (typeof v === "boolean") ctl = '<select data-f="' + esc(name) + '" data-type="bool"><option' + (v ? " selected" : "") + '>true</option><option' + (v ? "" : " selected") + ">false</option></select>";
  else if (json) ctl = '<textarea class="fv json" data-f="' + esc(name) + '" data-type="json" spellcheck="false" placeholder="' + esc(fd && fd.hint ? fd.hint : "JSON") + '">' + esc(v === undefined ? "" : JSON.stringify(v, null, 2)) + "</textarea>" + REF;
  else if (fd && fd.options && !(typeof v === "string" && v.includes("{{"))) ctl = '<select data-f="' + esc(name) + '"><option value=""' + (v ? "" : " selected") + ">(not set)</option>" + fd.options.filter((o) => o !== "").map((o) => "<option" + (String(v) === o ? " selected" : "") + ">" + esc(o) + "</option>").join("") + (v && !fd.options.includes(String(v)) ? "<option selected>" + esc(v) + "</option>" : "") + "</select>";
  else ctl = '<textarea class="fv" rows="1" data-f="' + esc(name) + '" data-type="' + (typeof v === "number" ? "num" : "text") + '" spellcheck="false" placeholder="' + esc(fd && fd.hint ? fd.hint : "") + '">' + esc(v === undefined || v === null ? "" : String(v)) + "</textarea>" + REF;
  return '<div class="fld' + (v !== undefined ? " set" : "") + '"><div class="fl"><span class="fn">' + esc(name) + "</span>" + (fd && fd.hint && !json ? '<span class="fh">' + esc(fd.hint) + "</span>" : "") +
    (v !== undefined ? '<button type="button" class="link" data-clear="' + esc(name) + '">clear</button>' : "") + '</div><div class="fctl">' + ctl + '</div><div class="ferr"></div></div>';
}
function edFilterHtml(m) {
  const f = edFind(edFlowOf(), m.id);
  const routeHead = f && /\.r\d+$/.test(f.key) && f.index === 0;
  const hint = routeHead ? "On a route's first step this decides whether the route runs." : "Later steps on this line run only when this passes.";
  if (!m.filter) return '<p class="muted small">' + hint + '</p><button type="button" class="ghost tiny" data-act="addfilter">+ Add a condition</button>';
  const groups = m.filter.conditions || [];
  return '<p class="muted small">' + hint + '</p><input class="fname" data-fl="name" placeholder="Name it, e.g. Paid only" value="' + esc(m.filter.name || "") + '">' +
    groups.map((g, gi) => (gi ? '<div class="or">or</div>' : "") + '<div class="fgroup">' + g.map((c, ci) =>
      '<div class="cond"><div class="fctl"><textarea class="fv" rows="1" data-fl="a" data-g="' + gi + '" data-c="' + ci + '" placeholder="{{1.status}}" spellcheck="false">' + esc(c.a || "") + "</textarea>" + REF + "</div>" +
      '<select data-fl="o" data-g="' + gi + '" data-c="' + ci + '">' + OPS.map((o) => '<option value="' + o[0] + '"' + (c.o === o[0] ? " selected" : "") + ">" + esc(o[1]) + "</option>").join("") + (c.o && !OPS.some((o) => o[0] === c.o) ? '<option selected value="' + esc(c.o) + '">' + esc(c.o) + "</option>" : "") + "</select>" +
      (NOB.has(c.o) ? "<span></span>" : '<div class="fctl"><textarea class="fv" rows="1" data-fl="b" data-g="' + gi + '" data-c="' + ci + '" placeholder="value" spellcheck="false">' + esc(c.b === undefined ? "" : String(c.b)) + "</textarea>" + REF + "</div>") +
      '<button type="button" class="x" data-act="rmcond" data-g="' + gi + '" data-c="' + ci + '" title="Remove">✕</button></div>').join("") +
      '<button type="button" class="ghost tiny" data-act="addand" data-g="' + gi + '">+ and</button></div>').join("") +
    '<div class="row"><button type="button" class="ghost tiny" data-act="addor">+ or</button><button type="button" class="ghost tiny" data-act="rmfilter">Remove the condition</button></div>';
}
function edRenderInsp() {
  const box = $("#edInsp");
  const f = ED.sel != null ? edFind(edFlowOf(), ED.sel) : null;
  if (!f) {
    box.innerHTML = '<div class="panel insp empty-i"><p class="kicker">Step</p><p class="muted">Pick a step to edit it, or use <b class="plus">+</b> on the line to add one.</p>' +
      (ED.probs.length ? '<div class="plist-p">' + ED.probs.map((p) => '<button type="button" class="pr ' + p.level + '" data-sel="' + esc(p.id === null ? "" : p.id) + '">' + (p.id !== null ? "#" + esc(p.id) + " · " : "") + esc(p.text) + "</button>").join("") + "</div>" : "") + "</div>";
    return;
  }
  const m = f.mod, doc = catalog[m.module] || {}, trig = !!doc.trigger;
  m.parameters = m.parameters || {};
  let h = '<div class="panel insp" data-step="' + esc(m.id) + '"><div class="insp-h">' + badge(appOf(m.module)) + '<div><p class="kicker">Step ' + esc(m.id) + "</p><b>" + esc(doc.title || m.module) + '</b><div class="mono dim">' + esc(m.module) + '</div></div><button type="button" class="link" data-act="close" title="Close">✕</button></div>';
  if (doc.output) h += '<p class="muted small give">Gives later steps: ' + esc(doc.output) + "</p>";
  h += '<div id="edInspProbs"></div>';
  if (trig) {
    h += '<p class="small">Starts the scenario.' + (ED.s.hook ? ' Send events to <span class="mono">/hook/' + esc(ED.s.hook) + "</span>." : "") + "</p>";
  } else if (m.module === "builtin:BasicRouter") {
    h += '<p class="small">Routes run one after another. A route runs when its first step\'s condition passes (no condition: always). Add steps to each route on the line.</p>';
  } else {
    const connKey = m.parameters.apiKeyAccount !== undefined ? "apiKeyAccount" : "__IMTCONN__";
    if (doc.connection || m.parameters[connKey] !== undefined) {
      const cur = m.parameters[connKey] == null ? "" : String(m.parameters[connKey]);
      const list = ED.conns.slice().sort((a, b) => Number(connMatches(b, doc.connection)) - Number(connMatches(a, doc.connection)));
      h += '<h3 class="ih">Connection</h3><div class="row"><select data-conn="' + connKey + '" style="flex:1"><option value="">Choose…</option>' + list.map((c) => '<option value="' + esc(c.id) + '"' + (String(c.id) === cur ? " selected" : "") + ">" + esc(c.label) + " · " + esc(c.app) + " · " + esc(c.id) + "</option>").join("") +
        (cur && !list.some((c) => String(c.id) === cur) ? '<option selected value="' + esc(cur) + '">' + esc(cur) + " (not set up yet)</option>" : "") + '</select><a class="link small" href="#/connections?id=' + esc(cur) + '">Add one</a></div>';
    }
    const pkeys = Object.keys(m.parameters).filter((k) => k !== "__IMTCONN__" && k !== "apiKeyAccount" && k !== "__IMTHOOK__");
    if (pkeys.length || doc.params) {
      h += '<h3 class="ih">Settings</h3>' + (doc.params ? '<p class="muted small">' + esc(doc.params) + "</p>" : "") +
        pkeys.map((k) => { const v = m.parameters[k]; return '<div class="prow"><span class="mono">' + esc(k) + '</span><input data-p="' + esc(k) + '" data-type="' + (typeof v === "number" ? "num" : typeof v === "boolean" ? "bool" : typeof v === "object" ? "json" : "text") + '" value="' + esc(typeof v === "object" ? JSON.stringify(v) : String(v)) + '"><button type="button" class="x" data-act="rmparam" data-k="' + esc(k) + '" title="Remove">✕</button></div>'; }).join("") +
        '<div class="prow"><input id="edNewPk" placeholder="setting"><input id="edNewPv" placeholder="value"><button type="button" class="ghost tiny" data-act="addparam">Add</button></div>';
    }
    const docF = doc.fields || [];
    const names = docF.map((x) => x.name);
    for (const k of Object.keys(m.mapper || {})) if (!names.includes(k)) names.push(k);
    h += '<h3 class="ih">Fields</h3>' + (doc.input && !docF.length ? '<p class="muted small">' + esc(doc.input) + "</p>" : "") + names.map((n) => edField(m, n, docF.find((x) => x.name === n))).join("") +
      '<div class="prow"><input id="edNewF" placeholder="another field (name)"><button type="button" class="ghost tiny" data-act="addfield">Add field</button></div>';
    h += '<h3 class="ih">Only continue if</h3>' + edFilterHtml(m);
    const eh = !m.onerror || !m.onerror.length ? "" : m.onerror.length === 1 && ERRH.some((x) => x[0] === m.onerror[0].module) ? m.onerror[0].module : "custom";
    h += '<h3 class="ih">If it fails</h3><select data-err="1">' + ERRH.map((x) => '<option value="' + x[0] + '"' + (eh === x[0] ? " selected" : "") + ">" + esc(x[1]) + "</option>").join("") + '<option value="custom"' + (eh === "custom" ? " selected" : "") + ">Run my own steps (edit them on the line)</option></select>";
  }
  const sample = ED.samples[m.id];
  if (sample !== undefined) h += '<details class="samp"><summary>Last output</summary><pre>' + esc(JSON.stringify(sample, null, 2).slice(0, 4000)) + "</pre></details>";
  h += "</div>";
  box.innerHTML = h;
  $$("textarea.fv", box).forEach(grow);
  edSync();
}
function grow(t) { if (t.classList.contains("json")) { t.style.height = "auto"; t.style.height = Math.min(320, t.scrollHeight + 2) + "px"; return; } t.style.height = "auto"; t.style.height = Math.min(220, t.scrollHeight + 2) + "px"; }

function edSel(id) {
  ED.sel = id === "" || id == null ? null : Number(id);
  $$(".ed-node").forEach((li) => li.classList.toggle("sel", li.dataset.id === String(ED.sel)));
  edRenderInsp();
  $("#edInsp").scrollTop = 0;
  const li = $('.ed-node[data-id="' + ED.sel + '"]');
  if (li) li.scrollIntoView({ block: "nearest", behavior: reduce ? "auto" : "smooth" });
}

function typed(el, raw) {
  const t = el.dataset.type;
  if (t === "bool") return raw === "true";
  if (t === "num" && /^-?\d+(\.\d+)?$/.test(raw.trim())) return Number(raw);
  if (t === "json") return JSON.parse(raw);
  return raw;
}

async function edDelete(id) {
  const flow = edFlowOf(), f = edFind(flow, id);
  if (!f) return;
  const inner = edAll([f.mod]).length - 1;
  const users = edAll(flow).filter((m) => m.id !== f.mod.id && edRefs({ mapper: m.mapper, filter: m.filter }).includes(Number(id))).map((m) => "#" + m.id);
  const why = (inner ? inner + " step" + (inner > 1 ? "s" : "") + " inside it go too. " : "") + (users.length ? "Used by " + users.join(", ") + "." : "");
  if (why && !(await ask("Delete step " + id + "?", why, "Delete"))) return;
  edCheckpoint(); edRemove(flow, id);
  if (String(ED.sel) === String(id)) ED.sel = null;
  edRenderPipe(); edRenderInsp(); toast("Step " + id + " deleted · Undo with Ctrl Z", "info");
}

function edWire() {
  $("#edPipe").addEventListener("click", async (e) => {
    const ins = e.target.closest("[data-ins]");
    if (ins) { const i = ins.dataset.ins.lastIndexOf("|"); edAdd(ins.dataset.ins.slice(0, i), Number(ins.dataset.ins.slice(i + 1))); return; }
    const sel = e.target.closest("[data-sel]");
    if (sel) { edSel(sel.dataset.sel); return; }
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const flow = edFlowOf(), id = b.dataset.id, a = b.dataset.act;
    if (a === "del") return edDelete(id);
    edCheckpoint();
    if (a === "up" || a === "down") { if (!edMove(flow, id, a === "up" ? -1 : 1, isTrig)) return; }
    else if (a === "dup") { const c = edDuplicate(flow, id); if (c) { ED.sel = c.id; ED.fresh = c.id; toast("Duplicated as step " + c.id, "good"); } }
    else if (a === "addroute") { const f = edFind(flow, id); f.mod.routes = f.mod.routes || []; f.mod.routes.push({ flow: [] }); }
    else if (a === "rmroute") {
      const f = edFind(flow, id), k = Number(b.dataset.k), r = f.mod.routes[k];
      if (r.flow.length && !(await ask("Remove route " + (k + 1) + "?", "Its " + edAll(r.flow).length + " step(s) go too.", "Remove"))) return;
      f.mod.routes.splice(k, 1);
    }
    else if (a === "rmerr") { const f = edFind(flow, id); delete f.mod.onerror; }
    edRenderPipe(); edRenderInsp();
  });

  const insp = $("#edInsp");
  insp.addEventListener("focusin", (e) => { if (e.target.matches("input, textarea, select")) edCheckpoint(); });
  insp.addEventListener("input", (e) => {
    const el = e.target, f = ED.sel != null ? edFind(edFlowOf(), ED.sel) : null;
    if (!f) return;
    const m = f.mod;
    if (el.matches("textarea")) grow(el);
    if (el.dataset.f !== undefined) {
      const err = el.closest(".fld").querySelector(".ferr");
      m.mapper = m.mapper || {};
      if (el.value === "" && el.dataset.type !== "bool") { delete m.mapper[el.dataset.f]; err.textContent = ""; }
      else { try { m.mapper[el.dataset.f] = typed(el, el.value); err.textContent = ""; el.classList.remove("invalid"); } catch (x) { err.textContent = "Not valid JSON yet: the last good value is kept."; el.classList.add("invalid"); return; } }
      el.closest(".fld").classList.toggle("set", m.mapper[el.dataset.f] !== undefined);
    } else if (el.dataset.p !== undefined) {
      try { m.parameters[el.dataset.p] = typed(el, el.value); el.classList.remove("invalid"); } catch (x) { el.classList.add("invalid"); return; }
    } else if (el.dataset.fl !== undefined && m.filter) {
      if (el.dataset.fl === "name") m.filter.name = el.value;
      else { const c = m.filter.conditions[Number(el.dataset.g)][Number(el.dataset.c)]; c[el.dataset.fl] = el.value; if (el.dataset.fl === "o") { if (NOB.has(el.value)) delete c.b; edRenderInsp(); } }
    }
    edSync(true);
  });
  insp.addEventListener("change", (e) => {
    const el = e.target, f = ED.sel != null ? edFind(edFlowOf(), ED.sel) : null;
    if (!f) return;
    const m = f.mod;
    if (el.dataset.conn) { m.parameters[el.dataset.conn] = el.value; edSync(); }
    else if (el.dataset.err) {
      const v = el.value;
      if (v === "custom") { if (!m.onerror || !m.onerror.length) m.onerror = []; toast("Add steps under “If it fails” on the line", "info"); m.onerror = m.onerror.length ? m.onerror : [{ id: edNextId(edFlowOf()), module: "builtin:Ignore", version: 1, mapper: {} }]; }
      else if (!v) delete m.onerror;
      else m.onerror = [{ id: m.onerror && m.onerror[0] && m.onerror[0].module === v ? m.onerror[0].id : edNextId(edFlowOf()), module: v, version: 1, mapper: {} }];
      edRenderPipe();
    }
  });
  insp.addEventListener("click", (e) => {
    const r = e.target.closest(".ref");
    if (r) { const t = r.parentElement.querySelector("textarea"); if (t) openRefs(t); return; }
    const pr = e.target.closest("[data-sel]");
    if (pr) { edSel(pr.dataset.sel); return; }
    const cl = e.target.closest("[data-clear]");
    const f = ED.sel != null ? edFind(edFlowOf(), ED.sel) : null;
    if (cl && f) { edCheckpoint(); delete f.mod.mapper[cl.dataset.clear]; edRenderInsp(); return; }
    const b = e.target.closest("[data-act]");
    if (!b) return;
    const a = b.dataset.act;
    if (a === "close") { edSel(null); return; }
    if (a === "del") return edDelete(ED.sel);
    if (!f) return;
    const m = f.mod;
    edCheckpoint();
    if (a === "addfilter") m.filter = { name: "", conditions: [[{ a: "", o: "text:equal", b: "" }]] };
    else if (a === "rmfilter") delete m.filter;
    else if (a === "addand") m.filter.conditions[Number(b.dataset.g)].push({ a: "", o: "text:equal", b: "" });
    else if (a === "addor") m.filter.conditions.push([{ a: "", o: "text:equal", b: "" }]);
    else if (a === "rmcond") {
      const g = m.filter.conditions[Number(b.dataset.g)]; g.splice(Number(b.dataset.c), 1);
      if (!g.length) m.filter.conditions.splice(Number(b.dataset.g), 1);
      if (!m.filter.conditions.length) delete m.filter;
    }
    else if (a === "addfield") { const n = $("#edNewF").value.trim(); if (!/^[A-Za-z_][\w]*$/.test(n)) { toast("A field name is letters, digits and _", "bad"); return; } m.mapper = m.mapper || {}; if (m.mapper[n] === undefined) m.mapper[n] = ""; }
    else if (a === "addparam") { const k = $("#edNewPk").value.trim(); if (!k) return; const v = $("#edNewPv").value; m.parameters[k] = /^-?\d+$/.test(v) ? Number(v) : v; }
    else if (a === "rmparam") delete m.parameters[b.dataset.k];
    edRenderInsp(); edRenderPipe();
    const sel = $('.ed-node[data-id="' + m.id + '"]'); if (sel) sel.classList.add("sel");
  });

  const set = $("#edSet");
  set.addEventListener("focusin", (e) => { if (e.target.matches("input, select")) edCheckpoint(); });
  set.addEventListener("input", (e) => { edReadSettings(); if (e.target.id === "edName") { const h1 = $("h1"); h1.textContent = ED.s.name || "Untitled"; h1.setAttribute("aria-label", h1.textContent); } edSync(true); });
  set.addEventListener("change", (e) => { edReadSettings(); if (["edStart", "edSType"].includes(e.target.id)) edRenderSettings(); edSync(); });

  $("#edBar").addEventListener("input", (e) => { if (e.target.id === "edNote") ED.note = e.target.value; });
  $("#edBar").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.id === "edUndo") edUndo();
    else if (b.id === "edRedo") edRedo();
    else if (b.id === "edSave") edSave();
    else if (b.id === "edDiscard") edDiscard();
    else if (b.id === "edProbs") { const p = ED.probs[0]; if (p && p.id !== null) edSel(p.id); else edSel(null); }
  });
  $("#edRun").onclick = edTest;
}

// Forgiving: curly quotes (phones, Macs, copied text), single quotes and bare keys are accepted.
function edParsePayload(text) {
  const t = (text || "").trim();
  if (!t) return {};
  const fixed = t.replace(/[\u201C\u201D\u201E\u201F\u2033]/g, '"').replace(/[\u2018\u2019\u201A\u201B\u2032]/g, "'").replace(/\u00A0/g, " ");
  try { return JSON.parse(fixed); } catch (first) {
    const relaxed = fixed
      .replace(/'((?:[^'\\]|\\.)*)'/g, (_, x) => JSON.stringify(x.replace(/\\'/g, "'")))
      .replace(/([{,]\s*)([A-Za-z_$][\w$]*)\s*:/g, '$1"$2":')
      .replace(/,\s*([}\]])/g, "$1");
    try { return JSON.parse(relaxed); } catch { throw first; }
  }
}

async function edTest() {
  let payload;
  try { payload = edParsePayload($("#edPayload").value); }
  catch (e) { $("#edRunOut").innerHTML = fail("The trigger data is not valid JSON (" + e.message + "). Example: {\"name\": \"Asha\", \"phone\": \"9876543210\"}"); return; }
  const b = $("#edRun"); b.disabled = true;
  $("#edRunOut").innerHTML = '<p class="muted small"><span class="build"><i></i><i></i><i></i></span>Testing the draft…</p>';
  try {
    const r = await api("scenarios/" + encodeURIComponent(ED.id) + "/run?draft=1", { method: "POST", body: JSON.stringify({ payload: payload, blueprint: ED.s.blueprint, schedule: ED.s.schedule }) });
    $("#edRunOut").innerHTML = '<div class="result ' + (r.status === "ok" ? "ok" : "bad") + '">' + (r.status === "ok" ? ICON.check : ICON.alert) + "<span>Draft " + esc(r.status) + (r.error ? ": " + esc(r.error) : "") + "</span></div>" + stepsHtml(r.steps);
    edTakeSamples(r.steps, payload);
    lightUp(r.steps);
    if (ED.sel != null) { const keep = ED.sel; edRenderInsp(); ED.sel = keep; }
    toast(r.status === "ok" ? "Draft test finished: the data picker now shows each step's output" : "Draft test stopped: " + (r.error || r.status), r.status === "ok" ? "good" : "bad");
  } catch (e) { $("#edRunOut").innerHTML = fail(e); }
  finally { b.disabled = false; }
}

async function edSave() {
  if (!ED) return;
  edReadSettings();
  const s = ED.s;
  if (s.hook && !/^[a-z0-9][a-z0-9-]{0,63}$/.test(s.hook)) { toast("The webhook address can use lowercase letters, digits and dashes.", "bad"); return; }
  if (!String(s.name).trim()) { toast("Give the scenario a name.", "bad"); $("#edName").focus(); return; }
  const errs = ED.probs.filter((p) => p.level === "error");
  if (errs.length && ED.mode === "live") { toast("It is live: fix the " + errs.length + " problem(s) first.", "bad"); return; }
  if (errs.length && !(await ask("Save with " + errs.length + " problem(s) to fix?", "It is " + ED.mode + ", so nothing breaks now, but it will not run properly until they are fixed.", "Save anyway"))) return;
  if (!errs.length && ED.mode === "live" && !(await ask("Save changes to a live scenario?", "The next run uses the new version.", "Save"))) return;
  const b = $("#edSave"); if (b) b.disabled = true;
  try {
    const r = await api("scenarios/" + encodeURIComponent(ED.id), { method: "PUT", body: JSON.stringify({ name: s.name.trim(), description: s.description || undefined, blueprint: s.blueprint, hook: s.hook || null, schedule: s.schedule, tz: s.tz || "Asia/Kolkata", note: (ED.note || "").trim() || "edited in Keystone" }) });
    const id = ED.id; ED = null;
    toast("Saved as v" + r.scenario.version, "good");
    location.hash = "#/s/" + id;
  } catch (e) { toast(e.message, "bad"); if (b) b.disabled = false; }
}

async function edDiscard() {
  if (edDirty() && !(await ask("Discard your changes?", "The scenario stays as it was saved.", "Discard"))) return;
  const id = ED.id; ED = null; location.hash = "#/s/" + id;
}

// Leaving the editor with unsaved changes asks first.
async function edGuard() {
  if (!ED) return true;
  const here = "#/s/" + encodeURIComponent(ED.id) + "?edit=1";
  if (location.hash === here) return !ED.ready;
  if (edDirty() && !(await ask("Leave without saving?", "Your changes to this scenario will be lost.", "Leave"))) { history.replaceState(null, "", here); return false; }
  ED = null;
  return true;
}
window.addEventListener("beforeunload", (e) => { if (edDirty()) { e.preventDefault(); e.returnValue = ""; } });
document.addEventListener("keydown", (e) => {
  if (!ED || !ED.ready || document.querySelector("dialog[open]")) return;
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && k === "s") { e.preventDefault(); if (edDirty()) edSave(); }
  else if ((e.ctrlKey || e.metaKey) && k === "z" && !typing) { e.preventDefault(); e.shiftKey ? edRedo() : edUndo(); }
  else if ((e.ctrlKey || e.metaKey) && k === "y" && !typing) { e.preventDefault(); edRedo(); }
  else if (e.key === "Escape" && !typing && ED.sel != null) edSel(null);
});

// ----- a new blank scenario -----
function askText(title, hint, yes) {
  const d = $("#dlgIn");
  $("#dlgInT").textContent = title; $("#dlgInH").textContent = hint; $("#dlgInY").textContent = yes; $("#dlgInV").value = "";
  d.returnValue = ""; d.showModal(); $("#dlgInV").focus();
  return new Promise((res) => { d.onclose = () => res(d.returnValue === "yes" ? $("#dlgInV").value.trim() : null); });
}
$("#dlgInY").onclick = () => $("#dlgIn").close("yes");
$("#dlgInN").onclick = () => $("#dlgIn").close("no");
$("#dlgInV").onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); $("#dlgIn").close("yes"); } };

async function newBlank() {
  const name = await askText("Name the new scenario", "It starts switched off, with no steps. Add a trigger first.", "Create");
  if (!name) return;
  if (!scnCache.length) scnCache = await api("scenarios").catch(() => []);
  const id = edSlug(name, scnCache.map((s) => s.id));
  try {
    await api("scenarios/" + encodeURIComponent(id), { method: "PUT", body: JSON.stringify({ name: name, blueprint: { name: name, flow: [] }, hook: null, schedule: { type: "on-demand" }, note: "created in Keystone" }) });
    await api("modes/" + encodeURIComponent("scn:" + id), { method: "PUT", body: JSON.stringify({ mode: "off" }) });
    toast("Created " + name + ", switched off", "good");
    location.hash = "#/s/" + id + "?edit=1";
  } catch (e) { toast(e.message, "bad"); }
}
`;

export const EDITOR_CSS = `
/* ---------- step editor ---------- */
.edbar { position:sticky; top:12px; z-index:20; display:flex; flex-wrap:wrap; align-items:center; gap:10px; margin:0 0 18px; padding:10px 12px; background:color-mix(in srgb, var(--solid) 92%, transparent); border:1px solid var(--line-2); box-shadow:0 18px 40px -24px rgba(0,0,0,.6); backdrop-filter:blur(8px); -webkit-backdrop-filter:blur(8px); animation:rise .45s var(--ease) both; }
.edbar > input { flex:1; min-width:160px; padding:7px 10px; font-size:13px; }
.edbar .primary, .edbar .ghost { padding:8px 12px; }
.ed-dot { width:9px; height:9px; transform:rotate(45deg); border:1.5px solid var(--dim); transition:background .3s, border-color .3s, box-shadow .3s; }
.ed-dot.on { background:var(--amber); border-color:var(--amber); box-shadow:0 0 10px var(--amber); animation:breathe 1.8s ease-in-out infinite; }
@keyframes breathe { 50% { box-shadow:0 0 2px var(--amber); } }
.ed-st { font:700 11px var(--mono); letter-spacing:.1em; text-transform:uppercase; color:var(--muted); }
.ed-pr, .ed-ok { display:inline-flex; align-items:center; gap:6px; padding:4px 10px; font:700 11px var(--mono); letter-spacing:.06em; background:none; color:var(--amber); border:1px dashed currentColor; }
.ed-pr.bad { color:var(--bad); } .ed-ok { color:var(--live); border-style:solid; }
.ed-pr .ic, .ed-ok .ic { width:13px; height:13px; }
.edset { display:grid; grid-template-columns:minmax(0,1fr); gap:12px; margin-bottom:22px; }
.edset select, .edset input, .edset textarea { max-width:100%; min-width:0; }
.edgrid { display:grid; grid-template-columns:repeat(auto-fit, minmax(220px, 1fr)); gap:12px; align-items:end; }
.edhint { grid-column:1 / -1; margin:0; }
.pre-in { display:flex; align-items:center; gap:4px; } .pre-in input { flex:1; }
.days { display:flex; flex-wrap:wrap; gap:4px 12px; padding:6px 0; }
.link { background:none; padding:0; color:var(--muted); font:600 11px var(--mono); letter-spacing:.06em; text-decoration:underline; text-underline-offset:3px; text-decoration-color:var(--line-2); }
.link:hover { color:var(--amber); }
.ghost.tiny { padding:5px 10px; font-size:10.5px; }
.x { width:26px; height:26px; flex:none; background:none; color:var(--dim); border:1px solid var(--line); }
.x:hover { color:var(--bad); border-color:var(--bad); }

.ed-l::before { animation:none; }
.ed-l .node { animation:none; }
.ed-l .node.fresh { animation:rise .5s var(--spring) both; }
.ed-l .node.fresh > .badge { animation:pop2 .6s var(--spring) .1s; }
.ins { position:relative; height:16px; margin:-4px 0; z-index:2; }
.ins button { position:absolute; left:5px; top:-1px; width:18px; height:18px; display:grid; place-items:center; padding:0; color:var(--amber); background:var(--bg); border:1px solid var(--amber); transform:rotate(45deg) scale(.55); opacity:0; transition:opacity .2s, transform .3s var(--spring), box-shadow .2s; }
.ins button span { transform:rotate(-45deg); font:700 13px/1 var(--mono); }
.ins::after { content:""; position:absolute; left:30px; right:0; top:8px; border-top:1px dashed var(--amber); opacity:0; transform:scaleX(.2); transform-origin:left; transition:opacity .2s, transform .35s var(--ease); pointer-events:none; }
.ed-l:hover > .ins button, .ins button:focus-visible { opacity:.8; transform:rotate(45deg) scale(.8); }
.ins:hover button, .ins button:focus-visible { opacity:1; transform:rotate(45deg) scale(1.05); box-shadow:0 0 14px var(--amber); }
.ins:hover::after { opacity:.7; transform:scaleX(1); }
.ed-l:empty, .ed-l:has(> .ins:only-child) .ins button { opacity:.9; transform:rotate(45deg) scale(.9); }
.nsel { display:grid; grid-template-columns:minmax(0,1fr); min-width:0; gap:1px; width:100%; padding:4px 8px; margin:-4px -8px; text-align:left; color:inherit; background:none; border:1px solid transparent; transition:border-color .2s, background .2s; }
.nsel .nt { flex-wrap:wrap; overflow-wrap:anywhere; } .nsel .mono, .nsel .fchip { overflow-wrap:anywhere; max-width:100%; }
.nsel:hover { border-color:var(--line-2); background:color-mix(in srgb, var(--amber) 4%, transparent); }
.ed-node.sel > .nb > .nsel { border-color:var(--amber); background:color-mix(in srgb, var(--amber) 8%, transparent); box-shadow:inset 3px 0 0 var(--amber); }
.ed-node.sel > .badge::before { box-shadow:0 0 16px var(--amber); }
.ed-node > .nb { position:relative; }
.tools { position:absolute; right:-6px; top:-4px; display:flex; gap:2px; opacity:0; transform:translateY(-3px); transition:opacity .2s, transform .25s var(--ease); }
.ed-node:hover > .nb > .tools, .ed-node.sel > .nb > .tools, .tools:focus-within { opacity:1; transform:none; }
.tools button { width:26px; height:26px; padding:0; color:var(--muted); background:var(--solid); border:1px solid var(--line-2); font:13px var(--mono); }
.tools button:hover:not(:disabled) { color:var(--amber); border-color:var(--amber); }
.tools button[data-act=del]:hover { color:var(--bad); border-color:var(--bad); }
.nprob { display:grid; gap:2px; font-size:12px; }
.ed-node.bad > .nprob, .ed-node.bad > .nb > .nprob { color:var(--bad); }
.ed-node.warn > .nb > .nprob { color:var(--amber); }
.ed-node.bad > .badge::before { box-shadow:0 0 0 2px var(--bad); }
.ed-route { padding:0 12px 6px; }
.rhead { display:grid; grid-template-columns:auto minmax(0,1fr) auto; gap:10px; align-items:baseline; padding:9px 0 2px; font:700 10.5px var(--mono); letter-spacing:.14em; text-transform:uppercase; color:var(--muted); }
.rhead .dim { text-transform:none; letter-spacing:0; font-weight:500; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.route.err .rhead { color:var(--bad); }

.insp { display:grid; grid-template-columns:minmax(0,1fr); gap:10px; margin-bottom:20px; animation:rise .35s var(--ease) both; }
.insp-h { display:grid; grid-template-columns:28px minmax(0,1fr) auto; gap:12px; align-items:start; }
.insp-h .kicker { margin-bottom:2px; }
.insp .give { margin:0; }
.ih { margin:10px 0 0; font:700 10.5px var(--mono); letter-spacing:.16em; text-transform:uppercase; color:var(--amber); }
.fld { display:grid; gap:4px; padding:8px 0; border-bottom:1px dashed var(--line); }
.fld.set .fn { color:var(--ink); } .fld:not(.set) .fn { color:var(--muted); }
.fl { display:flex; gap:8px; align-items:baseline; }
.fn { font:600 12.5px var(--mono); }
.fh { flex:1; min-width:0; font-size:11.5px; color:var(--dim); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.fctl { display:flex; gap:6px; align-items:flex-start; }
.fctl > textarea, .fctl > select { flex:1; min-width:0; }
textarea.fv { min-height:38px; padding:8px 10px; font:12.5px/1.5 var(--mono); resize:vertical; }
textarea.fv.json { min-height:70px; }
textarea.fv.invalid, input.invalid { border-color:var(--bad); }
.ferr { color:var(--bad); font-size:12px; } .ferr:empty { display:none; }
.ref { flex:none; height:38px; padding:0 9px; font:700 12px var(--mono); color:var(--amber); background:none; border:1px dashed color-mix(in srgb, var(--amber) 60%, transparent); transition:background .2s, box-shadow .2s; }
.ref:hover { background:color-mix(in srgb, var(--amber) 12%, transparent); box-shadow:0 0 12px -2px var(--amber); }
.prow { display:flex; gap:6px; align-items:center; }
.prow > span { min-width:90px; font-size:12px; } .prow input { flex:1; min-width:0; padding:7px 10px; }
.fname { width:100%; }
.fgroup { display:grid; gap:8px; padding:10px; border:1px solid var(--line); border-left:2px solid var(--amber); }
.cond { display:grid; grid-template-columns:minmax(0,1.2fr) minmax(0,.9fr) minmax(0,1fr) auto; gap:6px; align-items:start; }
.cond select { padding:8px; font-size:12.5px; }
.or { margin:6px 0; font:700 10px var(--mono); letter-spacing:.2em; text-transform:uppercase; color:var(--amber); text-align:center; }
.empty-i { min-height:120px; }
.plus { display:inline-grid; place-items:center; width:16px; height:16px; color:var(--amber); border:1px solid var(--amber); transform:rotate(45deg); font:700 11px var(--mono); }
.plist-p { display:grid; gap:6px; }
.pr { text-align:left; padding:7px 10px; font-size:12.5px; background:none; color:var(--amber); border:1px dashed currentColor; }
.pr.error { color:var(--bad); }
.samp summary { color:var(--muted); font:11px var(--mono); letter-spacing:.08em; text-transform:uppercase; }
.h2row { display:flex; justify-content:space-between; align-items:center; gap:12px; }
.h2row h2 { margin:0; }

.plist-d { max-width:640px; padding:0; margin:12vh auto auto; border-style:solid; border-color:var(--line-2); }
.plist { list-style:none; margin:0; padding:6px; max-height:56vh; overflow:auto; }
.plist li { display:flex; align-items:center; gap:12px; padding:8px 12px; cursor:pointer; transition:background .15s; }
.plist li.on { background:color-mix(in srgb, var(--amber) 14%, transparent); box-shadow:inset 2px 0 0 var(--amber); }
.plist li.grp { cursor:default; padding:12px 12px 4px; font:700 10px var(--mono); letter-spacing:.18em; text-transform:uppercase; color:var(--amber); background:none; box-shadow:none; }
.pl-t { display:grid; min-width:0; } .pl-t > * { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
#dlgInV { width:100%; }
.ed-side { position:sticky; top:86px; max-height:calc(100vh - 100px); overflow-y:auto; overflow-x:hidden; overscroll-behavior:contain; scrollbar-width:thin; }
.ed-side .insp { margin-bottom:0; }
.insp select, .insp input, .insp textarea, .insp pre { max-width:100%; min-width:0; }
.empty-l::before { display:none; }
.addstep { display:inline-flex; align-items:center; gap:10px; margin:8px 0 4px; padding:8px 12px; font:700 10.5px var(--mono); letter-spacing:.12em; text-transform:uppercase; color:var(--amber); background:none; border:1px dashed color-mix(in srgb, var(--amber) 55%, transparent); transition:background .2s, box-shadow .2s; }
.addstep:hover { background:color-mix(in srgb, var(--amber) 10%, transparent); box-shadow:0 0 14px -4px var(--amber); }
.addstep .plus { width:13px; height:13px; font-size:9px; }
@media (max-width:1100px) { .ed-side { position:static; max-height:none; } }

@media (max-width:760px) { .cond { grid-template-columns:1fr; } .edbar { top:0; } .ed-split .routes { margin-left:6px; padding-left:10px; } .ed-split .route { padding:0 8px 4px; } }
`;
