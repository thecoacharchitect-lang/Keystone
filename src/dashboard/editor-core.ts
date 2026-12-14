/**
 * The step editor's logic, as plain browser JavaScript (it goes into app.js as is, and the tests
 * load it the same way). A scenario's flow is Make's shape: a list of steps, where a router holds
 * routes (each a list) and a step may hold an "if it fails" list (onerror).
 *
 * A list is named by a key: "" is the main line, "<id>.r<k>" is route k of router <id>, and
 * "<id>.e" is the "if it fails" path of step <id>.
 */
export const EDITOR_CORE = String.raw`
function edFind(flow, id, key) {
  key = key || "";
  for (let i = 0; i < flow.length; i++) {
    const m = flow[i];
    if (String(m.id) === String(id)) return { mod: m, list: flow, index: i, key: key };
    const rs = m.routes || [];
    for (let k = 0; k < rs.length; k++) { const r = edFind(rs[k].flow || [], id, m.id + ".r" + k); if (r) return r; }
    if (m.onerror) { const r = edFind(m.onerror, id, m.id + ".e"); if (r) return r; }
  }
  return null;
}

function edGetList(flow, key) {
  if (!key) return flow;
  const x = /^(\d+)\.(?:r(\d+)|(e))$/.exec(key);
  if (!x) return null;
  const f = edFind(flow, x[1]);
  if (!f) return null;
  if (x[3]) { if (!f.mod.onerror) f.mod.onerror = []; return f.mod.onerror; }
  const r = (f.mod.routes || [])[Number(x[2])];
  if (!r) return null;
  if (!r.flow) r.flow = [];
  return r.flow;
}

function edAll(flow, out) {
  out = out || [];
  for (const m of flow) {
    out.push(m);
    (m.routes || []).forEach((r) => edAll(r.flow || [], out));
    if (m.onerror) edAll(m.onerror, out);
  }
  return out;
}

function edNextId(flow) { return edAll(flow).reduce((a, m) => Math.max(a, Number(m.id) || 0), 0) + 1; }

/** A new step for a module, with the shape the runner expects. */
function edNewStep(flow, module, doc) {
  const s = { id: edNextId(flow), module: module, version: 1, parameters: {}, mapper: {} };
  if (module === "builtin:BasicRouter") { s.routes = [{ flow: [] }, { flow: [] }]; delete s.mapper; }
  if (doc && doc.connection) s.parameters.__IMTCONN__ = "";
  return s;
}

function edInsert(flow, key, index, step) {
  const l = edGetList(flow, key);
  if (!l) return false;
  l.splice(Math.max(0, Math.min(index, l.length)), 0, step);
  return true;
}

function edRemove(flow, id) {
  const f = edFind(flow, id);
  if (!f) return null;
  f.list.splice(f.index, 1);
  return f.mod;
}

/** Moves a step up (-1) or down (+1) within its own list. The trigger stays first. */
function edMove(flow, id, delta, isTrigger) {
  const f = edFind(flow, id);
  if (!f) return false;
  const j = f.index + delta;
  if (j < 0 || j >= f.list.length) return false;
  if (isTrigger && (isTrigger(f.mod.module) || isTrigger(f.list[j].module))) return false;
  const t = f.list[j]; f.list[j] = f.mod; f.list[f.index] = t;
  return true;
}

/** A copy of a step (and everything inside it) with fresh ids, placed right after it. */
function edDuplicate(flow, id) {
  const f = edFind(flow, id);
  if (!f) return null;
  const copy = JSON.parse(JSON.stringify(f.mod));
  let next = edNextId(flow);
  edAll([copy]).forEach((m) => { m.id = next++; });
  f.list.splice(f.index + 1, 0, copy);
  return copy;
}

/** The steps that have run before a position: earlier steps on the way there, and the routers and failed steps it sits under. */
function edEarlier(flow, key, index) {
  function walk(list, k, acc) {
    if (k === key) return acc.concat(list.slice(0, index));
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      const before = acc.concat(list.slice(0, i), [m]);
      const rs = m.routes || [];
      for (let r = 0; r < rs.length; r++) { const got = walk(rs[r].flow || [], m.id + ".r" + r, before); if (got) return got; }
      if (m.onerror) { const got = walk(m.onerror, m.id + ".e", before); if (got) return got; }
    }
    return null;
  }
  return walk(flow, "", []) || [];
}

function edEarlierThan(flow, id) {
  const f = edFind(flow, id);
  return f ? edEarlier(flow, f.key, f.index) : [];
}

/** Step ids a value refers to inside {{ }}: "{{3.name}} {{ifempty(4.a; 5.b)}}" → [3, 4, 5]. */
function edRefs(v) {
  const out = new Set();
  const texts = [];
  (function leaves(x) {
    if (typeof x === "string") texts.push(x);
    else if (Array.isArray(x)) x.forEach(leaves);
    else if (x && typeof x === "object") Object.values(x).forEach(leaves);
  })(v);
  for (const text of texts) {
    for (const block of text.match(/\{\{[\s\S]*?\}\}/g) || []) {
      const inner = block.replace(/"(?:[^"\\]|\\.)*"/g, '""');
      for (const m of inner.matchAll(/(?<![\w.])(\d+)\.(?=[A-Za-z_\x60])/g)) out.add(Number(m[1]));
    }
  }
  return [...out];
}

/** What stops a draft from running, or will surprise you: [{id, level: "error"|"warn", text}]. */
function edProblems(flow, catalog, conns) {
  const out = [];
  const isTrig = (m) => !!(catalog[m] && catalog[m].trigger);
  if (!flow.length) out.push({ id: null, level: "error", text: "Add a first step: a trigger, or the first action of a timed scenario." });
  const have = new Set((conns || []).map((c) => String(c.id)));
  for (const m of edAll(flow)) {
    const doc = catalog[m.module];
    const f = edFind(flow, m.id);
    if (!doc || doc.available === false) out.push({ id: m.id, level: "error", text: m.module + " is not available here yet." });
    if (doc && doc.trigger && !(f.key === "" && f.index === 0)) out.push({ id: m.id, level: "error", text: "A trigger can only be the first step." });
    const p = m.parameters || {};
    const conn = p.__IMTCONN__ !== undefined ? p.__IMTCONN__ : p.apiKeyAccount;
    if ((doc && doc.connection) || conn !== undefined) {
      if (conn === undefined || conn === null || conn === "") out.push({ id: m.id, level: "error", text: "Choose a connection." });
      else if (conns && !have.has(String(conn))) out.push({ id: m.id, level: "warn", text: "Connection " + conn + " is not set up yet." });
    }
    if (m.module === "builtin:BasicRouter" && !(m.routes || []).length) out.push({ id: m.id, level: "warn", text: "This router has no routes." });
    const earlier = new Set(edEarlierThan(flow, m.id).map((x) => Number(x.id)));
    for (const r of edRefs({ mapper: m.mapper, filter: m.filter })) {
      if (!earlier.has(r)) out.push({ id: m.id, level: "error", text: "Uses step " + r + ", which does not run before it." });
    }
    if (m.filter) {
      for (const g of m.filter.conditions || []) for (const c of g) if (!c.o) out.push({ id: m.id, level: "error", text: "A filter condition has no operator." });
    }
    if (isTrig(m.module) && m.filter) out.push({ id: m.id, level: "warn", text: "Filters on a trigger are ignored." });
  }
  return out;
}

/** Paths a later step can use from a sample output: {message:{chat:{id:1}}} → ["message.chat.id", ...]. */
function edPaths(sample, limit) {
  limit = limit || 80;
  const out = [];
  const seg = (k) => (/^[A-Za-z_][\w]*$/.test(k) ? k : "\x60" + k + "\x60");
  function walk(v, path, depth) {
    if (out.length >= limit) return;
    if (Array.isArray(v)) {
      if (path) out.push({ path: path, sample: "[" + v.length + " items]" });
      if (v.length && depth < 4) walk(v[0], path + "[1]", depth + 1);
      return;
    }
    if (v && typeof v === "object") {
      if (v.$binary !== undefined) { if (path) out.push({ path: path, sample: "(file)" }); return; }
      for (const k of Object.keys(v)) walk(v[k], path ? path + "." + seg(k) : seg(k), depth + 1);
      return;
    }
    if (path) out.push({ path: path, sample: v === null || v === undefined ? "" : String(v).slice(0, 60) });
  }
  walk(sample, "", 0);
  return out;
}

/** Make-style ids for a new scenario: "Daily sales report" → "daily-sales-report", unique among taken ids. */
function edSlug(name, taken) {
  const base = String(name).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48) || "scenario";
  const set = new Set(taken || []);
  let id = base, n = 2;
  while (set.has(id)) id = base + "-" + n++;
  return id;
}
`;

/** The functions EDITOR_CORE defines, for tests. */
export const EDITOR_CORE_NAMES = ["edFind", "edGetList", "edAll", "edNextId", "edNewStep", "edInsert", "edRemove", "edMove", "edDuplicate", "edEarlier", "edEarlierThan", "edRefs", "edProblems", "edPaths", "edSlug"] as const;
