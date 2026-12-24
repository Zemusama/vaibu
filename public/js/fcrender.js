// Rendu des cartes au format Anki : modèles {{Champ}}, conditions, textes à trous, filtres (furigana, type, hint…).
// Les cartes viennent parfois de paquets partagés : leur HTML s'affiche dans un cadre isolé (sandbox, sans accès au site).
import { esc } from "./util.js";

export const stripHtml = s => String(s ?? "").replace(/<(br|div|p)\b[^>]*>/gi, " ").replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, "").replace(/<[^>]*>/g, "")
  .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const isBlank = s => !stripHtml(s) && !/<img|\[sound:/i.test(s || "");

// 漢字[かんじ] -> ruby ; « kanji » et « kana » : une seule des deux moitiés
const FURI = / ?([^ >]+?)\[(.+?)\]/g;
const notSound = f => (m, k, r) => (/^sound:/.test(r) ? m : f(k, r));
const FILTERS = {
  furigana: s => s.replace(/&nbsp;/g, " ").replace(FURI, notSound((k, r) => `<ruby>${k}<rt>${r}</rt></ruby>`)),
  kanji: s => s.replace(/&nbsp;/g, " ").replace(FURI, notSound(k => k)),
  kana: s => s.replace(/&nbsp;/g, " ").replace(FURI, notSound((k, r) => r)),
  text: s => stripHtml(s),
  hint: (s, name) => (isBlank(s) ? "" : `<details class="hint"><summary>${esc(name)}</summary>${s}</details>`),
};

const CLOZE = /\{\{c(\d+)::([\s\S]*?)(?:::([^{}]*?))?\}\}/g;
export const clozeNums = s => [...new Set([...String(s || "").matchAll(/\{\{c(\d+)::/g)].map(m => +m[1]))].sort((a, b) => a - b);
function clozeText(s, n, back) {
  let prev; // trous imbriqués : on remplace de l'intérieur vers l'extérieur
  const re = /\{\{c(\d+)::((?:(?!\{\{c\d+::)[\s\S])*?)(?:::((?:(?!\}\}|\{\{)[\s\S])*?))?\}\}/g;
  do { prev = s; s = s.replace(re, (m, k, txt, hint) => (+k !== n ? txt : back ? `<span class="cloze">${txt}</span>` : `<span class="cloze">[${hint || "..."}]</span>`)); } while (s !== prev);
  return s;
}

// Rend un modèle. ctx = { fields:{nom:valeur}, special:{…}, front, clozeN, back }. Retourne { html, used } ; used : un champ rempli a été affiché.
export function renderTemplate(tpl, ctx) {
  let used = false;
  tpl = String(tpl || "").replace(/<!--[\s\S]*?-->/g, "");
  const has = n => (/^c\d+$/.test(n) && ctx.clozeN ? n === "c" + ctx.clozeN : !isBlank(ctx.fields[n] ?? ctx.special?.[n] ?? ""));
  let prev;
  const cond = /\{\{([#^])\s*([^{}]+?)\s*\}\}((?:(?!\{\{[#^])[\s\S])*?)\{\{\/\s*\2\s*\}\}/g;
  do { prev = tpl; tpl = tpl.replace(cond, (m, k, n, body) => ((k === "#") === has(n) ? body : "")); } while (tpl !== prev);
  const html = tpl.replace(/\{\{([^{}#^/][^{}]*)\}\}/g, (m, inner) => {
    const parts = inner.trim().split(":"), name = parts.pop().trim(), filters = parts.map(x => x.trim()).reverse();
    if (name === "FrontSide") return ctx.front || "";
    if (ctx.special && name in ctx.special && !(name in ctx.fields)) return esc(ctx.special[name]);
    if (!(name in ctx.fields)) return `<span class="missing">{champ inconnu : ${esc(name)}}</span>`;
    let v = ctx.fields[name];
    if (!isBlank(v)) used = true;
    for (const f of filters) {
      if (f === "cloze" || f === "cloze-only") { v = ctx.clozeN ? clozeText(v, ctx.clozeN, ctx.back) : v; }
      else if (f === "type") {
        const want = stripHtml(ctx.clozeN && filters.includes("cloze") ? [...String(ctx.fields[name]).matchAll(CLOZE)].filter(x => +x[1] === ctx.clozeN).map(x => x[2]).join(", ") : v);
        if (!ctx.back) v = `<input id="typeans" type="text" autocomplete="off" lang="ja">`;
        else { const got = (ctx.typed || "").trim(); v = got ? (got === want ? `<span class="typeGood">${esc(got)}</span>` : `<span class="typeBad">${esc(got)}</span> → <span class="typeGood">${esc(want)}</span>`) : esc(want); }
      }
      else if (FILTERS[f]) v = FILTERS[f](v, name);
      // tts et filtres d'extensions inconnus : la valeur du champ telle quelle (tts : rien)
      else if (/^tts\b/.test(f)) v = "";
    }
    return v;
  });
  return { html, used };
}

const fieldsOf = (model, note) => Object.fromEntries(model.flds.map((n, i) => [n, note.f[i] ?? ""]));

// Numéros des cartes que la note doit avoir (comme Anki : le recto doit montrer au moins un champ rempli).
export function cardOrds(model, note) {
  const fields = fieldsOf(model, note);
  if (model.cloze) {
    const names = [...String(model.tmpls[0]?.q || "").matchAll(/\{\{[^{}]*cloze(?:-only)?:([^{}:]+)\}\}/g)].map(m => m[1].trim());
    return [...new Set((names.length ? names : model.flds).flatMap(n => clozeNums(fields[n])))].map(n => n - 1).sort((a, b) => a - b);
  }
  return model.tmpls.map((t, i) => (renderTemplate(t.q, { fields, special: {} }).used ? i : -1)).filter(i => i >= 0);
}

export function renderCard(model, note, card, { back = false, deck = "", typed = "" } = {}) {
  const t = model.cloze ? model.tmpls[0] : model.tmpls[card.o] || model.tmpls[0];
  const special = { Tags: (note.t || []).join(" "), Deck: deck, Subdeck: deck.split("::").pop(), Type: model.name, Card: t?.name || "", CardFlag: "" };
  const base = { fields: fieldsOf(model, note), special, clozeN: model.cloze ? card.o + 1 : 0, typed };
  const front = renderTemplate(t?.q, base).html;
  if (!back) return front;
  return renderTemplate(t?.a, { ...base, back: true, front: front.replace(/<input id="typeans"[^>]*>/, "") }).html;
}

export const soundsIn = html => [...html.matchAll(/\[sound:([^\]]+)\]/g)].map(m => m[1]);
const refs = html => [...new Set([...html.matchAll(/<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)].map(m => m[1] ?? m[2] ?? m[3]).filter(s => s && !/^(https?:|data:|\/\/)/i.test(s)))];
const cssRefs = css => [...new Set([...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/gi)].map(m => m[1]).filter(s => !/^(https?:|data:|\/\/)/i.test(s)))];
const decName = n => { const s = n.replace(/&amp;/g, "&"); try { return decodeURIComponent(s); } catch { return s; } };
const toDataUrl = b => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });

// Prépare le document du cadre : images et polices du paquet intégrées, sons remplacés par des boutons.
export async function cardDocument(html, css, ord, getMedia, { dark = false, play = true } = {}) {
  let n = 0;
  html = html.replace(/\[sound:([^\]]+)\]/g, () => (play ? `<button class="vaibu-snd" data-n="${n++}" aria-label="Écouter">▶</button>` : ""));
  const cache = new Map();
  const load = async name => { if (!cache.has(name)) { const b = await getMedia(decName(name)).catch(() => null); cache.set(name, b ? await toDataUrl(b) : null); } return cache.get(name); };
  for (const r of refs(html)) { const u = await load(r); if (u) html = html.split(r).join(u); }
  css = String(css || "");
  for (const r of cssRefs(css)) { const u = await load(r); if (u) css = css.split(r).join(u); }
  css = css.replace(/<\/style/gi, "<\\/style");
  return `<!DOCTYPE html><html lang="ja" class="${dark ? "nightMode night-mode" : ""}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https:; font-src data: https:; media-src data: https:; style-src 'unsafe-inline' https:; script-src 'unsafe-inline'">
<style>html{background:transparent}body{margin:0;padding:18px 14px;overflow-wrap:anywhere}.card{font-family:"Hiragino Sans","Yu Gothic",system-ui,sans-serif;font-size:20px;text-align:center;color:#141a26}
img{max-width:100%;height:auto}hr{border:0;border-top:1px solid #8886}.cloze{font-weight:bold;color:#1f5fd0}.typeGood{background:#afa;color:#000}.typeBad{background:#faa;color:#000}#typeans{font:inherit;width:min(100%,360px);padding:8px;text-align:center}
.vaibu-snd{font:16px system-ui;width:44px;height:44px;border-radius:50%;border:1px solid #8886;background:transparent;color:inherit;cursor:pointer;margin:6px}.missing{color:#c33;font-size:14px}</style>
<style>${css}</style>${dark ? `<style>.card.nightMode{background-color:transparent;color:#e8ecf4}.nightMode .cloze{color:#8fb0ec}</style>` : ""}</head>
<body class="card card${ord + 1}${dark ? " nightMode night_mode" : ""}"><div id="qa">${html}</div>
<script>(function(){var P=parent,s=function(m){P.postMessage(Object.assign({vaibuCard:1},m),"*")};
function size(){s({h:Math.ceil(Math.max(document.getElementById("qa").getBoundingClientRect().bottom+20,60))})}
addEventListener("load",size);try{new ResizeObserver(size).observe(document.getElementById("qa"))}catch(e){}size();
addEventListener("click",function(e){var b=e.target.closest&&e.target.closest(".vaibu-snd");if(b){e.preventDefault();s({snd:+b.dataset.n})}});
addEventListener("keydown",function(e){var i=document.getElementById("typeans");if(e.target===i&&e.key!=="Enter")return;s({key:e.key,ctrl:e.ctrlKey||e.metaKey});if(e.key===" ")e.preventDefault()});
var i=document.getElementById("typeans");if(i)i.addEventListener("input",function(){s({typed:i.value})});})();</script></body></html>`;
}
