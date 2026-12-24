// Pont Yomitan : répond à /anki comme le ferait AnkiConnect, mais range les notes dans les flashcards Vaibū du compte.
// La clé personnelle est dans l'adresse (/anki/<clé>) ou dans le champ « key » de la requête. Rien n'est journalisé.
import { SUPABASE_URL, SUPABASE_KEY } from "./public/js/config.js";
import { stripHtml } from "./public/js/fcrender.js";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "POST, GET, OPTIONS", "Access-Control-Max-Age": "86400" };
const out = (o, status = 200) => new Response(JSON.stringify(o ?? null), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...CORS } });
const DUP = "cannot create note because it is a duplicate", EMPTY = "cannot create note because it is empty";
const norm = s => stripHtml(s).slice(0, 200);
const ACTIONS = ["version", "requestPermission", "apiReflect", "multi", "deckNames", "deckNamesAndIds", "modelNames", "modelNamesAndIds", "modelFieldNames", "canAddNotes", "canAddNotesWithErrorDetail", "addNote", "addNotes", "updateNoteFields", "findNotes", "notesInfo", "findCards", "cardsInfo", "storeMediaFile", "guiBrowse", "sync"];

export async function ankiBridge(req, url) {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method === "GET") return new Response("Vaibū AnkiConnect", { headers: { "Content-Type": "text/plain; charset=utf-8", ...CORS } });
  if (req.method !== "POST") return out({ error: "POST only" }, 405);
  if (+(req.headers.get("Content-Length") || 0) > 6e6) return out({ result: null, error: "request too large" });
  let body; try { body = JSON.parse((await req.text()) || "{}"); } catch { return out({ result: null, error: "invalid JSON" }); }
  const key = decodeURIComponent(url.pathname.slice("/anki".length).replace(/^\/+|\/+$/g, "")) || body.key || "";
  return out(await handle(body, key, {}));
}

// Comme AnkiConnect : résultat nu jusqu'à la version 4, enveloppé dans { result, error } ensuite ; une erreur est toujours enveloppée.
async function handle(b, key, memo) {
  const wrap = (b.version ?? 4) > 4;
  try {
    if (!ACTIONS.includes(b.action)) throw new Error("unsupported action");
    const r = await run(b.action, b.params || {}, key, memo);
    return wrap ? { result: r ?? null, error: null } : r ?? null;
  } catch (e) { return { result: null, error: e.message }; }
}

async function call(key, op, p) {
  if (!key) throw new Error("valid api key must be provided");
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/vaibu_yomitan`, { method: "POST", headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ p_key: key, p_op: op, p }) });
  if (!r.ok) throw new Error(`Vaibu storage error ${r.status}`);
  const j = await r.json();
  if (j?.auth === false) throw new Error("valid api key must be provided");
  if (j?.error) throw new Error(j.error);
  return j;
}

async function run(action, p, key, memo) {
  const meta = () => (memo.meta ||= call(key, "meta", {}));
  const deck = async n => (await meta()).decks.find(d => d.name.toLowerCase() === String(n).toLowerCase());
  const model = async n => (await meta()).models.find(m => m.name === n);
  const inDeck = async (id, root) => { const n = (await meta()).decks.find(d => d.id === id)?.name.toLowerCase() || ""; root = root.toLowerCase(); return n === root || n.startsWith(root + "::"); };

  // Vérifie une note : { err } ou { note prête à ranger }
  const check = async (n, found) => {
    const m = await model(n.modelName); if (!m) return { err: `model was not found: ${n.modelName}` };
    const d = await deck(n.deckName); if (!d) return { err: `deck was not found: ${n.deckName}` };
    const low = Object.fromEntries(Object.entries(n.fields || {}).map(([k, v]) => [k.toLowerCase(), v])), f = m.flds.map(x => String(low[x.toLowerCase()] ?? "")), k = norm(f[0]);
    if (!k && !/<img|\[sound:/i.test(f[0])) return { err: EMPTY };
    const o = n.options || {};
    if (!o.allowDuplicate && k) {
      const so = o.duplicateScopeOptions || {}; let hits = found.filter(x => x.k === k && (so.checkAllModels || x.m === m.id));
      if (o.duplicateScope === "deck") { const dn = so.deckName || n.deckName, r = []; for (const x of hits) if (so.checkChildren ? await inDeck(x.d, dn) : x.d === (await deck(dn))?.id) r.push(x); hits = r; }
      if (hits.length) return { err: DUP };
    }
    return { note: { k, m: m.id, d: d.id, f, t: (n.tags || []).filter(Boolean).map(String), g: guid() } };
  };
  const checkAll = async notes => {
    await meta(); const ks = new Set();
    for (const n of notes) { const m = await model(n.modelName), v = m && Object.entries(n.fields || {}).find(([k]) => k.toLowerCase() === m.flds[0].toLowerCase()); const k = v && norm(v[1]); if (k) ks.add(k); }
    const found = ks.size ? await call(key, "find", { k: [...ks] }) : [];
    return Promise.all(notes.map(n => check(n, found)));
  };
  const add = async notes => {
    for (const n of notes) await attach(n, key);
    const c = await checkAll(notes), ok = c.filter(x => x.note), ids = ok.length ? await call(key, "add", { notes: ok.map(x => x.note) }) : [];
    let i = 0; return c.map(x => (x.note ? { id: ids[i++] } : x));
  };

  switch (action) {
    case "version": if (key) await meta(); return 6; // clé refusée : Yomitan affiche l'erreur dès le test de connexion
    case "requestPermission": return { permission: "granted", requireApiKey: true, version: 6 };
    case "apiReflect": return { scopes: ["actions"], actions: Array.isArray(p.actions) ? ACTIONS.filter(a => p.actions.includes(a)) : ACTIONS };
    case "multi": return Promise.all((p.actions || []).slice(0, 100).map(a => handle({ version: 4, ...a }, key, memo)));
    case "deckNames": return (await meta()).decks.map(d => d.name).sort();
    case "deckNamesAndIds": return Object.fromEntries((await meta()).decks.map(d => [d.name, +d.id]));
    case "modelNames": return (await meta()).models.map(m => m.name).sort();
    case "modelNamesAndIds": return Object.fromEntries((await meta()).models.map(m => [m.name, +m.id]));
    case "modelFieldNames": { const m = await model(p.modelName); if (!m) throw new Error(`model was not found: ${p.modelName}`); return m.flds; }
    case "canAddNotes": return (await checkAll(p.notes || [])).map(x => !!x.note);
    case "canAddNotesWithErrorDetail": return (await checkAll(p.notes || [])).map(x => (x.note ? { canAdd: true, error: null } : { canAdd: false, error: x.err }));
    case "addNote": { const [r] = await add([p.note]); if (r.err) throw new Error(r.err); if (!r.id) throw new Error("note too large"); return r.id; }
    case "addNotes": return (await add(p.notes || [])).map(r => r.id ?? null);
    case "updateNoteFields": {
      const [n] = await call(key, "get", { ids: [p.note.id] }); if (!n) throw new Error(`note was not found: ${p.note.id}`);
      await attach(p.note, key);
      const m = (await meta()).models.find(x => x.id === n.m), low = Object.fromEntries(Object.entries(p.note.fields || {}).map(([k, v]) => [k.toLowerCase(), v]));
      const f = m.flds.map((x, i) => String(low[x.toLowerCase()] ?? n.f[i] ?? "")); await call(key, "upd", { id: n.id, k: norm(f[0]), f }); return null;
    }
    case "findNotes": case "guiBrowse": return find(p.query, key, meta, inDeck);
    case "notesInfo": {
      const ids = p.notes || (await find(p.query || "", key, meta, inDeck)), got = ids.length ? await call(key, "get", { ids }) : [], ms = (await meta()).models;
      return ids.map(id => { const n = got.find(x => x.id === id), m = n && ms.find(x => x.id === n.m); return m ? { noteId: n.id, tags: n.t || [], modelName: m.name, fields: Object.fromEntries(m.flds.map((x, i) => [x, { value: n.f[i] ?? "", order: i }])), cards: [] } : {}; });
    }
    case "findCards": case "cardsInfo": return [];
    case "storeMediaFile": { const n = String(p.filename || "").replace(/[\\/]/g, "_"); if (!n || typeof p.data !== "string") throw new Error("unsupported media source"); await call(key, "media", { n, data: p.data }); return n; }
    case "sync": return null;
  }
}

// Champs « audio » et « picture » d'AnkiConnect (utilisés par d'autres outils) : fichiers joints à la note.
async function attach(n, key) {
  for (const [kind, tag] of [["audio", x => `[sound:${x}]`], ["picture", x => `<img src="${x}">`]]) for (const a of [n?.[kind]].flat().filter(Boolean)) {
    if (typeof a.data !== "string" || !a.filename) continue;
    const name = String(a.filename).replace(/[\\/]/g, "_"); await call(key, "media", { n: name, data: a.data });
    for (const f of a.fields || []) { const k = Object.keys(n.fields).find(x => x.toLowerCase() === f.toLowerCase()) || f; n.fields[k] = (n.fields[k] || "") + tag(name); }
  }
}
const guid = () => { const a = new Uint8Array(8); crypto.getRandomValues(a); return "y" + [...a].map(x => x.toString(36).padStart(2, "0")).join(""); };

// Recherches écrites par Yomitan : "deck:…" "champ:…", nid:1,2, parenthèses et « or ».
export function parseQuery(q) {
  const tk = String(q).match(/\(|\)|(?:-?"(?:\\.|[^"\\])*")|[^\s()]+/g) || []; let i = 0;
  const or = () => { const l = [and()]; while (/^or$/i.test(tk[i] || "")) { i++; l.push(and()); } return { or: l }; };
  const and = () => { const l = []; while (i < tk.length && tk[i] !== ")" && !/^or$/i.test(tk[i])) { if (/^and$/i.test(tk[i])) { i++; continue; } if (tk[i] === "(") { i++; l.push(or()); i++; } else { const s = tk[i++].replace(/^"|"$/g, "").replace(/\\(.)/g, "$1"), m = /^([^:]+):([\s\S]*)$/.exec(s); l.push(m ? { f: m[1].toLowerCase(), v: m[2] } : { f: "", v: s }); } } return { and: l }; };
  return or();
}
async function find(q, key, meta, inDeck) {
  const t = parseQuery(q), ks = new Set(), ids = new Set(), walk = n => { if (n.or || n.and) (n.or || n.and).forEach(walk); else if (n.f === "nid") n.v.split(",").forEach(x => /^\d+$/.test(x) && ids.add(+x)); else if (n.f && !["deck", "note", "tag", "is"].includes(n.f)) ks.add(norm(n.v)); };
  walk(t); if (!ks.size && !ids.size) return [];
  const [rows, M] = await Promise.all([call(key, "find", { k: [...ks].filter(Boolean), ids: [...ids] }), meta()]);
  const test = async (n, r) => {
    if (n.or) { for (const x of n.or) if (await test(x, r)) return true; return false; }
    if (n.and) { for (const x of n.and) if (!(await test(x, r))) return false; return n.and.length > 0; }
    if (n.f === "nid") return n.v.split(",").includes(String(r.id));
    if (n.f === "deck") return inDeck(r.d, n.v);
    const m = M.models.find(x => x.id === r.m);
    if (n.f === "note") return m?.name === n.v;
    return m?.flds[0].toLowerCase() === n.f && r.k === norm(n.v); // recherche sur le premier champ, comme les doublons d'Anki
  };
  const o = []; for (const r of rows) if (await test(t, r)) o.push(r.id);
  return o;
}
