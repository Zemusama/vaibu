// Corpus de textes réels (Aozora Bunko, Wikipédia) construit par tools/build-corpus.mjs.
// L'index contient, pour chaque segment, son profil lexical : la difficulté pour l'utilisateur
// se calcule sans re-tokeniser le texte. Le texte n'est chargé qu'au moment de la lecture.
import { state } from "./store.js";
import { pKnown, userJlpt, pPrior, targetCoverage } from "./model.js";
import { GRAMMAR } from "./grammar.js";
import { setVocab, vocabGap } from "./vocab.js";

let index = null, base = "";
const shards = new Map();

// Les fichiers du corpus sont stockés compressés (gzip + base64, « .gz.txt ») pour tenir dans
// la limite d'hébergement ; repli sur le .json brut en local.
// Version des données : change à chaque déploiement (deploy.sh), pour ne jamais mélanger un vieux catalogue en cache et des textes récents.
export const DATA_V = "202612250021";
async function gunzipJson(u) {
  if (typeof DecompressionStream !== "undefined") {
    try { return JSON.parse(await new Response(new Blob([u]).stream().pipeThrough(new DecompressionStream("gzip"))).text()); } catch {}
  }
  const { gunzipSync } = await import("../vendor/fflate-0.8.2.mjs"); // navigateurs sans décompression intégrée
  return JSON.parse(new TextDecoder().decode(gunzipSync(u)));
}
export async function getJson(url) {
  for (let k = 0; k < 3; k++) { // réseau instable : trois essais
    try {
      const r = await fetch(`${url}.gz.txt?v=${DATA_V}`);
      if (r.status === 404) break;
      if (!r.ok) throw new Error("HTTP " + r.status);
      const bin = atob((await r.text()).trim()), u = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
      return await gunzipJson(u);
    } catch { await new Promise(r => setTimeout(r, 800 * (k + 1))); }
  }
  const r = await fetch(url);
  if (!r.ok) throw new Error("HTTP " + r.status);
  return r.json();
}

export async function loadRealIndex(b) {
  base = b;
  try {
    const j = await getJson(b + "data/real/index.json");
    if (j.v === 2) for (const s of j.segs) s.lem = decodeLz(s.lz), delete s.lz;
    else for (const s of j.segs) s.rare = s.rare || [0, 0];
    index = j;
  } catch { index = null; }
  return index;
}
export const realIndex = () => index;

// ---------------- Corpus léger (Wikipédia, Wikinews en volume) ----------------
// Pas de profil lexical complet : des courbes de couverture précalculées selon θ, interpolées ici.
let lite = null, liteGrid = null;
const LITE_HOST = { wikipedia: "ja.wikipedia.org", wikif: "ja.wikipedia.org", wikinews: "ja.wikinews.org", wikibooks: "ja.wikibooks.org", wikivoyage: "ja.wikivoyage.org", wikiversity: "ja.wikiversity.org" };
const LITE_LICENSE = { wikipedia: "CC BY-SA 4.0", wikif: "CC BY-SA 4.0", wikinews: "CC BY 2.5", wikibooks: "CC BY-SA 4.0", wikivoyage: "CC BY-SA 4.0", wikiversity: "CC BY-SA 4.0", aozora: "Domaine public (Aozora Bunko)", globalvoices: "CC BY 3.0", osaka: "政府標準利用規約 2.0 (compatible CC BY 4.0)", ia: "Texte original écrit pour Vaibū" };
// Centres d'intérêt : une lettre par texte (tools/build-themes.py), libellés affichés.
export const THEMES = [["a", "Histoires et romans"], ["b", "Mystère, SF, fantastique"], ["c", "Essais et journaux"], ["d", "Manga, anime, jeux"], ["e", "Cinéma, musique, arts"], ["f", "Sport"], ["g", "Histoire"], ["h", "Sciences et tech"], ["i", "Nature et animaux"], ["j", "Voyage et lieux"], ["k", "Cuisine"], ["l", "Société et actualité"], ["m", "Langue et vie quotidienne"], ["n", "Santé"], ["o", "Mythes et religions"]];
// Rubriques des articles Wikipédia : [[code, thème, libellé]…], fournies par le catalogue.
export let WIKI_CATS = [];
let wikiLabel = {};
export const wikiCatLabel = c => wikiLabel[c] || "";
const THEME_LABEL = Object.fromEntries(THEMES);
export const themeLabel = t => THEME_LABEL[t] || "";
export const segTheme = seg => work(seg).theme || "a";
const LITE_AUTHOR = { wikipedia: "Wikipédia (contributeurs)", wikif: "Wikipédia (contributeurs), adapté par Claude", wikinews: "Wikinews (contributeurs)", wikibooks: "Wikibooks (contributeurs)", wikivoyage: "Wikivoyage (contributeurs)", wikiversity: "Wikiversity (contributeurs)", globalvoices: "Global Voices (auteurs et traducteurs bénévoles)", osaka: "Ville d'Osaka (大阪市)", ia: "Claude (Anthropic), pour Vaibū" };
// Sources masquées pour l'instant (priorité à Wikipédia) : ni bibliothèque, ni sélection, ni reprise. Rien n'est supprimé :
// vider cette liste les fait réapparaître partout, avec la progression.
const HIDDEN = new Set(["ia", "aozora"]);
export const isHidden = src => HIDDEN.has(src);
let liteById = new Map();
export const liteLicense = src => LITE_LICENSE[src];

// Extrait k d'un article long du corpus léger (même courbes de difficulté que le début).
export function liteSeg(base, k) {
  if (!base || k >= base.n) return null;
  return k ? { ...base, i: k, id: `${base.id}~${k}` } : base;
}
// Retrouve un extrait par identifiant (« id » ou « id~k »).
export function findSeg(id) {
  if (!id) return null;
  const [b, k] = String(id).split("~");
  const base = liteById.get(b);
  if (base) return liteSeg(base, +(k || 0));
  const old = /^(az\d+)-(\d+)$/.exec(id); // anciens identifiants de parties d'œuvres Aozora
  if (old && liteById.get(old[1])) return liteSeg(liteById.get(old[1]), +old[2]);
  return index?.segs.find(s => s.id === id) || null;
}
// k-ième extrait d'une œuvre (Aozora) ou d'un article long (corpus léger).
export function findSegOfWork(workId, k) {
  const base = liteById.get(workId);
  if (base) return liteSeg(base, k);
  if (!index) return null;
  const w = index.works.findIndex(x => x.id === workId);
  return w < 0 ? null : index.segs.find(s => s.w === w && s.i === k) || null;
}
export function nextSegOf(seg) {
  if (!seg || seg.i + 1 >= seg.n) return null;
  return seg.lite ? liteSeg(liteById.get(seg.id.split("~")[0]), seg.i + 1) : findSegOfWork(work(seg).id, seg.i + 1);
}
// Articles Wikipédia adaptés : « wf<n>-<niveau> » : 5 = N5, 4 = N4, 3 = N3, m = entre N3 et N2, 2 = N2, 1 = texte original de Wikipédia.
let adapted = new Map();
export const adaptKey = id => String(id).split("-")[0];
export const adaptLevel = id => { const c = String(id).split("-")[1][0]; return c === "m" ? 2.5 : +c; };
export const adaptedArticles = () => [...adapted.values()];
export const adaptVersions = id => adapted.get(adaptKey(id)) || [];
export const adaptLabel = id => (adaptLevel(id) === 1 ? "Original" : adaptLevel(id) === 2.5 ? "N3-N2" : "N" + adaptLevel(id));
export const adaptDone = vs => vs.some(s => (s.n > 1 ? (state.workProgress?.[s.id]?.next || 0) >= s.n : state.readTexts[s.id]?.done));
// La version à proposer : celle qui est en cours, sinon celle dont la part de mots connus tombe le plus près de la cible.
export function bestVersion(vs, resume = true) {
  const cur = resume && vs.find(s => { if (s.n > 1 && state.workProgress?.[s.id]) return state.workProgress[s.id].next < s.n; const r = state.readTexts[s.id]; return r && !r.done && r.page > 0; });
  if (cur) return cur;
  const target = targetCoverage();
  return vs.map(s => [Math.abs(liteStats(s).coverage - target), s]).sort((a, b) => a[0] - b[0])[0][1];
}
let liteState = "loading"; // loading | ok | err
export const corpusState = () => liteState;
export async function loadLite(b) {
  base = base || b; liteState = "loading";
  try {
    const j = await getJson(b + "data/real/lite.json");
    liteGrid = j.grid.map(Math.log);
    WIKI_CATS = j.wcats || []; wikiLabel = Object.fromEntries(WIKI_CATS.map(([c, , l]) => [c, l]));
    const all = j.items.map(([id, src, title, main, file, chars, links, need, cov, nps, gram, sent, parts, url, date, author, dfile], k) => ({
      id, lite: true, i: 0, n: parts || 1, file, chars, need, cov, nps, gram, sent: sent || Math.max(1, chars / 45), rare: [0, 0], links, date: date || null, dfile: dfile || null,
      wk: { id, src, title, theme: j.themes?.[k] || "a", wcat: j.wcat?.[k] || " ", author: author || LITE_AUTHOR[src] || srcLabel(src), genre: main,
        url: url || (LITE_HOST[src] ? `https://${LITE_HOST[src]}/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}` : ""), license: LITE_LICENSE[src] || "" }
    }));
    lite = all.filter(s => !HIDDEN.has(s.wk.src));
    liteById = new Map(all.map(s => [s.id, s]));
    adapted = new Map();
    for (const s of lite) if (s.wk.src === "wikif") { const g = adaptKey(s.id); s.wk.fr = j.frs?.[g] || ""; (adapted.get(g) || adapted.set(g, []).get(g)).push(s); }
    for (const v of adapted.values()) v.sort((a, b) => adaptLevel(b.id) - adaptLevel(a.id));
    setVocab(await getJson(b + "data/real/vocab.json").catch(() => null)); // facultatif : sans lui, le choix se fait sur la seule difficulté
    liteState = "ok";
  } catch (e) { console.error("corpus", e); lite = null; liteState = "err"; }
  return lite;
}
export const realAvailable = () => !!(index || lite);
// tous les extraits (œuvres complètes + corpus léger)
export const allSegs = () => [...(index?.segs || []), ...(lite || [])];
export const allWorks = () => [...(index?.works || []), ...(lite || []).map(s => s.wk)];

function interp(arr, lt) {
  const g = liteGrid;
  if (lt <= g[0]) return arr[0];
  for (let i = 0; i < g.length - 1; i++) if (lt <= g[i + 1]) { const f = (lt - g[i]) / (g[i + 1] - g[i]); return arr[i] + (arr[i + 1] - arr[i]) * f; }
  return arr[arr.length - 1];
}
function liteStats(seg) {
  const lt = Math.log(state.profile.theta);
  const userLvl = userJlpt() ?? 6;
  const grammar = seg.gram.map(i => ({ lvl: GRAMMAR[i][0], name: GRAMMAR[i][1] }));
  const g = vocabGap(seg.id), unk = Math.max(0, interp(seg.nps, lt) / 100 * seg.sent - (g?.flips || 0)), nps = unk / Math.max(1, seg.sent);
  return {
    coverage: Math.max(0, Math.min(1, interp(seg.cov, lt) / 1000 + (g?.cov || 0))), newPerSentence: nps,
    unknownCount: Math.round(unk), dueWords: [],
    grammar, hardGrammar: grammar.filter(g => g.lvl < userLvl), chars: seg.chars
  };
}

// v = delta*8 + n (n de 1 à 7) ; v multiple de 8 : n suit dans l'entrée suivante.
function decodeLz(lz) {
  const out = [];
  let prev = 0;
  for (let i = 0; i < lz.length; i++) {
    const v = lz[i], d = Math.floor(v / 8), c = v % 8;
    prev += d;
    out.push(prev, c || lz[++i]);
  }
  return Int32Array.from(out);
}
const RARE_RANK = 40000;

const SRC_LABEL = { aozora: "Aozora Bunko", wikipedia: "Wikipédia", wikif: "Wikipédia adapté", wikinews: "Wikinews", tatoeba: "Tatoeba", wikibooks: "Wikibooks", wikivoyage: "Wikivoyage", wikiversity: "Wikiversity", globalvoices: "Global Voices", osaka: "Ville d'Osaka · やさしい日本語", ia: "Textes originaux Vaibū (Claude)" };
export const srcLabel = s => SRC_LABEL[s] || s;

// Statistiques équivalentes à textStats() à partir du profil.
export function segStats(seg) {
  if (seg.lite) {
    const d = seg.dfile && details.get(seg.id.split("~")[0]);
    return d ? partStats(d, seg.i) : liteStats(seg);
  }
  const lem = seg.lem;
  let unknown = 0, uniqUnknown = 0;
  const due = [];
  for (let i = 0; i < lem.length; i += 2) {
    const [key, rank] = index.lemmas[lem[i]];
    const c = lem[i + 1];
    const p = pKnown({ key, rank });
    unknown += c * (1 - p);
    if (p < 0.5) uniqUnknown++;
    if (state.words[key]?.s === "learn") due.push(key);
  }
  // lemmes rares agrégés : presque toujours inconnus d'un apprenant
  const [rt, ru] = seg.rare;
  if (rt) { const p = pPrior(RARE_RANK); unknown += rt * (1 - p); if (p < 0.5) uniqUnknown += ru; }
  const userLvl = userJlpt() ?? 6;
  const grammar = seg.gram.map(i => ({ lvl: GRAMMAR[i][0], name: GRAMMAR[i][1] }));
  return {
    coverage: 1 - unknown / Math.max(1, seg.tok),
    newPerSentence: uniqUnknown / Math.max(1, seg.sent),
    unknownCount: uniqUnknown,
    dueWords: due,
    grammar, hardGrammar: grammar.filter(g => g.lvl < userLvl),
    chars: seg.chars
  };
}

export function work(seg) { return seg.wk || index.works[seg.w]; }

// Candidats : début des œuvres non commencées + suite des œuvres en cours.
export function candidates({ includeRead = false } = {}) {
  const prog = state.workProgress || {};
  const out = [];
  const pick = new Set();
  for (const vs of adapted.values()) if (includeRead || !adaptDone(vs)) pick.add(bestVersion(vs));
  for (const s of lite || []) {
    if (s.wk.src === "wikif" && !pick.has(s)) continue; // une seule version par article, celle du niveau
    const p = prog[s.id];
    if (p == null || p.next === 0) out.push(s);
    else if (p.next < s.n) out.push(liteSeg(s, p.next));
    else if (includeRead) out.push(s);
  }
  for (const s of index?.segs || []) {
    const w = index.works[s.w];
    const p = prog[w.id];
    if (p == null ? s.i === 0 : (s.i === p.next && p.next < s.n)) out.push(s);
    else if (includeRead && s.i === 0) out.push(s);
  }
  return out;
}

export async function segText(seg) {
  const file = seg.file || `t-${String(seg.f).padStart(3, "0")}.json`;
  if (!shards.has(file)) shards.set(file, getJson(base + "data/real/" + file));
  return (await shards.get(file))[seg.id];
}

// Objet « texte » compatible avec le lecteur.
export async function segAsText(seg) {
  const w = work(seg);
  if (seg.dfile) await loadBookDetail(w.id).catch(() => null); // livre : difficulté exacte de chaque partie
  return {
    id: seg.id, workId: seg.n > 1 ? w.id : null, segIndex: seg.i, segCount: seg.n,
    title: seg.n > 1 ? `${w.title}（${seg.i + 1}/${seg.n}）` : w.title,
    genre: w.genre, source: w.src, author: w.author, url: w.url, license: w.license, credit: w.credit, fr: w.fr,
    text: await segText(seg)
  };
}

export function markProgress(t, finishedSegment) {
  if (!t.workId) return;
  state.workProgress ||= {};
  const p = state.workProgress[t.workId] || { next: 0 };
  if (finishedSegment) p.next = Math.max(p.next, t.segIndex + 1);
  p.ts = Date.now();
  state.workProgress[t.workId] = p;
}

// ---------------- Phrases Tatoeba ----------------
// items : [id, japonais, français, anglais, nb de tokens, ...paires (lemme, nombre)]
let sentP = null, sents = null, byLemma = null, sentLem = null; // sentLem : [clé, rang] propre au fichier de phrases
export function loadSentences() {
  if (!sentP) sentP = getJson(base + "data/real/sentences.json").catch(() => null).then(j => {
    if (!j?.lemmas) return null;
    sentLem = j.lemmas; sents = j.items;
    byLemma = new Map();
    sents.forEach((s, si) => { for (let i = 5; i < s.length; i += 2) { const l = s[i]; if (!byLemma.has(l)) byLemma.set(l, []); byLemma.get(l).push(si); } });
    return sents;
  }).catch(() => null);
  return sentP;
}
export const sentencesReady = () => !!sents;

const lemOf = s => { const out = []; for (let i = 5; i < s.length; i += 2) out.push(s[i]); return out; };
const tatoebaUrl = id => `https://tatoeba.org/fr/sentences/show/${id}`;
const asObj = s => ({ id: s[0], text: s[1], fr: s[2], en: s[3], url: tatoebaUrl(s[0]) });

// Phrases i+1 : exactement une nouveauté (mot probablement inconnu) et tout le reste connu.
// Priorité aux mots en cours d'apprentissage, puis aux mots inconnus les plus fréquents ; une cible par phrase.
export function pickSentences(n = 15) {
  if (!sents) return [];
  const seenRecently = state.sentSeen || {};
  const cands = [];
  for (const s of sents) {
    if (seenRecently[s[0]] && Date.now() - seenRecently[s[0]] < 30 * 864e5) continue;
    let unknown = null, nUnk = 0, due = null, minP = 1;
    for (const l of lemOf(s)) {
      const [key, rank] = sentLem[l];
      const p = pKnown({ key, rank });
      const w = state.words[key];
      if (w?.s === "learn") { due = l; continue; }
      if (p < 0.5) { nUnk++; unknown = l; }
      else minP = Math.min(minP, p);
      if (nUnk > 1) break;
    }
    if (nUnk > 1 || minP < 0.6) continue;
    const target = nUnk === 1 ? unknown : due;
    if (target == null) continue;
    const rank = sentLem[target][1];
    cands.push({ s, target, score: (due != null && nUnk === 0 ? 3 : 0) - Math.log(rank + 10) + Math.random() * 0.8 });
  }
  cands.sort((a, b) => b.score - a.score);
  const used = new Set(), out = [];
  for (const c of cands) { if (out.length >= n) break; if (used.has(c.target)) continue; used.add(c.target); out.push({ ...asObj(c.s), target: sentLem[c.target][0] }); }
  return out;
}
export function markSentencesSeen(list) {
  state.sentSeen ||= {};
  for (const s of list) state.sentSeen[s.id] = Date.now();
  const keys = Object.keys(state.sentSeen);
  if (keys.length > 3000) for (const k of keys.sort((a, b) => state.sentSeen[a] - state.sentSeen[b]).slice(0, keys.length - 3000)) delete state.sentSeen[k];
}

// Exemples pour le dictionnaire : les phrases les plus faciles contenant le mot.
export function examplesFor(key, n = 2) {
  if (!sents) return [];
  const li = lemmaIndexOf(key);
  if (li == null) return [];
  const ids = byLemma.get(li) || [];
  return ids.slice(0, 200).map(si => {
    const s = sents[si];
    let unk = 0;
    for (const l of lemOf(s)) { const [k, r] = sentLem[l]; if (k !== key && pKnown({ key: k, rank: r }) < 0.5) unk++; }
    return { s, unk };
  }).sort((a, b) => a.unk - b.unk || a.s[1].length - b.s[1].length).slice(0, n).map(x => asObj(x.s));
}
let lemmaMap = null;
function lemmaIndexOf(key) {
  if (!lemmaMap) { lemmaMap = new Map(); sentLem.forEach(([k], i) => lemmaMap.set(k, i)); }
  return lemmaMap.get(key);
}

// Difficulté « universelle » d'un extrait : taille de vocabulaire nécessaire pour en connaître 95 %
// (fréquences seules, indépendamment de l'utilisateur), traduite en niveau JLPT indicatif.
const needCache = new Map();
export function segNeed(seg) {
  if (seg.lite) return seg.need;
  if (needCache.has(seg.id)) return needCache.get(seg.id);
  const pairs = [];
  for (let i = 0; i < seg.lem.length; i += 2) pairs.push([index.lemmas[seg.lem[i]][1], seg.lem[i + 1]]);
  if (seg.rare[0]) pairs.push([RARE_RANK, seg.rare[0]]);
  const v = vocabNeeded(pairs, seg.tok);
  needCache.set(seg.id, v);
  return v;
}
export function vocabNeeded(pairs, tok, target = 0.95) {
  let lo = Math.log(80), hi = Math.log(60000);
  for (let it = 0; it < 18; it++) {
    const mid = (lo + hi) / 2, th = Math.exp(mid);
    let unk = 0;
    for (const [rank, c] of pairs) unk += c * (1 - pPrior(rank, th));
    (1 - unk / Math.max(1, tok) >= target) ? hi = mid : lo = mid;
  }
  return Math.exp(hi);
}


// ---------------- Livres entiers (Aozora) ----------------
// Catalogue : courbe de couverture calculée sur l'œuvre entière (corpus léger).
// Détail par partie (lemmes et nombres) chargé à la demande : difficulté exacte de chaque partie
// avec les mots que l'utilisateur connaît vraiment.
const details = new Map(), detailFiles = new Map();
export async function loadBookDetail(id) {
  if (details.has(id)) return details.get(id);
  const b = liteById.get(id);
  if (!b?.dfile) return null;
  if (!detailFiles.has(b.dfile)) detailFiles.set(b.dfile, getJson(base + "data/real/" + b.dfile.replace(/\.json$/, "") + ".json").catch(() => null));
  const all = await detailFiles.get(b.dfile);
  const d = all?.[id] || null;
  if (d) details.set(id, d);
  return d;
}
export const hasBookDetail = id => details.has(id);
function partStats(d, i) {
  const [tok, sent, chars, gram, flat] = d.parts[Math.min(i, d.parts.length - 1)];
  let unknown = 0, uniq = 0;
  for (let k = 0; k < flat.length; k += 2) {
    const [key, rank] = d.keys[flat[k]];
    const p = pKnown({ key, rank });
    unknown += flat[k + 1] * (1 - p);
    if (p < 0.5) uniq++;
  }
  const userLvl = userJlpt() ?? 6;
  const grammar = gram.map(g => ({ lvl: GRAMMAR[g][0], name: GRAMMAR[g][1] }));
  return { coverage: 1 - unknown / Math.max(1, tok), newPerSentence: uniq / Math.max(1, sent), unknownCount: uniq, dueWords: [], grammar, hardGrammar: grammar.filter(g => g.lvl < userLvl), chars };
}
// Difficulté de chaque partie et nouveautés cumulées (un mot nouveau n'est compté qu'à sa première apparition).
export function bookCurve(id) {
  const d = details.get(id);
  if (!d) return null;
  const seen = new Set();
  return d.parts.map((pt, i) => {
    const st = partStats(d, i);
    let fresh = 0;
    for (let k = 0; k < pt[4].length; k += 2) {
      const ki = pt[4][k];
      if (seen.has(ki)) continue;
      seen.add(ki);
      const [key, rank] = d.keys[ki];
      if (pKnown({ key, rank }) < 0.5) fresh++;
    }
    return { coverage: st.coverage, fresh, chars: pt[2] };
  });
}
export const bookWorks = () => (lite || []).filter(s => s.wk.src === "aozora");
export function bookStats(b) {
  const lt = Math.log(state.profile.theta);
  return { coverage: interp(b.cov, lt) / 1000, newWords: Math.round(interp(b.nps, lt) / 100 * b.sent), chars: b.chars, n: b.n };
}
