// Compactage de l'index du corpus (v1 -> v2) :
//  - les lemmes rares (rang ≥ 25 000) vus moins de 3 fois dans un extrait sont agrégés en un compteur « rare »
//    (pour un apprenant ils sont presque toujours inconnus) ;
//  - les lemmes restants sont codés par différences : v = delta*8 + n (n de 1 à 7), ou delta*8 suivi de n.
// Usage autonome : node compact.mjs ../data/real/index.json ../data/real/sentences.json
import fs from "node:fs";

export function compactIndex(index, sentences = null) {
  if (index.v === 2) return index;
  const RARE = 25000;
  const used = new Map(), lemmas = [];
  const map = i => { let j = used.get(i); if (j === undefined) { j = lemmas.length; used.set(i, j); lemmas.push(index.lemmas[i]); } return j; };
  const segs = index.segs.map(s => {
    const keep = [];
    let rt = 0, ru = 0;
    for (let k = 0; k < s.lem.length; k += 2) {
      const li = s.lem[k], c = s.lem[k + 1];
      if (index.lemmas[li][1] >= RARE && c < 3) { rt += c; ru++; continue; }
      keep.push([map(li), c]);
    }
    keep.sort((a, b) => a[0] - b[0]);
    const lz = [];
    let prev = 0;
    for (const [j, c] of keep) { const d = j - prev; prev = j; if (c < 8) lz.push(d * 8 + c); else lz.push(d * 8, c); }
    const { lem, ...rest } = s;
    return { ...rest, lz, rare: [rt, ru] };
  });
  // phrases Tatoeba : mêmes indices de lemmes (toutes conservées)
  if (sentences) for (const it of sentences.items) for (let k = 5; k < it.length; k += 2) it[k] = map(it[k]);
  return { ...index, v: 2, lemmas, segs };
}

if (process.argv[1] && process.argv[1].endsWith("compact.mjs") && process.argv[2]) {
  const f = process.argv[2], fs2 = process.argv[3];
  const sent = fs2 ? JSON.parse(fs.readFileSync(fs2, "utf8")) : null;
  const out = compactIndex(JSON.parse(fs.readFileSync(f, "utf8")), sent);
  fs.writeFileSync(f, JSON.stringify(out));
  if (sent) fs.writeFileSync(fs2, JSON.stringify(sent));
  console.log(`index compacté : ${(fs.statSync(f).size / 1e6).toFixed(1)} Mo, ${out.lemmas.length} lemmes`);
}
