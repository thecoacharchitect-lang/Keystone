/**
 * The dashboard: one page served at /app, talking to the admin API. No data is in the page;
 * the admin token is kept in this browser tab only (sessionStorage) until two-step login lands.
 */
const MARK = `<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path d="M4 29V16a12 12 0 0 1 24 0v13h-6V16a6 6 0 0 0-12 0v13z" fill="#22313a"/><path d="M11.6 1.4h8.8l-1.9 9.6h-5z" fill="#d0893a" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/></svg>`;
const FAVICON = "data:image/svg+xml," + encodeURIComponent(MARK.replace('class="mark" ', 'xmlns="http://www.w3.org/2000/svg" '));

export const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Keystone</title>
<link rel="icon" href="${FAVICON}">
<link rel="stylesheet" href="/app/app.css">
</head>
<body>
<header>
  <a href="#/" class="brand">${MARK}<span>Keystone</span></a>
  <nav>
    <a href="#/">Scenarios</a>
    <a href="#/runs">Runs</a>
    <a href="#/connections">Connections</a>
    <a href="#/secrets">Secrets</a>
  </nav>
  <button id="logout" class="link" hidden>Sign out</button>
</header>
<main id="main"><p class="muted">Loading…</p></main>
<script src="/app/app.js"></script>
</body>
</html>`;

export const CSS = `
:root { --bg:#f5f4f0; --card:#fff; --ink:#22313a; --brand:#d0893a; --muted:#6b716f; --line:#e3e3de; --accent:#0b6e4f; --warn:#a15c00; --bad:#b3261e; --live:#0b6e4f; --shadow:#5b4bb7; --off:#8a8f8d; }
* { box-sizing: border-box; }
body { margin:0; font:15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; background:var(--bg); color:var(--ink); }
header { display:flex; align-items:center; gap:24px; padding:12px 24px; background:var(--card); border-bottom:1px solid var(--line); position:sticky; top:0; z-index:1; }
.brand { display:flex; align-items:center; gap:9px; font-weight:700; font-size:17px; letter-spacing:.01em; color:var(--ink); text-decoration:none; }
.mark { width:26px; height:26px; flex:none; }
.hero { text-align:center; margin-bottom:18px; }
.hero .mark { width:56px; height:56px; }
.hero h1 { font-size:26px; margin-top:8px; }
nav a.on { box-shadow:inset 0 -2px 0 var(--brand); padding-bottom:2px; }
nav { display:flex; gap:16px; flex:1; }
nav a { color:var(--muted); text-decoration:none; }
nav[hidden] { display:flex; visibility:hidden; }
a { color:var(--ink); text-underline-offset:3px; }
a:hover { color:var(--brand); }
.msg a { color:inherit; }
nav a.on { color:var(--ink); font-weight:600; }
main { max-width:1120px; margin:0 auto; padding:24px; }
h1 { font-size:22px; margin:0 0 4px; }
h2 { font-size:16px; margin:28px 0 10px; }
.muted { color:var(--muted); }
.card { background:var(--card); border:1px solid var(--line); border-radius:8px; padding:16px; margin:12px 0; }
table { width:100%; border-collapse:collapse; background:var(--card); border:1px solid var(--line); border-radius:8px; overflow:hidden; }
th, td { text-align:left; padding:9px 12px; border-bottom:1px solid var(--line); vertical-align:top; }
th { font-size:12px; text-transform:uppercase; letter-spacing:.04em; color:var(--muted); font-weight:600; background:#fafaf8; }
tr:last-child td { border-bottom:0; }
td a { color:var(--ink); }
.pill { display:inline-block; padding:1px 8px; border-radius:99px; font-size:12px; font-weight:600; border:1px solid currentColor; }
.live { color:var(--live); } .shadow { color:var(--shadow); } .off { color:var(--off); }
.ok { color:var(--live); } .error { color:var(--bad); } .planned { color:var(--shadow); } .skipped, .running { color:var(--muted); }
button, select, input, textarea { font:inherit; }
button { background:var(--ink); color:#fff; border:0; border-radius:6px; padding:7px 14px; cursor:pointer; }
button.secondary { background:var(--card); color:var(--ink); border:1px solid var(--line); }
button.link { background:none; color:var(--muted); padding:0; }
button:disabled { opacity:.5; cursor:default; }
input, select, textarea { border:1px solid var(--line); border-radius:6px; padding:7px 9px; background:#fff; color:var(--ink); }
textarea { width:100%; min-height:110px; font-family:ui-monospace, Menlo, monospace; font-size:13px; }
.row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
.grid2 { display:grid; grid-template-columns:1fr 1fr; gap:16px; }
@media (max-width:800px) { .grid2 { grid-template-columns:1fr; } header { flex-wrap:wrap; } }
.flow { list-style:none; padding-left:0; margin:0; }
.flow .flow { padding-left:22px; border-left:2px solid var(--line); margin-left:8px; }
.flow li { padding:5px 0; }
.mod { font-family:ui-monospace, Menlo, monospace; font-size:12px; color:var(--muted); }
.filter { font-size:12px; color:var(--warn); }
.route { font-size:12px; color:var(--muted); text-transform:uppercase; letter-spacing:.04em; margin-top:6px; }
pre { background:#fafaf8; border:1px solid var(--line); border-radius:6px; padding:10px; overflow:auto; font-size:12px; max-height:360px; margin:6px 0 0; white-space:pre-wrap; word-break:break-word; }
.msg { padding:10px 12px; border-radius:6px; margin:10px 0; }
.msg.bad { background:#fbeceb; color:var(--bad); }
.msg.good { background:#e8f3ee; color:var(--live); }
.msg.warn { background:#fdf3e4; color:var(--warn); }
details summary { cursor:pointer; }
`;

export const JS = String.raw`
const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const main = $("#main");
let catalog = {};

function token() { return sessionStorage.getItem("adminToken"); }

async function api(path, opts = {}) {
  const res = await fetch("/admin/" + path, { ...opts, headers: { Authorization: "Bearer " + token(), "Content-Type": "application/json", ...(opts.headers || {}) } });
  if (res.status === 401) { sessionStorage.removeItem("adminToken"); route(); throw new Error("Signed out"); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Request failed (" + res.status + ")");
  return body;
}

const when = (t) => (t ? new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—");
const pill = (v) => '<span class="pill ' + esc(v) + '">' + esc(v) + "</span>";
function schedText(s) {
  if (!s) return "—";
  if (s.type === "immediately") return "On event";
  if (s.type === "on-demand") return "When called";
  if (s.type === "daily") return "Daily " + esc(s.time);
  if (s.type === "weekly") return "Weekly (" + (s.days || []).map((d) => "SMTWTFS"[d]).join("") + ") " + esc(s.time);
  if (s.type === "indefinitely") return "Every " + Math.round((s.interval || 0) / 60) + " min";
  if (s.type === "once") return "Once " + when(s.date);
  return esc(s.type);
}
function fail(e) { return '<div class="msg bad">' + esc(e.message || e) + "</div>"; }

function login() {
  main.innerHTML = '<div class="card" style="max-width:420px;margin:60px auto;padding:28px"><div class="hero">' + $(".brand .mark").outerHTML + '<h1>Keystone</h1><p class="muted">Automations for The Coach Architect</p></div><p class="muted">Sign in with the admin token for this environment.</p><form id="f" class="row"><input id="t" type="password" autocomplete="current-password" style="flex:1" required><button>Sign in</button></form></div>';
  $("#f").onsubmit = (e) => { e.preventDefault(); sessionStorage.setItem("adminToken", $("#t").value.trim()); route(); };
}

async function modeSelect(key, mode) {
  return '<select data-mode="' + esc(key) + '">' + ["live", "shadow", "off"].map((m) => '<option value="' + m + '"' + (m === mode ? " selected" : "") + ">" + m + "</option>").join("") + "</select>";
}
function wireModes(root) {
  root.querySelectorAll("select[data-mode]").forEach((sel) => {
    sel.onchange = async () => {
      const key = sel.dataset.mode;
      if (sel.value === "live" && !confirm("Switch " + key.replace("scn:", "") + " live? It will start sending real messages and changes.")) { route(); return; }
      try { await api("modes/" + encodeURIComponent(key), { method: "PUT", body: JSON.stringify({ mode: sel.value }) }); } catch (e) { alert(e.message); route(); }
    };
  });
}

async function scenarios() {
  const list = await api("scenarios");
  let rows = "";
  for (const s of list) {
    rows += "<tr><td><a href=\"#/s/" + esc(s.id) + "\">" + esc(s.name) + "</a><div class=\"mod\">" + esc(s.id) + "</div></td><td>" + (await modeSelect(s.modeKey, s.mode)) + "</td><td>" + schedText(s.schedule) + (s.hook ? '<div class="mod">/hook/' + esc(s.hook) + "</div>" : "") + "</td><td>" + when(s.nextRunAt) + "</td><td>" + s.modules + "</td><td>v" + s.version + (s.makeScenarioId ? '<div class="mod">Make ' + s.makeScenarioId + "</div>" : "") + "</td></tr>";
  }
  main.innerHTML =
    '<div class="row" style="justify-content:space-between"><div><h1>Scenarios</h1><p class="muted">' + list.length + " saved. New and imported scenarios start switched off or in shadow; switch one live only after a test run.</p></div></div>" +
    '<div class="grid2"><div class="card"><h2 style="margin-top:0">New from a description</h2><textarea id="desc" placeholder="e.g. When someone fills the contact form, add them to the Leads sheet and alert me on Telegram."></textarea><div class="row" style="margin-top:8px"><button id="draft">Draft with Claude</button><span id="draftMsg" class="muted"></span></div></div>' +
    '<div class="card"><h2 style="margin-top:0">Import from Make</h2><p class="muted">Copies the blueprint, schedule and webhook. Make keeps running until this one is live.</p><div class="row"><input id="makeId" placeholder="Make scenario id" inputmode="numeric"><label class="row"><input type="checkbox" id="copyData"> copy data store records</label><button id="imp">Import</button></div><div id="impMsg"></div></div></div>' +
    (list.length ? "<table><thead><tr><th>Scenario</th><th>Mode</th><th>Runs</th><th>Next run</th><th>Modules</th><th>Version</th></tr></thead><tbody>" + rows + "</tbody></table>" : '<div class="card muted">No scenarios yet. Import one from Make or draft one above.</div>');
  wireModes(main);
  $("#draft").onclick = async () => {
    const b = $("#draft"); b.disabled = true; $("#draftMsg").textContent = "Drafting… this can take a minute.";
    try { const r = await api("draft", { method: "POST", body: JSON.stringify({ description: $("#desc").value }) }); sessionStorage.setItem("draftNotes", JSON.stringify(r.notes || [])); location.hash = "#/s/" + r.scenario.id; }
    catch (e) { $("#draftMsg").innerHTML = fail(e); } finally { b.disabled = false; }
  };
  $("#imp").onclick = async () => {
    const id = $("#makeId").value.trim(); if (!/^\d+$/.test(id)) return;
    $("#imp").disabled = true; $("#impMsg").innerHTML = '<p class="muted">Importing…</p>';
    try { const r = await api("import/make/" + id + ($("#copyData").checked ? "?data=1" : ""), { method: "POST" }); sessionStorage.setItem("importReport", JSON.stringify(r.report)); location.hash = "#/s/" + r.scenario.id; }
    catch (e) { $("#impMsg").innerHTML = fail(e); } finally { $("#imp").disabled = false; }
  };
}

function flowHtml(flow) {
  return '<ul class="flow">' + flow.map((m) => {
    const doc = catalog[m.module];
    let h = "<li><b>" + m.id + ".</b> " + esc(doc ? doc.title : m.module) + ' <span class="mod">' + esc(m.module) + "</span>";
    if (m.filter) h += '<div class="filter">only if: ' + esc(m.filter.name || JSON.stringify(m.filter.conditions)) + "</div>";
    const preview = m.mapper && (m.mapper.text || m.mapper.url || m.mapper.subject || m.mapper.sheetId || m.mapper.key);
    if (preview) h += '<div class="muted" style="font-size:13px">' + esc(String(preview).slice(0, 140)) + "</div>";
    if (m.routes) h += m.routes.map((r, i) => '<div class="route">Route ' + (i + 1) + "</div>" + flowHtml(r.flow)).join("");
    if (m.onerror && m.onerror.length) h += '<div class="route">If it fails</div>' + flowHtml(m.onerror);
    return h + "</li>";
  }).join("") + "</ul>";
}

function stepsHtml(steps) {
  return "<table><thead><tr><th>#</th><th>Step</th><th>Status</th><th>Detail</th></tr></thead><tbody>" + steps.map((s) =>
    "<tr><td>" + s.seq + "</td><td>" + esc(s.name) + "<div class=\"mod\">" + esc(s.kind) + " · " + s.ms + " ms</div></td><td class=\"" + esc(s.status) + "\">" + esc(s.status) + "</td><td>" +
    (s.error ? '<div class="error">' + esc(s.error) + "</div>" : "") +
    (s.detail !== undefined && s.detail !== null ? "<details><summary>input</summary><pre>" + esc(JSON.stringify(s.detail, null, 2)) + "</pre></details>" : "") +
    (s.output !== undefined && s.output !== null ? "<details><summary>output</summary><pre>" + esc(JSON.stringify(s.output, null, 2)) + "</pre></details>" : "") + "</td></tr>").join("") + "</tbody></table>";
}

async function scenario(id) {
  const [d, runs] = await Promise.all([api("scenarios/" + encodeURIComponent(id)), api("runs?automation=" + encodeURIComponent("scn:" + id) + "&limit=20")]);
  const s = d.scenario, setup = d.setup;
  const notes = JSON.parse(sessionStorage.getItem("draftNotes") || "null"); sessionStorage.removeItem("draftNotes");
  const report = JSON.parse(sessionStorage.getItem("importReport") || "null"); sessionStorage.removeItem("importReport");
  let need = "";
  if (!setup.ready) {
    need = '<div class="msg warn"><b>Before this can run:</b><ul>' +
      setup.unsupportedModules.map((m) => "<li>Module not available yet: " + esc(m) + "</li>").join("") +
      setup.missingConnections.map((c) => '<li>Connection <a href="#/connections?id=' + esc(c) + '">' + esc(c) + "</a> is not set up</li>").join("") +
      setup.missingSecrets.map((n) => '<li>Secret <a href="#/secrets?name=' + esc(n) + '">' + esc(n) + "</a> is not set</li>").join("") + "</ul></div>";
  } else need = '<div class="msg good">Everything it needs is set up.</div>';
  main.innerHTML =
    '<p><a href="#/">← Scenarios</a></p><div class="row" style="justify-content:space-between"><div><h1>' + esc(s.name) + '</h1><p class="muted">' + esc(s.description || "") + "</p></div><div class=\"row\">Mode " + (await modeSelect("scn:" + s.id, d.mode)) + "</div></div>" +
    (notes && notes.length ? '<div class="msg warn"><b>Claude\'s notes on this draft:</b><ul>' + notes.map((n) => "<li>" + esc(n) + "</li>").join("") + "</ul></div>" : "") +
    (report && report.warnings && report.warnings.length ? '<div class="msg warn"><b>From the import:</b><ul>' + report.warnings.map((n) => "<li>" + esc(n) + "</li>").join("") + "</ul></div>" : "") +
    need +
    '<div class="grid2"><div><h2>How it runs</h2><div class="card"><p>' + schedText(s.schedule) + (s.hook ? ' · webhook <span class="mod">/hook/' + esc(s.hook) + "</span>" : "") + (s.relaySecret ? '<br><span class="muted">Until live, calls are passed on to Make.</span>' : "") + "</p><p class=\"muted\">Next run: " + when(s.nextRunAt) + " · version " + s.version + "</p>" + flowHtml(s.blueprint.flow) + "</div></div>" +
    '<div><h2>Test run</h2><div class="card"><p class="muted">The trigger data as JSON (what the webhook or bot would send). Shadow runs read for real but only plan messages and changes.</p><textarea id="payload">{}</textarea><div class="row" style="margin-top:8px"><select id="runMode"><option value="shadow">shadow (safe)</option><option value="live">live</option></select><button id="run">Run now</button></div><div id="runOut"></div></div>' +
    "<h2>Versions</h2><div class=\"card\">" + d.versions.map((v) => "<div>v" + v.version + ' <span class="muted">' + when(v.createdAt) + (v.note ? " · " + esc(v.note) : "") + "</span></div>").join("") + "</div>" +
    "<details><summary>Blueprint (JSON)</summary><pre>" + esc(JSON.stringify(s.blueprint, null, 2)) + "</pre></details></div></div>" +
    "<h2>Recent runs</h2>" + runsTable(runs);
  wireModes(main);
  $("#run").onclick = async () => {
    let payload; try { payload = JSON.parse($("#payload").value || "{}"); } catch { $("#runOut").innerHTML = fail("That is not valid JSON."); return; }
    const mode = $("#runMode").value;
    if (mode === "live" && !confirm("Run live? Messages and changes will really happen.")) return;
    $("#run").disabled = true; $("#runOut").innerHTML = '<p class="muted">Running…</p>';
    try {
      const r = await api("scenarios/" + encodeURIComponent(id) + "/run?mode=" + mode, { method: "POST", body: JSON.stringify(payload) });
      $("#runOut").innerHTML = '<div class="msg ' + (r.status === "ok" ? "good" : "bad") + '">Run ' + esc(r.status) + (r.error ? ": " + esc(r.error) : "") + "</div>" + (r.response ? "<details open><summary>Reply to the caller</summary><pre>" + esc(r.response.status + " " + r.response.body) + "</pre></details>" : "") + stepsHtml(r.steps);
    } catch (e) { $("#runOut").innerHTML = fail(e); } finally { $("#run").disabled = false; }
  };
}

function runsTable(runs) {
  if (!runs.length) return '<div class="card muted">No runs yet.</div>';
  return "<table><thead><tr><th>Started</th><th>Automation</th><th>Mode</th><th>Status</th><th>Error</th></tr></thead><tbody>" + runs.map((r) =>
    '<tr><td><a href="#/r/' + esc(r.id) + '">' + when(r.startedAt) + "</a></td><td>" + esc(r.automationId) + "</td><td>" + pill(r.mode) + '</td><td class="' + esc(r.status) + '">' + esc(r.status) + (r.attempt > 1 ? " (try " + r.attempt + ")" : "") + '</td><td class="error">' + esc((r.error || "").slice(0, 160)) + "</td></tr>").join("") + "</tbody></table>";
}

async function runs(q) {
  const status = q.get("status") || "";
  const list = await api("runs?limit=100" + (status ? "&status=" + status : ""));
  main.innerHTML = '<div class="row" style="justify-content:space-between"><h1>Runs</h1><div class="row"><a href="#/runs">All</a> · <a href="#/runs?status=error">Failed</a></div></div>' + runsTable(list);
}

async function runDetail(id) {
  const d = await api("runs/" + encodeURIComponent(id));
  const back = d.run.automationId.startsWith("scn:") ? "#/s/" + d.run.automationId.slice(4) : "#/runs";
  main.innerHTML = '<p><a href="' + back + '">← Back</a></p><h1>Run ' + esc(d.run.status) + "</h1><p class=\"muted\">" + esc(d.run.automationId) + " · " + pill(d.run.mode) + " · " + when(d.run.startedAt) + (d.run.attempt > 1 ? " · try " + d.run.attempt : "") + "</p>" +
    (d.run.error ? fail(d.run.error) : "") + '<div class="row"><button class="secondary" id="replay">Run this event again in shadow</button></div><div id="replayOut"></div><h2>Steps</h2>' + stepsHtml(d.steps);
  $("#replay").onclick = async () => {
    try { const r = await api("replay/" + d.run.eventId + "?automation=" + encodeURIComponent(d.run.automationId) + "&mode=shadow", { method: "POST" }); location.hash = "#/r/" + r.runId; }
    catch (e) { $("#replayOut").innerHTML = fail(e); }
  };
}

const APPS = {
  telegram: '{"token": "bot token from BotFather"}',
  google: '{"refresh_token": "..."}',
  razorpay: '{"key_id": "...", "key_secret": "..."}',
  whatsapp: '{"token": "permanent access token"}',
  anthropic: '{"api_key": "..."}',
  make: '{"token": "Make API token"}',
  "http-apikey": '{"key": "..."}',
  zoom: '{"account_id": "...", "client_id": "...", "client_secret": "..."}',
};

async function connections(q) {
  const list = await api("connections");
  main.innerHTML = "<h1>Connections</h1><p class=\"muted\">Logins for the apps scenarios use. Stored encrypted; they are never shown again after saving. Imported scenarios refer to Make's connection ids, so use the same id here.</p>" +
    (list.length ? "<table><thead><tr><th>Id</th><th>App</th><th>Label</th></tr></thead><tbody>" + list.map((c) => '<tr><td class="mod">' + esc(c.id) + "</td><td>" + esc(c.app) + "</td><td>" + esc(c.label) + "</td></tr>").join("") + "</tbody></table>" : '<div class="card muted">None yet.</div>') +
    '<h2>Add or replace a connection</h2><form class="card" id="f"><div class="row"><input id="cid" placeholder="id (e.g. Make connection id)" required value="' + esc(q.get("id") || "") + '"><select id="app">' + Object.keys(APPS).map((a) => "<option>" + a + "</option>").join("") + '</select><input id="label" placeholder="label (e.g. TCA bot)" required style="flex:1"></div><p class="muted">Credentials (JSON):</p><textarea id="secret" required></textarea><p class="muted" style="font-size:13px">For apps with a header key (http-apikey) add settings below, e.g. {"header": "Authorization", "prefix": "Bearer"}.</p><textarea id="config" style="min-height:50px">{}</textarea><div class="row" style="margin-top:8px"><button>Save</button><span id="msg"></span></div></form>';
  const hint = () => ($("#secret").placeholder = APPS[$("#app").value]);
  $("#app").onchange = hint; hint();
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const secret = JSON.parse($("#secret").value), config = JSON.parse($("#config").value || "{}");
      await api("connections/" + encodeURIComponent($("#cid").value.trim()), { method: "PUT", body: JSON.stringify({ app: $("#app").value, label: $("#label").value, secret, config }) });
      route();
    } catch (err) { $("#msg").innerHTML = fail(err instanceof SyntaxError ? "Credentials must be valid JSON." : err); }
  };
}

async function secrets(q) {
  const names = await api("secrets");
  main.innerHTML = '<h1>Secrets</h1><p class="muted">Values used in scenarios as {{secret.name}}: tokens inside URLs, webhook addresses, keys. Stored encrypted and never shown again; blanked out in run logs.</p>' +
    '<div class="card">' + (names.length ? names.map((n) => '<span class="pill" style="margin:3px">' + esc(n) + "</span>").join("") : '<span class="muted">None yet.</span>') + "</div>" +
    '<h2>Set a secret</h2><form class="card row" id="f"><input id="n" placeholder="name" pattern="[a-z0-9_]+" required value="' + esc(q.get("name") || "") + '"><input id="v" type="password" placeholder="value" required style="flex:1" autocomplete="off"><button>Save</button><span id="msg"></span></form>';
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("secrets/" + encodeURIComponent($("#n").value.trim()), { method: "PUT", body: JSON.stringify({ value: $("#v").value }) }); route(); }
    catch (err) { $("#msg").innerHTML = fail(err); }
  };
}

async function route() {
  if (!token()) { $("#logout").hidden = true; $("nav").hidden = true; return login(); }
  $("#logout").hidden = false; $("nav").hidden = false;
  const [path, qs] = (location.hash.slice(1) || "/").split("?");
  const q = new URLSearchParams(qs || "");
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + path || (path.startsWith("/s/") && a.getAttribute("href") === "#/")));
  main.innerHTML = '<p class="muted">Loading…</p>';
  try {
    if (!Object.keys(catalog).length) catalog = await api("catalog");
    const parts = path.split("/").filter(Boolean);
    if (!parts.length) await scenarios();
    else if (parts[0] === "s") await scenario(decodeURIComponent(parts[1]));
    else if (parts[0] === "runs") await runs(q);
    else if (parts[0] === "r") await runDetail(parts[1]);
    else if (parts[0] === "connections") await connections(q);
    else if (parts[0] === "secrets") await secrets(q);
    else main.innerHTML = "<p>Not found.</p>";
  } catch (e) { if (token()) main.innerHTML = fail(e); }
}

$("#logout").onclick = () => { sessionStorage.removeItem("adminToken"); route(); };
window.addEventListener("hashchange", route);
route();
`;

const SECURITY = {
  "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};

/** GET /app, /app/app.js, /app/app.css */
export function serveDashboard(path: string[]): Response | null {
  const file = path[1] ?? "";
  if (file === "") return new Response(HTML, { headers: { ...SECURITY, "Content-Type": "text/html; charset=utf-8" } });
  if (file === "app.js") return new Response(JS, { headers: { ...SECURITY, "Content-Type": "text/javascript; charset=utf-8" } });
  if (file === "app.css") return new Response(CSS, { headers: { ...SECURITY, "Content-Type": "text/css; charset=utf-8" } });
  return null;
}
