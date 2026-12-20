// Petites fonctions partagées : DOM, kana, dates, échappement.

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "text") el.textContent = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  return el;
}

// --- Kana ---
export const kataToHira = s => (s || "").replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
export const hiraToKata = s => (s || "").replace(/[\u3041-\u3096]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));
export const isKanji = c => /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff々〆ヶ]/.test(c);
export const hasKanji = s => /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff々]/.test(s || "");
export const isKanaOnly = s => /^[\u3040-\u30ffー]+$/.test(s || "");
export const isJapanese = s => /[\u3040-\u30ff\u3400-\u9fff]/.test(s || "");

// Aligne la lecture sur les kanji (okurigana) : 食べる / たべる -> [{t:"食",r:"た"},{t:"べる"}]
export function furiSegments(surface, readingHira) {
  if (!hasKanji(surface) || !readingHira) return [{ t: surface }];
  const parts = [];
  let cur = "", curK = null;
  for (const ch of surface) {
    const k = isKanji(ch);
    if (curK === null || k === curK) cur += ch;
    else { parts.push({ t: cur, k: curK }); cur = ch; }
    curK = k;
  }
  parts.push({ t: cur, k: curK });
  const re = new RegExp("^" + parts.map(p => p.k ? "(.+?)" : "(" + kataToHira(p.t).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + ")").join("") + "$");
  const m = kataToHira(readingHira).match(re);
  if (!m) return [{ t: surface, r: readingHira }];
  return parts.map((p, i) => p.k ? { t: p.t, r: m[i + 1] } : { t: p.t });
}

// --- Dates (toujours en heure locale) ---
export function dayKey(d = new Date()) {
  const p = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
export function parseDay(k) { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); }
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };

export function fmtDuration(ms) {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;
}
export const fmtInt = n => Math.round(n).toLocaleString("fr-FR");
export const pct = (x, d = 0) => `${(x * 100).toFixed(d)} %`;
export const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function toast(msg, ms = 2600) {
  const t = h("div", { class: "toast", role: "status", text: msg });
  document.body.append(t);
  setTimeout(() => t.remove(), ms);
}

// Équivalence approximative vocabulaire <-> JLPT (ordres de grandeur couramment cités)
export const JLPT_VOCAB = [[5, 700], [4, 1500], [3, 3500], [2, 6000], [1, 10000]];
export function jlptFromVocab(v) {
  let lvl = null;
  for (const [n, size] of JLPT_VOCAB) if (v >= size) lvl = n;
  return lvl; // null = avant N5
}
export const jlptLabel = l => (l ? `N${l}` : "pré-N5");
