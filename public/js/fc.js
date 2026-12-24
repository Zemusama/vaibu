// Flashcards : paquets, types de notes, notes et cartes, au même modèle de données qu'Anki. Planification FSRS (srs.js).
// Stockage : IndexedDB sur l'appareil, et table vaibu_notes du compte (une ligne par note) quand on est connecté.
import { state, today, touchDays, touchWord, onSync } from "./store.js";
import { sched, toCard, review as reviewWord } from "./srs.js";
import { accountsEnabled, accountClient } from "./account.js";
import { cleanField, guessField } from "./anki.js";
import { lookup, entryKey } from "./dict.js";
import { cardOrds, stripHtml } from "./fcrender.js";
import { clamp, debounce } from "./util.js";

const DAY = 864e5;
export const DECK0 = "1700000000002", MODEL0 = "1700000000001";
export const DEFAULT_CFG = { n: 20, r: 200 };
export const FC = { notes: new Map(), tomb: new Map(), decks: {}, models: {}, ver: 1, ready: false, uid: null, sync: "" };
const bump = () => { FC.ver++; };
const listeners = new Set();
export const onFc = f => { listeners.add(f); return () => listeners.delete(f); };
const tell = m => listeners.forEach(f => f(m));

// ---------- type de note et paquet de Vaibū ----------
// Les noms des champs sont ceux que Yomitan sait remplir tout seul.
const vaibuModel = () => ({ id: MODEL0, name: "Vaibū", cloze: false, wf: 0, u: 1,
  flds: ["Expression", "Reading", "Glossary", "Sentence", "Audio", "Pitch Accents", "Frequency", "Document Title", "Url"],
  tmpls: [{ name: "Lecture", q: `<div class="w" lang="ja">{{Expression}}</div>\n{{#Sentence}}<div class="s" lang="ja">{{Sentence}}</div>{{/Sentence}}`,
    a: `{{FrontSide}}\n<hr id="answer">\n<div class="r" lang="ja">{{Reading}}</div>\n<div class="g">{{Glossary}}</div>\n{{Audio}}\n{{#Pitch Accents}}<div class="p">{{Pitch Accents}}</div>{{/Pitch Accents}}\n{{#Document Title}}<div class="d">{{Document Title}}</div>{{/Document Title}}` }],
  css: `.card{font-family:"Hiragino Sans","Yu Gothic",sans-serif;font-size:18px;text-align:center;line-height:1.6}\n.w{font-family:"Hiragino Mincho ProN","Yu Mincho",serif;font-size:52px;line-height:1.3}\n.s{font-size:20px;margin-top:14px}\n.r{font-size:24px}\n.g{text-align:left;max-width:36em;margin:10px auto}\n.d{font-size:13px;opacity:.6;margin-top:14px}` });
function ensureBase() {
  if (!FC.models[MODEL0] || FC.models[MODEL0].del) FC.models[MODEL0] = vaibuModel();
  if (!FC.decks[DECK0] || FC.decks[DECK0].del) FC.decks[DECK0] = { id: DECK0, name: "Vaibū", cfg: { ...DEFAULT_CFG }, lvl: true, u: 1 };
}

// ---------- IndexedDB ----------
let dbP = null;
function idb() {
  return (dbP ||= new Promise((res, rej) => {
    const r = indexedDB.open("vaibu-fc", 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore("notes", { keyPath: "id" }); d.createObjectStore("media", { keyPath: "n" }); d.createObjectStore("kv"); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
}
const tx = async (store, mode, fn) => { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction(store, mode), out = fn(t.objectStore(store)); t.oncomplete = () => res(out?.result ?? out); t.onerror = t.onabort = () => rej(t.error || new Error("stockage")); }); };
const kvGet = k => tx("kv", "readonly", s => s.get(k)).then(r => (r instanceof IDBRequest ? undefined : r)).catch(() => undefined);
const kvSet = (k, v) => tx("kv", "readwrite", s => { s.put(v, k); }).catch(() => {});

const dirtyLocal = new Set();
const saveNotes = async () => {
  const ids = [...dirtyLocal]; dirtyLocal.clear();
  if (!ids.length) return;
  try { await tx("notes", "readwrite", s => { for (const id of ids) { const n = FC.notes.get(id) || FC.tomb.get(id); if (n) s.put(n); else s.delete(id); } }); }
  catch (e) { console.warn("flashcards : enregistrement", e); ids.forEach(i => dirtyLocal.add(i)); tell({ storageError: e }); }
};
const saveSoon = debounce(saveNotes, 300);
const saveMeta = () => kvSet("meta", { decks: FC.decks, models: FC.models, mig: FC.mig, metaDirty: FC.metaDirty });
addEventListener("pagehide", () => { saveNotes(); });

// Une note a changé : enregistrement local, puis envoi au compte.
export function touchNote(n, { sync = true } = {}) { n.u = Math.max(Date.now(), (n.u || 0) + 1); if (sync) n.y = 1; dirtyLocal.add(n.id); bump(); saveSoon(); if (sync) pushSoon(); }
export function touchMeta(o) { if (o) o.u = Math.max(Date.now(), (o.u || 0) + 1); FC.metaDirty = true; bump(); saveMeta(); pushSoon(); }

let initP = null;
export function initFc() {
  return (initP ||= (async () => {
    try {
      const m = await kvGet("meta");
      if (m) { FC.decks = m.decks || {}; FC.models = m.models || {}; FC.mig = m.mig; FC.metaDirty = m.metaDirty; }
      FC.uid = (await kvGet("uid")) || null;
      const all = await tx("notes", "readonly", s => s.getAll());
      for (const n of Array.isArray(all) ? all : []) (n.del ? FC.tomb : FC.notes).set(n.id, n);
    } catch (e) { console.warn("flashcards : stockage local indisponible", e); }
    ensureBase(); migrateWords();
    FC.ready = true; bump(); tell({ ready: true });
  })());
}

// ---------- paquets ----------
export const decks = () => Object.values(FC.decks).filter(d => !d.del).sort((a, b) => a.name.localeCompare(b.name, "ja"));
export const deckName = id => FC.decks[id]?.name || "?";
export const deckByName = n => decks().find(d => d.name.toLowerCase() === n.toLowerCase());
let lastId = 0;
export const newId = () => (lastId = Math.max(Date.now(), lastId + 1));
export function ensureDeck(name, extra = {}) {
  name = name.split("::").map(s => s.trim() || "blank").join("::");
  const old = deckByName(name);
  if (old) return old;
  const parts = name.split("::");
  if (parts.length > 1) ensureDeck(parts.slice(0, -1).join("::"), { lvl: extra.lvl });
  const d = { id: String(extra.id && !FC.decks[extra.id] ? extra.id : newId()), name, cfg: { ...DEFAULT_CFG, ...extra.cfg }, lvl: extra.lvl !== false, u: 1 };
  FC.decks[d.id] = d; touchMeta(d);
  return d;
}
const inTree = (name, root) => name === root || name.startsWith(root + "::");
export const subtree = id => { const r = deckName(id); return decks().filter(d => inTree(d.name, r)).map(d => d.id); };
export function renameDeck(id, name) {
  const old = deckName(id), nn = name.trim();
  if (!nn || nn === old) return;
  if (deckByName(nn) && deckByName(nn).id !== id) throw new Error("un paquet porte déjà ce nom");
  if (inTree(nn, old)) throw new Error("un paquet ne peut pas être rangé dans lui-même");
  for (const d of decks()) if (inTree(d.name, old)) { d.name = nn + d.name.slice(old.length); touchMeta(d); }
  const parts = nn.split("::"); if (parts.length > 1) ensureDeck(parts.slice(0, -1).join("::"));
}
export function deleteDeck(id) {
  const ids = new Set(subtree(id));
  for (const n of [...FC.notes.values()]) {
    const keep = n.c.filter(c => !ids.has(c.d));
    if (keep.length === n.c.length) continue;
    if (!keep.length) deleteNote(n.id); else { n.c = keep; touchNote(n); }
  }
  for (const i of ids) { FC.decks[i] = { id: i, del: 1, u: FC.decks[i].u }; touchMeta(FC.decks[i]); }
  ensureBase();
}
export function deleteNote(id) {
  const n = FC.notes.get(id); if (!n) return;
  FC.notes.delete(id);
  const t = { id, del: 1, u: n.u, y: 1 }; FC.tomb.set(id, t); touchNote(t);
}
export const allCards = function* () { for (const n of FC.notes.values()) for (const c of n.c) yield [n, c]; };

// ---------- notes ----------
const emptyCard = (o, d, i) => ({ i, o, d, q: 0, due: 0, s: 0, D: 0, sd: 0, el: 0, ls: 0, r: 0, l: 0, lr: 0, p: i, h: [] });
// Crée les cartes manquantes d'une note d'après son type (et retire les cartes neuves devenues vides).
export function genCards(n, deckId) {
  const m = FC.models[n.m]; if (!m) return false;
  const want = cardOrds(m, n), have = new Set(n.c.map(c => c.o));
  if (!want.length && !n.c.length) want.push(0); // recto vide : on garde la note visible avec une carte, comme Anki
  const d = deckId || n.nd || n.c[0]?.d || DECK0;
  let ch = false;
  for (const o of want) if (!have.has(o)) { n.c.push(emptyCard(o, FC.decks[d] && !FC.decks[d].del ? d : DECK0, n.id + o)); ch = true; }
  const before = n.c.length;
  if (want.length) n.c = n.c.filter(c => want.includes(c.o) || c.q !== 0);
  delete n.nd;
  return ch || n.c.length !== before;
}
const rnd = () => { const a = new Uint8Array(8); crypto.getRandomValues(a); return [...a].map(b => "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"[b % 62]).join("") + (Date.now() % 1e5).toString(36); };
export function addNote({ model = MODEL0, deck = DECK0, fields, tags = [], src = "vaibu", id, guid }) {
  id ??= newId(); while (!guid && FC.notes.has(id)) id++;
  const n = { id, g: guid || rnd(), m: model, f: fields, t: tags, c: [], s: src };
  genCards(n, deck);
  FC.notes.set(n.id, n); touchNote(n);
  return n;
}

// Un mot lu dans Vaibū -> flashcard dans le paquet « Vaibū ». Identifiant déterministe : pas de doublon entre appareils.
const hash = s => { let a = 5381, b = 52711; for (const c of s) { const x = c.codePointAt(0); a = (a * 33 ^ x) >>> 0; b = (b * 31 + x) >>> 0; } return (a % 2097152) * 4294967296 + b; };
export const wordNoteId = key => 1500000000000 + (hash(key) % 1e11);
const escH = s => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
export function noteForWord(key) { return FC.notes.get(wordNoteId(key)) || (fcInfo(key)?.notes[0] ?? null); }
export function addWordCard(key, { sent = "", surface = "", title = "", url = "", card = null } = {}) {
  const ex = noteForWord(key); if (ex) return ex;
  const e = lookup(key, key, "")[0], id = wordNoteId(key), hit = [surface, key].find(x => x && sent.includes(x));
  const phrase = hit ? escH(sent).replace(escH(hit), `<b>${escH(hit)}</b>`) : escH(sent);
  FC.tomb.delete(id);
  const n = addNote({ id, guid: "vaibu" + hash(key).toString(36), fields: [escH(key), e && e.r[0] !== key ? escH(e.r[0]) : "", e ? e.s.slice(0, 4).map(s => escH(s[1])).join("<br>") : "", phrase, "", "", e && e.rank < 30000 ? String(e.rank) : "", escH(title), url ? `<a href="${escH(url)}">${escH(url)}</a>` : ""] });
  if (card && n.c[0]) Object.assign(n.c[0], card);
  return n;
}
addEventListener("vaibu:card", e => { if (FC.ready) addWordCard(e.detail.key, e.detail); });

// Anciennes « révisions explicites » (mots prioritaires) : reprises une fois en vraies cartes, avec leur planification.
function migrateWords() {
  if (FC.mig) return;
  FC.mig = 1; saveMeta();
  for (const [k, w] of Object.entries(state.words)) if (w.s === "learn" && (w.prio || w.manual) && w.c)
    addWordCard(k, { sent: w.ctx || "", card: { q: w.c.state, due: w.c.due, s: w.c.stability, D: w.c.difficulty, sd: w.c.scheduled_days, el: w.c.elapsed_days, ls: w.c.learning_steps || 0, r: w.c.reps, l: w.c.lapses, lr: w.c.last_review || 0 } });
}

// ---------- planification ----------
// La journée change à 4 h du matin, comme dans Anki.
export function dayStart(now = Date.now()) { const d = new Date(now - 4 * 3600e3); d.setHours(4, 0, 0, 0); return +d; }
const fsrsCard = c => toCard({ due: c.due || Date.now(), stability: c.s, difficulty: c.D, elapsed_days: c.el || 0, scheduled_days: c.sd || 0, learning_steps: c.ls || 0, reps: c.r || 0, lapses: c.l || 0, state: c.q, last_review: c.lr || null });
export const cardR = (c, now = new Date()) => (c.q && c.lr && c.s > 0 ? sched().get_retrievability(fsrsCard(c), now, false) : null);
export function previewCard(c, now = new Date()) { const r = sched().repeat(fsrsCard(c), now); return Object.fromEntries([1, 2, 3, 4].map(g => [g, +r[g].card.due])); }
const ivlOf = c => (c.q === 2 ? Math.max(1, Math.round(c.sd)) : c.q ? -Math.max(60, Math.round((c.due - c.lr) / 1000)) : 0);

export function answer(n, c, rating, tookMs = 0, now = new Date()) {
  const undo = { id: n.id, note: JSON.parse(JSON.stringify(n)) };
  const type = c.q === 0 || c.q === 1 ? 0 : c.q === 2 ? 1 : 2, before = ivlOf(c);
  const x = sched().next(fsrsCard(c), now, rating).card;
  Object.assign(c, { q: x.state, due: +x.due, s: x.stability, D: x.difficulty, sd: x.scheduled_days, el: x.elapsed_days, ls: x.learning_steps ?? 0, r: x.reps, l: x.lapses, lr: +now });
  delete c.b;
  (c.h ||= []).push([+now, rating, ivlOf(c), before, Math.round((c.D - 1) / 9 * 1000 + 100), Math.min(60000, Math.round(tookMs)), type]);
  touchNote(n);
  const key = keyOfNote(n);
  if (key && state.words[key]?.s === "learn") { undo.word = [key, JSON.parse(JSON.stringify(state.words[key]))]; reviewWord(key, rating, now); }
  today().reviews++; touchDays();
  return undo;
}
export function undoAnswer(u) {
  const cur = FC.notes.get(u.id), n = { ...u.note, u: cur?.u, su: cur?.su }; FC.notes.set(u.id, n); touchNote(n);
  if (u.word) { state.words[u.word[0]] = u.word[1]; touchWord(u.word[0]); }
  today().reviews = Math.max(0, today().reviews - 1); touchDays();
  return n;
}
export function setSuspended(n, c, on) { if (on) c.x = 1; else delete c.x; touchNote(n); }
export function bury(n, c) { c.b = dayStart() + DAY; touchNote(n); }
export function forget(n, c) { Object.assign(c, emptyCard(c.o, c.d, c.i), { h: c.h, p: newId() }); touchNote(n); }

// État du jour, par paquet : listes de cartes et quotas déjà consommés.
function scan(now = Date.now()) {
  const t0 = dayStart(now), t1 = t0 + DAY, by = {};
  const g = d => (by[d] ||= { nw: [], rev: [], lrn: [], nDone: 0, rDone: 0, total: 0 });
  for (const n of FC.notes.values()) {
    let took = false; // une seule carte neuve par note et par jour
    for (const c of n.c) { const h = c.h; if (h?.length && h[h.length - 1][0] >= t0) took = true; }
    for (const c of n.c) {
      const x = g(c.d), h = c.h; x.total++;
      if (h?.length && h[h.length - 1][0] >= t0) { if (h[0][0] >= t0 && h[0][6] === 0) x.nDone++; else if (h.some(e => e[0] >= t0 && e[6] === 1)) x.rDone++; }
      if (c.x || (c.b && c.b > now)) continue;
      if (c.q === 0) { if (!took) { x.nw.push([n, c]); took = true; } }
      else if (c.q === 2) { if (c.due < t1) x.rev.push([n, c]); }
      else if (c.due < t1) x.lrn.push([n, c]);
    }
  }
  return by;
}
const kids = (d, all) => all.filter(x => x.name.startsWith(d.name + "::") && !x.name.slice(d.name.length + 2).includes("::"));
function gather(d, by, all) {
  const me = by[d.id] || { nw: [], rev: [], lrn: [], nDone: 0, rDone: 0, total: 0 };
  const o = { nw: [...me.nw], rev: [...me.rev], lrn: [...me.lrn], nDone: me.nDone, rDone: me.rDone, total: me.total };
  for (const k of kids(d, all)) { const s = gather(k, by, all); for (const f of ["nw", "rev", "lrn"]) o[f].push(...s[f]); o.nDone += s.nDone; o.rDone += s.rDone; o.total += s.total; }
  const cfg = { ...DEFAULT_CFG, ...d.cfg };
  o.nw = o.nw.sort((a, b) => (a[1].p || 0) - (b[1].p || 0)).slice(0, Math.max(0, cfg.n - o.nDone));
  o.rev = o.rev.sort((a, b) => a[1].due - b[1].due).slice(0, Math.max(0, cfg.r - o.rDone));
  return o;
}
let cntCache = null;
export function deckCounts() {
  const k = FC.ver + "|" + Math.floor(Date.now() / 3e4) + "|" + dayStart();
  if (cntCache?.k === k) return cntCache.v;
  const by = scan(), all = decks(), v = {};
  for (const d of all) { const g = gather(d, by, all); v[d.id] = { n: g.nw.length, l: g.lrn.length, r: g.rev.length, total: g.total }; }
  cntCache = { k, v };
  return v;
}
export const dueTotal = () => { if (!FC.ready) return 0; const c = deckCounts(); return decks().filter(d => !d.name.includes("::")).reduce((a, d) => a + c[d.id].n + c[d.id].l + c[d.id].r, 0); };

// Séance : cartes en apprentissage dès qu'elles sont dues, sinon révisions avec les nouvelles réparties au milieu.
export function studySession(deckId) {
  const all = decks(), g = gather(FC.decks[deckId], scan(), all), main = [];
  const step = g.nw.length ? Math.max(1, Math.floor(g.rev.length / g.nw.length)) : 0;
  let i = 0; for (const r of g.rev) { main.push(r); if (step && ++i % step === 0 && g.nw.length) main.push(g.nw.shift()); }
  main.push(...g.nw);
  const lrn = [...g.lrn];
  const live = ([n, c]) => { const m = FC.notes.get(n.id), k = m?.c.find(x => x.o === c.o); return m && k && !k.x && !(k.b > Date.now()) && !(k.q === 0 && m.c.some(x => x !== k && x.lr >= dayStart())) ? [m, k] : null; };
  const S = {
    done: 0,
    left: () => ({ n: main.filter(x => x[1].q === 0).length, r: main.filter(x => x[1].q === 2).length, l: lrn.length }),
    next() {
      const now = Date.now(); lrn.sort((a, b) => a[1].due - b[1].due);
      while (lrn.length && lrn[0][1].due <= now) { const x = live(lrn.shift()); if (x) return x; }
      while (main.length) { const x = live(main.shift()); if (x) return x; }
      while (lrn.length && lrn[0][1].due <= now + 20 * 60e3) { const x = live(lrn.shift()); if (x) return x; }
      return null;
    },
    after(n, c) { S.done++; if ((c.q === 1 || c.q === 3) && c.due < dayStart() + DAY) lrn.push([n, c]); },
    back(n, c) { for (const l of [lrn, main]) for (let i = l.length - 1; i >= 0; i--) if (l[i][0].id === n.id && l[i][1].o === c.o) l.splice(i, 1); S.done = Math.max(0, S.done - 1); },
    push(n, c) { main.unshift([n, c]); },
    waiting: () => (lrn.length ? Math.min(...lrn.map(x => x[1].due)) : null),
  };
  return S;
}

// ---------- lien avec le vocabulaire de Vaibū ----------
export function wordField(m) {
  if (m.wf != null) return m.wf;
  const rows = []; for (const n of FC.notes.values()) if (n.m === m.id) { rows.push(n.f); if (rows.length >= 120) break; }
  return rows.length ? (m.wf = guessField(m.flds, rows)) : 0;
}
const keyCache = new Map();
export function keyOfNote(n) {
  const m = FC.models[n.m]; if (!m || m.del) return null;
  const raw = n.f[wordField(m)]; if (!raw) return null;
  if (keyCache.has(raw)) return keyCache.get(raw);
  const w = cleanField(raw); let k = null;
  if (w) { const e = lookup(w, w, "")[0]; k = e ? entryKey(e) : w; }
  if (keyCache.size > 60000) keyCache.clear();
  keyCache.set(raw, k);
  return k;
}
let kIdx = null, kVer = 0;
function keyIndex() {
  if (kVer === FC.ver && kIdx) return kIdx;
  kIdx = new Map(); kVer = FC.ver;
  for (const n of FC.notes.values()) {
    const cs = n.c.filter(c => FC.decks[c.d]?.lvl !== false && !FC.decks[c.d]?.del);
    if (!cs.length) continue;
    const k = keyOfNote(n); if (!k) continue;
    const o = kIdx.get(k) || { notes: [], cards: [], mined: false };
    o.notes.push(n); o.cards.push(...cs); if (n.s !== "anki") o.mined = true;
    kIdx.set(k, o);
  }
  return kIdx;
}
// Ce que les flashcards disent d'un mot : p = probabilité de le connaître (null : aucune indication), due = à revoir sous 24 h, lr = dernière révision.
export function fcInfo(key) {
  if (!FC.ready) return null;
  const o = keyIndex().get(key); if (!o) return null;
  const hr = Math.floor(Date.now() / 36e5);
  if (o.at === hr) return o;
  let p = null, lr = 0, due = false, S = 0; const soon = Date.now() + DAY;
  for (const c of o.cards) {
    if (!c.x && c.q && c.due <= soon) due = true;
    const r = cardR(c); if (r == null) continue;
    p = Math.max(p ?? 0, clamp(c.q === 2 ? r : r * 0.8, 0.05, 0.98)); lr = Math.max(lr, c.lr); S = Math.max(S, c.s);
  }
  if (p == null && o.mined) p = 0.15; // mot ajouté parce qu'on ne le connaissait pas, pas encore révisé
  return Object.assign(o, { at: hr, p, lr, due, S, learning: p == null || S < 21 });
}
export const fcOn = () => FC.ready && state.settings.fcLevel !== false;
export function matureWords() { let n = 0; for (const k of keyIndex().keys()) if (fcInfo(k).S >= 21) n++; return n; }

// ---------- médias ----------
const missing = new Set();
export async function getMedia(name) {
  const r = await tx("media", "readonly", s => s.get(name)).catch(() => null);
  if (r?.b) return r.b;
  if (missing.has(name) || !accountsEnabled()) return null;
  const a = await accountClient().catch(() => null); if (!a) return null;
  const { data } = await a.c.from("vaibu_media").select("data").eq("user_id", a.uid).eq("n", name).maybeSingle();
  if (!data) { missing.add(name); return null; }
  const bin = Uint8Array.from(atob(data.data), c => c.charCodeAt(0)), b = new Blob([bin], { type: mimeOf(name) });
  putMedia([{ n: name, b }]).catch(() => {});
  return b;
}
export const putMedia = list => tx("media", "readwrite", s => { for (const m of list) s.put(m); });
const MIME = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", avif: "image/avif", mp3: "audio/mpeg", ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac", webm: "video/webm", mp4: "video/mp4", ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2" };
export const mimeOf = n => MIME[n.split(".").pop().toLowerCase()] || "application/octet-stream";

// ---------- synchronisation avec le compte ----------
const row = (n, uid) => { const { y, su, ...d } = n; const f0 = n.del ? "" : stripHtml(n.f[0]); return { user_id: uid, id: n.id, k: f0.slice(0, 200), m: n.del ? null : n.m, d: n.del ? null : n.c[0]?.d || n.nd || null, data: n.del ? {} : d, u: n.u, del: !!n.del }; };
// Deux versions d'une même note : la plus récente gagne ; carte par carte, on garde la dernière révision.
function merge(l, r) {
  const win = r.u > l.u ? r : l, other = win === r ? l : r;
  const c = win.c.map(x => { const o = other.c.find(z => z.o === x.o); return o && (o.lr || 0) > (x.lr || 0) ? { ...o, d: x.d } : x; });
  return { ...win, c };
}
function mergeMeta(remote) {
  let localNewer = false;
  for (const f of ["decks", "models"]) {
    const L = FC[f], R = remote[f] || {};
    for (const [id, r] of Object.entries(R)) if (!L[id] || (r.u || 0) > (L[id].u || 0)) L[id] = r;
    for (const [id, l] of Object.entries(L)) if (!R[id] || (l.u || 0) > (R[id].u || 0)) localNewer = true;
  }
  return localNewer;
}
let syncing = false, again = false;
export async function syncFc() {
  if (!FC.ready || !accountsEnabled()) return;
  if (syncing) { again = true; return; }
  syncing = true;
  try {
    const a = await accountClient(); if (!a) { FC.sync = "local"; return; }
    if (FC.uid && FC.uid !== a.uid) await wipe(); // autre compte sur cet appareil : on ne mélange pas les paquets
    if (FC.uid !== a.uid) { FC.uid = a.uid; await kvSet("uid", a.uid); await kvSet("cursor", null); }
    const doc = await a.c.from("vaibu_docs").select("data").eq("user_id", a.uid).eq("id", "fc").maybeSingle();
    if (doc.error) throw doc.error;
    const push = mergeMeta(doc.data?.data || {}) || FC.metaDirty; ensureBase();
    if (push) {
      const { error } = await a.c.from("vaibu_docs").upsert({ user_id: a.uid, id: "fc", data: { decks: FC.decks, models: FC.models }, updated_at: new Date().toISOString() });
      if (error) throw error; FC.metaDirty = false;
    }
    await saveMeta();
    // réception
    let cur = await kvGet("cursor"), got = 0, from = cur ? new Date(Date.parse(cur) - 120e3).toISOString() : "1970-01-01T00:00:00Z";
    for (;;) {
      const { data, error } = await a.c.from("vaibu_notes").select("id,data,u,del,at").eq("user_id", a.uid).gte("at", from).order("at").order("id").limit(1000);
      if (error) throw error;
      for (const r of data) got += applyRow(r);
      const last = data[data.length - 1]?.at;
      if (last) cur = last;
      if (data.length < 1000 || last === from) break;
      from = last;
    }
    if (cur) await kvSet("cursor", cur);
    // envoi
    const out = [...FC.notes.values(), ...FC.tomb.values()].filter(n => n.y);
    for (let i = 0; i < out.length; i += 300) {
      const lot = out.slice(i, i + 300), us = lot.map(n => n.u);
      const { error } = await a.c.from("vaibu_notes").upsert(lot.map(n => row(n, a.uid)));
      if (error) throw error;
      lot.forEach((n, j) => { n.su = us[j]; if (n.u === us[j]) { delete n.y; dirtyLocal.add(n.id); if (n.del) FC.tomb.delete(n.id); } });
      tell({ pushed: Math.min(i + 300, out.length), of: out.length });
    }
    for (const n of FC.notes.values()) if (!n.c.length && genCards(n, n.nd)) { touchNote(n); again = true; }
    if (got || out.length) { bump(); await saveNotes(); }
    FC.sync = "ok"; FC.syncAt = Date.now(); tell({ synced: got });
  } catch (e) {
    FC.sync = /vaibu_notes|schema cache|does not exist/i.test(e.message || "") ? "absent" : "err"; FC.syncErr = e.message; console.warn("flashcards : synchro", e); tell({ syncError: e });
  } finally { syncing = false; if (again) { again = false; syncFc(); } }
}
function applyRow(r) {
  const id = +r.id, l = FC.notes.get(id), t = FC.tomb.get(id), u = +r.u;
  if (t && t.u >= u) return 0;
  if (l && (l.su || 0) >= u) return 0; // version déjà vue
  if (r.del) { if (l && l.u < u) { FC.notes.delete(id); dirtyLocal.add(id); return 1; } return 0; }
  const n = { ...r.data, id, u, su: u };
  if (l) { if (l.u === u) return 0; if (l.y || l.u > u) { const m = merge(l, n); m.u = Math.max(l.u, u) + 1; m.su = u; m.y = 1; FC.notes.set(id, m); } else FC.notes.set(id, n); dirtyLocal.add(id); return 1; }
  FC.tomb.delete(id); n.c ||= [];
  if (!n.c.length) { genCards(n, n.nd); n.u = u + 1; n.y = 1; } // note reçue de Yomitan : ses cartes sont créées ici
  FC.notes.set(id, n); dirtyLocal.add(id);
  return 1;
}
const pushSoon = debounce(syncFc, 5000);
async function wipe() {
  FC.notes.clear(); FC.tomb.clear(); FC.decks = {}; FC.models = {}; FC.uid = null; FC.metaDirty = false; keyCache.clear(); dirtyLocal.clear();
  for (const s of ["notes", "media", "kv"]) await tx(s, "readwrite", o => { o.clear(); }).catch(() => {});
  FC.mig = 1; ensureBase(); bump();
}
// Déconnexion : on envoie ce qui reste, puis on vide l'appareil (les flashcards restent dans le compte).
// Retourne le nombre de notes pas encore envoyées : dans ce cas rien n'est effacé.
export async function fcLogout() {
  if (!FC.uid) return 0;
  await syncFc();
  const left = [...FC.notes.values(), ...FC.tomb.values()].filter(n => n.y).length;
  if (!left) await wipe();
  return FC.sync === "absent" ? 0 : left; // serveur pas encore prêt : les cartes restent sur l'appareil
}
onSync(s => { if (s === "loaded") syncFc(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") syncFc(); });
setInterval(() => { if (document.visibilityState === "visible" && FC.uid) syncFc(); }, 60e3);

// ---------- clé Yomitan ----------
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
export async function yomitanKey() { // nouvelle clé (remplace l'ancienne) ; seule son empreinte est enregistrée
  const a = await accountClient(); if (!a) throw new Error("connecte-toi d'abord");
  const raw = new Uint8Array(24); crypto.getRandomValues(raw);
  const key = "vb_" + btoa(String.fromCharCode(...raw)).replace(/\+/g, "-").replace(/\//g, "_");
  const h = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  await syncFc(); // la liste des paquets doit exister côté compte
  const { error } = await a.c.from("vaibu_keys").upsert({ user_id: a.uid, h, created_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
  return key;
}
export async function yomitanStatus() { const a = await accountClient(); if (!a) return null; const { data, error } = await a.c.from("vaibu_keys").select("created_at,used_at").eq("user_id", a.uid).maybeSingle(); if (error) throw error; return data || false; }
export async function yomitanRevoke() { const a = await accountClient(); const { error } = await a.c.from("vaibu_keys").delete().eq("user_id", a.uid); if (error) throw error; }
