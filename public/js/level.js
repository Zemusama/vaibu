// Estimation du niveau (taille de vocabulaire θ, en log).
//  1) Profil déclaratif -> a priori (moyenne + incertitude) en combinant plusieurs sources.
//  2) Test en deux phases : « oui / non » rapide avec pseudo-mots (correction de la sur-déclaration),
//     puis QCM de sens pour vérifier. Postérieur bayésien sur une grille de log θ.
import { allEntries, entryKey } from "./dict.js";
import { state, word, touchWord, touchCore } from "./store.js";
import { setTheta } from "./model.js";
import { hasKanji, fmtInt } from "./util.js";

const K = 3.2;
const LO = Math.log(80), HI = Math.log(30000);
const GRID = Array.from({ length: 100 }, (_, i) => LO + (HI - LO) * i / 99);
const pAt = (rank, lt) => 1 / (1 + Math.exp(K * (Math.log(rank + 1) - lt)));

// ---------------------------------------------------------------------------
// 1) A priori à partir du profil. Chaque réponse = une source gaussienne sur log θ.
// Les correspondances sont des ordres de grandeur à recalibrer avec des données d'utilisateurs.
// ---------------------------------------------------------------------------
export const Q_DEFAULT = {
  jlpt: 0, jlptOld: false,          // dernier JLPT obtenu, obtenu il y a plus de 3 ans
  formal: "none", formalYears: 0,   // none | courses | degree | master
  selfYears: 0, selfPace: "regular",// années d'autodidaxie, rythme : light | regular | intense
  canDo: null,                      // auto-évaluation de lecture (index CAN_DO)
  japan: "none",                    // none | short (<3 mois) | mid (3-12) | long (>1 an)
  wkLevel: null,                    // niveau WaniKani déclaré (1-60)
  hanzi: false                      // lit le chinois (caractères) couramment
};

export const CAN_DO = [
  ["Les kana, quelques mots", 150, 0.6],
  ["Les dialogues d'un manuel débutant (Genki, Minna no Nihongo)", 600, 0.5],
  ["Des textes pour débutants, avec aide (NHK Easy, lectures graduées)", 1500, 0.5],
  ["Des mangas tranche de vie avec furigana, avec un dictionnaire", 3000, 0.5],
  ["Des articles de presse ou de blog, avec un dictionnaire", 5500, 0.5],
  ["Des romans grand public, en cherchant peu de mots", 10000, 0.45]
];

const JLPT_V = { 5: 700, 4: 1500, 3: 3500, 2: 6500, 1: 11000 };
const PACE = { light: 300, regular: 800, intense: 1800 };
const JAPAN = { none: 1, short: 1.08, mid: 1.25, long: 1.5 };

export const currentQ = () => ({ ...Q_DEFAULT, jlpt: state.profile.jlptSelf || 0, ...state.profile.q });

export function profileSources(q = currentQ()) {
  const src = [];
  const add = (label, v, sd) => src.push({ label, mu: Math.log(Math.max(80, v)), sd });
  if (q.jlpt) add(`JLPT N${q.jlpt}${q.jlptOld ? " (ancien)" : ""}`, JLPT_V[q.jlpt] * (q.jlptOld ? 0.85 : 1), q.jlptOld ? 0.55 : 0.35);
  if (q.formal === "degree" || q.formal === "master") {
    const y = Math.max(1, q.formalYears || (q.formal === "master" ? 4 : 1));
    const v = [0, 900, 2000, 3500, 5000, 6500][Math.min(5, y)] || 6500;
    add(`${q.formal === "master" ? "Master" : "Licence"} de japonais, ${y} an(s)`, v, 0.6);
  } else if (q.formal === "courses" && q.formalYears) add(`Cours de japonais, ${q.formalYears} an(s)`, Math.min(1800, 250 + 250 * q.formalYears), 0.8);
  if (q.selfYears > 0) add(`Autodidacte, ${q.selfYears} an(s), rythme ${({ light: "léger", regular: "régulier", intense: "intensif" })[q.selfPace]}`, Math.min(12000, 150 + PACE[q.selfPace] * q.selfYears), 0.8);
  if (q.canDo != null) { const [l, v, sd] = CAN_DO[q.canDo]; add(`Lecture : ${l.toLowerCase()}`, v, sd); }
  if (q.wkLevel) add(`WaniKani niveau ${q.wkLevel}`, 200 + 110 * q.wkLevel, 0.5);
  return src;
}

// Combinaison : moyenne pondérée par la précision ; les sources n'étant pas indépendantes,
// l'incertitude finale n'est pas réduite en dessous de la meilleure source.
export function profilePrior(q = currentQ()) {
  const src = profileSources(q);
  if (!src.length) return { mu: Math.log(250), sd: 1.0, src };
  let w = 0, m = 0;
  for (const s of src) { const p = 1 / s.sd ** 2; w += p; m += p * s.mu; }
  let mu = m / w;
  mu += Math.log(JAPAN[q.japan] || 1);
  // désaccord entre sources -> plus d'incertitude
  const spread = Math.sqrt(src.reduce((a, s) => a + (s.mu - mu) ** 2, 0) / src.length);
  const sd = Math.max(Math.min(...src.map(s => s.sd)), spread, 0.3);
  return { mu: Math.min(HI, Math.max(LO, mu)), sd, src };
}

export function applyProfile(q) {
  state.profile.q = { ...Q_DEFAULT, ...q };
  state.profile.hanzi = !!q.hanzi;
  const pr = profilePrior(state.profile.q);
  if (!state.profile.placementDone) setTheta(Math.exp(pr.mu));
  touchCore();
  return pr;
}

// ---------------------------------------------------------------------------
// 2) Test adaptatif
// ---------------------------------------------------------------------------
let pool = null, pseudo = null;
function itemPool() {
  if (pool) return pool;
  pool = allEntries().filter(e => e.rank < 40000 && e.s.length && e.s[0][1].length < 60 && /^(n|v|adj|adv|vs|n-suru|n-no)/.test(e.s[0][0]) && (e.k.length ? hasKanji(e.k[0]) && !e.uk : e.r[0].length > 2));
  pool.sort((a, b) => a.rank - b.rank);
  return pool;
}
export async function loadPseudo(base) {
  if (!pseudo) pseudo = await fetch(base + "data/pseudo.json").then(r => r.json()).catch(() => []);
  return pseudo;
}

const gloss = e => e.s[0][1].split(";").slice(0, 2).join(";").trim();

export function createTest(prior = profilePrior()) {
  let post = GRID.map(g => Math.exp(-((g - prior.mu) ** 2) / (2 * Math.max(prior.sd, 0.5) ** 2)));
  const used = new Set();
  const answers = [];
  let fa = 0, nPseudo = 0, hits = 0, nReal = 0; // fausses alarmes sur pseudo-mots
  const norm = () => { const s = post.reduce((a, b) => a + b, 0); post = post.map(x => x / s); };
  norm();
  const mean = () => GRID.reduce((a, g, i) => a + g * post[i], 0);
  const sd = () => { const m = mean(); return Math.sqrt(GRID.reduce((a, g, i) => a + (g - m) ** 2 * post[i], 0)); };

  function pick(target, spread = 120) {
    const p = itemPool();
    let lo = 0, hi = p.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; p[m].rank < target ? lo = m + 1 : hi = m; }
    let idx = lo, tries = 0;
    while ((used.has(p[idx]?.id) || !p[idx]) && tries++ < 400) idx = Math.min(p.length - 1, Math.max(0, lo + Math.round((Math.random() - 0.5) * spread)));
    used.add(p[idx].id);
    return [p[idx], idx];
  }

  // Phase 1 : écran de 12 mots dont ~3 pseudo-mots, rangs étalés autour de l'estimation.
  function yesNoScreen() {
    const m = mean(), s = Math.max(sd(), 0.5);
    const items = [];
    for (let i = 0; i < 9; i++) {
      const z = -1.6 + 3.2 * i / 8; // de -1,6 à +1,6 écarts-types
      const [e] = pick(Math.exp(m + z * s));
      items.push({ word: e.k.length ? e.k[0] : e.r[0], entry: e });
    }
    const ps = (pseudo || []).filter(w => !used.has(w));
    for (let i = 0; i < 3 && ps.length; i++) { const w = ps.splice(Math.floor(Math.random() * ps.length), 1)[0]; used.add(w); items.push({ word: w, pseudo: true }); }
    return items.sort(() => Math.random() - 0.5);
  }
  const yn = [];
  function answerYesNo(items, yesSet) {
    for (const it of items) {
      const yes = yesSet.has(it.word);
      if (it.pseudo) { nPseudo++; if (yes) fa++; }
      else { nReal++; if (yes) hits++; yn.push({ rank: it.entry.rank, yes, key: entryKey(it.entry) }); }
    }
    recompute();
  }
  const mc = [];
  // Le postérieur est recalculé en entier : le taux de fausses alarmes estimé s'applique à tous les « oui ».
  function recompute() {
    const f = Math.min(0.5, (fa + 0.5) / (nPseudo + 3)); // P(oui | mot inconnu), lissé
    post = GRID.map(g => Math.exp(-((g - prior.mu) ** 2) / (2 * Math.max(prior.sd, 0.5) ** 2)));
    post = post.map((v, i) => {
      let L = Math.log(v);
      for (const a of yn) { const p = pAt(a.rank, GRID[i]); L += Math.log(a.yes ? p * 0.97 + (1 - p) * f : (1 - p) * (1 - f) + p * 0.03); }
      for (const a of mc) { const p = pAt(a.rank, GRID[i]); L += Math.log(a.ok === null ? (1 - p) * 0.95 + 0.05 : a.ok ? p + (1 - p) * 0.25 : (1 - p) * 0.75 + 0.02); }
      return L;
    });
    const mx = Math.max(...post);
    post = post.map(L => Math.exp(L - mx));
    norm();
  }

  // Phase 2 : QCM ciblé autour de l'estimation.
  function nextMC() {
    if (mc.length >= 10 || (mc.length >= 6 && sd() < 0.15)) return null;
    const p = itemPool();
    const [e, idx] = pick(Math.exp(mean() + (Math.random() - 0.5) * 0.8));
    const cat = e.s[0][0].split(",")[0];
    const ds = [];
    for (let t = 0; t < 300 && ds.length < 3; t++) {
      const d = p[Math.min(p.length - 1, Math.max(0, idx + Math.round((Math.random() - 0.5) * 900)))];
      if (d.id === e.id || ds.some(x => x.id === d.id) || d.s[0][0].split(",")[0] !== cat || gloss(d) === gloss(e)) continue;
      ds.push(d);
    }
    const options = [e, ...ds].map(x => ({ id: x.id, text: gloss(x) })).sort(() => Math.random() - 0.5);
    return { entry: e, word: e.k.length ? e.k[0] : e.r[0], options };
  }
  function answerMC(item, chosenId) {
    const ok = chosenId == null ? null : chosenId === item.entry.id;
    mc.push({ rank: item.entry.rank, ok, key: entryKey(item.entry) });
    recompute();
  }

  function finish() {
    const theta = Math.exp(mean());
    setTheta(theta);
    state.profile.placementDone = true;
    state.profile.placement = { at: Date.now(), theta: Math.round(theta), sd: +sd().toFixed(2), fa: nPseudo ? fa / nPseudo : 0 };
    // mots validés en QCM : rencontrés et connus
    for (const a of mc) if (a.ok) { const w = word(a.key, true); w.sn = (w.sn || 0) + 3; touchWord(a.key); }
    touchCore();
    return { theta, sd: sd(), mcN: mc.length, mcOk: mc.filter(a => a.ok).length, ynN: nReal, hits, fa, nPseudo };
  }

  return { yesNoScreen, answerYesNo, nextMC, answerMC, finish, progress: () => ({ theta: Math.exp(mean()), sd: sd(), fa, nPseudo, mc: mc.length }) };
}

export const fmtRange = (theta, s) => `${fmtInt(theta / Math.exp(s))} – ${fmtInt(theta * Math.exp(s))}`;
