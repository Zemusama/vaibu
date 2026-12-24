#!/usr/bin/env node
// Corpus « léger » : grands volumes d'articles (Wikipédia, Wikinews) dont seul un résumé de difficulté
// est chargé par l'app au démarrage. Étape 1 (ce script) : analyse morphologique de chaque extrait et
// profil lexical complet, écrit sur disque ; étape 2 (finalize-lite.mjs, après rerank.py) : courbes de couverture.
//
// Usage : node build-lite.mjs --in news.jsonl:wikinews --in wiki.jsonl:wikipedia [--part 0/2]
//   (lancer deux --part en parallèle sur deux cœurs, puis finalize-lite.mjs)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const kuromoji = require("kuromoji");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const { initDict } = await import(path.join(ROOT, "js/dict.js"));
const { tokensFromRaw } = await import(path.join(ROOT, "js/nlp.js"));
const { jreadability } = await import(path.join(ROOT, "js/readability.js"));
const { GRAMMAR } = await import(path.join(ROOT, "js/grammar.js"));
const { stripRuby } = await import(path.join(ROOT, "js/ruby.js"));
const { stripMarkup } = await import(path.join(ROOT, "js/markup.js"));
const { cleanText } = await import(path.join(HERE, "clean_text.mjs"));

const argv = process.argv.slice(2);
const inputs = [];
let part = [0, 1], tag = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--in") { const [f, src] = argv[++i].split(":"); inputs.push({ f: path.resolve(f), src }); }
  else if (argv[i] === "--part") part = argv[++i].split("/").map(Number);
  else if (argv[i] === "--tag") tag = Number(argv[++i]); // numéro de lot pour les noms de fichiers (ajout d'une source sans tout reconstruire)
}
const T = () => tag ?? part[0];
const LITE = path.join(HERE, ".lite");
const OUT = path.join(ROOT, "data/real");
fs.mkdirSync(LITE, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });

const DICT = fs.existsSync(path.join(HERE, "dict-base.json")) ? path.join(HERE, "dict-base.json") : path.join(ROOT, "data/dict.json");
initDict(JSON.parse(fs.readFileSync(DICT, "utf8")), JSON.parse(fs.readFileSync(path.join(ROOT, "data/kanji.json"), "utf8")));
const tokenizer = await new Promise((res, rej) => kuromoji.builder({ dicPath: path.join(path.dirname(require.resolve("kuromoji")), "../dict") }).build((e, t) => e ? rej(e) : res(t)));
const analyze = text => tokensFromRaw(tokenizer.tokenize(text).map(t => [t.surface_form, t.pos, t.pos_detail_1, t.basic_form, t.reading || "", t.conjugated_type, t.word_position]));

const prof = fs.createWriteStream(path.join(LITE, `profiles-${T()}.jsonl`));
const counts = new Map();
let shard = {}, bytes = 0, shardNo = 0, n = 0, k = 0;
const shardName = no => `lite-${T()}-${String(no).padStart(3, "0")}.json`;
const flush = () => { if (!Object.keys(shard).length) return; fs.writeFileSync(path.join(OUT, shardName(shardNo)), JSON.stringify(shard)); shard = {}; bytes = 0; shardNo++; };

const t0 = Date.now();
// découpe en extraits d'environ 2 500 caractères sur les paragraphes (comme build-corpus.mjs)
function segment(text, target = 2500) {
  const segs = []; let cur = [], n = 0;
  for (const p of text.split("\n")) {
    if (n >= target) { segs.push(cur.join("\n")); cur = []; n = 0; }
    cur.push(p); n += p.length;
  }
  if (cur.length) { if (segs.length && n < target * 0.35) segs[segs.length - 1] += "\n" + cur.join("\n"); else segs.push(cur.join("\n")); }
  return segs;
}

for (const { f, src } of inputs) {
  const lines = fs.readFileSync(f, "utf8").split("\n").filter(Boolean);
  for (const line of lines) {
    if (k++ % part[1] !== part[0]) continue;
    const a = JSON.parse(line);
    // tout l'article est conservé ; seul le premier extrait sert à estimer la difficulté
    a.text = cleanText(a.text, src);
    if (a.text.length < (src === "wikif" ? 60 : src === "ia" ? 120 : 300)) continue;
    const pieces = src === "wikif" ? [a.text] : segment(a.text); // article adapté ou original : d'un seul tenant, le lecteur fait les pages
    a.text = pieces[0];
    const an = analyze(stripRuby(stripMarkup(a.text))); // furigana d'auteur (｜base《lecture》) gardés dans le texte, retirés pour l'analyse
    const lem = new Map();
    let tok = 0;
    for (const t of an.tokens) {
      if (t.nl || !t.pos || t.pos === "記号") continue;
      tok++;
      if (!t.content || t.proper) continue;
      lem.set(t.key, (lem.get(t.key) || 0) + 1);
    }
    // Articles adaptés : le mot du titre est donné avec sa traduction, et un mot nouveau répété ne s'apprend qu'une fois.
    if (src === "wikif") {
      const topic = new Set(analyze(a.title).tokens.map(t => t.key));
      for (const [key, c] of [...lem]) { if (topic.has(key) || key === a.title) lem.delete(key); else if (c > 1) lem.set(key, 1); }
      tok = Math.round(tok * 0.92); // les répétitions connues pèsent un peu moins
    }
    for (const [key, c] of lem) { const x = counts.get(key) || [0, 0]; x[0] += c; x[1]++; counts.set(key, x); }
    const PFX = { wikipedia: "wq", wikinews: "wm", wikibooks: "wb", wikivoyage: "wv", wikiversity: "wu", globalvoices: "gv", gov: "go", osaka: "os", ia: "ia" };
    const id = a.id || `${PFX[src] || "x" + src.slice(0, 3)}${T()}-${n}`; // a.id : identifiant stable fourni (versions adaptées)
    const rd = jreadability(an);
    prof.write(JSON.stringify({
      id, src, title: a.title, url: a.url, main: a.main, links: a.links, chars: stripRuby(stripMarkup(a.text)).length, tok,
      sent: an.sentences.filter(s => s.trim()).length, rd: rd ? +rd.score.toFixed(2) : null,
      gram: GRAMMAR.map(([, , re], i) => (re.test(a.text) ? i : -1)).filter(i => i >= 0),
      file: shardName(shardNo), lem: [...lem], parts: pieces.length, url: a.url, date: a.date, wc: a.wc, fr: a.fr
    }) + "\n");
    pieces.forEach((p, i) => { shard[i ? `${id}~${i}` : id] = p; bytes += Buffer.byteLength(p); });
    if (bytes > 1_500_000) flush();
    if (++n % 1000 === 0) console.log(`  [${part[0]}] ${n} extraits (${Math.round((Date.now() - t0) / 1000)} s)`);
  }
}
flush();
await new Promise(r => prof.end(r));
fs.writeFileSync(path.join(LITE, `counts-${T()}.json`), JSON.stringify(Object.fromEntries(counts)));
console.log(`[${part[0]}] terminé : ${n} extraits, ${shardNo} fichiers de texte`);
