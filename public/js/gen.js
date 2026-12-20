// Génération de textes par Claude (capacité « sample » de l'artefact), calibrés pour l'utilisateur.
import { state } from "./store.js";
import { allEntries, entryKey } from "./dict.js";
import { pPrior, targetCoverage, userJlpt } from "./model.js";
import { dueWords } from "./srs.js";
import { jlptLabel } from "./util.js";

let sampleP = null;
export function getSample() {
  if (!sampleP) sampleP = window.claude?.use ? window.claude.use("sample").catch(() => null) : Promise.resolve(null);
  return sampleP;
}

const GENRES = ["court récit (物語)", "journal intime (日記)", "texte explicatif sur la culture ou la société japonaise (説明文)", "dialogue du quotidien (会話)", "article de presse fictif, marqué 架空 (ニュース)", "petit essai personnel (エッセイ)", "lettre ou e-mail (手紙)"];

function knownSample(n = 140) {
  // priorité aux mots des listes JLPT (vocabulaire d'apprenant), puis aux mots très fréquents
  const jl = [], freq = [];
  for (const e of allEntries()) {
    if (!e.k.length || /[０-９0-9Ａ-Ｚ]/.test(e.k[0]) || pPrior(e.rank) < 0.75) continue;
    (e.jlpt ? jl : freq).push(e.k[0]);
  }
  const mine = Object.entries(state.words).filter(([, w]) => w.s === "known").map(([k]) => k);
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  return [...new Set([...shuffle(mine).slice(0, 30), ...shuffle(jl).slice(0, 90), ...shuffle(freq).slice(0, 30)])].slice(0, n);
}

export async function generatePage({ chars, genre, harder = 0, signal } = {}) {
  const sample = await getSample();
  if (!sample) throw Object.assign(new Error("Génération IA indisponible ici"), { code: "unavailable" });
  const lvl = userJlpt();
  const theta = Math.round(state.profile.theta);
  const targets = dueWords().slice(0, 8).map(([k, w]) => k);
  const g = genre || GENRES[Math.floor(Math.random() * GENRES.length)];
  const cov = Math.round(targetCoverage() * 100) - harder * 2;
  const prompt = `Tu écris des textes de lecture graduée en japonais pour un apprenant.
Profil : vocabulaire estimé ≈ ${theta} mots (niveau ≈ ${jlptLabel(lvl)}). Grammaire maîtrisée jusqu'à ≈ ${jlptLabel(lvl)} ; tu peux utiliser au plus un point de grammaire du niveau suivant.
Objectif « i+1 » : environ ${cov} % des mots doivent être connus, soit en moyenne UNE seule nouveauté (mot ou tournure) par phrase, jamais plus de deux.
Mots que l'apprenant connaît (échantillon, pour calibrer) : ${knownSample().join("、")}
${targets.length ? `Mots qu'il est en train d'apprendre : utilise CHACUN d'eux au moins une fois, naturellement, dans un contexte qui aide à deviner le sens : ${targets.join("、")}` : ""}
Genre : ${g}. Longueur : ${chars} caractères japonais environ, en 2 à 5 paragraphes séparés par des retours à la ligne.
Écris en japonais naturel et cohérent, avec des kanji normaux pour ce niveau (pas de furigana, pas de romaji, pas de traduction). Contenu original, aucun personnage réel.
Réponds uniquement par un objet JSON : {"title": "titre court en japonais", "text": "le texte"}`;
  const val = await sample.json(prompt, { modelTier: "default", signal, cache: false });
  if (!val || typeof val.text !== "string") throw new Error("Réponse inattendue");
  return { id: "ai-" + Date.now().toString(36), title: String(val.title || "生成テキスト").slice(0, 60), genre: g.split(" (")[0], text: val.text.trim(), source: "ai", targets };
}
