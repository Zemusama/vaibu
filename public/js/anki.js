// Import de vocabulaire depuis Anki (fichier .apkg / .colpkg, ou AnkiConnect en direct) et jpdb.io (API).
// Tout est traité dans le navigateur : le fichier ne quitte pas l'appareil.
import { word, touchWord, touchCore, state } from "./store.js";

const BASE = new URL("../", import.meta.url).href;
const JP = /[\u3040-\u30ff\u3400-\u9fff々]/;

// ---------- nettoyage d'un champ Anki en mot japonais ----------
export function cleanField(s) {
  if (!s) return "";
  let t = String(s)
    .replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/\[sound:[^\]]*\]/g, "")
    .replace(/\s*\[[^\]]*\]/g, "")          // furigana au format Anki : 漢字[かんじ]
    .replace(/[（(][^）)]*[）)]/g, "")       // annotations entre parenthèses
    .split(/\n|、|,|;|・|\//)[0]             // première forme si plusieurs
    .replace(/[〜～~\s　]/g, "").trim();
  return t.length <= 20 && JP.test(t) ? t : "";
}

// Quel champ contient le mot ? Par nom d'abord, sinon le champ le plus souvent « court et japonais ».
const NAME_HINT = /^(expression|vocab(ulary)?[- _]?(kanji|word|expression)?|word|kanji|japanese|front|recto|単語|語彙|表記|見出し|term|key|target ?word)$/i;
export function guessField(names, sampleRows) {
  const byName = names.findIndex(n => NAME_HINT.test(n.trim()));
  const score = names.map((_, i) => sampleRows.reduce((a, r) => a + (cleanField(r[i]) ? 1 : 0), 0));
  if (byName >= 0 && score[byName] >= sampleRows.length * 0.5) return byName;
  let best = 0;
  score.forEach((s, i) => { if (s > score[best]) best = i; });
  return best;
}

// ---------- marquage dans Vaibū ----------
// rows : [{ w, ivl, state }] où state ∈ known | young | new | suspended
export function applyImported(rows, { src = "anki", minIvl = 21, allKnown = false } = {}) {
  let known = 0, added = 0;
  for (const r of rows) {
    if (!r.w) continue;
    const isKnown = allKnown || r.state === "known" || (r.ivl != null && r.ivl >= minIvl);
    if (!isKnown) continue;
    known++;
    const x = word(r.w, true);
    if (x.s !== "known") { x.s = "known"; x.src = src; added++; touchWord(r.w); }
  }
  state.ext = { ...(state.ext || {}), [src]: { at: Date.now(), known } };
  touchCore();
  return { known, added };
}

// ---------- lecture d'un paquet Anki (.apkg / .colpkg) ----------
let sqlP = null;
export function loadSql() {
  if (sqlP) return sqlP;
  sqlP = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = BASE + "vendor/sqljs-1.13.0/sql-wasm.js";
    s.onload = () => window.initSqlJs({ locateFile: f => BASE + "vendor/sqljs-1.13.0/" + f }).then(res, rej);
    s.onerror = () => rej(new Error("impossible de charger le lecteur SQLite"));
    document.head.append(s);
  });
  return sqlP;
}

export async function readAnkiPackage(file, onProgress = () => {}) {
  onProgress("Décompression…");
  const { unzipSync } = await import(BASE + "vendor/fflate-0.8.2.mjs");
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), { filter: f => /^collection\.anki2|^collection\.anki21b?$/.test(f.name) });
  let db = files["collection.anki21b"];
  if (db) {
    const { decompress } = await import(BASE + "vendor/fzstd-0.1.1.mjs");
    db = decompress(db);
  } else db = files["collection.anki21"] || files["collection.anki2"];
  if (!db) throw new Error("ce fichier ne contient pas de collection Anki (attendu : export .apkg ou .colpkg)");
  onProgress("Lecture de la collection…");
  const SQL = await loadSql();
  const d = new SQL.Database(db);
  const q = (sql) => { try { const r = d.exec(sql)[0]; return r ? r.values : []; } catch { return null; } };

  // types de notes et noms des champs (nouveau schéma : tables notetypes/fields ; ancien : JSON dans col)
  const fieldNames = {}, modelNames = {}, deckNames = {};
  const f2 = q("select ntid, ord, name from fields order by ntid, ord");
  if (f2 && f2.length) {
    for (const [nt, ord, name] of f2) (fieldNames[nt] ||= [])[ord] = name;
    for (const [id, name] of q("select id, name from notetypes") || []) modelNames[id] = name;
    for (const [id, name] of q("select id, name from decks") || []) deckNames[id] = String(name).replace(/\x1f/g, "::");
  } else {
    const col = q("select models, decks from col");
    if (col && col[0]) {
      const models = JSON.parse(col[0][0] || "{}"), decks = JSON.parse(col[0][1] || "{}");
      for (const [id, m] of Object.entries(models)) { fieldNames[id] = m.flds.map(f => f.name); modelNames[id] = m.name; }
      for (const [id, dk] of Object.entries(decks)) deckNames[id] = dk.name;
    }
  }
  const notes = q("select id, mid, flds from notes") || [];
  const cards = q("select nid, did, ivl, type, queue from cards") || [];
  d.close();
  if (notes.length === 1 && /update|mettre à jour|新しい/i.test(notes[0][2])) throw new Error("export à l'ancien format incomplet : dans Anki, réexporte en cochant « Support older Anki versions », ou utilise un .colpkg");

  // une ligne par note : intervalle max et état de ses cartes
  const byNote = new Map();
  for (const [nid, did, ivl, type, queue] of cards) {
    const n = byNote.get(nid) || { ivl: 0, did, susp: true, seen: false };
    n.ivl = Math.max(n.ivl, ivl > 0 ? ivl : 0);   // ivl < 0 : secondes (apprentissage)
    if (queue !== -1) n.susp = false;
    if (type > 0) n.seen = true;
    byNote.set(nid, n);
  }
  const models = {};
  for (const [nid, mid, flds] of notes) {
    const f = flds.split("\x1f");
    const m = (models[mid] ||= { id: mid, name: modelNames[mid] || "Type " + mid, fields: fieldNames[mid] || f.map((_, i) => "Champ " + (i + 1)), notes: [] });
    const c = byNote.get(nid) || { ivl: 0, did: 0, susp: false, seen: false };
    m.notes.push({ f, ivl: c.ivl, deck: deckNames[c.did] || "?", st: c.susp ? "suspended" : c.ivl >= 1 ? "young" : c.seen ? "young" : "new" });
  }
  for (const m of Object.values(models)) m.field = guessField(m.fields, m.notes.slice(0, 200).map(n => n.f));
  const hasSched = cards.some(c => c[3] > 0);
  return { models: Object.values(models).sort((a, b) => b.notes.length - a.notes.length), hasSched, nNotes: notes.length };
}

// ---------- AnkiConnect (Anki ouvert sur l'ordinateur) ----------
export const ANKICONNECT = "http://127.0.0.1:8765";
async function ac(action, params = {}) {
  const r = await fetch(ANKICONNECT, { method: "POST", body: JSON.stringify({ action, version: 6, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}
export async function ankiConnectDecks() { return ac("deckNames"); }
export async function ankiConnectRead(deck, onProgress = () => {}) {
  const ids = await ac("findCards", { query: `deck:"${deck.replace(/"/g, '\\"')}"` });
  const rows = [];
  for (let i = 0; i < ids.length; i += 500) {
    onProgress(`Cartes : ${Math.min(i + 500, ids.length)}/${ids.length}`);
    const info = await ac("cardsInfo", { cards: ids.slice(i, i + 500) });
    for (const c of info) rows.push({ fields: c.fields, ivl: c.interval > 0 ? c.interval : 0, queue: c.queue, type: c.type });
  }
  const names = rows.length ? Object.entries(rows[0].fields).sort((a, b) => a[1].order - b[1].order).map(e => e[0]) : [];
  const sample = rows.slice(0, 200).map(r => names.map(n => r.fields[n]?.value || ""));
  const field = guessField(names, sample);
  return { names, field, rows };
}

// ---------- jpdb.io ----------
// L'API jpdb n'autorise pas forcément les appels directs depuis une autre page : passage par /api/jpdb/
// du site (relais sans stockage, la clé n'est utilisée que pour la requête en cours).
async function jp(path, key, body) {
  const r = await fetch(BASE + "api/jpdb/" + path, { method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + key }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_message || j.error || "jpdb a répondu " + r.status);
  return j;
}
export async function jpdbDecks(key) {
  const [u, s] = await Promise.all([
    jp("list-user-decks", key, { fields: ["id", "name", "vocabulary_count", "vocabulary_known_coverage"] }),
    jp("list-special-decks", key, { fields: ["id", "name", "vocabulary_count"] }).catch(() => ({ decks: [] })),
  ]);
  return [...u.decks, ...s.decks].map(([id, name, n, cov]) => ({ id, name, n, cov }));
}
export async function jpdbRead(key, deckIds, onProgress = () => {}) {
  const pairs = new Map();
  for (const id of deckIds) {
    const r = await jp("deck/list-vocabulary", key, { id });
    for (const v of r.vocabulary) pairs.set(v[0] + ":" + v[1], v);
  }
  const list = [...pairs.values()], rows = [];
  for (let i = 0; i < list.length; i += 1000) {
    onProgress(`Mots : ${Math.min(i + 1000, list.length)}/${list.length}`);
    const r = await jp("lookup-vocabulary", key, { list: list.slice(i, i + 1000), fields: ["spelling", "card_state"] });
    for (const [sp, st] of r.vocabulary_info) {
      if (!sp) continue;
      const s = Array.isArray(st) ? st : st ? [st] : [];
      rows.push({ w: sp, state: s.includes("known") || s.includes("never-forget") ? "known" : s.includes("blacklisted") ? "ign" : s.length ? "young" : "new" });
    }
  }
  return rows;
}
