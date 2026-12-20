#!/usr/bin/env node
// Construit le corpus de textes réels de Vaibū :
//   - Aozora Bunko : œuvres du domaine public en orthographe moderne (新字新仮名)
//   - Wikipédia japonaise : articles « 秀逸な記事 » et « 良質な記事 » (CC BY-SA 4.0)
//   - Wikinews japonais : dépêches (CC BY 2.5 ; projet en lecture seule depuis mai 2026, contenu toujours en ligne)
//   - Tatoeba : phrases japonaises avec traductions françaises/anglaises (CC BY 2.0 FR)
// Chaque texte est découpé en segments (~2 500 caractères), analysé avec le même tokeniseur
// et le même dictionnaire que l'app, puis résumé en « profil lexical » (lemmes + fréquences)
// pour que le navigateur puisse calculer la difficulté pour chaque utilisateur sans tout re-tokeniser.
//
// Usage :  cd tools && npm install && node build-corpus.mjs --aozora 500 --wiki 300 --wikinews 300 --tatoeba 30000
//          node build-corpus.mjs --from-dir ./mes-textes   (fichiers .txt/.zip Aozora et .json Wikipédia locaux)
import fs from "node:fs";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { unzipSync } from "fflate";
import Bunzip from "seek-bzip";
import { compactIndex } from "./compact.mjs";

const require = createRequire(import.meta.url);
const kuromoji = require("kuromoji");
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const { initDict } = await import(path.join(ROOT, "js/dict.js"));
const { tokensFromRaw } = await import(path.join(ROOT, "js/nlp.js"));
const { jreadability } = await import(path.join(ROOT, "js/readability.js"));
const { GRAMMAR } = await import(path.join(ROOT, "js/grammar.js"));
const { normalizeAozoraRuby, stripRuby } = await import(path.join(ROOT, "js/ruby.js"));

// ---------------- options ----------------
const args = Object.fromEntries(process.argv.slice(2).join(" ").split(/--/).filter(Boolean).map(s => { const [k, ...v] = s.trim().split(/\s+/); return [k, v.join(" ") || true]; }));
const N_AOZORA = +(args.aozora ?? 500);
const N_WIKI = +(args.wiki ?? 300);
const N_NEWS = +(args.wikinews ?? 300);
const N_TATO = +(args.tatoeba ?? 30000);
const OUT = path.resolve(ROOT, args.out || "data/real");
const CACHE = path.join(HERE, ".cache");
const SEG = 2500;
const UA = "Vaibu-corpus-builder/0.1 (projet étudiant ; lecture graduée du japonais)";
fs.mkdirSync(CACHE, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const cacheFile = url => path.join(CACHE, crypto.createHash("sha1").update(url).digest("hex"));
const cacheHas = url => fs.existsSync(cacheFile(url));
async function cachedFetch(url, binary = false) {
  const f = cacheFile(url);
  if (fs.existsSync(f)) return binary ? fs.readFileSync(f) : fs.readFileSync(f, "utf8");
  const wm = /wiki(pedia|news)\.org/.test(url);
  for (let attempt = 0; attempt < 7; attempt++) {
    const r = await fetch(url, { headers: { "User-Agent": UA, "Api-User-Agent": UA } });
    if (r.ok) {
      const buf = Buffer.from(await r.arrayBuffer());
      fs.writeFileSync(f, buf);
      await sleep(wm ? 1100 : 250); // politesse : Wikimedia limite le débit de l'API
      return binary ? buf : buf.toString("utf8");
    }
    if (r.status === 404) throw new Error("404 " + url);
    const ra = +(r.headers.get("retry-after") || 0);
    await sleep(Math.max(ra * 1000, 3000 * 2 ** attempt));
  }
  throw new Error("échec " + url);
}

// ---------------- Aozora Bunko ----------------
function parseCSV(text) {
  const rows = []; let row = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cur); cur = ""; }
    else if (c === "\n") { row.push(cur.replace(/\r$/, "")); rows.push(row); row = []; cur = ""; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

export function cleanAozora(raw) {
  let t = raw.replace(/\r\n/g, "\n");
  // en-tête : titre/auteur puis bloc « 【テキスト中に現れる記号について】 » entre deux lignes de tirets
  const dash = /^-{20,}$/m;
  const lines = t.split("\n");
  const d1 = lines.findIndex(l => dash.test(l));
  let body = lines;
  if (d1 >= 0) { const d2 = lines.findIndex((l, i) => i > d1 && dash.test(l)); if (d2 > 0) body = lines.slice(d2 + 1); }
  else body = lines.slice(2); // pas de bloc : on retire titre et auteur
  t = body.join("\n");
  const foot = t.search(/^底本[：:]/m);
  let credit = "";
  if (foot >= 0) { credit = t.slice(foot).trim(); t = t.slice(0, foot); }
  t = normalizeAozoraRuby(t);               // furigana d'auteur conservés : ｜base《lecture》
  t = t.replace(/※［＃[^］]*］/g, "")       // caractères hors JIS
    .replace(/［＃[^］]*］/g, "")           // annotations de mise en page
    .replace(/^［自注[^］]*］.*$/gm, "")       // notes de l'auteur en fin de texte
    .replace(/［[^］\n]{0,120}］/g, "")       // renvois et notes de l'éditeur « ［自注１］ », « ［注、…］ »
    .replace(/［$/gm, "")
    .replace(/〔[^〕]*〕/g, m => (/[a-zA-Z]/.test(m) ? "" : m))
    .split("\n").map(l => l.replace(/^[\s\u3000]+|[\s\u3000]+$/g, "")).filter(Boolean).join("\n");
  return { text: t, credit };
}

async function aozoraWorks() {
  if (!N_AOZORA) return [];
  const zip = await cachedFetch("https://www.aozora.gr.jp/index_pages/list_person_all_extended_utf8.zip", true);
  const files = unzipSync(new Uint8Array(zip));
  const csv = new TextDecoder("utf-8").decode(Object.values(files)[0]).replace(/^\uFEFF/, "");
  const [head, ...rows] = parseCSV(csv);
  const col = n => head.indexOf(n);
  const C = { id: col("作品ID"), title: col("作品名"), sub: col("副題"), kana: col("文字遣い種別"), cw: col("作品著作権フラグ"), ndc: col("分類番号"), url: col("テキストファイルURL"), enc: col("テキストファイル符号化方式"), last: col("姓"), first: col("名"), cp: col("人物著作権フラグ"), card: col("図書カードURL"), role: col("役割フラグ") };
  const seen = new Set(), works = [];
  for (const r of rows) {
    if (r.length < head.length - 2) continue;
    const id = r[C.id];
    if (seen.has(id) || r[C.kana] !== "新字新仮名" || r[C.cw] !== "なし" || r[C.cp] === "あり" || !/\.zip$/.test(r[C.url] || "")) continue;
    if (C.role >= 0 && r[C.role] && r[C.role] !== "著者") continue;
    seen.add(id);
    const ndc = r[C.ndc] || "";
    // NDC : le préfixe « K » marque les livres pour enfants (ex. K913 = roman jeunesse)
    const genre = /(^|\s)K|909/.test(ndc) ? "児童文学" : /913/.test(ndc) ? "小説" : /914/.test(ndc) ? "随筆" : /91[56]/.test(ndc) ? "日記・書簡" : null;
    if (!genre) continue;
    works.push({ id: "az" + id, title: r[C.title] + (r[C.sub] ? "　" + r[C.sub] : ""), author: r[C.last] + r[C.first], genre, url: r[C.url], card: r[C.card], enc: r[C.enc] });
  }
  // échantillon reproductible : on surpondère la littérature jeunesse, plus accessible
  let seed = 42; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  works.sort((a, b) => (a.genre === "児童文学" ? 0 : 1) - (b.genre === "児童文学" ? 0 : 1) || rnd() - 0.5);
  const kids = works.filter(w => w.genre === "児童文学").slice(0, Math.round(N_AOZORA * 0.45));
  const rest = works.filter(w => w.genre !== "児童文学").sort(() => rnd() - 0.5).slice(0, N_AOZORA - kids.length);
  console.log(`Aozora : ${works.length} œuvres éligibles, ${kids.length + rest.length} retenues`);
  return [...kids, ...rest];
}

async function loadAozoraText(w) {
  const buf = await cachedFetch(w.url, true);
  const files = unzipSync(new Uint8Array(buf));
  const name = Object.keys(files).find(n => n.endsWith(".txt"));
  if (!name) throw new Error("pas de .txt");
  const raw = new TextDecoder(/utf-?8/i.test(w.enc || "") ? "utf-8" : "shift_jis").decode(files[name]);
  return cleanAozora(raw);
}

// ---------------- Wikipédia ----------------
const WAPI = "https://ja.wikipedia.org/w/api.php?format=json&formatversion=2&maxlag=5&";
const NAPI = "https://ja.wikinews.org/w/api.php?format=json&formatversion=2&maxlag=5&";
async function wikiTitles() {
  if (!N_WIKI) return [];
  const titles = [];
  for (const cat of ["Category:秀逸な記事", "Category:良質な記事"]) {
    let cont = "";
    do {
      const j = JSON.parse(await cachedFetch(WAPI + `action=query&list=categorymembers&cmtitle=${encodeURIComponent(cat)}&cmnamespace=0&cmlimit=500${cont}`));
      titles.push(...j.query.categorymembers.map(m => m.title));
      cont = j.continue ? "&cmcontinue=" + encodeURIComponent(j.continue.cmcontinue) : "";
    } while (cont);
  }
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const pick = [...new Set(titles)].sort(() => rnd() - 0.5).slice(0, N_WIKI);
  console.log(`Wikipédia : ${titles.length} articles labellisés, ${pick.length} retenus`);
  return pick;
}
const CUT = /^(脚注|注釈|出典|参考文献|関連項目|外部リンク|関連文献|参考資料)$/;
export function cleanWiki(text) {
  const out = [];
  for (const l0 of text.split("\n")) {
    const l = l0.trim();
    if (CUT.test(l)) break;
    if (!l || /^[=]+/.test(l) || /^※/.test(l)) continue; // titres, notes éditoriales
    if (!/[。！？]$/.test(l)) { if (l.length < 40) continue; } // titres de section, légendes, listes courtes
    out.push(l);
  }
  return out.join("\n");
}
const fullUrl = (title, api) => api + `action=query&prop=extracts|info&inprop=url&explaintext=1&exsectionformat=plain&titles=${encodeURIComponent(title)}`;
// L'API ne renvoie qu'UN article complet par requête, mais jusqu'à 20 introductions : on utilise
// les introductions par lots (débit limité par Wikimedia), et le texte complet s'il est déjà en cache.
async function loadWikiBatch(titles, api) {
  const out = new Map();
  const rest = [];
  for (const t of titles) {
    if (cacheHas(fullUrl(t, api))) { try { out.set(t, await loadWiki(t, api)); } catch { /* ignoré */ } }
    else rest.push(t);
  }
  for (let i = 0; i < rest.length; i += 20) {
    const chunk = rest.slice(i, i + 20);
    try {
      const j = JSON.parse(await cachedFetch(api + `action=query&prop=extracts|info&inprop=url&exintro=1&explaintext=1&exlimit=20&titles=${chunk.map(encodeURIComponent).join("|")}`));
      for (const p of j.query.pages || []) if (p.extract) out.set(p.title, { text: cleanWiki(p.extract), url: p.fullurl, revid: p.lastrevid, intro: true });
    } catch (e) { console.warn("  lot ignoré :", e.message); }
    if ((i / 20) % 5 === 4) console.log(`  lots ${i + 20}/${rest.length}`);
  }
  return out;
}
async function loadWiki(title, api = WAPI) {
  const j = JSON.parse(await cachedFetch(fullUrl(title, api)));
  const p = j.query.pages[0];
  return { text: cleanWiki(p.extract || ""), url: p.fullurl, revid: p.lastrevid };
}

// ---------------- Wikinews (lecture seule depuis mai 2026, contenu toujours consultable) ----------------
async function wikinewsTitles() {
  if (!N_NEWS) return [];
  const titles = [];
  let cont = "";
  do {
    const j = JSON.parse(await cachedFetch(NAPI + `action=query&list=allpages&apnamespace=0&apfilterredir=nonredirects&aplimit=500${cont}`));
    titles.push(...j.query.allpages.map(p => p.title).filter(t => !/^(メインページ|Main Page)$/.test(t)));
    cont = j.continue ? "&apcontinue=" + encodeURIComponent(j.continue.apcontinue) : "";
  } while (cont && titles.length < 20000);
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const pick = titles.sort(() => rnd() - 0.5).slice(0, N_NEWS * 2); // marge : certains articles sont trop courts
  console.log(`Wikinews : ${titles.length} pages, ${pick.length} candidates`);
  return pick;
}

// ---------------- Tatoeba ----------------
const TATO = "https://downloads.tatoeba.org/exports/per_language/";
async function bz2tsv(url) {
  const buf = await cachedFetch(url, true);
  return Bunzip.decode(buf).toString("utf8").split("\n").filter(Boolean).map(l => l.split("\t"));
}
async function tatoebaSentences() {
  if (!N_TATO) return [];
  const jpn = await bz2tsv(TATO + "jpn/jpn_sentences.tsv.bz2"); // id, lang, texte
  const tr = {};
  for (const lang of ["fra", "eng"]) {
    try {
      const links = await bz2tsv(TATO + `jpn/jpn-${lang}_links.tsv.bz2`); // id jpn, id traduction
      const want = new Set(links.map(l => l[1]));
      const texts = new Map((await bz2tsv(TATO + `${lang}/${lang}_sentences.tsv.bz2`)).filter(r => want.has(r[0])).map(r => [r[0], r[2]]));
      tr[lang] = new Map();
      for (const [a, b] of links) if (!tr[lang].has(a) && texts.has(b)) tr[lang].set(a, texts.get(b));
    } catch (e) { console.warn(`  traductions ${lang} indisponibles :`, e.message); tr[lang] = new Map(); }
  }
  const seen = new Set();
  const ok = jpn.filter(([id, , t]) => {
    if (!t || t.length < 6 || t.length > 60 || /[A-Za-zＡ-Ｚａ-ｚ]/.test(t) || seen.has(t)) return false;
    seen.add(t);
    return tr.fra.has(id) || tr.eng.has(id);
  });
  let seed = 5; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  ok.sort((a, b) => (tr.fra.has(b[0]) - tr.fra.has(a[0])) || rnd() - 0.5); // priorité aux phrases traduites en français
  console.log(`Tatoeba : ${jpn.length} phrases japonaises, ${ok.length} utilisables, ${Math.min(ok.length, N_TATO)} retenues`);
  return ok.slice(0, N_TATO).map(([id, , t]) => ({ id, text: t, fr: tr.fra.get(id) || "", en: tr.eng.get(id) || "" }));
}

// ---------------- segmentation + profil ----------------
function segment(text, target = SEG) {
  const paras = text.split("\n");
  const segs = []; let cur = []; let n = 0;
  for (const p of paras) {
    if (n >= target) { segs.push(cur.join("\n")); cur = []; n = 0; }
    cur.push(p); n += p.length;
  }
  if (cur.length) { if (segs.length && n < target * 0.35) segs[segs.length - 1] += "\n" + cur.join("\n"); else segs.push(cur.join("\n")); }
  return segs;
}

const lemmaIdx = new Map(), lemmas = [];
function profile(an) {
  const counts = new Map();
  let tok = 0;
  for (const t of an.tokens) {
    if (t.nl || !t.pos || t.pos === "記号") continue;
    tok++;
    if (!t.content || t.proper) continue;
    let i = lemmaIdx.get(t.key);
    if (i === undefined) { i = lemmas.length; lemmaIdx.set(t.key, i); lemmas.push([t.key, t.rank ?? 40000]); }
    counts.set(i, (counts.get(i) || 0) + 1);
  }
  const lem = [];
  for (const [i, c] of [...counts].sort((a, b) => a[0] - b[0])) lem.push(i, c);
  const text = an.tokens.map(t => t.s).join("");
  const gram = GRAMMAR.map(([, , re], i) => (re.test(text) ? i : -1)).filter(i => i >= 0);
  const rd = jreadability(an);
  return { tok, sent: an.sentences.filter(s => s.trim()).length, lem, gram, rd: rd ? +rd.score.toFixed(2) : null };
}

// ---------------- principal ----------------
// dictionnaire de base (rangs JMdict d'origine) : rerank.py produira ensuite data/dict.json
const DICT = fs.existsSync(path.join(HERE, "dict-base.json")) ? path.join(HERE, "dict-base.json") : path.join(ROOT, "data/dict.json");
initDict(JSON.parse(fs.readFileSync(DICT, "utf8")), JSON.parse(fs.readFileSync(path.join(ROOT, "data/kanji.json"), "utf8")));
const tokenizer = await new Promise((res, rej) => kuromoji.builder({ dicPath: path.join(path.dirname(require.resolve("kuromoji")), "../dict") }).build((e, t) => e ? rej(e) : res(t)));
const analyze = text => tokensFromRaw(tokenizer.tokenize(text).map(t => [t.surface_form, t.pos, t.pos_detail_1, t.basic_form, t.reading || "", t.conjugated_type, t.word_position]));

const works = [], segs = [];
let shard = {}, shardBytes = 0, shardNo = 0;
const flush = () => { if (!Object.keys(shard).length) return; fs.writeFileSync(path.join(OUT, `t-${String(shardNo).padStart(3, "0")}.json`), JSON.stringify(shard)); shard = {}; shardBytes = 0; shardNo++; };

function addWork(meta, text) {
  if (!text || stripRuby(text).length < (meta.src === "wikinews" ? 150 : 300)) return;
  const pieces = segment(text);
  const w = works.length;
  works.push(meta);
  pieces.forEach((p, i) => {
    const id = `${meta.id}-${i}`;
    const plain = stripRuby(p);
    const pr = profile(analyze(plain));
    segs.push({ id, w, i, n: pieces.length, chars: plain.length, f: shardNo, ...pr });
    shard[id] = p; shardBytes += Buffer.byteLength(p);
    if (shardBytes > 1_200_000) flush();
  });
}

const sentences = [];
function addSentence(sx) {
  const pr = profile(analyze(sx.text));
  if (!pr.tok) return;
  sentences.push([+sx.id, sx.text, sx.fr, sx.en, pr.tok, ...pr.lem]);
}

if (args["from-dir"]) {
  const dir = path.resolve(args["from-dir"]);
  for (const f of fs.readdirSync(dir)) {
    const fp = path.join(dir, f);
    if (/\.(txt|zip)$/i.test(f)) {
      let raw;
      if (f.endsWith(".zip")) { const z = unzipSync(new Uint8Array(fs.readFileSync(fp))); const n = Object.keys(z).find(x => x.endsWith(".txt")); raw = new TextDecoder("shift_jis").decode(z[n]); }
      else { const b = fs.readFileSync(fp); raw = new TextDecoder(b.includes(0x82) && !b.toString("utf8").includes("。") ? "shift_jis" : "utf-8").decode(b); }
      const [title, author] = raw.replace(/\r/g, "").split("\n");
      const { text, credit } = cleanAozora(raw);
      addWork({ id: "loc" + works.length, src: "aozora", title: title.trim(), author: (author || "").trim(), genre: "小説", url: "", license: "Domaine public (Aozora Bunko)", credit: credit.split("\n").slice(0, 3).join(" ") }, text);
    } else if (f.endsWith(".json")) {
      for (const a of JSON.parse(fs.readFileSync(fp, "utf8"))) {
        if (a.src === "wikinews") addWork({ id: "wn" + works.length, src: "wikinews", title: a.title, author: "Wikinews (contributeurs)", genre: "ニュース", url: a.url || "", license: "CC BY 2.5" }, cleanWiki(a.text));
        else addWork({ id: "wl" + works.length, src: "wikipedia", title: a.title, author: "Wikipédia (contributeurs)", genre: "百科事典", url: a.url || "", license: "CC BY-SA 4.0" }, cleanWiki(a.text));
      }
    } else if (f.endsWith(".tsv")) { // id \t japonais \t français \t anglais
      for (const l of fs.readFileSync(fp, "utf8").split("\n").filter(Boolean)) { const [id, text, fr = "", en = ""] = l.split("\t"); addSentence({ id, text, fr, en }); }
    }
  }
} else {
  const az = await aozoraWorks();
  let k = 0;
  for (const w of az) {
    try {
      const { text, credit } = await loadAozoraText(w);
      addWork({ id: w.id, src: "aozora", title: w.title, author: w.author, genre: w.genre, url: w.card, license: "Domaine public (Aozora Bunko)", credit: credit.split("\n").slice(0, 3).join(" ").slice(0, 300) }, text);
    } catch (e) { console.warn("  ignoré :", w.title, e.message); }
    if (++k % 25 === 0) console.log(`  Aozora ${k}/${az.length}`);
  }
  const wt = await wikiTitles();
  const wmap = await loadWikiBatch(wt, WAPI);
  for (const t of wt) {
    const a = wmap.get(t);
    if (a) addWork({ id: "wp" + works.length, src: "wikipedia", title: t, author: "Wikipédia (contributeurs)", genre: "百科事典", url: a.url, license: "CC BY-SA 4.0", rev: a.revid }, a.text);
  }
  console.log(`  Wikipédia : ${works.filter(w => w.src === "wikipedia").length} articles gardés`);
  const nt = await wikinewsTitles();
  const nmap = await loadWikiBatch(nt, NAPI);
  let added = 0;
  for (const t of nt) {
    if (added >= N_NEWS) break;
    const a = nmap.get(t);
    if (!a) continue;
    const before = works.length;
    addWork({ id: "wn" + works.length, src: "wikinews", title: t, author: "Wikinews (contributeurs)", genre: "ニュース", url: a.url, license: "CC BY 2.5", rev: a.revid }, a.text);
    if (works.length > before) added++;
  }
  console.log(`  Wikinews : ${added} dépêches gardées`);
  try {
    const ts = await tatoebaSentences();
    ts.forEach((x, i) => { addSentence(x); if ((i + 1) % 5000 === 0) console.log(`  Tatoeba ${i + 1}/${ts.length}`); });
  } catch (e) { console.warn("Tatoeba ignoré :", e.message); }
}
flush();
const sentObj = { v: 1, license: "Tatoeba (tatoeba.org) · CC BY 2.0 FR", items: sentences };
const index = compactIndex({ v: 1, built: new Date().toISOString(), seg: SEG, lemmas, works, segs }, sentObj);
if (sentences.length) fs.writeFileSync(path.join(OUT, "sentences.json"), JSON.stringify(sentObj));
fs.writeFileSync(path.join(OUT, "index.json"), JSON.stringify(index));
const mb = f => (fs.statSync(path.join(OUT, f)).size / 1e6).toFixed(1);
console.log(`Terminé : ${works.length} œuvres, ${segs.length} segments, ${sentences.length} phrases Tatoeba, ${index.lemmas.length} lemmes · index ${mb("index.json")} Mo, ${shardNo} fichiers de texte.`);
