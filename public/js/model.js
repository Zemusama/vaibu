// Modèle de l'apprenant : probabilité de connaître un mot, estimation continue du niveau,
// difficulté d'un texte pour CET utilisateur (couverture lexicale, i+1), lisibilité générale.
import { state, touchCore } from "./store.js";
import { retrievability } from "./srs.js";
import { fcInfo, fcOn } from "./fc.js";
import { clamp, hasKanji, isKanaOnly, dayKey, jlptFromVocab } from "./util.js";
import { detectGrammar } from "./grammar.js";

const K = 3.2; // pente de la courbe « rang de fréquence -> connu »

// Probabilité a priori qu'un mot de rang r soit connu, pour une taille de vocabulaire theta.
export const pPrior = (rank, theta = state.profile.theta) => 1 / (1 + Math.exp(K * (Math.log(rank + 1) - Math.log(theta))));

// Lecteur sinophone : les mots sino-japonais tout en kanji sont souvent devinables.
const HANZI_BOOST = 2.5;
export function priorFor(t, theta = state.profile.theta) {
  const boost = state.profile.hanzi && /^[\u4e00-\u9fff]{2,}$/.test(t.key || "") ? HANZI_BOOST : 1;
  return pPrior(t.rank ?? 40000, theta * boost);
}

export function pKnown(t) {
  const w = state.words[t.key];
  const p0 = priorFor(t);
  if (w?.s === "known" || w?.s === "ign") return 1;
  // ce que disent les flashcards (paquets Anki importés, mots envoyés par Yomitan…), si l'utilisateur l'autorise
  const f = fcOn() ? fcInfo(t.key) : null;
  if (f?.p != null && !(w?.s === "learn" && (w.c?.last_review || 0) > f.lr)) return f.lr ? f.p : Math.min(p0, f.p);
  if (!w) return p0;
  if (w.s === "learn") {
    const r = retrievability(w);
    return r == null ? 0.25 : clamp(r * 0.9, 0.05, 0.95);
  }
  // "seen" : rencontré sans recherche -> renforce la probabilité
  return 1 - (1 - p0) * Math.pow(0.6, Math.min(w.sn || 0, 6));
}

// Statistiques d'un texte analysé pour l'utilisateur courant.
export function textStats(an) {
  const content = an.tokens.filter(t => t.content && !t.proper);
  // couverture sur les mots courants du texte (particules et auxiliaires comptés comme connus),
  // comme dans les études sur la lecture extensive (95-98 %).
  const n = an.tokens.filter(t => t.pos && t.pos !== "記号" && !t.nl).length || 1;
  let unknown = 0;
  const uniqUnknown = new Map();
  const due = new Set();
  for (const t of content) {
    const p = pKnown(t);
    unknown += 1 - p;
    if (p < 0.5) uniqUnknown.set(t.key, t);
    const w = state.words[t.key];
    if (w?.s === "learn" || (fcOn() && fcInfo(t.key)?.learning)) due.add(t.key);
  }
  const sentences = Math.max(1, an.sentences.filter(s => s.trim()).length);
  const text = an.tokens.map(t => t.s).join("");
  const grammar = detectGrammar(text);
  const userLvl = userJlpt() ?? 6;
  const hardGrammar = grammar.filter(g => g.lvl < userLvl);
  return {
    coverage: 1 - unknown / n,
    newPerSentence: uniqUnknown.size / sentences,
    unknownWords: [...uniqUnknown.values()],
    dueWords: [...due],
    contentCount: content.length,
    chars: [...text.replace(/\s/g, "")].length,
    grammar, hardGrammar,
    readability: jreadability(an)
  };
}

export const targetCoverage = () => clamp(0.96 + (state.profile.coverageOffset || 0), 0.86, 0.995);

// Score d'adéquation (plus haut = mieux). Vise ~1 nouveauté par phrase (i+1).
export function fitScore(st) {
  const target = targetCoverage();
  let s = -Math.abs(st.coverage - target) * 120;
  s -= Math.max(0, st.newPerSentence - 1.3) * 6;
  s -= st.hardGrammar.length * 1.5;
  s += Math.min(st.dueWords.length, 6) * 2;
  return s;
}

export { jreadability } from "./readability.js";
import { jreadability } from "./readability.js";

// --- Mise à jour continue de theta pendant la lecture ---
// Chaque mot de contenu sans statut explicite fournit une observation : lu sans recherche (1) ou recherché (0).
export function updateThetaFromPage(tokens, lookedUp) {
  // Lire sans chercher est une preuve faible (on peut sauter un mot) ; chercher est une preuve forte.
  const lt0 = Math.log(state.profile.theta);
  let lt = lt0;
  const seen = new Set();
  for (const t of tokens) {
    if (!t.content || t.proper || seen.has(t.key)) continue;
    seen.add(t.key);
    const w = state.words[t.key];
    if (w && (w.s === "known" || w.s === "ign" || w.s === "learn") && !lookedUp.has(t.key)) continue;
    if (w && w.sn > 2 && !lookedUp.has(t.key)) continue; // déjà compté
    const y = lookedUp.has(t.key) ? 0 : 1;
    const p = priorFor(t, Math.exp(lt));
    lt += 0.004 * K * (y - p) * (y ? 0.6 : 1.5);
  }
  lt = clamp(lt, lt0 - 0.08, lt0 + 0.08); // au plus ±8 % par page
  setTheta(Math.exp(clamp(lt, Math.log(80), Math.log(40000))));
}

export function setTheta(theta) {
  state.profile.theta = theta;
  const k = dayKey();
  const h = state.profile.thetaHist;
  if (h.length && h[h.length - 1][0] === k) h[h.length - 1][1] = Math.round(theta);
  else h.push([k, Math.round(theta)]);
  if (h.length > 400) h.splice(0, h.length - 400);
  touchCore();
}

export const userJlpt = () => {
  const v = jlptFromVocab(state.profile.theta);
  return v ?? null;
};

// Feedback explicite de l'utilisateur sur une page.
export function feedback(kind) {
  const d = { easy: -0.012, ok: 0, hard: +0.012, hardSoft: +0.005 }[kind] ?? 0;
  state.profile.coverageOffset = clamp((state.profile.coverageOffset || 0) + d, -0.1, 0.035);
  if (kind === "easy") setTheta(state.profile.theta * 1.04);
  if (kind === "hard") setTheta(state.profile.theta * 0.97);
  touchCore();
}

export const PRIOR_BY_JLPT = { 0: 250, 5: 700, 4: 1500, 3: 3500, 2: 6500, 1: 11000 };
