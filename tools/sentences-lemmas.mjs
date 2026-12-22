// Rend data/real/sentences.json autonome : table de lemmes propre au fichier (au lieu de celle d'index.json,
// qui n'est plus chargé par l'app), avec les rangs de fréquence courants. À relancer après subs-rerank.mjs.
import fs from "node:fs"; import path from "node:path"; import zlib from "node:zlib"; import { fileURLToPath } from "node:url";
import { loadRanks } from "./ranks.mjs";
const R = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../data/real"), rk = loadRanks();
const s = JSON.parse(fs.readFileSync(path.join(R, "sentences.json"), "utf8"));
if (s.v !== 2) {
  const lem = JSON.parse(fs.readFileSync(path.join(R, "index.json"), "utf8")).lemmas, map = new Map(), out = [];
  for (const it of s.items) for (let i = 5; i < it.length; i += 2) {
    if (!map.has(it[i])) { map.set(it[i], out.length); out.push([lem[it[i]][0], 0]); }
    it[i] = map.get(it[i]);
  }
  s.lemmas = out; s.v = 2;
}
for (const l of s.lemmas) l[1] = rk(l[0]);
const j = JSON.stringify(s);
fs.writeFileSync(path.join(R, "sentences.json"), j);
fs.writeFileSync(path.join(R, "sentences.json.gz.txt"), zlib.gzipSync(j, { level: 9 }).toString("base64"));
console.log("sentences :", s.items.length, "phrases,", s.lemmas.length, "lemmes");
