// Réapplique les rangs actuels (tools/ranks.mjs) aux fichiers de détail des livres, sans réanalyser les textes.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { loadRanks } from "./ranks.mjs";
const RK = loadRanks();
const DIR = path.join(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), "data/real");
let n = 0, ch = 0;
for (const f of fs.readdirSync(DIR).filter(f => /^bk-\d+-\d+\.json$/.test(f))) {
  const j = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8"));
  for (const b of Object.values(j)) for (const k of b.keys) { const r = RK(k[0]); if (r !== k[1]) { k[1] = r; ch++; } }
  const s = JSON.stringify(j);
  fs.writeFileSync(path.join(DIR, f), s);
  fs.writeFileSync(path.join(DIR, f + ".gz.txt"), zlib.gzipSync(s, { level: 9 }).toString("base64"));
  n++;
}
console.log(`${n} fichiers, ${ch} rangs modifiés`);
