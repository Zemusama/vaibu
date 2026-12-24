#!/usr/bin/env node
// Étape 2 du corpus léger (après rerank.py) : pour chaque extrait, courbes de couverture et de
// nouveautés par phrase en fonction de la taille de vocabulaire θ, calculées avec les rangs
// définitifs de data/dict.json. L'app interpole ces courbes au θ de l'utilisateur.
// Sortie : data/real/lite.json
import fs from "node:fs";
import { loadRanks } from "./ranks.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const LITE = path.join(HERE, ".lite");
const K = 3.2; // même pente que js/model.js
const GRID = [200, 400, 700, 1000, 1500, 2000, 3000, 4000, 5500, 7500, 10000, 14000, 20000];
const pPrior = (rank, theta) => 1 / (1 + Math.exp(K * (Math.log(rank + 1) - Math.log(theta))));

// rang par clé : même règle que l'app (entryKey -> plus petit rang), 40 000 hors dictionnaire
const D = JSON.parse(fs.readFileSync(path.join(ROOT, "data/dict.json"), "utf8"));
const rank = new Map();
for (const e of D) {
  const key = e[1].length && !e[6] ? e[1][0] : e[2][0];
  if (!rank.has(key) || rank.get(key) > e[4]) rank.set(key, e[4]);
}
const rk = loadRanks();

function needFor(pairs, tok, target = 0.95) {
  let lo = Math.log(80), hi = Math.log(60000);
  for (let it = 0; it < 18; it++) {
    const mid = (lo + hi) / 2, th = Math.exp(mid);
    let unk = 0;
    for (const [r, c] of pairs) unk += c * (1 - pPrior(r, th));
    (1 - unk / Math.max(1, tok) >= target) ? hi = mid : lo = mid;
  }
  return Math.round(Math.exp(hi));
}

const items = [];
// pages d'homonymie Wikipédia ({{Aimai}}) : des listes de liens, pas des textes à lire
const EXCL = new Set(fs.existsSync(path.join(HERE, "exclude_titles.json")) ? JSON.parse(fs.readFileSync(path.join(HERE, "exclude_titles.json"), "utf8")) : []);
// centres d'intérêt (build-themes.py) : une lettre par extrait, dans l'ordre des items ; « a » (récits) par défaut
const TH = fs.existsSync(path.join(LITE, "themes.json")) ? JSON.parse(fs.readFileSync(path.join(LITE, "themes.json"), "utf8")) : {};
const IA_TH = { 物語: "a", 会話: "a", ミステリー: "b", SF: "b", エッセイ: "c", 文化: "m", 歴史: "g", 科学: "h", 自然: "i", 動物: "i", 食べ物: "k", 旅行: "j", 暮らし: "m", 仕事: "l", 社会: "l", 技術: "h", スポーツ: "f", 言葉: "m", 芸術: "e", 健康: "n" };
const ADULT = /アダルト|ポルノ|AV女優|官能|性風俗|体位/;
// rubriques fines des articles Wikipédia (build-wikicats.py) : un caractère par extrait, espace pour les autres sources
const WC = fs.existsSync(path.join(HERE, "wikicats.json")) ? JSON.parse(fs.readFileSync(path.join(HERE, "wikicats.json"), "utf8")) : { defs: [], items: {}, adult: [] };
const WGROUP = Object.fromEntries(WC.defs.map(([c, g]) => [c, g])), WADULT = new Set(WC.adult);
let themes = "", wcat = ""; const frs = {};
let dropped = 0;
const files = fs.readdirSync(LITE).filter(f => /^profiles-\d+\.jsonl$/.test(f)).sort();
for (const f of files) {
  for (const line of fs.readFileSync(path.join(LITE, f), "utf8").split("\n")) {
    if (!line) continue;
    const p = JSON.parse(line);
    if (p.src === "wikipedia" && EXCL.has(p.title)) { dropped++; continue; }
    if (p.src === "wikipedia" && (ADULT.test(p.main + p.title) || WADULT.has(p.title))) { dropped++; continue; } // contenu pour adultes
    // Global Voices : pages dont le contenu est surtout une vidéo, un podcast ou des images (texte trop court)
    if (p.src === "globalvoices" && (p.chars < 500 || /Global Voices Show/i.test(p.title))) { dropped++; continue; }
    const pairs = p.lem.map(([key, c]) => [rk(key), c]);
    const cov = [], nps = [];
    for (const th of GRID) {
      let unk = 0, uniq = 0;
      for (const [r, c] of pairs) { const q = pPrior(r, th); unk += c * (1 - q); if (q < 0.5) uniq++; }
      cov.push(Math.round((1 - unk / Math.max(1, p.tok)) * 1000));
      nps.push(Math.round(uniq / Math.max(1, p.sent) * 100));
    }
    // [id, source, titre, catégorie, fichier, nb caractères, liens entrants, vocabulaire nécessaire, couverture‰[], nouveautés/phrase×100[], grammaire[], nb de phrases, nb d'extraits, url, date]
    // URL stockée seulement si elle ne se déduit pas du titre (sites autres que Wikipédia / Wikinews)
    const derivable = p.src === "wikipedia" || p.src === "wikinews" || p.src === "wikif";
    const it = [p.id, p.src, p.title, p.main, p.file, p.chars, p.links, needFor(pairs, p.tok), cov, nps, p.gram, p.sent, p.parts || 1, derivable ? 0 : p.url, p.date || 0];
    if (p.src === "aozora") it.push(p.author || "", p.dfile || 0); // livres entiers : auteur, fichier de détail par partie
    items.push(it);
    const wc = p.src === "wikif" ? p.wc || " " : (p.src === "wikipedia" && WC.items[p.title]) || " ";
    if (p.src === "wikif") frs[p.id.split("-")[0]] = p.fr || ""; // titre français, un par article
    wcat += wc;
    themes += WGROUP[wc] ? WGROUP[wc] : p.src === "ia" ? IA_TH[p.main] || "a" : TH[p.id] || "l";
  }
}
const out = { v: 1, built: new Date().toISOString(), grid: GRID, themes, wcats: WC.defs, wcat, frs, items };
fs.writeFileSync(path.join(ROOT, "data/real/lite.json"), JSON.stringify(out));
console.log(`lite.json : ${items.length} extraits (${dropped} homonymies retirées), ${(fs.statSync(path.join(ROOT, "data/real/lite.json")).size / 1e6).toFixed(1)} Mo`);
