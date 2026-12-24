#!/usr/bin/env node
// Index du vocabulaire des textes calibrés (articles adaptés + textes écrits pour Vaibū) : permet à l'app de choisir
// le texte qui réutilise les mots en cours d'apprentissage et introduit des mots utiles. Sortie : data/real/vocab.json
//   { k: [clés], r: [rangs], t: { id: [indices croissants, codés en différences] } }
import fs from "node:fs";
import { loadRanks } from "./ranks.mjs";
const HERE = new URL(".", import.meta.url).pathname, rk = loadRanks();
const idx = new Map(), k = [], r = [], t = {};
for (const tag of [7, 6]) for (const l of fs.readFileSync(`${HERE}.lite/profiles-${tag}.jsonl`, "utf8").split("\n").filter(Boolean)) {
  const p = JSON.parse(l), a = [];
  for (const [key] of p.lem) {
    const rank = rk(key);
    if (rank < 120) continue; // mots omniprésents : aucun intérêt pour le choix
    if (!idx.has(key)) { idx.set(key, k.length); k.push(key); r.push(rank); }
    a.push(idx.get(key));
  }
  a.sort((x, y) => x - y); t[p.id] = a.map((x, i) => (i ? x - a[i - 1] : x));
}
fs.writeFileSync(HERE + "../data/real/vocab.json", JSON.stringify({ k, r, t }));
console.log(`vocab.json : ${Object.keys(t).length} textes, ${k.length} mots`);
