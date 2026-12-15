/**
 * Keystone's dashboard: one page served at /app, talking to the admin API. No data is in the page;
 * the admin token is kept in this browser tab only (sessionStorage) until two-step login lands.
 * Only the chosen theme is remembered (localStorage). Animations respect "reduce motion".
 *
 * Look: "Living Blueprint". The app is a drawing sheet: each scenario is a track with a station per
 * app, and light pulses run along live (green) and shadow (violet) tracks. Night = blueprint,
 * day = whiteprint.
 */
import { EDITOR_CORE } from "./editor-core";
import { EDITOR_CSS, EDITOR_DIALOGS, EDITOR_JS } from "./editor-ui";
const MARK = `<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path class="a" d="M4 29V16a12 12 0 0 1 24 0v13h-6V16a6 6 0 0 0-12 0v13z"/><path class="k" d="M11.6 1.4h8.8l-1.9 9.6h-5z"/></svg>`;
const FAVICON =
  "data:image/svg+xml," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M4 29V16a12 12 0 0 1 24 0v13h-6V16a6 6 0 0 0-12 0v13z" fill="#0b2a4a" stroke="#6fa8ff" stroke-width="1"/><path d="M11.6 1.4h8.8l-1.9 9.6h-5z" fill="#ffc46b"/></svg>`,
  );

const ic = (p: string) =>
  `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">${p}</svg>`;
const ICONS: Record<string, string> = {
  flow: ic('<path d="M3 7h5l3 5h10M8 7l3-0M11 12l3 5h7"/><rect x="2" y="5" width="4" height="4"/><rect x="18" y="10" width="4" height="4"/><rect x="18" y="15" width="4" height="4"/>'),
  runs: ic('<path d="M3 12h4l3-8 4 16 3-8h4"/>'),
  plug: ic('<path d="M9 7V3M15 7V3M7 7h10v4a5 5 0 0 1-10 0zM12 16v5"/>'),
  key: ic('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3M15 8l2 2"/>'),
  search: ic('<circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/>'),
  sun: ic('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>'),
  moon: ic('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>'),
  out: ic('<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>'),
  bolt: ic('<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>'),
  clock: ic('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  next: ic('<path d="M5 12h12M13 6l6 6-6 6"/>'),
  spark: ic('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>'),
  download: ic('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  alert: ic('<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>'),
  check: ic('<path d="M5 12.5l4.5 4.5L19 7"/>'),
  back: ic('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
  play: ic('<path d="M7 5l12 7-12 7z"/>'),
  filter: ic('<path d="M4 5h16l-6 7v6l-4 2v-8z"/>'),
  lock: ic('<rect x="5" y="11" width="14" height="10"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  replay: ic('<path d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4"/>'),
  steps: ic('<rect x="4" y="4" width="6" height="6"/><rect x="14" y="14" width="6" height="6"/><path d="M10 7h4a3 3 0 0 1 3 3v4"/>'),
};

export const HTML = `<!DOCTYPE html>
<html lang="en" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Keystone</title>
<link rel="icon" href="${FAVICON}">
<link rel="stylesheet" href="/app/app.css">
</head>
<body class="out">
<div class="paper" aria-hidden="true"><i class="gx"></i><i class="gy"></i></div>
<div class="scan" aria-hidden="true"></div>
<span class="cross c1" aria-hidden="true"></span><span class="cross c2" aria-hidden="true"></span>
<aside class="rail">
  <a href="#/" class="brand" title="Keystone">${MARK}</a>
  <nav>
    <span class="ind"></span>
    <a href="#/">${ICONS.flow}<span>Scenarios</span></a>
    <a href="#/runs">${ICONS.runs}<span>Runs</span></a>
    <a href="#/connections">${ICONS.plug}<span>Connect</span></a>
    <a href="#/secrets">${ICONS.key}<span>Secrets</span></a>
  </nav>
  <div class="rail-foot">
    <button class="rail-btn" id="palBtn" type="button" title="Jump to (Ctrl K)">${ICONS.search}<span>Ctrl K</span></button>
    <button class="rail-btn" id="theme" type="button"><span id="themeIc"></span><span id="themeTx"></span></button>
    <button class="rail-btn" id="logout" type="button" title="Sign out">${ICONS.out}<span>Exit</span></button>
  </div>
</aside>
<main id="main"></main>
<div id="toasts" aria-live="polite"></div>
<dialog id="dlg"><p class="kicker">Confirm</p><h3 id="dlgT"></h3><p id="dlgB"></p><div class="row end"><button type="button" class="ghost" id="dlgN">Cancel</button><button type="button" class="primary go" id="dlgY"></button></div></dialog>
<dialog id="pal"><div class="pal-in">${ICONS.search}<input id="palQ" placeholder="Jump to a scenario or page" autocomplete="off"><kbd>Esc</kbd></div><ul id="palL"></ul></dialog>
${EDITOR_DIALOGS}
<script src="/app/app.js"></script>
</body>
</html>`;

export const CSS = `
:root { color-scheme:dark; --bg:#071a2e; --panel:rgba(9,32,56,.72); --solid:#0a2238; --ink:#e8f2ff; --muted:#8fb0d2; --dim:#5d7fa3; --line:rgba(150,200,255,.16); --line-2:rgba(150,200,255,.36); --grid:rgba(150,200,255,.12); --grid-2:rgba(150,200,255,.045); --amber:#ffc46b; --amber-ink:#1d1300; --live:#6dffc1; --shadow:#b9a8ff; --off:#5f7c9c; --bad:#ff7a7a; --scan:rgba(255,196,107,.06); --mono:ui-monospace,"JetBrains Mono","SF Mono",SFMono-Regular,Menlo,Consolas,monospace; --ease:cubic-bezier(.2,.8,.2,1); --spring:cubic-bezier(.3,1.5,.5,1); }
[data-theme=light] { color-scheme:light; --bg:#f3f0e6; --panel:rgba(251,250,244,.82); --solid:#fbfaf4; --ink:#12315a; --muted:#44628a; --dim:#7d93b0; --line:rgba(18,49,90,.14); --line-2:rgba(18,49,90,.32); --grid:rgba(18,49,90,.1); --grid-2:rgba(18,49,90,.04); --amber:#c4680f; --amber-ink:#fff; --live:#0d8a58; --shadow:#6a4fd0; --off:#8ea0b6; --bad:#c4372c; --scan:rgba(196,104,15,.05); }
* { box-sizing:border-box; }
html, body { margin:0; }
body { font:14px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, sans-serif; color:var(--ink); background:var(--bg); min-height:100vh; display:grid; grid-template-columns:88px minmax(0,1fr); -webkit-font-smoothing:antialiased; transition:background .4s; }
body.out { grid-template-columns:1fr; }
body.out .rail { display:none; }

/* the drawing sheet */
.paper { position:fixed; inset:0; z-index:-1; pointer-events:none; background-image:linear-gradient(var(--grid) 1px,transparent 1px),linear-gradient(90deg,var(--grid) 1px,transparent 1px),linear-gradient(var(--grid-2) 1px,transparent 1px),linear-gradient(90deg,var(--grid-2) 1px,transparent 1px); background-size:120px 120px,120px 120px,24px 24px,24px 24px; animation:gridIn 1.4s var(--ease) both; }
@keyframes gridIn { from { opacity:0; transform:scale(1.04); } }
.paper i { position:absolute; background:var(--amber); opacity:0; transition:opacity .4s; }
.paper .gx { left:0; right:0; top:0; height:1px; } .paper .gy { top:0; bottom:0; left:0; width:1px; }
body.guides .paper i { opacity:.11; }
.scan { position:fixed; left:0; right:0; top:-200px; height:180px; z-index:-1; pointer-events:none; background:linear-gradient(transparent, var(--scan), transparent); animation:scan 9s linear infinite 1.5s; }
@keyframes scan { to { transform:translateY(calc(100vh + 220px)); } }
.cross { position:fixed; z-index:6; width:14px; height:14px; pointer-events:none; animation:crossIn .9s var(--spring) both .3s; }
.cross::before, .cross::after { content:""; position:absolute; background:var(--amber); }
.cross::before { left:6px; top:0; width:1.5px; height:14px; } .cross::after { top:6px; left:0; height:1.5px; width:14px; }
.c1 { right:10px; top:10px; } .c2 { right:10px; bottom:10px; }
@keyframes crossIn { from { opacity:0; transform:rotate(-90deg) scale(.3); } }

/* rail */
.rail { position:sticky; top:0; height:100vh; z-index:5; display:flex; flex-direction:column; align-items:center; gap:10px; padding:18px 0; border-right:1px solid var(--line-2); background:var(--panel); backdrop-filter:blur(10px); -webkit-backdrop-filter:blur(10px); }
.brand { display:grid; place-items:center; width:48px; height:48px; margin-bottom:10px; color:var(--ink); }
.mark { width:34px; height:34px; overflow:visible; }
.mark .a { fill:none; stroke:currentColor; stroke-width:1.3; }
.mark .k { fill:var(--amber); transform-box:fill-box; transform-origin:50% 100%; }
.brand:hover .mark .k { animation:bob .7s var(--spring); }
@keyframes bob { 35% { transform:translateY(-4px) rotate(-6deg); } }
nav { position:relative; display:flex; flex-direction:column; gap:8px; }
nav a, .rail-btn { position:relative; z-index:1; display:flex; flex-direction:column; align-items:center; gap:5px; width:66px; padding:9px 0 7px; color:var(--muted); text-decoration:none; font:600 9px/1 var(--mono); letter-spacing:.1em; text-transform:uppercase; transition:color .25s; animation:drop .6s var(--spring) both; }
nav a:nth-of-type(1) { animation-delay:.25s; } nav a:nth-of-type(2) { animation-delay:.32s; } nav a:nth-of-type(3) { animation-delay:.39s; } nav a:nth-of-type(4) { animation-delay:.46s; }
@keyframes drop { from { opacity:0; transform:translateY(-12px); } }
nav a:hover, .rail-btn:hover { color:var(--ink); }
nav a.on { color:var(--amber); }
nav a .ic, .rail-btn .ic { width:20px; height:20px; transition:transform .35s var(--spring); }
nav a:hover .ic, .rail-btn:hover .ic { transform:scale(1.12); }
.ind { position:absolute; left:0; top:0; width:66px; height:56px; opacity:0; border:1px solid var(--amber); box-shadow:0 0 18px color-mix(in srgb, var(--amber) 30%, transparent); transition:transform .55s var(--spring), height .3s var(--ease), opacity .25s; pointer-events:none; }
.ind::after { content:""; position:absolute; inset:-5px; border:1px dashed color-mix(in srgb, var(--amber) 45%, transparent); animation:spin 14s linear infinite; }
@keyframes spin { to { transform:rotate(360deg); } }
.rail-foot { margin-top:auto; display:flex; flex-direction:column; gap:4px; }
.rail-btn { background:none; border:0; cursor:pointer; animation:none; }
#themeIc { display:inline-flex; transition:transform .5s var(--spring); }
#theme:hover #themeIc { transform:rotate(-25deg); }
kbd { font:11px var(--mono); padding:2px 6px; border:1px solid var(--line-2); color:var(--dim); }
.ic { width:18px; height:18px; flex:none; }

/* page */
main { min-width:0; width:100%; max-width:1380px; padding:34px clamp(20px,4vw,56px) 90px; view-transition-name:page; }
html.vt-theme main { view-transition-name:none; }
main.enter > * { animation:rise .5s var(--ease) both; }
.reveal { animation:rise .6s var(--ease) both; animation-delay:calc(var(--i,0) * 55ms + 250ms); }
@keyframes rise { from { opacity:0; transform:translateY(10px); } }
::view-transition-old(page) { animation:vt-out .22s ease both; }
::view-transition-new(page) { animation:vt-in .5s var(--ease) both; }
@keyframes vt-out { to { opacity:0; transform:translateY(-10px); filter:blur(4px); } }
@keyframes vt-in { from { opacity:0; transform:translateY(10px); } }
html.vt-theme::view-transition-old(root), html.vt-theme::view-transition-new(root) { animation:none; mix-blend-mode:normal; }

.kicker { margin:0 0 6px; font:600 11px var(--mono); letter-spacing:.24em; text-transform:uppercase; color:var(--amber); }
h1 { margin:0; font:700 44px/1.02 var(--mono); letter-spacing:-.04em; text-transform:uppercase; }
h1.long { font:700 30px/1.15 ui-sans-serif, system-ui, sans-serif; letter-spacing:-.02em; text-transform:none; }
.type span { display:inline-block; white-space:pre; animation:type .5s var(--ease) both; animation-delay:calc(var(--i) * 32ms + 80ms); }
@keyframes type { from { opacity:0; transform:translateY(14px); } }
h2 { margin:34px 0 12px; font:600 11.5px var(--mono); letter-spacing:.2em; text-transform:uppercase; color:var(--muted); display:flex; align-items:center; gap:12px; }
h2::after { content:""; flex:1; height:1px; background:var(--line); }
.muted { color:var(--muted); } .dim { color:var(--dim); } .small { font-size:12.5px; }
.mono { font-family:var(--mono); font-size:12px; }
a { color:var(--ink); text-underline-offset:3px; text-decoration-color:var(--line-2); transition:color .2s; }
a:hover { color:var(--amber); }
.page-h { display:flex; justify-content:space-between; align-items:flex-end; gap:28px; flex-wrap:wrap; }
.page-h p.muted { margin:10px 0 0; max-width:72ch; }
.dimline { display:flex; align-items:center; gap:10px; margin:16px 0 26px; font:11px var(--mono); letter-spacing:.06em; color:var(--dim); text-transform:uppercase; }
.dimline i { flex:1; height:1px; position:relative; background:var(--line-2); transform-origin:left; animation:draw 1.2s var(--ease) both .35s; }
.dimline i::before, .dimline i::after { content:""; position:absolute; top:-4px; width:1px; height:9px; background:var(--line-2); }
.dimline i::before { left:0; } .dimline i::after { right:0; }
@keyframes draw { from { transform:scaleX(0); } }
.row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
.row.end { justify-content:flex-end; } .row.between { justify-content:space-between; }

/* drawn panels with corner marks */
.panel { position:relative; padding:18px; background:var(--panel); border:1px solid var(--line); }
.panel::before, .panel::after { content:""; position:absolute; width:9px; height:9px; border:1.5px solid var(--amber); opacity:.8; pointer-events:none; }
.panel::before { left:-1px; top:-1px; border-right:0; border-bottom:0; } .panel::after { right:-1px; bottom:-1px; border-left:0; border-top:0; }
button { font:inherit; cursor:pointer; border:0; border-radius:0; }
.primary, .secondary, .ghost { display:inline-flex; align-items:center; gap:8px; padding:10px 16px; font:700 12px var(--mono); letter-spacing:.08em; text-transform:uppercase; text-decoration:none; transition:transform .25s var(--spring), box-shadow .25s, background .25s, color .2s; }
.primary { position:relative; overflow:hidden; color:var(--amber-ink); background:var(--amber); box-shadow:0 0 0 0 var(--amber); }
.primary::after { content:""; position:absolute; inset:0; background:linear-gradient(110deg, transparent 30%, rgba(255,255,255,.45) 50%, transparent 70%); transform:translateX(-120%); transition:transform .8s var(--ease); }
.primary:hover::after { transform:translateX(120%); }
.primary:hover { box-shadow:0 0 22px -4px var(--amber); }
.primary:hover, .secondary:hover, .ghost:hover { transform:translateY(-1px); }
.primary:active, .secondary:active, .ghost:active { transform:scale(.97); }
.secondary { color:var(--ink); background:transparent; box-shadow:inset 0 0 0 1px var(--line-2); }
.secondary:hover { box-shadow:inset 0 0 0 1px var(--amber); color:var(--amber); }
.ghost { color:var(--muted); background:transparent; box-shadow:inset 0 0 0 1px var(--line); }
.ghost:hover { color:var(--ink); }
.go { background:var(--live); color:#03140c; }
.go:hover { box-shadow:0 0 22px -4px var(--live); }
button:disabled { opacity:.55; cursor:default; transform:none; }
.wide { width:100%; justify-content:center; padding:13px; }
.arrow { transition:transform .3s var(--spring); }
.primary:hover .arrow { transform:translateX(4px); }
input, select, textarea { font:inherit; color:var(--ink); background:color-mix(in srgb, var(--solid) 70%, transparent); border:1px solid var(--line-2); border-radius:0; padding:9px 12px; outline:none; transition:border-color .2s, box-shadow .25s; }
input:focus, select:focus, textarea:focus { border-color:var(--amber); box-shadow:0 0 0 3px color-mix(in srgb, var(--amber) 16%, transparent); }
textarea { width:100%; min-height:120px; resize:vertical; font-family:var(--mono); font-size:12.5px; line-height:1.55; }
::placeholder { color:var(--dim); }
.check { display:flex; gap:8px; align-items:center; color:var(--muted); font-size:12.5px; }
.check input { accent-color:var(--amber); }

/* sign in: the mark is drafted, then the keystone drops in */
.login { min-height:calc(100vh - 130px); display:grid; place-items:center; }
.login-card { position:relative; width:min(440px,100%); padding:38px 36px 30px; text-align:center; background:var(--panel); border:1px solid var(--line-2); animation:rise .8s var(--ease) both .1s; }
.login-card .kicker { text-align:left; }
.hero { width:132px; height:132px; overflow:visible; margin:6px auto 0; display:block; }
.hero .cc { fill:none; stroke:var(--line-2); stroke-width:.25; stroke-dasharray:.8 .8; animation:fadeIn .8s ease both .2s; }
.hero .dl { stroke:var(--dim); stroke-width:.2; animation:fadeIn .6s ease both .9s; }
.hero .a { fill:none; stroke:var(--ink); stroke-width:.55; stroke-dasharray:1; stroke-dashoffset:1; animation:drawL 1.4s var(--ease) forwards .35s; }
.hero .k { fill:var(--amber); transform-box:fill-box; transform-origin:50% 100%; animation:dropK .9s var(--spring) both 1.5s, glowK 3.4s ease-in-out infinite 2.6s; }
@keyframes drawL { to { stroke-dashoffset:0; } }
@keyframes fadeIn { from { opacity:0; } }
@keyframes dropK { from { opacity:0; transform:translateY(-30px) rotate(-12deg); } 60% { opacity:1; } }
@keyframes glowK { 50% { filter:drop-shadow(0 0 6px var(--amber)); } }
.wordmark { margin:12px 0 4px; font-size:34px; }
.login form { margin-top:24px; text-align:left; display:grid; gap:14px; }
.field { display:grid; gap:6px; font:600 10.5px var(--mono); letter-spacing:.14em; text-transform:uppercase; color:var(--muted); }
.field input, .field textarea { font:14px ui-sans-serif, system-ui, sans-serif; letter-spacing:0; text-transform:none; }
.fine { font:11px var(--mono); color:var(--dim); margin:18px 0 0; }
.shake { animation:shake .45s var(--ease); }
@keyframes shake { 20%, 60% { transform:translateX(-7px); } 40%, 80% { transform:translateX(7px); } }

/* title block (bottom-right of every real drawing) */
.tblock { min-width:360px; border:1.5px solid var(--line-2); background:var(--panel); font:10.5px var(--mono); letter-spacing:.06em; color:var(--dim); text-transform:uppercase; animation:rise .8s var(--ease) both .5s; }
.tblock > div { display:flex; border-top:1px solid var(--line); } .tblock > div:first-child { border-top:0; }
.tblock span { flex:1; padding:6px 10px; border-left:1px solid var(--line); } .tblock span:first-child { border-left:0; }
.tblock b { display:block; color:var(--ink); font-size:13px; letter-spacing:.02em; font-variant-numeric:tabular-nums; }
.tblock .tt b { color:var(--amber); font-size:14px; letter-spacing:.14em; }
.tblock .live b { color:var(--live); } .tblock .shadow b { color:var(--shadow); }

/* draft and import */
.draft { position:relative; padding:14px 18px; border:1px dashed var(--amber); background:color-mix(in srgb, var(--amber) 4%, transparent); }
.draft.busy { border-style:solid; border-color:transparent; background-image:linear-gradient(90deg, var(--amber) 50%, transparent 50%), linear-gradient(90deg, var(--amber) 50%, transparent 50%), linear-gradient(0deg, var(--amber) 50%, transparent 50%), linear-gradient(0deg, var(--amber) 50%, transparent 50%); background-repeat:repeat-x, repeat-x, repeat-y, repeat-y; background-size:12px 1px, 12px 1px, 1px 12px, 1px 12px; background-position:0 0, 0 100%, 0 0, 100% 0; animation:ants .6s linear infinite; }
@keyframes ants { to { background-position:12px 0, -12px 100%, 0 -12px, 100% 12px; } }
.draft-h { display:flex; align-items:center; gap:12px; flex-wrap:wrap; }
.draft-h b { font:700 12px var(--mono); letter-spacing:.14em; color:var(--amber); }
.draft textarea { border:0; background:transparent; padding:8px 0 4px; min-height:56px; font:15px/1.5 ui-sans-serif, system-ui, sans-serif; resize:none; box-shadow:none; }
.draft textarea:focus { box-shadow:none; }
.draft textarea::placeholder { color:var(--muted); }
.importl { display:flex; align-items:center; gap:12px; flex-wrap:wrap; margin-top:10px; padding:10px 0; border-bottom:1px solid var(--line); }
.importl b { font:700 11px var(--mono); letter-spacing:.14em; color:var(--muted); }
.importl input[type=text], .importl #makeId { width:180px; padding:7px 10px; }
.importl #impMsg { flex-basis:100%; }
.importl #impMsg:empty { display:none; }
.build { display:inline-flex; gap:3px; align-items:flex-end; height:14px; vertical-align:-2px; margin-right:8px; }
.build i { width:6px; height:6px; background:var(--amber); transform:rotate(45deg); animation:stack 1.2s var(--spring) infinite; }
.build i:nth-child(2) { animation-delay:.15s; } .build i:nth-child(3) { animation-delay:.3s; }
@keyframes stack { 0%, 100% { transform:rotate(45deg) translateY(0); } 30% { transform:rotate(45deg) translate(-6px,-6px); } }

.toolbar { display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; margin:22px 0 6px; }
.chips { display:inline-flex; border:1px solid var(--line-2); }
.chip { position:relative; padding:7px 14px; background:none; color:var(--muted); font:600 11px var(--mono); letter-spacing:.12em; text-transform:uppercase; text-decoration:none; transition:background .25s, color .2s; border-left:1px solid var(--line); }
.chip:first-child { border-left:0; }
.chip:hover { color:var(--ink); }
.chip.on { color:var(--amber-ink); background:var(--amber); }
.search { display:flex; align-items:center; gap:8px; padding:0 12px; border:1px solid var(--line-2); color:var(--dim); transition:border-color .2s; }
.search:focus-within { border-color:var(--amber); }
.search input { border:0; background:none; padding:8px 0; width:220px; box-shadow:none; }
.search input:focus { box-shadow:none; }

/* scenario tracks */
.tracks { display:grid; }
.track { position:relative; display:grid; grid-template-columns:minmax(220px,330px) minmax(0,1fr) 64px auto; align-items:center; gap:22px; padding:11px 10px; margin:0 -10px; border-bottom:1px solid var(--line); cursor:pointer; transition:background .3s; }
.track { animation:rise .6s var(--ease) both; animation-delay:calc(var(--i,0) * 55ms + 300ms); }
.track:hover { background:linear-gradient(90deg, color-mix(in srgb, var(--amber) 8%, transparent), transparent 80%); }
.track[hidden] { display:none; }
.t-nm { display:flex; gap:12px; align-items:center; min-width:0; }
.t-tx { min-width:0; }
.t-name { display:block; font-weight:620; font-size:14.5px; text-decoration:none; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.t-sub { display:block; margin-top:2px; font:10.5px var(--mono); letter-spacing:.06em; text-transform:uppercase; color:var(--dim); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.mtag { flex:none; width:62px; text-align:center; padding:3px 0; font:700 9.5px var(--mono); letter-spacing:.12em; text-transform:uppercase; border:1px solid currentColor; color:var(--off); transition:color .3s; }
.mtag.live { color:var(--live); } .mtag.shadow { color:var(--shadow); }
.line { position:relative; height:36px; }
.line::before { content:""; position:absolute; left:0; right:0; top:50%; height:2px; margin-top:-1px; background:var(--line-2); transform-origin:left; animation:draw 1.1s var(--ease) both; animation-delay:calc(var(--i,0) * 55ms + 350ms); }
.track[data-mode=off] .line::before { background:repeating-linear-gradient(90deg, var(--off) 0 6px, transparent 6px 12px); opacity:.7; }
.line .badge { position:absolute; top:50%; margin:-14px 0 0 -14px; animation:pop .5s var(--spring) both; animation-delay:calc(var(--i,0) * 55ms + var(--j,0) * 70ms + 650ms); }
.track[data-mode=off] .line .badge { --c:var(--off) !important; opacity:.7; }
.pulse { position:absolute; top:50%; left:0; width:52px; height:4px; margin-top:-2px; pointer-events:none; opacity:0; will-change:transform; }
.track[data-mode=live] .pulse { opacity:1; background:linear-gradient(90deg, transparent, var(--live)); box-shadow:0 0 14px var(--live); }
.track[data-mode=shadow] .pulse.p1 { opacity:.8; background:linear-gradient(90deg, transparent, var(--shadow)); }
.track.surge .line::before { animation:surge .9s var(--ease); }
@keyframes surge { 30% { background:var(--live); box-shadow:0 0 16px var(--live); } }
.cnt { font:600 10px var(--mono); letter-spacing:.1em; color:var(--dim); text-align:right; text-transform:uppercase; }
.cnt b { display:block; color:var(--ink); font-size:17px; letter-spacing:0; }
.empty { text-align:center; padding:56px 20px; color:var(--muted); }

/* app stations: a diamond with two letters */
.badge { --c:#a9b8cc; position:relative; display:inline-grid; place-items:center; flex:none; width:28px; height:28px; color:var(--c); font:700 9.5px/1 var(--mono); }
.badge::before { content:""; position:absolute; inset:4px; border:1.5px solid var(--c); background:var(--bg); transform:rotate(45deg); transition:background .25s, box-shadow .25s; }
.badge > span { position:relative; }
.badge.hot::before { background:var(--c); box-shadow:0 0 16px var(--c); }
.badge.hot { color:var(--bg); }
@keyframes pop { from { transform:scale(0) rotate(-45deg); } }

/* off / shadow / live switch */
.seg { position:relative; display:inline-grid; grid-template-columns:repeat(3,1fr); border:1px solid var(--line-2); isolation:isolate; }
.seg button { position:relative; z-index:1; padding:6px 11px; background:none; color:var(--muted); font:700 10px var(--mono); letter-spacing:.1em; text-transform:uppercase; transition:color .3s; }
.seg button:hover { color:var(--ink); }
.seg .thumb { position:absolute; z-index:0; top:0; bottom:0; left:0; width:calc(100% / 3); background:var(--off); transition:transform .5s var(--spring), background .35s, box-shadow .35s; }
.seg[data-v=shadow] .thumb { transform:translateX(100%); background:var(--shadow); box-shadow:0 0 16px -4px var(--shadow); }
.seg[data-v=live] .thumb { transform:translateX(200%); background:var(--live); box-shadow:0 0 16px -4px var(--live); }
.seg[data-v=off] button[data-v=off], .seg[data-v=shadow] button[data-v=shadow] { color:#fff; }
.seg[data-v=live] button[data-v=live] { color:#03140c; }
.mode-big .seg button { padding:9px 18px; font-size:11px; }

.back { display:inline-flex; align-items:center; gap:6px; margin-bottom:14px; color:var(--muted); font:600 11px var(--mono); letter-spacing:.12em; text-transform:uppercase; text-decoration:none; }
.back .ic { width:16px; height:16px; transition:transform .3s var(--spring); }
.back:hover .ic { transform:translateX(-4px); }
.meta { display:flex; gap:6px; flex-wrap:wrap; }
.tag { display:inline-flex; align-items:center; gap:6px; padding:3px 9px; font:11px var(--mono); letter-spacing:.04em; color:var(--muted); border:1px solid var(--line); }
.tag .ic { width:13px; height:13px; }
.notice { margin-bottom:16px; border-color:color-mix(in srgb, var(--amber) 40%, transparent); }
.notice ul { margin:8px 0 0; padding-left:20px; }
.ready { margin-bottom:6px; }
.ready-h { display:flex; align-items:center; gap:10px; }
.ready.warn { border-color:color-mix(in srgb, var(--amber) 45%, transparent); }
.ready.warn .ready-h .ic { color:var(--amber); }
.ready.ok { display:flex; align-items:center; gap:10px; border-color:color-mix(in srgb, var(--live) 40%, transparent); }
.ready.ok .ic { color:var(--live); }
.checklist { list-style:none; margin:12px 0 0; padding:0; display:grid; gap:6px; }
.checklist li { display:flex; align-items:center; gap:10px; padding:7px 10px; border:1px dashed var(--line-2); animation:rise .5s var(--ease) both; animation-delay:calc(var(--i) * 70ms + 300ms); }
.checklist li::before { content:""; flex:none; width:10px; height:10px; border:1.5px solid var(--amber); transform:rotate(45deg); }
.split { display:grid; grid-template-columns:minmax(0,1.35fr) minmax(0,1fr); gap:24px; align-items:start; }
.sticky { position:sticky; top:20px; }
.h2-in { margin-top:0; }

/* pipeline: a vertical track that draws downwards */
.pipe-l { list-style:none; margin:0; padding:0; position:relative; }
.pipe-l::before { content:""; position:absolute; left:13px; top:14px; bottom:14px; width:2px; background:var(--line-2); transform-origin:top; animation:drawY 1.2s var(--ease) both .3s; }
@keyframes drawY { from { transform:scaleY(0); } }
.pipe-l > .spark { position:absolute; left:11px; top:0; width:6px; height:48px; margin-top:-24px; background:linear-gradient(transparent, var(--amber)); box-shadow:0 0 12px var(--amber); pointer-events:none; opacity:0; }
.node { position:relative; display:grid; grid-template-columns:28px minmax(0,1fr); gap:12px; padding:7px 0; animation:rise .5s var(--ease) both; animation-delay:calc(var(--n,0) * 40ms + 350ms); }
.node > .badge { z-index:1; }
.nt { display:flex; gap:8px; align-items:baseline; font-weight:600; }
.nid { font:600 11px var(--mono); color:var(--dim); }
.preview { font-size:12.5px; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.fchip { display:inline-flex; gap:6px; align-items:center; margin-top:4px; padding:2px 8px; font:11px var(--mono); color:var(--amber); border:1px dashed color-mix(in srgb, var(--amber) 55%, transparent); }
.fchip .ic { width:12px; height:12px; }
.routes { grid-column:1 / -1; display:grid; gap:8px; margin:6px 0 4px 13px; padding-left:24px; border-left:1px dashed var(--line-2); }
.route { border:1px solid var(--line); padding:0 12px 4px; background:color-mix(in srgb, var(--solid) 40%, transparent); }
.route > summary { list-style:none; display:flex; justify-content:space-between; gap:10px; padding:9px 0; cursor:pointer; font:700 10.5px var(--mono); letter-spacing:.14em; text-transform:uppercase; color:var(--muted); }
.route > summary::-webkit-details-marker { display:none; }
.route > summary .dim { text-transform:none; letter-spacing:0; font-weight:500; }
.chev { display:inline-block; margin-right:6px; transition:transform .3s var(--spring); }
.route[open] > summary .chev { transform:rotate(90deg); }
.route.err { border-color:color-mix(in srgb, var(--bad) 35%, transparent); }
.route.err > summary { color:var(--bad); }
.node.st-ok > .badge { --c:var(--live) !important; } .node.st-planned > .badge { --c:var(--shadow) !important; } .node.st-error > .badge { --c:var(--bad) !important; }
.node.st-ok > .badge::before, .node.st-planned > .badge::before, .node.st-error > .badge::before { background:var(--c); box-shadow:0 0 18px var(--c); }
.node.st-ok > .badge, .node.st-planned > .badge, .node.st-error > .badge { color:var(--bg); animation:pop2 .55s var(--spring); }
.node.st-skipped > .badge { opacity:.35; }
@keyframes pop2 { 40% { transform:scale(1.35); } }

.result { display:flex; align-items:center; gap:10px; margin-top:16px; padding:11px 14px; font:700 12px var(--mono); letter-spacing:.06em; border:1px solid currentColor; animation:rise .4s var(--ease) both; }
.result.ok { color:var(--live); } .result.bad { color:var(--bad); }
.steps { list-style:none; margin:14px 0 0; padding:0; }
.step { position:relative; display:grid; grid-template-columns:16px minmax(0,1fr); gap:12px; padding:8px 0; }
.step::before { content:""; position:absolute; left:7px; top:24px; bottom:-8px; width:2px; background:var(--line); }
.step:last-child::before { display:none; }
.sdot { position:relative; z-index:1; width:12px; height:12px; margin:5px 2px 0; transform:rotate(45deg); border:1.5px solid var(--off); background:var(--bg); }
.step.ok .sdot { border-color:var(--live); background:var(--live); box-shadow:0 0 10px var(--live); }
.step.planned .sdot { border-color:var(--shadow); background:var(--shadow); box-shadow:0 0 10px var(--shadow); }
.step.error .sdot { border-color:var(--bad); background:var(--bad); }
.sb b { font-weight:600; word-break:break-word; }
.bar { height:2px; margin-top:6px; background:var(--line); overflow:hidden; }
.bar i { display:block; height:100%; background:var(--amber); transform-origin:left; animation:draw .9s var(--ease) both; animation-delay:calc(var(--i,0) * 45ms + 300ms); }
.err-t { margin-top:6px; color:var(--bad); font-size:13px; }
details > summary { cursor:pointer; }
.sb details > summary, .panel > details > summary { color:var(--muted); font:11px var(--mono); letter-spacing:.08em; text-transform:uppercase; margin-top:6px; }
pre { margin:8px 0 0; padding:12px; max-height:380px; overflow:auto; border:1px solid var(--line); background:color-mix(in srgb, var(--solid) 80%, transparent); font:12px var(--mono); white-space:pre-wrap; word-break:break-word; }
.msg { margin:12px 0; padding:10px 14px; border:1px solid currentColor; font-size:13.5px; animation:rise .4s var(--ease) both; }
.msg.bad { color:var(--bad); } .msg.warn { color:var(--amber); } .msg.good { color:var(--live); }

.table { width:100%; border-collapse:collapse; }
.table th, .table td { text-align:left; padding:11px 12px; border-bottom:1px solid var(--line); vertical-align:middle; }
.table th { font:600 10px var(--mono); text-transform:uppercase; letter-spacing:.16em; color:var(--dim); border-bottom:1px solid var(--line-2); }
.table tbody tr { position:relative; transition:background .2s; }
.table tbody tr:hover { background:color-mix(in srgb, var(--amber) 6%, transparent); }
.table td.err-c { color:var(--bad); font-size:13px; }
.table td:first-child a { font:12.5px var(--mono); text-decoration:none; }
.pill { display:inline-flex; align-items:center; gap:6px; padding:2px 8px; font:700 9.5px var(--mono); letter-spacing:.12em; text-transform:uppercase; color:var(--muted); border:1px solid var(--line-2); white-space:nowrap; }
.pill.live, .pill.ok { color:var(--live); border-color:currentColor; }
.pill.shadow, .pill.planned { color:var(--shadow); border-color:currentColor; }
.pill.error { color:var(--bad); border-color:currentColor; }
.versions { list-style:none; margin:0; padding:0; display:grid; gap:8px; }
.versions li { display:flex; gap:10px; align-items:center; }
.vtag { padding:2px 7px; font:700 11px var(--mono); color:var(--amber); border:1px solid currentColor; }

.conns { display:grid; grid-template-columns:repeat(auto-fill, minmax(260px,1fr)); gap:14px; }
.conn { display:flex; gap:12px; align-items:center; }
.form { display:grid; gap:12px; }
.form .row input { flex:1; min-width:160px; }
.secret { display:inline-flex; align-items:center; gap:6px; margin:4px; padding:5px 11px; font:12.5px var(--mono); border:1px solid var(--line-2); animation:rise .45s var(--ease) both; animation-delay:calc(var(--i,0) * 35ms + 250ms); }
.secret .ic { width:13px; height:13px; color:var(--amber); }

#toasts { position:fixed; right:28px; bottom:28px; z-index:50; display:grid; gap:10px; }
.toast { position:relative; overflow:hidden; display:flex; align-items:center; gap:10px; min-width:260px; max-width:400px; padding:12px 16px; background:var(--solid); border:1px solid var(--line-2); font:600 12.5px var(--mono); letter-spacing:.02em; animation:tin .5s var(--spring) both; }
.toast::before { content:""; flex:none; width:8px; height:8px; transform:rotate(45deg); background:var(--amber); box-shadow:0 0 10px var(--amber); }
.toast::after { content:""; position:absolute; left:0; bottom:0; height:2px; width:100%; background:currentColor; opacity:.35; transform-origin:left; animation:timer 3.4s linear both; }
.toast.good::before { background:var(--live); box-shadow:0 0 10px var(--live); }
.toast.bad::before { background:var(--bad); box-shadow:0 0 10px var(--bad); }
.toast.info::before { background:var(--shadow); box-shadow:0 0 10px var(--shadow); }
.toast.bye { animation:tout .35s var(--ease) both; }
@keyframes tin { from { opacity:0; transform:translateX(30px); } }
@keyframes tout { to { opacity:0; transform:translateX(40px); } }
@keyframes timer { to { transform:scaleX(0); } }

dialog { width:calc(100% - 40px); max-width:460px; padding:24px 26px; border:1px dashed var(--amber); color:var(--ink); background:var(--solid); box-shadow:0 40px 90px -20px rgba(0,0,0,.6); }
dialog[open] { animation:dpop .45s var(--spring); }
dialog::backdrop { background:rgba(3,12,22,.6); backdrop-filter:blur(4px); -webkit-backdrop-filter:blur(4px); animation:fadeIn .3s ease; }
@keyframes dpop { from { opacity:0; transform:translateY(12px) scale(.96); } }
dialog h3 { margin:0 0 6px; font-size:18px; }
dialog p { margin:0 0 22px; color:var(--muted); }
#pal { max-width:600px; padding:0; margin:14vh auto auto; border-style:solid; border-color:var(--line-2); }
.pal-in { display:flex; align-items:center; gap:10px; padding:14px 18px; border-bottom:1px solid var(--line); color:var(--dim); }
.pal-in input { flex:1; padding:4px 0; border:0; background:none; font-size:16px; box-shadow:none; }
.pal-in input:focus { box-shadow:none; }
#palL { list-style:none; margin:0; padding:6px; max-height:52vh; overflow:auto; }
#palL li { display:flex; justify-content:space-between; align-items:center; gap:12px; padding:9px 12px; cursor:pointer; transition:background .15s; }
#palL li.on { background:color-mix(in srgb, var(--amber) 14%, transparent); box-shadow:inset 2px 0 0 var(--amber); }

.sk { background:linear-gradient(90deg, var(--line) 25%, var(--line-2) 50%, var(--line) 75%); background-size:200% 100%; animation:shimmer 1.3s linear infinite; }
@keyframes shimmer { from { background-position:200% 0; } to { background-position:-200% 0; } }
.sk-h { width:300px; height:46px; margin-bottom:30px; }
.sk-row { height:36px; margin:14px 0; opacity:.6; }

@media (max-width:1100px) { .track { grid-template-columns:minmax(200px,1fr) minmax(0,1fr) auto; } .track .cnt { display:none; } .split { grid-template-columns:1fr; } .sticky { position:static; } .tblock { min-width:0; width:100%; } }
@media (max-width:760px) {
  body { grid-template-columns:1fr; }
  .rail { height:auto; flex-direction:row; padding:6px 10px; overflow-x:auto; border-right:0; border-bottom:1px solid var(--line-2); }
  .brand { margin:0; } nav { flex-direction:row; } .rail-foot { flex-direction:row; margin:0 0 0 auto; } .ind { display:none; } nav a.on { box-shadow:inset 0 -2px 0 var(--amber); }
  main { padding:22px 16px 70px; } h1 { font-size:32px; }
  .track { grid-template-columns:1fr; gap:8px; } .search input { width:140px; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration:.001ms !important; animation-iteration-count:1 !important; animation-delay:0s !important; transition-duration:.001ms !important; }
  .scan, .pulse { display:none; }
}
${EDITOR_CSS}
`;

export const JS = String.raw`
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ICON = ${JSON.stringify(ICONS)};
const main = $("#main");
const root = document.documentElement;
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
let catalog = {};
let scnCache = [];

function token() { return sessionStorage.getItem("adminToken"); }

async function api(path, opts = {}) {
  const res = await fetch("/admin/" + path, { ...opts, headers: { Authorization: "Bearer " + token(), "Content-Type": "application/json", ...(opts.headers || {}) } });
  if (res.status === 401) { sessionStorage.removeItem("adminToken"); sessionStorage.setItem("authFail", "1"); route(); throw new Error("Signed out"); }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || "Request failed (" + res.status + ")");
  return body;
}

const when = (t) => (t ? new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "—");
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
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
const today = () => new Date().toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "2-digit" }).replace(/\//g, ".");

// Text that types itself in, one character at a time (escaped per character).
const letters = (t) => [...String(t)].map((ch, i) => '<span style="--i:' + Math.min(i, 40) + '">' + esc(ch) + "</span>").join("");
function pageHead(kicker, title, sub, right, dim, long) {
  return '<header class="page-h"><div><p class="kicker">' + kicker + '</p><h1 class="type' + (long ? " long" : "") + '" aria-label="' + esc(title) + '">' + letters(title) + "</h1>" + (sub ? '<p class="muted">' + sub + "</p>" : "") + "</div>" + (right || "") + "</header>" +
    '<div class="dimline"><span>0</span><i></i><span>' + (dim || "") + "</span></div>";
}

// App stations: a diamond with a colour and two letters per app.
const APPC = {
  gateway: ["#9fb6d6", "WH"], "google-sheets": ["#45d483", "GS"], "google-calendar": ["#6fa8ff", "GC"], "google-email": ["#ff7a6b", "GM"], gmail: ["#ff7a6b", "GM"], google: ["#6fa8ff", "G"],
  telegram: ["#4cc3ff", "TG"], whatsapp: ["#4be08a", "WA"], "whatsapp-business-cloud": ["#4be08a", "WA"], "anthropic-claude": ["#ff9c75", "AI"], anthropic: ["#ff9c75", "AI"], "ai-tools": ["#ff9c75", "AI"],
  http: ["#56c8ff", "HT"], "http-apikey": ["#56c8ff", "KY"], razorpay: ["#5b9dff", "RP"], "scenario-service": ["#c2a8ff", "SC"], util: ["#a9b8cc", "FX"], json: ["#a9b8cc", "{}"],
  datastore: ["#e8b36a", "DS"], "zoom-user": ["#5aa2ff", "ZM"], zoom: ["#5aa2ff", "ZM"], make: ["#c08bff", "MK"], platform: ["#ffc46b", "KS"], regexp: ["#a9b8cc", "RX"], email: ["#ff7a6b", "EM"],
};
function badge(app, style) {
  let c = APPC[app];
  if (!c) { let h = 0; for (const ch of app) h = (h * 31 + ch.charCodeAt(0)) % 360; c = ["hsl(" + h + " 60% 65%)", app.replace(/[^a-z]/gi, "").slice(0, 2).toUpperCase()]; }
  return '<span class="badge" style="--c:' + c[0] + (style ? ";" + style : "") + '" title="' + esc(app) + '"><span>' + esc(c[1]) + "</span></span>";
}
const appOf = (module) => String(module).split(":")[0];

let vt = null;
// Page changes: a view transition where the browser has one, a fade-up otherwise.
async function paint(html) {
  const swap = () => { main.innerHTML = html; window.scrollTo(0, 0); };
  if (document.startViewTransition && !reduce) {
    if (vt) vt.skipTransition();
    const t = (vt = document.startViewTransition(swap));
    t.ready.catch(() => {}); t.finished.catch(() => {}).then(() => { if (vt === t) vt = null; });
    await t.updateCallbackDone.catch(swap);
  }
  else { swap(); main.classList.remove("enter"); void main.offsetWidth; main.classList.add("enter"); }
}
function skeleton() { return '<div class="sk sk-h"></div>' + '<div class="sk sk-row"></div>'.repeat(7); }

function countUp(el) {
  const n = +el.dataset.n;
  if (reduce || !n) { el.textContent = n; return; }
  const t0 = performance.now(), d = 1000;
  const step = (t) => { const p = Math.min(1, (t - t0) / d); el.textContent = Math.round(n * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(step); };
  setTimeout(() => requestAnimationFrame(step), 400);
}

function toast(text, kind = "info") {
  const t = document.createElement("div");
  t.className = "toast " + kind; t.textContent = text;
  $("#toasts").appendChild(t);
  setTimeout(() => { t.classList.add("bye"); setTimeout(() => t.remove(), 360); }, 3400);
}

function ask(title, body, yes) {
  const d = $("#dlg");
  $("#dlgT").textContent = title; $("#dlgB").textContent = body; $("#dlgY").textContent = yes;
  d.returnValue = ""; d.showModal(); $("#dlgN").focus();
  return new Promise((res) => { d.onclose = () => res(d.returnValue === "yes"); });
}
$("#dlgY").onclick = () => $("#dlg").close("yes");
$("#dlgN").onclick = () => $("#dlg").close("no");

// Theme: night (blueprint) and day (whiteprint). Switching sweeps the new sheet in from the button.
function applyTheme(t) {
  root.dataset.theme = t; localStorage.setItem("ks-theme", t);
  $("#themeIc").innerHTML = t === "light" ? ICON.moon : ICON.sun;
  $("#themeTx").textContent = t === "light" ? "Night" : "Day";
}
applyTheme(localStorage.getItem("ks-theme") || "dark");
$("#theme").onclick = (e) => {
  const next = root.dataset.theme === "light" ? "dark" : "light";
  if (!document.startViewTransition || reduce) return applyTheme(next);
  const x = e.clientX, y = e.clientY, r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  root.classList.add("vt-theme");
  if (vt) vt.skipTransition();
  const tt = document.startViewTransition(() => applyTheme(next));
  tt.finished.catch(() => {}).finally(() => root.classList.remove("vt-theme"));
  tt.ready.then(() => root.animate({ clipPath: ["circle(0px at " + x + "px " + y + "px)", "circle(" + r + "px at " + x + "px " + y + "px)"] }, { duration: 700, easing: "cubic-bezier(.2,.8,.2,1)", pseudoElement: "::view-transition-new(root)" })).catch(() => {});
};

// Drafting guides: faint lines that follow the pointer across the sheet.
if (!reduce && matchMedia("(pointer: fine)").matches) {
  const gx = $(".paper .gx"), gy = $(".paper .gy");
  let px = 0, py = 0, queued = false;
  addEventListener("pointermove", (e) => {
    px = e.clientX; py = e.clientY; document.body.classList.add("guides");
    if (!queued) { queued = true; requestAnimationFrame(() => { gx.style.transform = "translateY(" + py + "px)"; gy.style.transform = "translateX(" + px + "px)"; queued = false; }); }
  }, { passive: true });
  document.addEventListener("pointerleave", () => document.body.classList.remove("guides"));
}

const HERO = '<svg class="hero" viewBox="-4 -6 40 40" aria-hidden="true"><circle class="cc" cx="16" cy="16" r="12"/><path class="cc" d="M-2 29h36M16 -4v35"/><path class="dl" d="M4 32.5h24M4 31.5v2M28 31.5v2"/><path class="a" pathLength="1" d="M4 29V16a12 12 0 0 1 24 0v13h-6V16a6 6 0 0 0-12 0v13z"/><path class="k" d="M11.6 1.4h8.8l-1.9 9.6h-5z"/></svg>';

async function login() {
  document.body.classList.add("out");
  const bad = sessionStorage.getItem("authFail"); sessionStorage.removeItem("authFail");
  await paint('<section class="login"><div class="login-card panel' + (bad ? " shake" : "") + '"><p class="kicker">Sheet 00 · Sign in</p>' + HERO + '<h1 class="wordmark type" aria-label="Keystone">' + letters("Keystone") + '</h1><p class="muted">Automations for The Coach Architect</p>' +
    (bad ? '<div class="msg bad">That token didn’t work. Try again.</div>' : "") +
    '<form id="f"><label class="field">Admin token<input id="t" type="password" autocomplete="current-password" required></label><button class="primary wide">Sign in <span class="arrow">→</span></button></form>' +
    '<p class="fine">Two-step sign-in arrives before anyone else gets access.</p></div></section>');
  $("#t").focus();
  $("#f").onsubmit = (e) => { e.preventDefault(); sessionStorage.setItem("adminToken", $("#t").value.trim()); route(); };
}

// The off / shadow / live switch.
function seg(key, mode, name) {
  return '<div class="seg" role="radiogroup" data-key="' + esc(key) + '" data-name="' + esc(name || key.replace("scn:", "")) + '" data-v="' + esc(mode) + '">' +
    ["off", "shadow", "live"].map((m) => '<button type="button" role="radio" aria-checked="' + (m === mode) + '" data-v="' + m + '">' + cap(m) + "</button>").join("") + '<span class="thumb"></span></div>';
}
function setSeg(s, v) {
  s.dataset.v = v;
  $$("button", s).forEach((b) => b.setAttribute("aria-checked", String(b.dataset.v === v)));
  const card = s.closest("[data-card]");
  if (card) {
    card.dataset.mode = v; const t = $(".mtag", card); t.className = "mtag " + v; t.textContent = v;
    if (v === "live" && !reduce) { card.classList.remove("surge"); void card.offsetWidth; card.classList.add("surge"); }
  }
}
function wireModes(el) {
  $$(".seg", el).forEach((s) => s.addEventListener("click", async (e) => {
    e.stopPropagation();
    const b = e.target.closest("button[data-v]"); if (!b) return;
    const v = b.dataset.v, prev = s.dataset.v, name = s.dataset.name;
    if (v === prev) return;
    if (v === "live" && !(await ask("Switch " + name + " live?", "It will start sending real messages and making real changes. You can switch it back to shadow at any time.", "Go live"))) return;
    setSeg(s, v); refreshStats();
    try { await api("modes/" + encodeURIComponent(s.dataset.key), { method: "PUT", body: JSON.stringify({ mode: v }) }); toast(name + " is now " + v, v === "live" ? "good" : "info"); }
    catch (err) { setSeg(s, prev); refreshStats(); toast(err.message, "bad"); }
  }));
}
function refreshStats() {
  ["live", "shadow", "off"].forEach((m) => { const el = $('.tblock [data-k="' + m + '"]'); if (el) el.textContent = $$('.track[data-mode="' + m + '"]').length; });
}

// One scenario = one track: its apps are stations along a line.
function track(s, i) {
  const apps = (s.apps || []).slice(0, 8);
  const stations = apps.map((a, j) => badge(a, "left:" + (apps.length === 1 ? 50 : 3 + j * (94 / (apps.length - 1))) + "%;--j:" + j)).join("");
  return '<article class="track" style="--i:' + Math.min(i, 16) + '" data-card data-mode="' + esc(s.mode) + '" data-href="#/s/' + esc(s.id) + '" data-name="' + esc((s.name + " " + s.id).toLowerCase()) + '">' +
    '<div class="t-nm"><span class="mtag ' + esc(s.mode) + '">' + esc(s.mode) + '</span><div class="t-tx"><a class="t-name" href="#/s/' + esc(s.id) + '">' + esc(s.name) + '</a><span class="t-sub">' + (s.hook ? "On event" : schedText(s.schedule)) + (s.nextRunAt ? " · next " + when(s.nextRunAt) : "") + " · v" + s.version + "</span></div></div>" +
    '<div class="line" aria-hidden="true">' + stations + '<i class="pulse p1"></i><i class="pulse p2"></i></div>' +
    '<div class="cnt"><b>' + s.modules + "</b>steps</div>" + seg(s.modeKey, s.mode, s.name) + "</article>";
}

// Light pulses run along live tracks (fast, two) and shadow tracks (slow, one); stations flash as they pass.
let pulseRun = 0;
function startPulses(box) {
  if (reduce) return;
  const run = ++pulseRun;
  const lines = $$(".track", box).map((t, i) => ({ t, line: $(".line", t), st: $$(".badge", t), ps: $$(".pulse", t), x: [Math.random() * .5, .55 + Math.random() * .3], start: 1500 + i * 70 }));
  const t0 = performance.now(); let last = t0;
  const frame = (now) => {
    if (run !== pulseRun || !box.isConnected) return;
    const dt = Math.min(.05, (now - last) / 1000); last = now;
    for (const L of lines) {
      if (now - t0 < L.start || L.t.hidden) continue;
      const mode = L.t.dataset.mode; if (mode === "off") continue;
      const w = L.line.clientWidth, n = mode === "live" ? 2 : 1, speed = mode === "live" ? .2 : .08;
      for (let k = 0; k < n; k++) {
        L.x[k] = (L.x[k] + dt * speed) % 1.12;
        const px = L.x[k] * w; L.ps[k].style.transform = "translateX(" + (px - 52) + "px)";
        for (const s of L.st) { const sx = parseFloat(s.style.left) / 100 * w; if (Math.abs(sx - px) < 6) { s.classList.add("hot"); clearTimeout(s._h); s._h = setTimeout(() => s.classList.remove("hot"), 360); } }
      }
    }
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

// Example descriptions type themselves into the empty draft box.
function placeholderTyper(el) {
  if (reduce) return;
  const ex = ["When someone pays, add them to the client group and thank them on WhatsApp.", "Every morning at 10, send me today's meetings on Telegram.", "When a lead fills the contact form, add them to the Leads sheet and alert me."];
  let k = 0, j = 0;
  const id = setInterval(() => {
    if (!el.isConnected) return clearInterval(id);
    if (el.value || document.activeElement === el) { el.placeholder = ex[0]; return; }
    const t = ex[k]; j++; el.placeholder = t.slice(0, Math.min(j, t.length)) + (j <= t.length ? "▍" : "");
    if (j > t.length + 40) { j = 0; k = (k + 1) % ex.length; }
  }, 45);
}

async function scenarios() {
  const list = await api("scenarios"); scnCache = list;
  const n = (m) => list.filter((s) => s.mode === m).length, steps = list.reduce((a, s) => a + s.modules, 0);
  const tb = '<div class="tblock" aria-label="Summary"><div><span class="tt"><b>KEYSTONE</b>The Coach Architect</span><span>Sheet<b>01 / 04</b></span></div>' +
    '<div><span class="live">Live<b data-k="live" data-n="' + n("live") + '">0</b></span><span class="shadow">Shadow<b data-k="shadow" data-n="' + n("shadow") + '">0</b></span><span>Off<b data-k="off" data-n="' + n("off") + '">0</b></span></div>' +
    "<div><span>Drawn by<b>Claude</b></span><span>Checked<b>Pankaj</b></span><span>Date<b>" + today() + "</b></span></div></div>";
  await paint(
    pageHead("Sheet 01 · Workspace", "Scenarios", "New and imported scenarios start switched off or in shadow. Switch one live only after a test run.", tb, list.length + " scenarios · " + steps + " steps") +
    '<section class="draft reveal" style="--i:1"><div class="draft-h"><b>DRAFT ›</b><span class="muted small">Describe a new automation. Claude drafts it, switched off.</span></div>' +
    '<textarea id="desc" rows="2" aria-label="Describe a new automation"></textarea><div class="row between"><span id="draftMsg" class="muted small"></span><div class="row"><button class="secondary" id="blank" type="button">Start blank</button><button class="primary" id="draft">Draft with Claude <span class="arrow">→</span></button></div></div></section>' +
    '<section class="importl reveal" style="--i:2"><b>IMPORT FROM MAKE ›</b><input id="makeId" placeholder="Make scenario id" inputmode="numeric" aria-label="Make scenario id"><label class="check"><input type="checkbox" id="copyData"> copy data store records</label><button id="imp" class="secondary">Import</button><span class="muted small">Make keeps running until this one is live.</span><div id="impMsg"></div></section>' +
    '<div class="toolbar reveal" style="--i:3"><div class="chips" id="chips">' + ["all", "live", "shadow", "off"].map((f) => '<button class="chip' + (f === "all" ? " on" : "") + '" data-f="' + f + '">' + f + "</button>").join("") + "</div>" +
    '<label class="search">' + ICON.search + '<input id="q" placeholder="Filter scenarios" aria-label="Filter scenarios"></label></div>' +
    (list.length ? '<div class="tracks" id="cards">' + list.map(track).join("") + "</div>" : '<div class="empty panel">No scenarios yet. Import one from Make or describe one above.</div>'));
  $$(".tblock [data-n]").forEach(countUp);
  wireModes(main);
  placeholderTyper($("#desc"));
  const cards = $("#cards");
  if (cards) {
    cards.addEventListener("click", (e) => { if (e.target.closest("button, a, input")) return; const c = e.target.closest(".track"); if (c) location.hash = c.dataset.href; });
    startPulses(cards);
  }
  const applyFilter = () => {
    const f = $(".chip.on").dataset.f, q = $("#q").value.trim().toLowerCase();
    $$(".track").forEach((c) => { c.hidden = !((f === "all" || c.dataset.mode === f) && (!q || c.dataset.name.includes(q))); });
  };
  $("#chips").onclick = (e) => { const b = e.target.closest(".chip"); if (!b) return; $$(".chip").forEach((x) => x.classList.toggle("on", x === b)); applyFilter(); };
  $("#q").oninput = applyFilter;
  $("#blank").onclick = newBlank;
  $("#draft").onclick = async () => {
    const desc = $("#desc").value.trim();
    if (desc.length < 10) { toast("Describe it in a sentence or two first.", "bad"); $("#desc").focus(); return; }
    const b = $("#draft"), msg = $("#draftMsg"), box = $(".draft");
    const lines = ["Reading your description…", "Choosing the modules…", "Drawing the steps…", "Checking filters and quiet hours…"];
    let k = 0; b.disabled = true; box.classList.add("busy");
    msg.innerHTML = '<span class="build"><i></i><i></i><i></i></span><span id="dl">' + lines[0] + "</span>";
    const tick = setInterval(() => { k = (k + 1) % lines.length; const el = $("#dl"); if (el) el.textContent = lines[k]; }, 2600);
    try {
      const r = await api("draft", { method: "POST", body: JSON.stringify({ description: desc }) });
      sessionStorage.setItem("draftNotes", JSON.stringify(r.notes || []));
      toast("Draft saved, switched off", "good"); location.hash = "#/s/" + r.scenario.id;
    } catch (e) { msg.textContent = ""; toast(e.message, "bad"); }
    finally { clearInterval(tick); b.disabled = false; box.classList.remove("busy"); }
  };
  $("#imp").onclick = async () => {
    const id = $("#makeId").value.trim();
    if (!/^\d+$/.test(id)) { toast("Enter the Make scenario's number.", "bad"); $("#makeId").focus(); return; }
    $("#imp").disabled = true; $("#impMsg").innerHTML = '<p class="muted small"><span class="build"><i></i><i></i><i></i></span>Importing…</p>';
    try {
      const r = await api("import/make/" + id + ($("#copyData").checked ? "?data=1" : ""), { method: "POST" });
      sessionStorage.setItem("importReport", JSON.stringify(r.report)); toast("Imported " + r.scenario.name, "good"); location.hash = "#/s/" + r.scenario.id;
    } catch (e) { $("#impMsg").innerHTML = ""; toast(e.message, "bad"); }
    finally { const b = $("#imp"); if (b) b.disabled = false; }
  };
}

function countMods(flow) { let n = 0; for (const m of flow) { n++; (m.routes || []).forEach((r) => { n += countMods(r.flow); }); n += countMods(m.onerror || []); } return n; }

let nodeN = 0;
function flowHtml(flow, collapse) {
  return '<ol class="pipe-l">' + flow.map((m) => {
    const doc = catalog[m.module];
    let h = '<li class="node" style="--n:' + Math.min(nodeN++, 30) + '" data-id="' + esc(m.id) + '">' + badge(appOf(m.module)) + '<div class="nb"><div class="nt"><span class="nid">' + esc(m.id) + "</span>" + esc(doc ? doc.title : m.module) + '</div><div class="mono dim">' + esc(m.module) + "</div>";
    if (m.filter) h += '<div class="fchip">' + ICON.filter + "only if: " + esc(m.filter.name || JSON.stringify(m.filter.conditions).slice(0, 90)) + "</div>";
    const preview = m.mapper && (m.mapper.text || m.mapper.url || m.mapper.subject || m.mapper.sheetId || m.mapper.key);
    if (preview) h += '<div class="preview">' + esc(String(preview).slice(0, 160)) + "</div>";
    h += "</div>";
    if (m.routes) h += '<div class="routes">' + m.routes.map((r, i) => {
      const first = r.flow[0] && r.flow[0].filter ? " · " + esc(r.flow[0].filter.name || "filtered") : "";
      return '<details class="route"' + (collapse ? "" : " open") + '><summary><span><span class="chev">›</span>Route ' + (i + 1) + '</span><span class="dim small">' + r.flow.length + (r.flow.length === 1 ? " step" : " steps") + first + "</span></summary>" + flowHtml(r.flow, collapse) + "</details>";
    }).join("") + "</div>";
    if (m.onerror && m.onerror.length) h += '<div class="routes"><details class="route err" open><summary><span><span class="chev">›</span>If it fails</span></summary>' + flowHtml(m.onerror, collapse) + "</details></div>";
    return h + "</li>";
  }).join("") + "</ol>";
}

function stepsHtml(steps) {
  const max = Math.max(1, ...steps.map((s) => s.ms || 0));
  return '<ol class="steps">' + steps.map((s, i) =>
    '<li class="step ' + esc(s.status) + ' reveal" style="--i:' + Math.min(i, 30) + '"><span class="sdot"></span><div class="sb"><div class="row between"><b>' + esc(s.name) + "</b>" + pill(s.status) + "</div>" +
    '<div class="dim small mono">' + esc(s.kind) + " · " + s.ms + ' ms</div><div class="bar"><i style="width:' + Math.max(2, Math.round(((s.ms || 0) / max) * 100)) + '%"></i></div>' +
    (s.error ? '<div class="err-t">' + esc(s.error) + "</div>" : "") +
    (s.detail !== undefined && s.detail !== null ? "<details><summary>input</summary><pre>" + esc(JSON.stringify(s.detail, null, 2)) + "</pre></details>" : "") +
    (s.output !== undefined && s.output !== null ? "<details><summary>output</summary><pre>" + esc(JSON.stringify(s.output, null, 2)) + "</pre></details>" : "") + "</div></li>").join("") + "</ol>";
}

// A spark travels down the main pipeline line.
function spark(pipe, dur) {
  if (reduce || !pipe) return;
  const s = document.createElement("i"); s.className = "spark"; pipe.appendChild(s);
  s.animate([{ transform: "translateY(0)", opacity: 0 }, { opacity: 1, offset: .1 }, { opacity: 1, offset: .9 }, { transform: "translateY(" + pipe.offsetHeight + "px)", opacity: 0 }], { duration: dur || 1400, easing: "cubic-bezier(.5,0,.5,1)" }).finished.then(() => s.remove()).catch(() => s.remove());
}

// After a test run, the pipeline lights up step by step.
function lightUp(steps) {
  $$(".node").forEach((n) => n.classList.remove("st-ok", "st-error", "st-planned", "st-skipped"));
  spark($(".pipe-l"), 140 * steps.length + 400);
  let k = 0;
  steps.forEach((s) => {
    const m = /^#(\d+)/.exec(s.name || ""); if (!m) return;
    const node = $('.node[data-id="' + m[1] + '"]'); if (!node) return;
    setTimeout(() => {
      let d = node.parentElement.closest("details");
      while (d) { d.open = true; d = d.parentElement.closest("details"); }
      node.classList.add("st-" + s.status);
    }, reduce ? 0 : 140 * k++);
  });
}

${EDITOR_CORE}
${EDITOR_JS}

async function scenario(id, q) {
  const [d, runList] = await Promise.all([api("scenarios/" + encodeURIComponent(id)), api("runs?automation=" + encodeURIComponent("scn:" + id) + "&limit=20")]);
  if (q && q.get("edit") === "1") return openEditor(d, runList);
  const s = d.scenario, setup = d.setup;
  const notes = JSON.parse(sessionStorage.getItem("draftNotes") || "null"); sessionStorage.removeItem("draftNotes");
  const report = JSON.parse(sessionStorage.getItem("importReport") || "null"); sessionStorage.removeItem("importReport");
  const items = [
    ...setup.unsupportedModules.map((m) => "Module not available yet: " + esc(m)),
    ...setup.missingConnections.map((c) => 'Connection <a href="#/connections?id=' + esc(c) + '">' + esc(c) + "</a> is not set up"),
    ...setup.missingSecrets.map((n) => 'Secret <a href="#/secrets?name=' + esc(n) + '">' + esc(n) + "</a> is not set"),
    ...(setup.missingWorkerSecrets || []).map((n) => "Worker secret <b>" + esc(n) + "</b> is not set (Cloudflare → keystone Worker → Settings → Variables and Secrets)"),
  ];
  const ready = setup.ready
    ? '<section class="panel ready ok reveal">' + ICON.check + "<b>Ready.</b><span class=\"muted\">Everything it needs is set up.</span></section>"
    : '<section class="panel ready warn reveal"><div class="ready-h">' + ICON.alert + '<b>Before this can run</b><span class="muted small">' + items.length + ' to set up</span></div><ul class="checklist">' + items.map((t, i) => '<li style="--i:' + i + '">' + t + "</li>").join("") + "</ul></section>";
  const notice = (title, list) => (list && list.length ? '<section class="panel notice reveal"><b>' + title + "</b><ul>" + list.map((n) => "<li>" + esc(n) + "</li>").join("") + "</ul></section>" : "");
  const total = countMods(s.blueprint.flow);
  nodeN = 0;
  const sub = (s.description ? esc(s.description) : "") ;
  await paint(
    '<a class="back" href="#/">' + ICON.back + "Scenarios</a>" +
    pageHead("Sheet 02 · " + (s.makeScenarioId ? "Imported from Make · " + esc(s.makeScenarioId) : "Keystone scenario"), s.name, sub, '<div class="mode-big">' + seg("scn:" + s.id, d.mode, s.name) + "</div>",
      (s.hook ? "Webhook /hook/" + esc(s.hook) : schedText(s.schedule)) + (s.nextRunAt ? " · next " + when(s.nextRunAt) : "") + " · " + total + " steps · v" + s.version, true) +
    notice("Claude’s notes on this draft", notes) + notice("From the import", report && report.warnings) + ready +
    '<div class="split"><section><div class="h2row"><h2>Pipeline</h2><a class="secondary" href="#/s/' + esc(s.id) + '?edit=1">' + ICON.steps + 'Edit steps</a></div><div class="panel" style="margin-top:12px">' + (s.relaySecret ? '<p class="muted small" style="margin-top:0">Until it is live, calls are passed on to Make.</p>' : "") + flowHtml(s.blueprint.flow, total > 40) + "</div></section>" +
    '<aside><h2>Test run</h2><div class="panel sticky"><p class="muted small" style="margin-top:0">The trigger data as JSON, as the webhook or bot would send it. Shadow runs read for real but only plan messages and changes.</p>' +
    '<textarea id="payload" spellcheck="false" aria-label="Trigger data">{}</textarea><div class="row" style="margin-top:10px"><select id="runMode" aria-label="Run mode"><option value="shadow">Shadow (safe)</option><option value="live">Live</option></select><button class="primary" id="run">Run now <span class="arrow">→</span></button></div><div id="runOut"></div></div>' +
    '<h2>Versions</h2><div class="panel"><ol class="versions">' + d.versions.map((v) => '<li><span class="vtag">v' + v.version + '</span><span class="muted small">' + when(v.createdAt) + (v.note ? " · " + esc(v.note) : "") + "</span></li>").join("") + "</ol></div>" +
    '<div class="panel" style="margin-top:14px"><details><summary>Blueprint (JSON)</summary><pre>' + esc(JSON.stringify(s.blueprint, null, 2)) + "</pre></details></div></aside></div>" +
    "<h2>Recent runs</h2>" + runsTable(runList));
  wireModes(main);
  setTimeout(() => spark($(".pipe-l"), 1600), 1100);
  $("#run").onclick = async () => {
    let payload;
    try { payload = JSON.parse($("#payload").value || "{}"); } catch { $("#runOut").innerHTML = fail("That is not valid JSON."); return; }
    const mode = $("#runMode").value;
    if (mode === "live" && !(await ask("Run it live?", "Messages and changes will really happen.", "Run live"))) return;
    const b = $("#run"); b.disabled = true;
    $("#runOut").innerHTML = '<p class="muted small"><span class="build"><i></i><i></i><i></i></span>Running…</p>';
    try {
      const r = await api("scenarios/" + encodeURIComponent(id) + "/run?mode=" + mode, { method: "POST", body: JSON.stringify(payload) });
      $("#runOut").innerHTML = '<div class="result ' + (r.status === "ok" ? "ok" : "bad") + '">' + (r.status === "ok" ? ICON.check : ICON.alert) + "<span>Run " + esc(r.status) + (r.error ? ": " + esc(r.error) : "") + "</span></div>" +
        (r.response ? "<details open><summary>Reply to the caller</summary><pre>" + esc(r.response.status + " " + r.response.body) + "</pre></details>" : "") + stepsHtml(r.steps);
      lightUp(r.steps);
      toast(r.status === "ok" ? "Test run finished" : "Test run stopped: " + (r.error || r.status), r.status === "ok" ? "good" : "bad");
    } catch (e) { $("#runOut").innerHTML = fail(e); }
    finally { b.disabled = false; }
  };
}

function runsTable(list) {
  if (!list.length) return '<div class="panel empty">No runs yet.</div>';
  const names = Object.fromEntries(scnCache.map((s) => ["scn:" + s.id, s.name]));
  return '<table class="table"><thead><tr><th>Started</th><th>Automation</th><th>Mode</th><th>Status</th><th>Error</th></tr></thead><tbody>' + list.map((r, i) =>
    '<tr class="reveal" style="--i:' + Math.min(i, 20) + '"><td><a href="#/r/' + esc(r.id) + '">' + when(r.startedAt) + "</a></td><td>" + esc(names[r.automationId] || r.automationId) + "</td><td>" + pill(r.mode) + "</td><td>" + pill(r.status) + (r.attempt > 1 ? ' <span class="dim small">try ' + r.attempt + "</span>" : "") + '</td><td class="err-c">' + esc((r.error || "").slice(0, 160)) + "</td></tr>").join("") + "</tbody></table>";
}

async function runs(q) {
  const status = q.get("status") || "";
  if (!scnCache.length) scnCache = await api("scenarios").catch(() => []);
  const list = await api("runs?limit=100" + (status ? "&status=" + encodeURIComponent(status) : ""));
  const failed = list.filter((r) => r.status === "error").length;
  await paint(pageHead("Sheet 03 · History", "Runs", "Every run, with each step it took. Open one to see the details or run it again in shadow.",
    '<div class="chips"><a class="chip' + (status ? "" : " on") + '" href="#/runs">All</a><a class="chip' + (status ? " on" : "") + '" href="#/runs?status=error">Failed</a></div>', list.length + " runs shown · " + failed + " failed") + runsTable(list));
}

async function runDetail(id) {
  const d = await api("runs/" + encodeURIComponent(id));
  const back = d.run.automationId.startsWith("scn:") ? "#/s/" + d.run.automationId.slice(4) : "#/runs";
  const name = (scnCache.find((s) => "scn:" + s.id === d.run.automationId) || {}).name || d.run.automationId;
  await paint('<a class="back" href="' + back + '">' + ICON.back + "Back</a>" +
    pageHead("Run · " + esc(when(d.run.startedAt)), name, '<span class="meta">' + pill(d.run.status) + pill(d.run.mode) + (d.run.attempt > 1 ? '<span class="tag">try ' + d.run.attempt + "</span>" : "") + "</span>",
      '<button class="secondary" id="replay">' + ICON.replay + "Run this event again in shadow</button>", d.steps.length + " steps", true) +
    (d.run.error ? fail(d.run.error) : "") + '<h2>Steps</h2><div class="panel">' + stepsHtml(d.steps) + "</div>");
  $("#replay").onclick = async () => {
    try { const r = await api("replay/" + d.run.eventId + "?automation=" + encodeURIComponent(d.run.automationId) + "&mode=shadow", { method: "POST" }); toast("Replayed in shadow", "info"); location.hash = "#/r/" + r.runId; }
    catch (e) { toast(e.message, "bad"); }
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
  facebook: '{"access_token": "long-lived or system-user token"}',
  linkedin: '{"access_token": "..."}',
  apify: '{"token": "..."}',
};

const GKIND = { google: "sheets", "google-sheets": "sheets", "google-drive": "sheets", "google-email": "gmail", "google-calendar": "calendar" };
const GLABEL = { sheets: "Google Sheets and Drive", gmail: "Gmail", calendar: "Google Calendar" };
const APPKEY = { "whatsapp-business-cloud": "whatsapp", http: "http-apikey", "anthropic-claude": "anthropic", "facebook-pages": "facebook", "instagram-business": "facebook", "facebook-insights": "facebook" };

async function googleSignIn(id, label, kind) {
  try { const r = await api("oauth/google", { method: "POST", body: JSON.stringify({ id, label, kind }) }); location.href = r.url; }
  catch (err) { toast(err.message, "bad"); }
}

async function connections(q) {
  if (q.get("google") === "ok") toast("Google connected" + (q.get("email") ? ": " + q.get("email") : ""), "good");
  else if (q.get("google") === "error") toast(q.get("msg") || "Google sign-in failed", "bad");
  const [list, needed] = await Promise.all([api("connections"), api("connections/needed").catch(() => [])]);
  await paint(pageHead("Sheet 04 · Accounts", "Connections", "Logins for the apps scenarios use. Stored encrypted and never shown again after saving. Imported scenarios refer to Make’s connection ids, so use the same id here.", "", list.length + " connections") +
    (list.length ? '<div class="conns">' + list.map((c, i) => '<div class="panel conn reveal" style="--i:' + i + '">' + badge(c.app) + '<div><b>' + esc(c.label) + '</b><div class="mono dim">' + esc(c.app) + " · " + esc(c.id) + "</div></div></div>").join("") + "</div>" : '<div class="panel empty">No connections yet.</div>') +
    (needed.length ? '<h2>Still needed</h2><div class="conns">' + needed.map((n, i) => '<div class="panel conn reveal" style="--i:' + i + '">' + badge(n.app) + '<div><b>' + esc(n.app) + '</b><div class="mono dim">' + esc(n.id) + " · " + esc(n.scenarios.length + (n.scenarios.length === 1 ? " scenario" : " scenarios")) + '</div><div class="dim" style="font-size:12.5px">' + esc(n.scenarios.join(", ")) + '</div><div class="row" style="margin-top:8px">' + (GKIND[n.app] ? '<button class="primary" type="button" data-g="' + esc(n.id) + '" data-k="' + GKIND[n.app] + '">Sign in with Google</button>' : '<button class="ghost" type="button" data-fill="' + esc(n.id) + '" data-app="' + esc(APPKEY[n.app] || n.app) + '">Add credentials</button>') + "</div></div></div>").join("") + "</div>" : "") +
    '<h2>Sign in with Google</h2><form class="panel form reveal" id="gf"><div class="row"><input id="gid" placeholder="Id (the Make connection id)" required value="' + esc(q.get("id") || "") + '"><select id="gkind" aria-label="What it is for">' + Object.keys(GLABEL).map((k) => '<option value="' + k + '">' + GLABEL[k] + "</option>").join("") + '</select><input id="glabel" placeholder="Label, e.g. TCA operations sheet" required><button class="primary">Sign in with Google</button></div></form>' +
    '<h2>Add or replace a connection</h2><form class="panel form reveal" id="f"><div class="row"><input id="cid" placeholder="Id (the Make connection id)" required value="' + esc(q.get("id") || "") + '"><select id="app" aria-label="App">' + Object.keys(APPS).map((a) => "<option>" + a + "</option>").join("") + '</select><input id="label" placeholder="Label, e.g. TCA bot" required></div>' +
    '<label class="field">Credentials (JSON)<textarea id="secret" required></textarea></label><label class="field">Settings (JSON). For http-apikey, e.g. {"header": "Authorization", "prefix": "Bearer"}<textarea id="config" style="min-height:54px">{}</textarea></label><div class="row end"><button class="primary">Save connection</button></div></form>');
  const hint = () => ($("#secret").placeholder = APPS[$("#app").value]);
  $("#app").onchange = hint; hint();
  $$("[data-g]").forEach((b) => (b.onclick = () => googleSignIn(b.dataset.g, GLABEL[b.dataset.k], b.dataset.k)));
  $$("[data-fill]").forEach((b) => (b.onclick = () => {
    $("#cid").value = b.dataset.fill;
    if (APPS[b.dataset.app]) { $("#app").value = b.dataset.app; hint(); }
    $("#label").focus(); $("#f").scrollIntoView({ behavior: "smooth", block: "center" });
  }));
  $("#gf").onsubmit = (e) => { e.preventDefault(); googleSignIn($("#gid").value.trim(), $("#glabel").value.trim(), $("#gkind").value); };
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    try {
      const secret = JSON.parse($("#secret").value), config = JSON.parse($("#config").value || "{}");
      await api("connections/" + encodeURIComponent($("#cid").value.trim()), { method: "PUT", body: JSON.stringify({ app: $("#app").value, label: $("#label").value, secret, config }) });
      toast("Connection saved", "good"); route();
    } catch (err) { toast(err instanceof SyntaxError ? "Credentials and settings must be valid JSON." : err.message, "bad"); }
  };
}

async function secrets(q) {
  const names = await api("secrets");
  await paint(pageHead("Sheet 05 · Vault", "Secrets", "Values used in scenarios as {{secret.name}}: tokens inside URLs, webhook addresses, keys. Stored encrypted, never shown again, and blanked out in run logs.", "", names.length + " secrets") +
    '<div class="panel">' + (names.length ? names.map((n, i) => '<span class="secret" style="--i:' + i + '">' + ICON.lock + esc(n) + "</span>").join("") : '<span class="muted">None yet.</span>') + "</div>" +
    '<h2>Set a secret</h2><form class="panel form reveal" id="f"><div class="row"><input id="n" placeholder="name" pattern="[a-z0-9_]+" required aria-label="Secret name" value="' + esc(q.get("name") || "") + '"><input id="v" type="password" placeholder="value" required autocomplete="off" aria-label="Secret value"><button class="primary">Save</button></div></form>');
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    try { await api("secrets/" + encodeURIComponent($("#n").value.trim()), { method: "PUT", body: JSON.stringify({ value: $("#v").value }) }); toast("Secret saved", "good"); route(); }
    catch (err) { toast(err.message, "bad"); }
  };
}

// Jump to (Ctrl K): pages and scenarios.
let palSel = 0;
function palItems(q) {
  const pages = [["Scenarios", "#/"], ["Runs", "#/runs"], ["Failed runs", "#/runs?status=error"], ["Connections", "#/connections"], ["Secrets", "#/secrets"]].map(([t, h]) => ({ t, h, k: "page" }));
  const sc = scnCache.map((s) => ({ t: s.name, h: "#/s/" + s.id, k: s.mode }));
  q = q.toLowerCase();
  return pages.concat(sc).filter((x) => !q || x.t.toLowerCase().includes(q)).slice(0, 14);
}
function renderPal() {
  const items = palItems($("#palQ").value);
  palSel = Math.max(0, Math.min(palSel, items.length - 1));
  $("#palL").innerHTML = items.map((x, i) => '<li class="' + (i === palSel ? "on" : "") + '" data-h="' + esc(x.h) + '"><span>' + esc(x.t) + "</span>" + pill(x.k) + "</li>").join("") || '<li class="dim">No matches</li>';
  const on = $("#palL li.on"); if (on) on.scrollIntoView({ block: "nearest" });
}
function openPal() {
  if (!token()) return;
  $("#palQ").value = ""; palSel = 0; renderPal(); $("#pal").showModal(); $("#palQ").focus();
  if (!scnCache.length) api("scenarios").then((l) => { scnCache = l; renderPal(); }).catch(() => {});
}
function goPal(h) { $("#pal").close(); if (h) location.hash = h; }
$("#palQ").oninput = () => { palSel = 0; renderPal(); };
$("#palQ").onkeydown = (e) => {
  if (e.key === "ArrowDown") { palSel++; renderPal(); e.preventDefault(); }
  else if (e.key === "ArrowUp") { palSel--; renderPal(); e.preventDefault(); }
  else if (e.key === "Enter") { const on = $("#palL li.on"); goPal(on && on.dataset.h); e.preventDefault(); }
};
$("#palL").onclick = (e) => { const li = e.target.closest("li[data-h]"); if (li) goPal(li.dataset.h); };
$("#pal").onclick = (e) => { if (e.target === $("#pal")) $("#pal").close(); };
$("#palBtn").onclick = openPal;
document.addEventListener("keydown", (e) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPal(); }
  else if (e.key === "/" && !typing && !$("#pal").open) { e.preventDefault(); openPal(); }
});

function moveInd() {
  const a = $("nav a.on"), ind = $(".ind");
  if (!a) { ind.style.opacity = 0; return; }
  ind.style.opacity = 1; ind.style.height = a.offsetHeight + "px"; ind.style.transform = "translateY(" + a.offsetTop + "px)";
}

async function route() {
  if (!token()) return login();
  if (!(await edGuard())) return;
  document.body.classList.remove("out");
  const [path, qs] = (location.hash.slice(1) || "/").split("?");
  const q = new URLSearchParams(qs || "");
  const section = path.startsWith("/s/") ? "/" : path.startsWith("/r/") ? "/runs" : path;
  $$("nav a").forEach((a) => a.classList.toggle("on", a.getAttribute("href") === "#" + section));
  moveInd();
  const sk = setTimeout(() => { main.innerHTML = skeleton(); }, 160);
  try {
    if (!Object.keys(catalog).length) catalog = await api("catalog");
    const parts = path.split("/").filter(Boolean);
    if (!parts.length) await scenarios();
    else if (parts[0] === "s") await scenario(decodeURIComponent(parts[1]), q);
    else if (parts[0] === "runs") await runs(q);
    else if (parts[0] === "r") await runDetail(parts[1]);
    else if (parts[0] === "connections") await connections(q);
    else if (parts[0] === "secrets") await secrets(q);
    else await paint('<div class="panel empty">Not found.</div>');
  } catch (e) { if (token()) main.innerHTML = fail(e); }
  finally { clearTimeout(sk); }
}

$("#logout").onclick = () => { sessionStorage.removeItem("adminToken"); scnCache = []; toast("Signed out", "info"); route(); };
window.addEventListener("hashchange", route);
window.addEventListener("resize", moveInd);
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
