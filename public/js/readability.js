// Lisibilité générale (formule jReadability, Lee & Hasebe) — kango/wago approximés.
import { hasKanji, isKanaOnly } from "./util.js";

export function jreadability(an) {
  const toks = an.tokens.filter(t => t.pos && t.pos !== "記号" && !t.nl);
  if (!toks.length) return null;
  const sents = Math.max(1, an.sentences.filter(s => s.trim()).length);
  let kango = 0, wago = 0, verbs = 0, aux = 0;
  for (const t of toks) {
    if (t.pos === "動詞") verbs++;
    if (t.pos === "助動詞") aux++;
    if (/^[\u30a0-\u30ffー]+$/.test(t.s)) continue; // gairaigo
    if (t.pos === "名詞" && hasKanji(t.s) && [...t.s].length >= 2 && !/[\u3040-\u309f]/.test(t.s)) kango++;
    else if (isKanaOnly(t.s) || /[\u3040-\u309f]/.test(t.s) || t.pos !== "名詞") wago++;
  }
  const n = toks.length;
  const x = (n / sents) * -0.056 + (kango / n * 100) * -0.126 + (wago / n * 100) * -0.042 + (verbs / n * 100) * -0.145 + (aux / n * 100) * -0.044 + 11.724;
  const labels = [[5.5, "élémentaire (bas)"], [4.5, "élémentaire (haut)"], [3.5, "intermédiaire (bas)"], [2.5, "intermédiaire (haut)"], [1.5, "avancé (bas)"], [-99, "avancé (haut)"]];
  return { score: x, label: labels.find(([v]) => x >= v)[1] };
}

