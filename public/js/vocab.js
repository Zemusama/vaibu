// Choix des textes selon le vocabulaire : réutiliser les mots en cours d'apprentissage, introduire des mots utiles.
import { state } from "./store.js";
import { pKnown, priorFor } from "./model.js";
import { FC, fcInfo, fcOn } from "./fc.js";

let V = null, cls = null, gap = null, stamp = "";
export function setVocab(j) {
  if (!j) { V = null; return; }
  const t = new Map();
  for (const [id, d] of Object.entries(j.t)) { let p = 0; t.set(id, d.map(x => (p += x))); }
  V = { k: j.k, r: j.r, t, c: j.c || {} }; stamp = "";
}
export const vocabReady = () => !!V;

// Un mot « utile » : pas encore connu, et assez fréquent pour revenir souvent (jusqu'à 3 fois la taille de vocabulaire estimée).
export const isUseful = rank => rank <= Math.max(1500, state.profile.theta * 3);

const DUE = 1, LEARN = 2, NEW = 3, RARE = 4;
// Classe de chaque mot de l'index pour l'apprenant ; recalculée quand son état change.
function classify() {
  const s = `${state.profile.theta}|${Object.keys(state.words).length}|${state.u.core}|${state.u.words || 0}|${Math.floor(Date.now() / 6e4)}|${fcOn() ? FC.ver : 0}`;
  if (s === stamp) return cls;
  const soon = Date.now() + 24 * 3600e3;
  cls = V.k.map((key, i) => {
    const w = state.words[key], f = fcOn() ? fcInfo(key) : null;
    if (w?.s !== "known" && w?.s !== "ign" && f?.learning) return f.due ? DUE : LEARN;
    if (w?.s === "learn") return !w.c || w.c.due <= soon ? DUE : LEARN;
    if (w?.s === "known" || w?.s === "ign") return 0;
    return pKnown({ key, rank: V.r[i] }) >= 0.5 ? 0 : isUseful(V.r[i]) ? NEW : RARE;
  });
  // écart entre ce que l'on sait mot par mot et la simple estimation par la fréquence
  gap = V.k.map((key, i) => { const t = { key, rank: V.r[i] }; return state.words[key] || (fcOn() && fcInfo(key)) ? pKnown(t) - priorFor(t) : 0; });
  stamp = s;
  return cls;
}

// { due, learning, useful, rare } : mots du texte à revoir, en cours, nouveaux et utiles, nouveaux mais rares. null si texte non indexé.
export function textVocab(id) {
  const a = V?.t.get(String(id));
  if (!a) return null;
  const c = classify(), o = { due: [], learning: [], useful: [], rare: [] };
  for (const i of a) { const b = c[i]; if (b) (b === DUE ? o.due : b === LEARN ? o.learning : b === NEW ? o.useful : o.rare).push(i); }
  const byRank = l => l.sort((x, y) => V.r[x] - V.r[y]).map(i => V.k[i]);
  return { due: byRank(o.due), learning: byRank(o.learning), useful: byRank(o.useful), rare: byRank(o.rare) };
}

// Correction de la part de mots connus d'un texte : mots acquis, en cours ou en flashcards, comptés un par un.
// Retourne { cov, flips } : points de couverture à ajouter, et nombre de mots qui passent d'inconnus à connus (négatif : l'inverse).
export function vocabGap(id) {
  const a = V?.t.get(String(id)), tok = V?.c[String(id)];
  if (!a || !tok) return null;
  classify();
  let d = 0, flips = 0;
  for (const i of a) { const g = gap[i]; if (!g) continue; d += g; const p0 = priorFor({ key: V.k[i], rank: V.r[i] }); if (p0 < 0.5 !== p0 + g < 0.5) flips += p0 < 0.5 ? 1 : -1; }
  return { cov: d / tok, flips };
}

// Bonus de sélection, de 0 à 8 points : 8 points valent environ 7 points de couverture. Il départage des textes
// de difficulté voisine, sans jamais imposer un texte nettement trop dur.
export function vocabBonus(id) {
  const v = textVocab(id);
  if (!v) return 0;
  const fresh = v.useful.length + v.rare.length;
  return Math.min(v.due.length, 5) * 0.8 + Math.min(v.learning.length, 5) * 0.2 + (fresh ? 3 * v.useful.length / (fresh + 2) : 0);
}
