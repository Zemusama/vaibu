#!/usr/bin/env node
// Livres entiers (Aozora Bunko) pour le corpus léger.
// Pour chaque œuvre : texte nettoyé (furigana d'auteur conservés), découpé en parties d'environ 2 500 caractères,
// chaque partie analysée. Sorties :
//  - .lite/profiles-<tag>.jsonl : profil de l'œuvre ENTIÈRE (lemmes fusionnés) → courbe de couverture (finalize-lite.mjs)
//  - data/real/lite-<tag>-NNN.json : textes des parties (id, id~1, id~2…)
//  - data/real/bk-<tag>-NNN.json : détail par partie (lemmes et nombres), chargé à l'ouverture d'un livre
// Usage : node build-books.mjs --part 0/2 --tag 4   (et --part 1/2 --tag 5 en parallèle)
import fs from "node:fs";
import { loadRanks } from "./ranks.mjs";
const RK = loadRanks();
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { unzipSync } from "fflate";

const require = createRequire(import.meta.url);
const kuromoji = require("kuromoji");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const { initDict } = await import(path.join(ROOT, "js/dict.js"));
const { tokensFromRaw } = await import(path.join(ROOT, "js/nlp.js"));
const { GRAMMAR } = await import(path.join(ROOT, "js/grammar.js"));
const { stripRuby, normalizeAozoraRuby } = await import(path.join(ROOT, "js/ruby.js"));

const argv = process.argv.slice(2);
let part = [0, 1], tag = 4, limit = Infinity;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--part") part = argv[++i].split("/").map(Number);
  else if (argv[i] === "--tag") tag = Number(argv[++i]);
  else if (argv[i] === "--limit") limit = Number(argv[++i]);
}
const LITE = path.join(HERE, ".lite"), OUT = path.join(ROOT, "data/real"), CACHE = path.join(HERE, ".cache");
const cacheFile = url => path.join(CACHE, crypto.createHash("sha1").update(url).digest("hex"));

const DICT = fs.existsSync(path.join(HERE, "dict-base.json")) ? path.join(HERE, "dict-base.json") : path.join(ROOT, "data/dict.json");
initDict(JSON.parse(fs.readFileSync(DICT, "utf8")), JSON.parse(fs.readFileSync(path.join(ROOT, "data/kanji.json"), "utf8")));
// rangs définitifs (après rerank) pour le détail par partie, même règle que finalize-lite.mjs
const FINAL = JSON.parse(fs.readFileSync(path.join(ROOT, "data/dict.json"), "utf8"));
const rank = new Map();
for (const e of FINAL) { const key = e[1].length && !e[6] ? e[1][0] : e[2][0]; if (!rank.has(key) || rank.get(key) > e[4]) rank.set(key, e[4]); }
const tokenizer = await new Promise((res, rej) => kuromoji.builder({ dicPath: path.join(path.dirname(require.resolve("kuromoji")), "../dict") }).build((e, t) => e ? rej(e) : res(t)));
const analyze = text => tokensFromRaw(tokenizer.tokenize(text).map(t => [t.surface_form, t.pos, t.pos_detail_1, t.basic_form, t.reading || "", t.conjugated_type, t.word_position]));

function cleanAozora(raw) {
  let t = raw.replace(/\r\n/g, "\n");
  const dash = /^-{20,}$/m;
  const lines = t.split("\n");
  const d1 = lines.findIndex(l => dash.test(l));
  let body = lines;
  if (d1 >= 0) { const d2 = lines.findIndex((l, i) => i > d1 && dash.test(l)); if (d2 > 0) body = lines.slice(d2 + 1); }
  else body = lines.slice(2);
  t = body.join("\n");
  const foot = t.search(/^底本[：:]/m);
  if (foot >= 0) t = t.slice(0, foot);
  t = normalizeAozoraRuby(t);
  return t.replace(/※［＃[^］]*］/g, "").replace(/［＃[^］]*］/g, "").replace(/^［自注[^］]*］.*$/gm, "")
    .replace(/［[^］\n]{0,120}］/g, "").replace(/［$/gm, "").replace(/〔[^〕]*〕/g, m => (/[a-zA-Z]/.test(m) ? "" : m))
    .split("\n").map(l => l.replace(/^[\s\u3000]+|[\s\u3000]+$/g, "")).filter(Boolean).join("\n");
}
function segment(text, target = 2500) {
  const segs = []; let cur = [], n = 0;
  for (const p of text.split("\n")) {
    if (n >= target) { segs.push(cur.join("\n")); cur = []; n = 0; }
    cur.push(p); n += p.length;
  }
  if (cur.length) { if (segs.length && n < target * 0.35) segs[segs.length - 1] += "\n" + cur.join("\n"); else segs.push(cur.join("\n")); }
  return segs;
}

fs.mkdirSync(LITE, { recursive: true });
const works = JSON.parse(fs.readFileSync(path.join(HERE, "aozora-books.json"), "utf8"));
const prof = fs.createWriteStream(path.join(LITE, `profiles-${tag}.jsonl`));
let shard = {}, bytes = 0, shardNo = 0, det = {}, dBytes = 0, detNo = 0, n = 0, skipped = 0;
const shardName = no => `lite-${tag}-${String(no).padStart(3, "0")}.json`;
const detName = no => `bk-${tag}-${String(no).padStart(3, "0")}.json`;
const flush = () => { if (!Object.keys(shard).length) return; fs.writeFileSync(path.join(OUT, shardName(shardNo)), JSON.stringify(shard)); shard = {}; bytes = 0; shardNo++; };
const flushDet = () => { if (!Object.keys(det).length) return; fs.writeFileSync(path.join(OUT, detName(detNo)), JSON.stringify(det)); det = {}; dBytes = 0; detNo++; };
const t0 = Date.now();

for (let k = 0; k < works.length && n < limit; k++) {
  if (k % part[1] !== part[0]) continue;
  const w = works[k];
  const f = cacheFile(w.url);
  if (!fs.existsSync(f)) { skipped++; continue; }
  let text;
  try {
    const files = unzipSync(new Uint8Array(fs.readFileSync(f)));
    const name = Object.keys(files).find(x => x.toLowerCase().endsWith(".txt"));
    if (!name) { skipped++; continue; }
    text = cleanAozora(new TextDecoder(/utf-?8/i.test(w.enc || "") ? "utf-8" : "shift_jis").decode(files[name]));
  } catch { skipped++; continue; }
  const plainAll = stripRuby(text);
  if (plainAll.length < 300 || (plainAll.match(/[\u3040-\u30ff\u4e00-\u9fff]/g) || []).length < plainAll.length * 0.6) { skipped++; continue; }

  const pieces = segment(text);
  const total = new Map(), keys = [], keyIdx = new Map(), parts = [];
  let tok = 0, sent = 0;
  const gramAll = new Set();
  for (const p of pieces) {
    const plain = stripRuby(p);
    const an = analyze(plain);
    const lem = new Map();
    let ptok = 0;
    for (const t of an.tokens) {
      if (t.nl || !t.pos || t.pos === "記号") continue;
      ptok++;
      if (!t.content || t.proper) continue;
      lem.set(t.key, (lem.get(t.key) || 0) + 1);
    }
    const psent = an.sentences.filter(s => s.trim()).length;
    const gram = GRAMMAR.map(([, , re], i) => (re.test(plain) ? i : -1)).filter(i => i >= 0);
    gram.forEach(g => gramAll.add(g));
    const flat = [];
    for (const [key, c] of lem) {
      total.set(key, (total.get(key) || 0) + c);
      let ki = keyIdx.get(key);
      if (ki === undefined) { ki = keys.length; keyIdx.set(key, ki); keys.push([key, RK(key)]); }
      flat.push(ki, c);
    }
    parts.push([ptok, psent, plain.length, gram, flat]);
    tok += ptok; sent += psent;
  }
  const id = w.id;
  det[id] = { keys, parts };
  dBytes += JSON.stringify(det[id]).length;
  prof.write(JSON.stringify({
    id, src: "aozora", title: w.title, url: w.card, main: w.genre, author: w.author, links: 0, chars: plainAll.length, tok, sent,
    gram: [...gramAll].sort((a, b) => a - b), file: shardName(shardNo), dfile: detName(detNo), lem: [...total], parts: pieces.length,
  }) + "\n");
  pieces.forEach((p, i) => { shard[i ? `${id}~${i}` : id] = p; bytes += Buffer.byteLength(p); });
  if (bytes > 1_500_000) flush();
  if (dBytes > 1_500_000) flushDet();
  if (++n % 250 === 0) console.log(`  [${part[0]}] ${n} livres (${Math.round((Date.now() - t0) / 1000)} s)`);
}
flush(); flushDet();
await new Promise(r => prof.end(r));
console.log(`[${part[0]}] terminé : ${n} livres, ${skipped} ignorés, ${shardNo} fichiers de texte, ${detNo} fichiers de détail`);
