/**
 * Keystone's dashboard: one page served at /app, talking to the admin API. No data is in the page;
 * the admin token is kept in this browser tab only (sessionStorage) until two-step login lands.
 * Only the chosen theme is remembered (localStorage). Animations respect "reduce motion".
 */
const MARK = `<svg class="mark" viewBox="0 0 32 32" aria-hidden="true"><path class="a" d="M4 29V16a12 12 0 0 1 24 0v13h-6V16a6 6 0 0 0-12 0v13z" fill="#22313a"/><path class="k" d="M11.6 1.4h8.8l-1.9 9.6h-5z" fill="#e8a24e" stroke="#fff" stroke-width="1.3" stroke-linejoin="round"/></svg>`;
const FAVICON = "data:image/svg+xml," + encodeURIComponent(MARK.replace('class="mark" ', 'xmlns="http://www.w3.org/2000/svg" '));

const ic = (p: string) =>
  `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICONS: Record<string, string> = {
  flow: ic('<circle cx="5" cy="6" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="12" cy="18" r="2"/><path d="M7 6h10M6 8l5 8M18 8l-5 8"/>'),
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
  spark: ic('<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>'),
  download: ic('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  alert: ic('<path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17.5v.5"/>'),
  check: ic('<path d="M5 12.5l4.5 4.5L19 7"/>'),
  back: ic('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
  play: ic('<path d="M7 5l12 7-12 7z"/>'),
  filter: ic('<path d="M4 5h16l-6 7v6l-4 2v-8z"/>'),
  lock: ic('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>'),
  replay: ic('<path d="M4 12a8 8 0 1 0 3-6.2M4 4v4h4"/>'),
  steps: ic('<rect x="4" y="4" width="6" height="6" rx="1.5"/><rect x="14" y="14" width="6" height="6" rx="1.5"/><path d="M10 7h4a3 3 0 0 1 3 3v4"/>'),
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
<div class="bg" aria-hidden="true"><span class="orb o1"></span><span class="orb o2"></span><span class="orb o3"></span><div class="grid"></div></div>
<aside class="rail">
  <a href="#/" class="brand">${MARK}<span>Keystone</span></a>
  <nav>
    <span class="ind"></span>
    <a href="#/">${ICONS.flow}<span>Scenarios</span></a>
    <a href="#/runs">${ICONS.runs}<span>Runs</span></a>
    <a href="#/connections">${ICONS.plug}<span>Connections</span></a>
    <a href="#/secrets">${ICONS.key}<span>Secrets</span></a>
  </nav>
  <div class="rail-foot">
    <button class="rail-btn" id="palBtn" type="button">${ICONS.search}<span>Jump to…</span><kbd>Ctrl K</kbd></button>
    <button class="rail-btn" id="theme" type="button"><span id="themeIc"></span><span id="themeTx"></span></button>
    <button class="rail-btn" id="logout" type="button">${ICONS.out}<span>Sign out</span></button>
  </div>
</aside>
<main id="main"></main>
<div id="toasts" aria-live="polite"></div>
<dialog id="dlg"><div class="dlg-ic">${ICONS.bolt}</div><h3 id="dlgT"></h3><p id="dlgB"></p><div class="row end"><button type="button" class="ghost" id="dlgN">Cancel</button><button type="button" class="primary go" id="dlgY"></button></div></dialog>
<dialog id="pal"><div class="pal-in">${ICONS.search}<input id="palQ" placeholder="Jump to a scenario or page" autocomplete="off"><kbd>Esc</kbd></div><ul id="palL"></ul></dialog>
<script src="/app/app.js"></script>
</body>
</html>`;

export const CSS = `
@property --ang { syntax: '<angle>'; initial-value: 0deg; inherits: false; }
:root { color-scheme: dark; --bg:#090e13; --panel:rgba(19,27,36,.66); --panel-2:rgba(255,255,255,.04); --solid:#121a23; --line:rgba(160,182,206,.12); --line-2:rgba(160,182,206,.22); --ink:#e9eef4; --muted:#8e9cad; --dim:#64717f; --brand:#e8a24e; --brand-2:#ffcf8a; --brand-ink:#1a1208; --live:#38d996; --shadow:#a38bff; --off:#6f7b88; --bad:#ff6b6b; --warn:#f2b35b; --r:16px; --ease:cubic-bezier(.2,.8,.2,1); --spring:cubic-bezier(.3,1.45,.5,1); --lift:0 24px 60px -24px rgba(0,0,0,.7); }
[data-theme=light] { color-scheme: light; --bg:#f3efe7; --panel:rgba(255,255,255,.72); --panel-2:rgba(34,49,58,.04); --solid:#fffdf9; --line:rgba(34,49,58,.1); --line-2:rgba(34,49,58,.18); --ink:#1c2830; --muted:#5d6a74; --dim:#8a949b; --brand:#c97723; --brand-2:#e9a253; --brand-ink:#fff; --live:#0e9a68; --shadow:#6b52d6; --off:#8b959c; --bad:#c9352b; --warn:#a4620a; --lift:0 24px 50px -28px rgba(60,40,10,.35); }
* { box-sizing:border-box; }
html, body { margin:0; }
body { font:14.5px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Inter, sans-serif; color:var(--ink); background:var(--bg); min-height:100vh; display:grid; grid-template-columns:248px minmax(0,1fr); -webkit-font-smoothing:antialiased; }
body.out { grid-template-columns:1fr; }
body.out .rail { display:none; }

.bg { position:fixed; inset:0; z-index:-1; overflow:hidden; pointer-events:none; }
.bg .grid { position:absolute; inset:0; background-image:linear-gradient(var(--line) 1px, transparent 1px), linear-gradient(90deg, var(--line) 1px, transparent 1px); background-size:44px 44px; mask-image:radial-gradient(ellipse 80% 60% at 50% 0%, #000 30%, transparent 75%); -webkit-mask-image:radial-gradient(ellipse 80% 60% at 50% 0%, #000 30%, transparent 75%); opacity:.6; }
.orb { position:absolute; border-radius:50%; filter:blur(90px); opacity:.32; animation:drift 26s ease-in-out infinite alternate; }
.o1 { width:520px; height:520px; background:var(--brand); top:-240px; left:22%; }
.o2 { width:440px; height:440px; background:var(--shadow); top:32%; right:-180px; opacity:.2; animation-duration:32s; }
.o3 { width:380px; height:380px; background:var(--live); bottom:-220px; left:-120px; opacity:.13; animation-duration:38s; }
[data-theme=light] .orb { opacity:.16; }
@keyframes drift { to { transform:translate3d(90px,60px,0) scale(1.18); } }

.rail { position:sticky; top:0; height:100vh; display:flex; flex-direction:column; gap:6px; padding:22px 14px; border-right:1px solid var(--line); background:var(--panel); backdrop-filter:blur(20px) saturate(140%); -webkit-backdrop-filter:blur(20px) saturate(140%); z-index:5; }
.brand { display:flex; align-items:center; gap:10px; padding:4px 10px 20px; color:var(--ink); text-decoration:none; font-weight:700; font-size:18px; letter-spacing:-.01em; }
.mark { width:28px; height:28px; flex:none; overflow:visible; }
.mark .a { fill:var(--ink); }
.mark .k { fill:var(--brand); stroke:var(--solid); transform-box:fill-box; transform-origin:50% 100%; }
.brand:hover .mark .k { animation:bob .7s var(--spring); }
@keyframes bob { 35% { transform:translateY(-4px) rotate(-6deg); } }
nav { position:relative; display:flex; flex-direction:column; gap:2px; }
nav a { position:relative; z-index:1; display:flex; align-items:center; gap:12px; padding:10px 12px; border-radius:11px; color:var(--muted); text-decoration:none; font-weight:520; transition:color .2s; }
nav a:hover { color:var(--ink); }
nav a.on { color:var(--ink); }
nav a .ic { transition:color .3s, transform .35s var(--spring); }
nav a:hover .ic { transform:scale(1.12); }
nav a.on .ic { color:var(--brand); }
.ind { position:absolute; left:0; right:0; top:0; height:40px; border-radius:11px; opacity:0; background:linear-gradient(90deg, color-mix(in srgb, var(--brand) 16%, transparent), color-mix(in srgb, var(--brand) 3%, transparent)); box-shadow:inset 0 0 0 1px color-mix(in srgb, var(--brand) 22%, transparent); transition:transform .5s var(--spring), height .3s var(--ease), opacity .25s; }
.ind::before { content:""; position:absolute; left:-14px; top:10px; bottom:10px; width:3px; border-radius:3px; background:var(--brand); box-shadow:0 0 12px var(--brand); }
.rail-foot { margin-top:auto; display:flex; flex-direction:column; gap:2px; }
.rail-btn { display:flex; align-items:center; gap:12px; width:100%; padding:9px 12px; border-radius:11px; background:none; color:var(--muted); font-weight:520; text-align:left; transition:background .2s, color .2s; }
.rail-btn:hover { background:var(--panel-2); color:var(--ink); }
#themeIc { display:inline-flex; transition:transform .5s var(--spring); }
#theme:hover #themeIc { transform:rotate(-25deg) scale(1.1); }
kbd { margin-left:auto; font:11px ui-monospace, Menlo, monospace; padding:2px 6px; border-radius:6px; border:1px solid var(--line-2); color:var(--dim); }
.ic { width:18px; height:18px; flex:none; }

main { min-width:0; width:100%; max-width:1320px; padding:40px clamp(20px,4vw,56px) 90px; view-transition-name:page; }
html.vt-theme main { view-transition-name:none; }
main.enter > * { animation:rise .5s var(--ease) both; }
.reveal { animation:rise .55s var(--ease) both; animation-delay:calc(var(--i,0) * 45ms); }
@keyframes rise { from { opacity:0; transform:translateY(12px); } }
::view-transition-old(page) { animation:vt-out .18s ease both; }
::view-transition-new(page) { animation:vt-in .45s var(--ease) both; }
@keyframes vt-out { to { opacity:0; transform:translateY(-6px); filter:blur(3px); } }
@keyframes vt-in { from { opacity:0; transform:translateY(14px); filter:blur(4px); } }
html.vt-theme::view-transition-old(root), html.vt-theme::view-transition-new(root) { animation:none; mix-blend-mode:normal; }

h1 { font-size:30px; line-height:1.15; letter-spacing:-.025em; margin:0 0 6px; font-weight:720; }
h2 { font-size:15px; margin:34px 0 12px; font-weight:650; }
.eyebrow { margin:0 0 6px; font-size:11.5px; font-weight:650; letter-spacing:.14em; text-transform:uppercase; color:var(--brand); }
.muted { color:var(--muted); } .dim { color:var(--dim); } .small { font-size:12.5px; }
.mono { font-family:ui-monospace, SFMono-Regular, Menlo, monospace; font-size:12px; }
a { color:var(--ink); text-underline-offset:3px; text-decoration-color:var(--line-2); transition:color .2s; }
a:hover { color:var(--brand); }
.page-h { display:flex; justify-content:space-between; align-items:flex-end; gap:24px; flex-wrap:wrap; margin-bottom:26px; }
.page-h p { margin:0; max-width:72ch; }
.row { display:flex; gap:10px; align-items:center; flex-wrap:wrap; }
.row.end { justify-content:flex-end; } .row.between { justify-content:space-between; }

.panel { position:relative; background:var(--panel); border:1px solid var(--line); border-radius:var(--r); padding:18px; backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px); }
button { font:inherit; cursor:pointer; border:0; }
.primary, .secondary, .ghost { display:inline-flex; align-items:center; gap:8px; padding:9px 16px; border-radius:11px; font-weight:620; transition:transform .25s var(--spring), box-shadow .25s, background .25s, color .2s; text-decoration:none; }
.primary { position:relative; overflow:hidden; color:var(--brand-ink); background:linear-gradient(135deg, var(--brand-2), var(--brand)); box-shadow:0 8px 24px -10px var(--brand), inset 0 1px 0 rgba(255,255,255,.35); }
.primary::after { content:""; position:absolute; inset:0; background:linear-gradient(110deg, transparent 30%, rgba(255,255,255,.5) 50%, transparent 70%); transform:translateX(-120%); transition:transform .8s var(--ease); }
.primary:hover::after { transform:translateX(120%); }
.primary:hover, .secondary:hover, .ghost:hover { transform:translateY(-1px); }
.primary:active, .secondary:active, .ghost:active { transform:scale(.97); }
.secondary { background:var(--panel-2); color:var(--ink); box-shadow:inset 0 0 0 1px var(--line-2); }
.ghost { background:transparent; color:var(--muted); box-shadow:inset 0 0 0 1px var(--line); }
.ghost:hover { color:var(--ink); }
.go { background:linear-gradient(135deg, color-mix(in srgb, var(--live) 70%, #fff), var(--live)); color:#03140c; box-shadow:0 8px 24px -10px var(--live); }
button:disabled { opacity:.55; cursor:default; transform:none; }
.wide { width:100%; justify-content:center; padding:12px; }
.arrow { transition:transform .3s var(--spring); }
.primary:hover .arrow { transform:translateX(4px); }
input, select, textarea { font:inherit; color:var(--ink); background:color-mix(in srgb, var(--solid) 70%, transparent); border:1px solid var(--line-2); border-radius:11px; padding:9px 12px; outline:none; transition:border-color .2s, box-shadow .25s; }
input:focus, select:focus, textarea:focus { border-color:var(--brand); box-shadow:0 0 0 4px color-mix(in srgb, var(--brand) 18%, transparent); }
textarea { width:100%; min-height:120px; resize:vertical; font-family:ui-monospace, Menlo, monospace; font-size:12.5px; line-height:1.55; }
::placeholder { color:var(--dim); }
.check { display:flex; gap:8px; align-items:center; color:var(--muted); font-size:13px; margin-top:10px; }
.check input { accent-color:var(--brand); }

.login { min-height:calc(100vh - 130px); display:grid; place-items:center; }
.login-card { width:min(420px,100%); text-align:center; padding:42px 36px 34px; background:var(--panel); border:1px solid var(--line); border-radius:24px; backdrop-filter:blur(24px); -webkit-backdrop-filter:blur(24px); box-shadow:var(--lift); animation:rise .8s var(--ease) both .1s; }
.hero-mark { width:92px; height:92px; overflow:visible; }
.hero-mark .a { fill:var(--ink); fill-opacity:0; stroke:var(--ink); stroke-width:.5; stroke-dasharray:1; stroke-dashoffset:1; animation:draw 1.3s var(--ease) forwards .25s, fillin .6s ease forwards 1.25s; }
.hero-mark .k { fill:var(--brand); transform-box:fill-box; transform-origin:50% 100%; animation:drop .85s var(--spring) both 1.4s, glow 3.2s ease-in-out infinite 2.4s; }
@keyframes draw { to { stroke-dashoffset:0; } }
@keyframes fillin { to { fill-opacity:1; } }
@keyframes drop { from { opacity:0; transform:translateY(-26px) rotate(-10deg); } 55% { opacity:1; } }
@keyframes glow { 50% { filter:drop-shadow(0 0 8px var(--brand)); } }
.wordmark { font-size:34px; margin:16px 0 2px; background:linear-gradient(90deg, var(--ink) 40%, var(--brand-2) 50%, var(--ink) 60%); background-size:250% 100%; background-position:100% 0; -webkit-background-clip:text; background-clip:text; color:transparent; animation:shine 5s ease-in-out infinite 1.8s; }
@keyframes shine { 0% { background-position:100% 0; } 40%, 100% { background-position:0% 0; } }
.login form { margin-top:26px; text-align:left; display:grid; gap:14px; }
.field { display:grid; gap:6px; font-size:12.5px; color:var(--muted); font-weight:600; }
.fine { font-size:12px; color:var(--dim); margin:20px 0 0; }
.shake { animation:shake .45s var(--ease); }
@keyframes shake { 20%, 60% { transform:translateX(-7px); } 40%, 80% { transform:translateX(7px); } }

.stats { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:14px; margin-bottom:22px; }
.stat { position:relative; overflow:hidden; padding:16px 18px; border-radius:var(--r); background:var(--panel); border:1px solid var(--line); backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px); }
.stat::after { content:""; position:absolute; right:-34px; top:-34px; width:120px; height:120px; border-radius:50%; background:var(--c); opacity:.16; filter:blur(22px); transition:opacity .4s; }
.stat:hover::after { opacity:.3; }
.stat-n { font-size:32px; font-weight:720; letter-spacing:-.03em; font-variant-numeric:tabular-nums; }
.stat-l { display:flex; align-items:center; gap:8px; color:var(--muted); font-size:12.5px; font-weight:560; }
.stat-l .dot { margin:0; }
.stat.live { --c:var(--live); } .stat.shadow { --c:var(--shadow); } .stat.off { --c:var(--off); } .stat.total { --c:var(--brand); }

.compose-row { display:grid; grid-template-columns:1.6fr 1fr; gap:16px; margin-bottom:30px; }
.composer { position:relative; border-radius:var(--r); padding:1px; background:conic-gradient(from var(--ang), var(--line-2), var(--brand) 10%, var(--shadow) 22%, var(--line-2) 34%, var(--line-2)); animation:spin 9s linear infinite; }
.composer.busy { animation-duration:1.4s; }
@keyframes spin { to { --ang:360deg; } }
.composer-in { height:100%; background:var(--solid); border-radius:calc(var(--r) - 1px); padding:16px 18px; }
.composer textarea { border:0; background:transparent; padding:10px 0 6px; min-height:70px; font-family:inherit; font-size:15px; box-shadow:none; resize:none; }
.composer textarea:focus { box-shadow:none; }
.composer-h { display:flex; align-items:center; gap:10px; flex-wrap:wrap; }
.composer-h .ic { color:var(--brand); }
.composer-h .muted { font-size:12.5px; }
.import { display:flex; flex-direction:column; gap:8px; }
.import p { margin:0; }
.import .row input { flex:1; min-width:120px; }
.build { display:inline-flex; gap:3px; align-items:flex-end; height:14px; vertical-align:-2px; margin-right:6px; }
.build i { width:6px; height:6px; border-radius:1.5px; background:var(--brand); animation:stack 1.2s var(--spring) infinite; }
.build i:nth-child(2) { animation-delay:.15s; } .build i:nth-child(3) { animation-delay:.3s; }
@keyframes stack { 0%, 100% { transform:translateY(0); } 30% { transform:translateY(-8px); } }

.toolbar { display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap; margin-bottom:14px; }
.chips { display:inline-flex; gap:4px; padding:4px; border-radius:12px; background:var(--panel); border:1px solid var(--line); }
.chip { padding:6px 13px; border-radius:9px; background:none; color:var(--muted); font-weight:560; font-size:13px; text-decoration:none; transition:background .25s, color .2s, box-shadow .25s; }
.chip:hover { color:var(--ink); }
.chip.on { background:var(--panel-2); color:var(--ink); box-shadow:inset 0 0 0 1px var(--line-2); }
.search { display:flex; align-items:center; gap:8px; padding:0 12px; border-radius:11px; background:var(--panel); border:1px solid var(--line); color:var(--dim); transition:border-color .2s, box-shadow .25s; }
.search:focus-within { border-color:var(--brand); box-shadow:0 0 0 4px color-mix(in srgb, var(--brand) 16%, transparent); }
.search input { border:0; background:none; padding:9px 0; width:220px; box-shadow:none; }
.search input:focus { box-shadow:none; }

.cards { display:grid; grid-template-columns:repeat(auto-fill, minmax(330px,1fr)); gap:14px; }
.scard { position:relative; display:flex; flex-direction:column; gap:10px; padding:18px; border-radius:var(--r); background:var(--panel); border:1px solid var(--line); backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px); cursor:pointer; isolation:isolate; transition:transform .4s var(--spring), border-color .3s, box-shadow .4s; }
.scard::before { content:""; position:absolute; inset:0; z-index:-1; border-radius:inherit; background:radial-gradient(400px circle at var(--mx,50%) var(--my,0%), color-mix(in srgb, var(--brand) 15%, transparent), transparent 45%); opacity:0; transition:opacity .35s; }
.scard:hover { transform:translateY(-4px); border-color:var(--line-2); box-shadow:var(--lift); }
.scard:hover::before { opacity:1; }
.scard[hidden] { display:none; }
.scard-top { display:flex; gap:10px; align-items:flex-start; }
.scard-name { font-weight:650; font-size:15px; line-height:1.35; text-decoration:none; display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; }
.scard-foot { margin-top:auto; display:flex; justify-content:space-between; align-items:center; gap:10px; padding-top:12px; border-top:1px solid var(--line); }
.meta { display:flex; gap:6px; flex-wrap:wrap; }
.tag { display:inline-flex; align-items:center; gap:6px; padding:3px 9px; border-radius:99px; font-size:12px; color:var(--muted); background:var(--panel-2); border:1px solid var(--line); }
.tag .ic { width:13px; height:13px; }
.empty { text-align:center; padding:56px 20px; color:var(--muted); }

.dot { position:relative; flex:none; display:inline-block; width:9px; height:9px; margin-top:6px; border-radius:50%; background:var(--off); transition:background .3s; }
.dot.live { background:var(--live); } .dot.shadow { background:var(--shadow); }
.dot.live::after { content:""; position:absolute; inset:0; border-radius:50%; background:var(--live); animation:ping 1.8s cubic-bezier(0,0,.2,1) infinite; }
@keyframes ping { 75%, 100% { transform:scale(2.8); opacity:0; } }

.apps { display:flex; flex-wrap:wrap; gap:6px; min-height:28px; }
.badge { --c:#7d8ea3; display:inline-grid; place-items:center; flex:none; width:28px; height:28px; border-radius:9px; font:700 10.5px/1 ui-sans-serif, system-ui, sans-serif; color:#fff; background:linear-gradient(145deg, color-mix(in srgb, var(--c) 88%, #fff), color-mix(in srgb, var(--c) 80%, #000)); box-shadow:0 0 0 2px var(--solid), 0 6px 14px -6px var(--c); transition:transform .35s var(--spring), box-shadow .35s; }
.apps .badge:hover { transform:translateY(-5px) scale(1.1); z-index:1; }

.seg { position:relative; display:inline-grid; grid-template-columns:repeat(3,1fr); padding:3px; border-radius:11px; background:var(--panel-2); box-shadow:inset 0 0 0 1px var(--line); isolation:isolate; }
.seg button { position:relative; z-index:1; padding:5px 12px; background:none; color:var(--muted); font-size:12.5px; font-weight:620; border-radius:8px; transition:color .3s; }
.seg button:hover { color:var(--ink); }
.seg .thumb { position:absolute; z-index:0; top:3px; bottom:3px; left:3px; width:calc((100% - 6px) / 3); border-radius:8px; background:var(--off); transition:transform .5s var(--spring), background .35s, box-shadow .35s; }
.seg[data-v=shadow] .thumb { transform:translateX(100%); background:var(--shadow); box-shadow:0 4px 16px -4px var(--shadow); }
.seg[data-v=live] .thumb { transform:translateX(200%); background:var(--live); box-shadow:0 4px 16px -4px var(--live); }
.seg[data-v=off] button[data-v=off], .seg[data-v=shadow] button[data-v=shadow], .seg[data-v=live] button[data-v=live] { color:#fff; }
.seg[data-v=live] button[data-v=live] { color:#03140c; }
.mode-big .seg button { padding:8px 18px; font-size:13.5px; }

.back { display:inline-flex; align-items:center; gap:6px; margin-bottom:14px; color:var(--muted); font-size:13px; text-decoration:none; }
.back .ic { width:16px; height:16px; transition:transform .3s var(--spring); }
.back:hover .ic { transform:translateX(-4px); }
.notice { margin-bottom:16px; border-color:color-mix(in srgb, var(--warn) 35%, transparent); background:color-mix(in srgb, var(--warn) 8%, var(--panel)); }
.notice ul { margin:8px 0 0; padding-left:20px; }
.ready { margin-bottom:22px; }
.ready-h { display:flex; align-items:center; gap:10px; }
.ready.warn { border-color:color-mix(in srgb, var(--warn) 35%, transparent); background:color-mix(in srgb, var(--warn) 7%, var(--panel)); }
.ready.warn .ready-h .ic { color:var(--warn); }
.ready.ok { display:flex; align-items:center; gap:10px; border-color:color-mix(in srgb, var(--live) 35%, transparent); }
.ready.ok .ic { color:var(--live); }
.checklist { list-style:none; margin:12px 0 0; padding:0; display:grid; gap:6px; }
.checklist li { display:flex; align-items:center; gap:10px; padding:8px 12px; border-radius:10px; background:var(--panel-2); animation:rise .5s var(--ease) both; animation-delay:calc(var(--i) * 70ms + 150ms); }
.checklist li::before { content:""; flex:none; width:14px; height:14px; border-radius:5px; border:1.5px solid var(--warn); }
.split { display:grid; grid-template-columns:minmax(0,1.35fr) minmax(0,1fr); gap:22px; align-items:start; }
.sticky { position:sticky; top:20px; }
.h2-in { display:flex; align-items:center; gap:8px; margin:0 0 6px; }
.h2-in .ic { color:var(--brand); }

.pipe-l { list-style:none; margin:0; padding:0; position:relative; }
.pipe-l::before { content:""; position:absolute; left:13px; top:16px; bottom:16px; width:2px; border-radius:2px; background:linear-gradient(var(--line-2), var(--line)); }
.node { position:relative; display:grid; grid-template-columns:28px minmax(0,1fr); gap:12px; padding:7px 0; animation:rise .5s var(--ease) both; }
.node > .badge { margin:0; position:relative; z-index:1; }
.nt { display:flex; gap:8px; align-items:baseline; font-weight:600; }
.nid { font:600 11px ui-monospace, Menlo, monospace; color:var(--dim); }
.preview { font-size:12.5px; color:var(--muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.fchip { display:inline-flex; gap:6px; align-items:center; margin-top:4px; padding:2px 9px; border-radius:99px; font-size:11.5px; color:var(--warn); background:color-mix(in srgb, var(--warn) 11%, transparent); }
.fchip .ic { width:12px; height:12px; }
.routes { grid-column:1 / -1; display:grid; gap:8px; margin:6px 0 4px 28px; }
.route { border:1px solid var(--line); border-radius:12px; padding:0 12px 4px; background:var(--panel-2); }
.route > summary { list-style:none; display:flex; justify-content:space-between; gap:10px; padding:9px 0; cursor:pointer; font-size:11.5px; font-weight:680; letter-spacing:.07em; text-transform:uppercase; color:var(--muted); }
.route > summary::-webkit-details-marker { display:none; }
.route > summary .dim { text-transform:none; letter-spacing:0; font-weight:500; }
.chev { display:inline-block; margin-right:6px; transition:transform .3s var(--spring); }
.route[open] > summary .chev { transform:rotate(90deg); }
.route.err { border-color:color-mix(in srgb, var(--bad) 30%, transparent); }
.route.err > summary { color:var(--bad); }
.node.st-ok > .badge { box-shadow:0 0 0 2px var(--solid), 0 0 0 4px var(--live), 0 0 22px var(--live); animation:pop .55s var(--spring); }
.node.st-planned > .badge { box-shadow:0 0 0 2px var(--solid), 0 0 0 4px var(--shadow), 0 0 22px var(--shadow); animation:pop .55s var(--spring); }
.node.st-error > .badge { box-shadow:0 0 0 2px var(--solid), 0 0 0 4px var(--bad), 0 0 22px var(--bad); animation:pop .55s var(--spring); }
.node.st-skipped > .badge { opacity:.4; }
@keyframes pop { 40% { transform:scale(1.28); } }

.result { display:flex; align-items:center; gap:10px; margin-top:16px; padding:12px 14px; border-radius:12px; font-weight:600; animation:rise .4s var(--ease) both; }
.result.ok { color:var(--live); background:color-mix(in srgb, var(--live) 11%, transparent); }
.result.bad { color:var(--bad); background:color-mix(in srgb, var(--bad) 11%, transparent); }
.steps { list-style:none; margin:14px 0 0; padding:0; }
.step { position:relative; display:grid; grid-template-columns:16px minmax(0,1fr); gap:12px; padding:8px 0; }
.step::before { content:""; position:absolute; left:7px; top:24px; bottom:-8px; width:2px; background:var(--line); }
.step:last-child::before { display:none; }
.sdot { position:relative; z-index:1; width:16px; height:16px; margin-top:3px; border-radius:50%; border:2px solid var(--off); background:var(--solid); }
.step.ok .sdot { border-color:var(--live); background:color-mix(in srgb, var(--live) 30%, var(--solid)); }
.step.planned .sdot { border-color:var(--shadow); background:color-mix(in srgb, var(--shadow) 30%, var(--solid)); }
.step.error .sdot { border-color:var(--bad); background:var(--bad); }
.sb b { font-weight:600; word-break:break-word; }
.bar { height:3px; margin-top:6px; border-radius:3px; background:var(--panel-2); overflow:hidden; }
.bar i { display:block; height:100%; border-radius:3px; background:linear-gradient(90deg, var(--brand), var(--brand-2)); transform-origin:left; animation:grow .9s var(--ease) both; animation-delay:calc(var(--i,0) * 45ms + 200ms); }
@keyframes grow { from { transform:scaleX(0); } }
.err-t { margin-top:6px; color:var(--bad); font-size:13px; }
details > summary { cursor:pointer; }
.sb details > summary, .panel > details > summary { color:var(--muted); font-size:12.5px; margin-top:6px; }
pre { margin:8px 0 0; padding:12px; max-height:380px; overflow:auto; border-radius:10px; border:1px solid var(--line); background:color-mix(in srgb, var(--solid) 80%, transparent); font-size:12px; white-space:pre-wrap; word-break:break-word; }
.msg { margin:12px 0; padding:11px 14px; border-radius:12px; border:1px solid transparent; animation:rise .4s var(--ease) both; }
.msg.bad { color:var(--bad); background:color-mix(in srgb, var(--bad) 10%, transparent); border-color:color-mix(in srgb, var(--bad) 25%, transparent); }
.msg.warn { color:var(--warn); background:color-mix(in srgb, var(--warn) 10%, transparent); }
.msg.good { color:var(--live); background:color-mix(in srgb, var(--live) 10%, transparent); }

.table { width:100%; border-collapse:separate; border-spacing:0; background:var(--panel); border:1px solid var(--line); border-radius:var(--r); overflow:hidden; backdrop-filter:blur(16px); -webkit-backdrop-filter:blur(16px); }
.table th, .table td { text-align:left; padding:12px 16px; border-bottom:1px solid var(--line); vertical-align:middle; }
.table th { font-size:11px; text-transform:uppercase; letter-spacing:.09em; color:var(--dim); font-weight:650; }
.table tr:last-child td { border-bottom:0; }
.table tbody tr { transition:background .2s; }
.table tbody tr:hover { background:var(--panel-2); }
.table td.err-c { color:var(--bad); font-size:13px; }
.pill { display:inline-flex; align-items:center; gap:6px; padding:2px 10px; border-radius:99px; font-size:12px; font-weight:620; color:var(--muted); background:var(--panel-2); border:1px solid var(--line); white-space:nowrap; }
.pill.live, .pill.ok { color:var(--live); background:color-mix(in srgb, var(--live) 13%, transparent); border-color:transparent; }
.pill.shadow, .pill.planned { color:var(--shadow); background:color-mix(in srgb, var(--shadow) 14%, transparent); border-color:transparent; }
.pill.error { color:var(--bad); background:color-mix(in srgb, var(--bad) 13%, transparent); border-color:transparent; }
.versions { list-style:none; margin:0; padding:0; display:grid; gap:8px; }
.versions li { display:flex; gap:10px; align-items:center; }
.vtag { padding:2px 7px; border-radius:6px; font:700 11px ui-monospace, Menlo, monospace; color:var(--brand); background:color-mix(in srgb, var(--brand) 15%, transparent); }

.conns { display:grid; grid-template-columns:repeat(auto-fill, minmax(260px,1fr)); gap:12px; }
.conn { display:flex; gap:12px; align-items:center; }
.conn .badge { margin:0; }
.form { display:grid; gap:12px; }
.form .row input { flex:1; min-width:160px; }
.secret { display:inline-flex; align-items:center; gap:6px; margin:4px; padding:5px 11px; border-radius:99px; font:12.5px ui-monospace, Menlo, monospace; background:var(--panel-2); border:1px solid var(--line); animation:rise .45s var(--ease) both; animation-delay:calc(var(--i,0) * 35ms); }
.secret .ic { width:13px; height:13px; color:var(--brand); }

#toasts { position:fixed; right:22px; bottom:22px; z-index:50; display:grid; gap:10px; }
.toast { display:flex; align-items:center; gap:10px; min-width:240px; max-width:380px; padding:12px 16px; border-radius:14px; background:var(--solid); border:1px solid var(--line-2); box-shadow:var(--lift); font-weight:560; animation:tin .5s var(--spring) both; }
.toast::before { content:""; flex:none; width:8px; height:8px; border-radius:50%; background:var(--brand); box-shadow:0 0 10px var(--brand); }
.toast.good::before { background:var(--live); box-shadow:0 0 10px var(--live); }
.toast.bad::before { background:var(--bad); box-shadow:0 0 10px var(--bad); }
.toast.info::before { background:var(--shadow); box-shadow:0 0 10px var(--shadow); }
.toast.bye { animation:tout .35s var(--ease) both; }
@keyframes tin { from { opacity:0; transform:translateY(18px) scale(.95); } }
@keyframes tout { to { opacity:0; transform:translateX(40px); } }

dialog { width:calc(100% - 40px); max-width:440px; padding:26px; border:1px solid var(--line-2); border-radius:20px; color:var(--ink); background:var(--solid); box-shadow:0 40px 90px -20px rgba(0,0,0,.6); }
dialog[open] { animation:dpop .45s var(--spring); }
dialog::backdrop { background:rgba(5,8,12,.55); backdrop-filter:blur(6px); -webkit-backdrop-filter:blur(6px); animation:fade .3s ease; }
@keyframes dpop { from { opacity:0; transform:translateY(12px) scale(.94); } }
@keyframes fade { from { opacity:0; } }
.dlg-ic { display:grid; place-items:center; width:46px; height:46px; margin-bottom:14px; border-radius:14px; color:var(--live); background:color-mix(in srgb, var(--live) 15%, transparent); }
dialog h3 { margin:0 0 6px; font-size:18px; }
dialog p { margin:0 0 22px; color:var(--muted); }
#pal { max-width:580px; padding:0; margin:14vh auto auto; }
.pal-in { display:flex; align-items:center; gap:10px; padding:14px 18px; border-bottom:1px solid var(--line); color:var(--dim); }
.pal-in input { flex:1; padding:4px 0; border:0; background:none; font-size:16px; box-shadow:none; }
.pal-in input:focus { box-shadow:none; }
#palL { list-style:none; margin:0; padding:8px; max-height:52vh; overflow:auto; }
#palL li { display:flex; justify-content:space-between; align-items:center; gap:12px; padding:10px 12px; border-radius:10px; cursor:pointer; transition:background .15s; }
#palL li.on { background:color-mix(in srgb, var(--brand) 14%, transparent); }

.sk { border-radius:var(--r); background:linear-gradient(90deg, var(--panel-2) 25%, color-mix(in srgb, var(--ink) 8%, transparent) 50%, var(--panel-2) 75%); background-size:200% 100%; animation:shimmer 1.3s linear infinite; }
@keyframes shimmer { from { background-position:200% 0; } to { background-position:-200% 0; } }
.sk-h { width:280px; height:44px; margin-bottom:24px; }
.sk-grid { display:grid; grid-template-columns:repeat(auto-fill, minmax(330px,1fr)); gap:14px; }
.sk-card { height:180px; }

@media (max-width:1000px) { .split, .compose-row { grid-template-columns:1fr; } .stats { grid-template-columns:repeat(2,1fr); } .sticky { position:static; } }
@media (max-width:760px) {
  body { grid-template-columns:1fr; }
  .rail { height:auto; flex-direction:row; align-items:center; padding:10px 12px; overflow-x:auto; }
  .brand { padding:0 6px 0 2px; } .brand span, nav a span, .rail-btn span, .rail-btn kbd, .ind { display:none; }
  nav { flex-direction:row; } .rail-foot { flex-direction:row; margin:0 0 0 auto; }
  main { padding:24px 16px 70px; }
  .search input { width:150px; }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation-duration:.001ms !important; animation-iteration-count:1 !important; animation-delay:0s !important; transition-duration:.001ms !important; }
}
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

// App badges: a colour and two letters per app.
const APPC = {
  gateway: ["#8fa3bf", "WH"], "google-sheets": ["#1fa463", "GS"], "google-calendar": ["#4285f4", "GC"], "google-email": ["#ea4335", "GM"], gmail: ["#ea4335", "GM"], google: ["#4285f4", "G"],
  telegram: ["#2aabee", "TG"], whatsapp: ["#25d366", "WA"], "anthropic-claude": ["#d97757", "AI"], anthropic: ["#d97757", "AI"], "ai-tools": ["#d97757", "AI"],
  http: ["#3fa7d6", "HT"], "http-apikey": ["#3fa7d6", "KY"], razorpay: ["#3395ff", "RP"], "scenario-service": ["#a78bfa", "SC"], util: ["#7d8ea3", "FX"], json: ["#7d8ea3", "{}"],
  datastore: ["#c99a5b", "DS"], "zoom-user": ["#2d8cff", "ZM"], zoom: ["#2d8cff", "ZM"], make: ["#a259ff", "MK"], platform: ["#e8a24e", "KS"], regexp: ["#7d8ea3", "RX"], email: ["#ea4335", "EM"],
};
function badge(app) {
  let c = APPC[app];
  if (!c) { let h = 0; for (const ch of app) h = (h * 31 + ch.charCodeAt(0)) % 360; c = ["hsl(" + h + " 55% 55%)", app.replace(/[^a-z]/gi, "").slice(0, 2).toUpperCase()]; }
  return '<span class="badge" style="--c:' + c[0] + '" title="' + esc(app) + '">' + esc(c[1]) + "</span>";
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
function skeleton() { return '<div class="sk sk-h"></div><div class="sk-grid">' + '<div class="sk sk-card"></div>'.repeat(6) + "</div>"; }

function countUp(el) {
  const n = +el.dataset.n;
  if (reduce || !n) { el.textContent = n; return; }
  const t0 = performance.now(), d = 900;
  const step = (t) => { const p = Math.min(1, (t - t0) / d); el.textContent = Math.round(n * (1 - Math.pow(1 - p, 3))); if (p < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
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

// Theme: switching sweeps the new theme in as a circle from the button.
function applyTheme(t) {
  root.dataset.theme = t; localStorage.setItem("ks-theme", t);
  $("#themeIc").innerHTML = t === "light" ? ICON.moon : ICON.sun;
  $("#themeTx").textContent = t === "light" ? "Night mode" : "Day mode";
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
  tt.ready.then(() => root.animate({ clipPath: ["circle(0px at " + x + "px " + y + "px)", "circle(" + r + "px at " + x + "px " + y + "px)"] }, { duration: 650, easing: "cubic-bezier(.2,.8,.2,1)", pseudoElement: "::view-transition-new(root)" })).catch(() => {});
};

const HERO = '<svg class="hero-mark" viewBox="0 0 32 32" aria-hidden="true"><path class="a" pathLength="1" d="M4 29V16a12 12 0 0 1 24 0v13h-6V16a6 6 0 0 0-12 0v13z"/><path class="k" d="M11.6 1.4h8.8l-1.9 9.6h-5z"/></svg>';

async function login() {
  document.body.classList.add("out");
  const bad = sessionStorage.getItem("authFail"); sessionStorage.removeItem("authFail");
  await paint('<section class="login"><div class="login-card' + (bad ? " shake" : "") + '">' + HERO + '<h1 class="wordmark">Keystone</h1><p class="muted">Automations for The Coach Architect</p>' +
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
  if (card) { card.dataset.mode = v; $(".dot", card).className = "dot " + v; }
}
function wireModes(el) {
  $$(".seg", el).forEach((s) => s.addEventListener("click", async (e) => {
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
  ["live", "shadow", "off"].forEach((m) => { const el = $('.stat.' + m + ' .stat-n'); if (el) el.textContent = $$('.scard[data-mode="' + m + '"]').length; });
}

function card(s, i) {
  return '<article class="scard reveal" style="--i:' + Math.min(i, 16) + '" data-card data-mode="' + esc(s.mode) + '" data-name="' + esc((s.name + " " + s.id).toLowerCase()) + '">' +
    '<div class="scard-top"><span class="dot ' + esc(s.mode) + '"></span><a class="scard-name" href="#/s/' + esc(s.id) + '">' + esc(s.name) + "</a></div>" +
    '<div class="mono dim">' + esc(s.id) + "</div>" +
    '<div class="meta"><span class="tag">' + (s.hook ? ICON.bolt : ICON.clock) + schedText(s.schedule) + "</span>" + (s.nextRunAt ? '<span class="tag">' + ICON.next + when(s.nextRunAt) + "</span>" : "") + '<span class="tag">' + ICON.steps + s.modules + " steps</span></div>" +
    '<div class="apps">' + (s.apps || []).map(badge).join("") + "</div>" +
    '<div class="scard-foot">' + seg(s.modeKey, s.mode, s.name) + '<span class="dim small">v' + s.version + (s.makeScenarioId ? " · Make " + esc(s.makeScenarioId) : "") + "</span></div></article>";
}

async function scenarios() {
  const list = await api("scenarios"); scnCache = list;
  const n = (m) => list.filter((s) => s.mode === m).length;
  const stat = (cls, label, v) => '<div class="stat ' + cls + ' reveal"><div class="stat-n" data-n="' + v + '">0</div><div class="stat-l">' + (cls === "total" ? ICON.steps : '<span class="dot ' + cls + '"></span>') + label + "</div></div>";
  await paint(
    '<header class="page-h"><div><p class="eyebrow">Workspace</p><h1>Scenarios</h1><p class="muted">New and imported scenarios start switched off or in shadow. Switch one live only after a test run.</p></div></header>' +
    '<div class="stats">' + stat("live", "Live", n("live")) + stat("shadow", "Shadow", n("shadow")) + stat("off", "Off", n("off")) + stat("total", "Steps in total", list.reduce((a, s) => a + s.modules, 0)) + "</div>" +
    '<div class="compose-row reveal" style="--i:3"><div class="composer"><div class="composer-in"><div class="composer-h">' + ICON.spark + '<b>Describe a new automation</b><span class="muted">Claude drafts it. It starts switched off.</span></div>' +
    '<textarea id="desc" rows="3" placeholder="When someone fills the contact form, add them to the Leads sheet and alert me on Telegram."></textarea><div class="row between"><span id="draftMsg" class="muted small"></span><button class="primary" id="draft">Draft with Claude <span class="arrow">→</span></button></div></div></div>' +
    '<div class="panel import"><div class="composer-h">' + ICON.download + '<b>Import from Make</b></div><p class="muted small">Copies the blueprint, schedule and webhook. Make keeps running until this one is live.</p><div class="row"><input id="makeId" placeholder="Make scenario id" inputmode="numeric"><button id="imp" class="secondary">Import</button></div><label class="check"><input type="checkbox" id="copyData"> copy data store records</label><div id="impMsg"></div></div></div>' +
    '<div class="toolbar"><div class="chips" id="chips">' + ["all", "live", "shadow", "off"].map((f) => '<button class="chip' + (f === "all" ? " on" : "") + '" data-f="' + f + '">' + cap(f) + "</button>").join("") + "</div>" +
    '<label class="search">' + ICON.search + '<input id="q" placeholder="Filter scenarios"></label></div>' +
    (list.length ? '<div class="cards" id="cards">' + list.map(card).join("") + "</div>" : '<div class="empty panel">No scenarios yet. Import one from Make or describe one above.</div>'));
  $$(".stat-n").forEach(countUp);
  wireModes(main);
  const cards = $("#cards");
  if (cards) {
    cards.addEventListener("pointermove", (e) => { const c = e.target.closest(".scard"); if (!c) return; const r = c.getBoundingClientRect(); c.style.setProperty("--mx", e.clientX - r.left + "px"); c.style.setProperty("--my", e.clientY - r.top + "px"); });
    cards.addEventListener("click", (e) => { if (e.target.closest("button, a, input")) return; const c = e.target.closest(".scard"); if (c) location.hash = $(".scard-name", c).getAttribute("href"); });
  }
  const applyFilter = () => {
    const f = $(".chip.on").dataset.f, q = $("#q").value.trim().toLowerCase();
    $$(".scard").forEach((c) => { c.hidden = !((f === "all" || c.dataset.mode === f) && (!q || c.dataset.name.includes(q))); });
  };
  $("#chips").onclick = (e) => { const b = e.target.closest(".chip"); if (!b) return; $$(".chip").forEach((x) => x.classList.toggle("on", x === b)); applyFilter(); };
  $("#q").oninput = applyFilter;
  $("#draft").onclick = async () => {
    const desc = $("#desc").value.trim();
    if (desc.length < 10) { toast("Describe it in a sentence or two first.", "bad"); $("#desc").focus(); return; }
    const b = $("#draft"), msg = $("#draftMsg"), box = $(".composer");
    const lines = ["Reading your description…", "Choosing the modules…", "Wiring the steps…", "Checking filters and quiet hours…"];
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

function flowHtml(flow, collapse) {
  return '<ol class="pipe-l">' + flow.map((m) => {
    const doc = catalog[m.module];
    let h = '<li class="node" data-id="' + esc(m.id) + '">' + badge(appOf(m.module)) + '<div class="nb"><div class="nt"><span class="nid">' + esc(m.id) + "</span>" + esc(doc ? doc.title : m.module) + '</div><div class="mono dim">' + esc(m.module) + "</div>";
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

// After a test run, the pipeline lights up step by step.
function lightUp(steps) {
  $$(".node").forEach((n) => n.classList.remove("st-ok", "st-error", "st-planned", "st-skipped"));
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

async function scenario(id) {
  const [d, runList] = await Promise.all([api("scenarios/" + encodeURIComponent(id)), api("runs?automation=" + encodeURIComponent("scn:" + id) + "&limit=20")]);
  const s = d.scenario, setup = d.setup;
  const notes = JSON.parse(sessionStorage.getItem("draftNotes") || "null"); sessionStorage.removeItem("draftNotes");
  const report = JSON.parse(sessionStorage.getItem("importReport") || "null"); sessionStorage.removeItem("importReport");
  const items = [
    ...setup.unsupportedModules.map((m) => "Module not available yet: " + esc(m)),
    ...setup.missingConnections.map((c) => 'Connection <a href="#/connections?id=' + esc(c) + '">' + esc(c) + "</a> is not set up"),
    ...setup.missingSecrets.map((n) => 'Secret <a href="#/secrets?name=' + esc(n) + '">' + esc(n) + "</a> is not set"),
  ];
  const ready = setup.ready
    ? '<section class="panel ready ok reveal">' + ICON.check + "<b>Ready.</b><span class=\"muted\">Everything it needs is set up.</span></section>"
    : '<section class="panel ready warn reveal"><div class="ready-h">' + ICON.alert + '<b>Before this can run</b><span class="muted small">' + items.length + ' to set up</span></div><ul class="checklist">' + items.map((t, i) => '<li style="--i:' + i + '">' + t + "</li>").join("") + "</ul></section>";
  const notice = (title, list) => (list && list.length ? '<section class="panel notice reveal"><b>' + title + "</b><ul>" + list.map((n) => "<li>" + esc(n) + "</li>").join("") + "</ul></section>" : "");
  const total = countMods(s.blueprint.flow);
  await paint(
    '<a class="back" href="#/">' + ICON.back + "Scenarios</a>" +
    '<header class="page-h"><div><p class="eyebrow">' + (s.makeScenarioId ? "Imported from Make · " + esc(s.makeScenarioId) : "Keystone scenario") + "</p><h1>" + esc(s.name) + "</h1>" + (s.description ? '<p class="muted">' + esc(s.description) + "</p>" : "") +
    '<div class="meta" style="margin-top:12px"><span class="tag">' + (s.hook ? ICON.bolt + "webhook /hook/" + esc(s.hook) : ICON.clock + schedText(s.schedule)) + "</span>" + (s.nextRunAt ? '<span class="tag">' + ICON.next + "next " + when(s.nextRunAt) + "</span>" : "") + '<span class="tag">' + ICON.steps + total + ' steps</span><span class="tag">v' + s.version + "</span></div></div>" +
    '<div class="mode-big">' + seg("scn:" + s.id, d.mode, s.name) + "</div></header>" +
    notice("Claude’s notes on this draft", notes) + notice("From the import", report && report.warnings) + ready +
    '<div class="split"><section><h2>Pipeline</h2><div class="panel">' + (s.relaySecret ? '<p class="muted small" style="margin-top:0">Until it is live, calls are passed on to Make.</p>' : "") + flowHtml(s.blueprint.flow, total > 40) + "</div></section>" +
    '<aside><h2>&nbsp;</h2><div class="panel sticky"><h2 class="h2-in">' + ICON.play + 'Test run</h2><p class="muted small">The trigger data as JSON, as the webhook or bot would send it. Shadow runs read for real but only plan messages and changes.</p>' +
    '<textarea id="payload" spellcheck="false">{}</textarea><div class="row" style="margin-top:10px"><select id="runMode"><option value="shadow">Shadow (safe)</option><option value="live">Live</option></select><button class="primary" id="run">Run now <span class="arrow">→</span></button></div><div id="runOut"></div></div>' +
    '<h2>Versions</h2><div class="panel"><ol class="versions">' + d.versions.map((v) => '<li><span class="vtag">v' + v.version + '</span><span class="muted small">' + when(v.createdAt) + (v.note ? " · " + esc(v.note) : "") + "</span></li>").join("") + "</ol></div>" +
    '<div class="panel" style="margin-top:14px"><details><summary>Blueprint (JSON)</summary><pre>' + esc(JSON.stringify(s.blueprint, null, 2)) + "</pre></details></div></aside></div>" +
    "<h2>Recent runs</h2>" + runsTable(runList));
  wireModes(main);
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
  await paint('<header class="page-h"><div><p class="eyebrow">History</p><h1>Runs</h1><p class="muted">Every run, with each step it took. Open one to see the details or run it again in shadow.</p></div>' +
    '<div class="chips"><a class="chip' + (status ? "" : " on") + '" href="#/runs">All</a><a class="chip' + (status ? " on" : "") + '" href="#/runs?status=error">Failed</a></div></header>' + runsTable(list));
}

async function runDetail(id) {
  const d = await api("runs/" + encodeURIComponent(id));
  const back = d.run.automationId.startsWith("scn:") ? "#/s/" + d.run.automationId.slice(4) : "#/runs";
  await paint('<a class="back" href="' + back + '">' + ICON.back + "Back</a>" +
    '<header class="page-h"><div><p class="eyebrow">Run</p><h1>' + esc(d.run.automationId) + '</h1><div class="meta">' + pill(d.run.status) + pill(d.run.mode) + '<span class="tag">' + ICON.clock + when(d.run.startedAt) + "</span>" + (d.run.attempt > 1 ? '<span class="tag">try ' + d.run.attempt + "</span>" : "") + "</div></div>" +
    '<button class="secondary" id="replay">' + ICON.replay + "Run this event again in shadow</button></header>" +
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
};

async function connections(q) {
  const list = await api("connections");
  await paint('<header class="page-h"><div><p class="eyebrow">Accounts</p><h1>Connections</h1><p class="muted">Logins for the apps scenarios use. Stored encrypted and never shown again after saving. Imported scenarios refer to Make’s connection ids, so use the same id here.</p></div></header>' +
    (list.length ? '<div class="conns">' + list.map((c, i) => '<div class="panel conn reveal" style="--i:' + i + '">' + badge(c.app) + '<div><b>' + esc(c.label) + '</b><div class="mono dim">' + esc(c.app) + " · " + esc(c.id) + "</div></div></div>").join("") + "</div>" : '<div class="panel empty">No connections yet.</div>') +
    '<h2>Add or replace a connection</h2><form class="panel form reveal" id="f"><div class="row"><input id="cid" placeholder="Id (the Make connection id)" required value="' + esc(q.get("id") || "") + '"><select id="app">' + Object.keys(APPS).map((a) => "<option>" + a + "</option>").join("") + '</select><input id="label" placeholder="Label, e.g. TCA bot" required></div>' +
    '<label class="field">Credentials (JSON)<textarea id="secret" required></textarea></label><label class="field">Settings (JSON). For http-apikey, e.g. {"header": "Authorization", "prefix": "Bearer"}<textarea id="config" style="min-height:54px">{}</textarea></label><div class="row end"><button class="primary">Save connection</button></div></form>');
  const hint = () => ($("#secret").placeholder = APPS[$("#app").value]);
  $("#app").onchange = hint; hint();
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
  await paint('<header class="page-h"><div><p class="eyebrow">Vault</p><h1>Secrets</h1><p class="muted">Values used in scenarios as {{secret.name}}: tokens inside URLs, webhook addresses, keys. Stored encrypted, never shown again, and blanked out in run logs.</p></div></header>' +
    '<div class="panel">' + (names.length ? names.map((n, i) => '<span class="secret" style="--i:' + i + '">' + ICON.lock + esc(n) + "</span>").join("") : '<span class="muted">None yet.</span>') + "</div>" +
    '<h2>Set a secret</h2><form class="panel form reveal" id="f"><div class="row"><input id="n" placeholder="name" pattern="[a-z0-9_]+" required value="' + esc(q.get("name") || "") + '"><input id="v" type="password" placeholder="value" required autocomplete="off"><button class="primary">Save</button></div></form>');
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
    else if (parts[0] === "s") await scenario(decodeURIComponent(parts[1]));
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
