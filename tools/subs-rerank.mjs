#!/usr/bin/env node
// Corrige les rangs de fréquence avec une liste tirée de sous-titres (drames, anime, films) :
// iveskins/japanese-subtitles-word-frequency-list (MIT). Les rangs JMdict viennent de journaux des années 90
// et le corpus réel est surtout encyclopédique : コンビニ, エアコン, お寺… y paraissaient rares.
// Règle : rang = min(rang actuel, rang sous-titres × 1,25). Idempotent (part de tools/dict-before-subs.json).
// Écrit aussi data/extra-ranks.json : rangs des mots courants absents de JMdict sous leur forme (たこ焼き, 肉まん…).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "..");
const D = JSON.parse(fs.readFileSync(path.join(HERE, "dict-before-subs.json"), "utf8"));
const sub = new Map(), pos = new Map();
for (const line of fs.readFileSync(path.join(HERE, "subs_freq.txt"), "utf8").split("\n")) {
  const f = line.replace(/^\uFEFF/, "").split("\t");
  if (f.length < 4 || !f[1]) continue;
  const r = +f[3]; if (!sub.has(f[1])) sub.set(f[1], r);
  if (!pos.has(f[1])) pos.set(f[1], f[6] || "");
}
// Formes entièrement en kanji ignorées : la liste source reconvertit parfois du kana en kanji à tort
// (そこに → 底荷, こと → 糊塗), ce qui ferait passer des mots rares pour courants.
const PURE_KANJI = /^[\u3400-\u9fff々]+$/;
const F = 1.25, SKIP_POS = /^(prt|aux|conj|cop|pn)/;
let changed = 0; const known = new Set();
for (const e of D) {
  const kana = !e[1].length || e[6];
  const forms = [...e[1], ...(kana ? e[2] : [])];
  forms.forEach(f => known.add(f)); e[2].forEach(f => known.add(f));
  let best = Infinity;
  for (const f of forms) if (sub.has(f) && !PURE_KANJI.test(f)) best = Math.min(best, sub.get(f));
  if (best === Infinity) continue;
  const nr = Math.round(best * F);
  if (nr < e[4]) { e[4] = Math.max(nr, 1); changed++; }
}
// plafonds « manuels débutants » (tools/everyday-ranks.json)
const EV = JSON.parse(fs.readFileSync(path.join(HERE, "everyday-ranks.json"), "utf8")); delete EV._doc;
const evUsed = new Set();
for (const e of D) for (const f of [...e[1], ...e[2]]) if (EV[f] && (e[1].includes(f) || !e[1].length || e[6])) { if (EV[f] < e[4]) { e[4] = EV[f]; changed++; } evUsed.add(f); }
fs.writeFileSync(path.join(ROOT, "data/dict.json"), JSON.stringify(D));
// mots hors JMdict (formes composées) fréquents dans les sous-titres
const extra = {};
for (const [w, r] of sub) {
  // noms seulement (la liste contient aussi des segments grammaticaux mal découpés), rang ≥ 800
  if (r < 800 || r > 25000 || !/^n\b/.test(pos.get(w)) || /exp/.test(pos.get(w)) || known.has(w) || PURE_KANJI.test(w) || !/[\u3040-\u30ff\u3400-\u9fff]/.test(w) || [...w].length < 2) continue;
  if (/^[おご御]/.test(w) && known.has(w.slice(1))) continue;
  extra[w] = Math.round(r * F);
}
for (const [w, r] of Object.entries(EV)) if (!evUsed.has(w)) extra[w] = Math.min(extra[w] ?? Infinity, r);
fs.writeFileSync(path.join(ROOT, "data/extra-ranks.json"), JSON.stringify(extra));
console.log(`rangs abaissés : ${changed} / ${D.length} · mots hors dictionnaire : ${Object.keys(extra).length}`);
