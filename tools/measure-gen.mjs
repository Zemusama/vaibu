// Mesure rapide d'un lot de textes générés : vocabulaire nécessaire pour 95 % de couverture (même formule que finalize-lite).
import fs from "node:fs";
import { loadRanks } from "./ranks.mjs";
const RK = loadRanks(); import path from "node:path"; import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "..");
const K = 3.2, pPrior = (r, t) => 1 / (1 + Math.exp(K * (Math.log(r + 1) - Math.log(t))));
const D = JSON.parse(fs.readFileSync(path.join(ROOT, "data/dict.json"), "utf8")); const rank = new Map();
for (const e of D) { const key = e[1].length && !e[6] ? e[1][0] : e[2][0]; if (!rank.has(key) || rank.get(key) > e[4]) rank.set(key, e[4]); }
const need = (pairs, tok, target = 0.95) => { let lo = Math.log(80), hi = Math.log(60000); for (let it = 0; it < 18; it++) { const th = Math.exp((lo + hi) / 2); let u = 0; for (const [r, c] of pairs) u += c * (1 - pPrior(r, th)); (1 - u / tok >= target) ? hi = (lo + hi) / 2 : lo = (lo + hi) / 2; } return Math.round(Math.exp(hi)); };
const lv = JSON.parse(process.argv[3] ? fs.readFileSync(process.argv[3], "utf8") : "null");
for (const l of fs.readFileSync(process.argv[2], "utf8").split("\n").filter(Boolean)) {
  const p = JSON.parse(l); const pairs = p.lem.map(([k, c]) => [RK(k), c]);
  const hard = p.lem.map(([k, c]) => [k, RK(k)]).filter(x => x[1] > 3000).map(x => x[0]);
  console.log(`${need(pairs, p.tok)}\t${p.chars}\t${p.title}\t${hard.slice(0, 8).join("、")}`);
}
