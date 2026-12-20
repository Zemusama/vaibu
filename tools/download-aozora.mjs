#!/usr/bin/env node
// Télécharge (avec cache) toutes les œuvres Aozora retenues pour les « livres entiers » :
// orthographe moderne (新字新仮名), libres de droits, genres littéraires (913/914/915-916/jeunesse).
// Écrit aozora-books.json (métadonnées) ; les .zip vont dans .cache/ (même cache que build-corpus.mjs).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CACHE = path.join(HERE, ".cache");
const UA = "Vaibu-corpus-builder/0.2 (projet étudiant ; lecture graduée du japonais)";
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cacheFile = url => path.join(CACHE, crypto.createHash("sha1").update(url).digest("hex"));
async function get(url) {
  const f = cacheFile(url);
  if (fs.existsSync(f)) return { buf: fs.readFileSync(f), cached: true };
  for (let a = 0; a < 6; a++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": UA } });
      if (r.ok) { const buf = Buffer.from(await r.arrayBuffer()); fs.writeFileSync(f, buf); return { buf, cached: false }; }
      if (r.status === 404) throw Object.assign(new Error("404"), { fatal: true });
    } catch (e) { if (e.fatal) throw e; }
    await sleep(3000 * 2 ** a);
  }
  throw new Error("échec " + url);
}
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

const { buf } = await get("https://www.aozora.gr.jp/index_pages/list_person_all_extended_utf8.zip");
const csv = new TextDecoder().decode(Object.values(unzipSync(new Uint8Array(buf)))[0]).replace(/^\uFEFF/, "");
const [head, ...rows] = parseCSV(csv);
const col = n => head.indexOf(n);
const C = { id: col("作品ID"), title: col("作品名"), sub: col("副題"), kana: col("文字遣い種別"), cw: col("作品著作権フラグ"), ndc: col("分類番号"), url: col("テキストファイルURL"), enc: col("テキストファイル符号化方式"), last: col("姓"), first: col("名"), cp: col("人物著作権フラグ"), card: col("図書カードURL"), role: col("役割フラグ"), ruby: col("作品名読み") };
const seen = new Set(), works = [];
for (const r of rows) {
  if (r.length < head.length - 2) continue;
  const id = r[C.id];
  if (seen.has(id) || r[C.kana] !== "新字新仮名" || r[C.cw] !== "なし" || r[C.cp] === "あり" || !/\.zip$/.test(r[C.url] || "")) continue;
  if (C.role >= 0 && r[C.role] && r[C.role] !== "著者") continue;
  const ndc = r[C.ndc] || "";
  const genre = /(^|\s)K|909/.test(ndc) ? "児童文学" : /913/.test(ndc) ? "小説" : /914/.test(ndc) ? "随筆" : /91[56]/.test(ndc) ? "日記・書簡" : null;
  if (!genre) continue;
  seen.add(id);
  works.push({ id: "az" + id, title: r[C.title] + (r[C.sub] ? "　" + r[C.sub] : ""), author: r[C.last] + r[C.first], genre, url: r[C.url], card: r[C.card], enc: r[C.enc] });
}
fs.writeFileSync(path.join(HERE, "aozora-books.json"), JSON.stringify(works));
console.log(`${works.length} œuvres retenues`);

// deux téléchargements en parallèle, pause entre deux requêtes : charge modeste pour le serveur d'Aozora
let i = 0, done = 0, fresh = 0, fail = 0;
async function worker() {
  while (i < works.length) {
    const w = works[i++];
    try { const r = await get(w.url); if (!r.cached) { fresh++; await sleep(400); } }
    catch { fail++; }
    if (++done % 250 === 0) console.log(`${done}/${works.length} (nouveaux ${fresh}, échecs ${fail})`);
  }
}
await Promise.all([worker(), worker()]);
console.log(`Terminé : ${done} traités, ${fresh} téléchargés, ${fail} échecs`);
