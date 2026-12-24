// Analyse morphologique (kuromoji dans un worker) et découpage en tokens « lisibles ».
import { kataToHira, isJapanese } from "./util.js";
import { lookup, entryKey, extraRank } from "./dict.js";
import { fixReadings } from "./readings.js";

let worker, readyP, seq = 0;
const pending = new Map();

export function initTokenizer(base, onProgress) {
  if (readyP) return readyP;
  readyP = new Promise((resolve, reject) => {
    worker = new Worker(base + "js/tokenizer-worker.js");
    worker.onmessage = e => {
      const m = e.data;
      if (m.type === "progress") onProgress?.(m.loaded, m.total);
      else if (m.type === "ready") resolve();
      else if (m.type === "error") reject(new Error(m.message));
      else if (m.type === "result") {
        const p = pending.get(m.id); pending.delete(m.id);
        m.error ? p.reject(new Error(m.error)) : p.resolve(m.toks);
      }
    };
    worker.onerror = e => reject(new Error(e.message || "worker"));
    worker.postMessage({ type: "init", base: new URL(base, location.href).href });
  });
  return readyP;
}

function tokenizeRaw(text) {
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    worker.postMessage({ type: "tokenize", id, text });
  });
}

const CONTENT_POS = new Set(["名詞", "動詞", "形容詞", "副詞", "連体詞", "感動詞", "接続詞"]);
const EXCLUDED_DETAIL = new Set(["数", "固有名詞", "非自立", "接尾", "代名詞_", "特殊"]);

const cache = new Map();
const POT = { え: "う", け: "く", げ: "ぐ", せ: "す", て: "つ", ね: "ぬ", べ: "ぶ", め: "む", れ: "る" };

// Retourne { tokens, sentences } ; chaque token : surface, lecture (hiragana), forme de base, clé, entrée JMdict.
export async function analyze(text) {
  if (cache.has(text)) return cache.get(text);
  await readyP;
  const res = tokensFromRaw(await tokenizeRaw(text));
  res.tokens = fixReadings(res.tokens);
  for (const t of res.tokens) if (t.whole) { // 一人, 二十歳, 三日… : réunis en un seul mot, consultable s'il est au dictionnaire
    const e = lookup(t.s, t.s, t.r).filter(x => x.r.includes(t.r));
    if (e.length) { t.entries = e.slice(0, 4); t.entry = e[0]; t.key = entryKey(e[0]); t.rank = e[0].rank; }
  }
  cache.set(text, res);
  return res;
}

// Partie pure (aussi utilisée par tools/build-corpus.mjs avec kuromoji sous Node).
// raw : [surface, pos, pos_detail_1, basic_form, reading, conjugated_type, word_position]
export function tokensFromRaw(raw) {
  const tokens = [];
  const sentences = [""];
  let sent = 0;
  for (const [s, pos, pd, basic, reading] of raw) {
    if (s === "\n" || /^\n+$/.test(s)) { tokens.push({ s: "\n", nl: true, sent, len: s.length }); if (sentences[sent].trim()) { sent++; sentences.push(""); } continue; } // une ligne = au moins une phrase (titres, légendes, listes)
    const b = basic && basic !== "*" ? basic : s;
    const r = kataToHira(reading);
    const t = { s, pos, pd, b, r, sent };
    t.content = CONTENT_POS.has(pos) && !EXCLUDED_DETAIL.has(pd) && isJapanese(s) && !/^[ー〜・]+$/.test(s);
    if (pos === "名詞" && pd === "固有名詞") t.proper = true;
    if (pos !== "記号" && pos !== "助詞" && pos !== "助動詞" && pos !== "フィラー") {
      let ents = lookup(b, s, r);
      // préfixe de politesse absent du dictionnaire (お客, お寺, ご飯 est déjà une entrée) : chercher le mot sans préfixe
      if (!ents.length && /^[おご御]./.test(b)) ents = lookup(b.slice(1), s.slice(1), r.slice(1));
      // forme potentielle d'un verbe godan donnée comme verbe à part par le découpeur (払える, 会える, 作れる) : verbe de base
      if (!ents.length && POT[b.slice(-2, -1)] && b.endsWith("る") && [...b].length >= 3) {
        const base = b.slice(0, -2) + POT[b.slice(-2, -1)];
        ents = lookup(base, base, "").filter(e => /^v5/.test(e.s?.[0]?.[0] || ""));
      }
      if (!/[\u3400-\u9fff]/.test(b)) {
        // mot écrit en kana : ne garder que les entrées usuellement en kana, sauf mot de contenu assez long
        const kanaEnts = ents.filter(e => e.uk || !e.k.length);
        ents = kanaEnts.length ? kanaEnts : (t.content && [...b].length >= 2 ? ents : []);
      }
      if (ents.length) { t.entries = ents.slice(0, 4); t.entry = ents[0]; t.key = entryKey(ents[0]); }
      else t.key = b;
      t.rank = t.entry ? t.entry.rank : (extraRank(b) ?? 40000);
    }
    tokens.push(t);
    sentences[sent] += s;
    if (/^[。！？!?]+$/.test(s) || (s === "」" && /[。！？]$/.test(sentences[sent].slice(-2, -1)))) { sent++; sentences.push(""); }
  }
  return { tokens, sentences: sentences.filter((x, i) => x || i < sentences.length - 1) };
}

// Découpe un texte en pages d'environ `chars` caractères, sur les paragraphes.
export function paginate(text, chars = 450) {
  const paras = text.split(/\n+/).map(p => p.trim()).filter(Boolean);
  const pages = [];
  let cur = [];
  let n = 0;
  for (const p of paras) {
    // un titre ou une image commence une page plutôt que de finir la précédente
    const mark = /^(#{2,3} |〔img:)/.test(p);
    if (n && (n + p.length > chars * 1.35 || mark && n > chars * 0.8)) { pages.push(cur.join("\n")); cur = []; n = 0; }
    if (p.length > chars * 1.6) {
      // paragraphe très long : coupe sur les phrases
      let chunk = "";
      for (const s of p.split(/(?<=[。！？])/)) {
        if ((n + chunk.length) && n + chunk.length + s.length > chars * 1.2) {
          if (chunk) cur.push(chunk);
          pages.push(cur.join("\n")); cur = []; n = 0; chunk = "";
        }
        chunk += s;
      }
      if (chunk) { cur.push(chunk); n += chunk.length; }
      continue;
    }
    cur.push(p); n += p.length;
    if (n >= chars && !mark) { pages.push(cur.join("\n")); cur = []; n = 0; }
  }
  if (cur.length) {
    if (pages.length && n < chars * 0.3) pages[pages.length - 1] += "\n" + cur.join("\n");
    else pages.push(cur.join("\n"));
  }
  return pages;
}
