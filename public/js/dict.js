// Dictionnaire embarqué : sous-ensemble « courant » de JMdict (EDRDG, CC BY-SA 4.0)
// + KANJIDIC2 (sens en français quand disponibles).
import { kataToHira, hasKanji } from "./util.js";

let entries = [];
const byForm = new Map();
const kanjiMap = new Map();

export const POS_FR = {
  v: "verbe", vs: "verbe en する", "adj-i": "adj. en い", "adj-na": "adj. en な", adv: "adverbe",
  "n-suru": "nom (+する)", "n-no": "nom (+の)", n: "nom", prt: "particule", exp: "expression", suf: "suffixe",
  ctr: "compteur", pref: "préfixe", pn: "pronom", conj: "conjonction", cop: "copule", num: "nombre",
  int: "interjection", aux: "auxiliaire", "adj-pn": "pré-nominal"
};

async function getJSON(url, onBytes) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url} : HTTP ${r.status}`);
  if (!r.body || !onBytes) return r.json();
  const reader = r.body.getReader();
  const chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); n += value.length; onBytes(n);
  }
  const buf = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  return JSON.parse(new TextDecoder().decode(buf));
}

export async function loadDict(base, onBytes) {
  const [d, k, x] = await Promise.all([getJSON(base + "data/dict.json", onBytes), getJSON(base + "data/kanji.json"), getJSON(base + "data/extra-ranks.json").catch(() => ({}))]);
  initDict(d, k, x);
}

// rangs de mots courants absents de JMdict sous cette forme (たこ焼き, 肉まん…), d'après une liste de sous-titres
let extra = new Map();
export const extraRank = w => extra.get(w);

// Utilisable aussi hors navigateur (script de construction du corpus).
export function initDict(d, k, x) {
  if (x) extra = new Map(Object.entries(x));
  entries = d.map(e => ({ id: e[0], k: e[1], r: e[2], s: e[3], rank: e[4], jlpt: e[5] || 0, uk: !!e[6] }));
  for (const e of entries) {
    for (const f of [...e.k, ...e.r]) {
      if (!byForm.has(f)) byForm.set(f, []);
      byForm.get(f).push(e);
    }
  }
  for (const [lit, grade, freq, jlpt, strokes, on, kun, mean] of k) kanjiMap.set(lit, { lit, grade, freq, jlpt, strokes, on, kun, mean });
}

export const allEntries = () => entries;
export const kanjiInfo = c => kanjiMap.get(c);
export const allKanji = () => [...kanjiMap.values()];

// Clé canonique d'une entrée (sert aussi de clé SRS) : forme kanji usuelle, sinon kana.
export const entryKey = e => (e.k.length && !e.uk ? e.k[0] : e.r[0]);

// Cherche les entrées pour un token : forme de base, puis surface. Trie par pertinence.
export function lookup(basic, surface, readingHira) {
  const seen = new Set();
  const out = [];
  for (const f of [basic, surface]) {
    for (const e of byForm.get(f) || []) if (!seen.has(e.id)) { seen.add(e.id); out.push(e); }
  }
  const kanaForm = !hasKanji(basic);
  const read = kataToHira(readingHira || "");
  const score = e => {
    let s = Math.log(e.rank + 10);
    if (kanaForm) { if (e.uk || !e.k.length) s -= 2; }
    else if (e.k.includes(basic)) s -= 3;
    if (read && e.r.includes(read)) s -= 6;
    else if (read && e.r.some(r => read.startsWith(r.slice(0, Math.max(1, r.length - 2))))) s -= 1.5;
    return s;
  };
  return out.sort((a, b) => score(a) - score(b));
}
