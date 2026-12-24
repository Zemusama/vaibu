// Lecteur : construction de la session (1 à 5 pages), rendu avec furigana, dictionnaire contextuel,
// suivi du temps de lecture et notation implicite FSRS.
import { h, $, esc, hasKanji, furiSegments, isKanji, kataToHira, fmtDuration, fmtInt, pct, toast, jlptLabel, clamp } from "./util.js";
import { state, word, touchWord, touchCore, touchDays, today } from "./store.js";
import { analyze, paginate } from "./nlp.js";
import { pKnown, textStats, fitScore, targetCoverage, updateThetaFromPage, feedback, pPrior } from "./model.js";
import { onLookup, gradePage, ensureCard, retrievability, dueWords } from "./srs.js";
import { kanjiInfo, entryKey, POS_FR } from "./dict.js";
import { generatePage, getSample } from "./gen.js";
import { bunproLink } from "./grammar.js";
import { matchPosition } from "./align.js";
import { trackReading, savedLine } from "./scrollread.js";
import { parseMarkup, imgUrl, imgPage, loadCredits } from "./markup.js";
import { textVocab, vocabBonus, isUseful } from "./vocab.js";
import { addWordCard, noteForWord } from "./fc.js";
import { parseRuby, stripRuby } from "./ruby.js";
import { isHidden, adaptVersions, bestVersion, adaptLabel, segTheme, realIndex, realAvailable, allSegs, liteLicense, findSeg, findSegOfWork, liteSeg, nextSegOf, candidates, segStats, segAsText, work, markProgress, srcLabel, loadSentences, pickSentences, markSentencesSeen, sentencesReady, examplesFor } from "./real.js";

export let corpus = [];
export const setCorpus = c => { corpus = c; };
export function libraryTexts() {
  try { return JSON.parse(localStorage.getItem("vaibu.lib") || "[]"); } catch { return []; }
}

let session = null;
export const currentSession = () => session;

// ---------------- Sélection des textes ----------------
export async function rankTexts(list) {
  const out = [];
  for (const t of list) {
    const an = await analyze(t.text);
    const st = textStats(an);
    out.push({ kind: "text", t, st, fit: fitScore(st) });
  }
  return out.sort((a, b) => b.fit - a.fit);
}

// Équivaut à ~7 points de couverture : un sujet choisi passe devant, sans imposer un texte beaucoup trop dur.
const INTEREST_BONUS = 8;

// Pool unifié : segments de textes réels (profils précalculés) + textes de démo.
// Les textes réels passent devant à adéquation égale ; une œuvre entamée reçoit un bonus.
export async function rankedPool({ includeDemo = true, includeRead = false, only = null } = {}) {
  const out = [];
  const now = Date.now();
  const want = new Set(state.settings.interests || []); // centres d'intérêt choisis : ces textes passent devant
  const src = { aozora: true, wikipedia: true, wikinews: true, demo: true, ...state.settings.sources };
  if (realAvailable()) {
    for (const seg of candidates({ includeRead })) {
      if (only ? work(seg).src !== only : src[work(seg).src] === false) continue;
      const rt = state.readTexts[seg.id];
      if (!includeRead && rt?.done && now - rt.ts < 60 * 864e5) continue;
      const st = segStats(seg);
      const inProgress = state.workProgress?.[work(seg).id] ? 4 : 0;
      out.push({ kind: "real", seg, st, fit: fitScore(st) + vocabBonus(seg.id) + inProgress + (want.size && want.has(segTheme(seg)) ? INTEREST_BONUS : 0) });
    }
  }
  if (includeDemo && !only && src.demo !== false) for (const r of await rankTexts(corpus)) {
    const rt = state.readTexts[r.t.id];
    if (!includeRead && rt && now - rt.ts < 21 * 864e5) continue;
    out.push({ ...r, fit: r.fit - (realAvailable() ? 3 : 0) });
  }
  return out.sort((a, b) => b.fit - a.fit);
}

export async function poolText(r) { return r.kind === "real" ? segAsText(r.seg) : r.t; }

// Retrouve un texte par identifiant : extrait réel (y compris « id~k » d'un article long), texte de démo ou importé.
async function textById(id) {
  const seg = findSeg(id);
  if (seg) return segAsText(seg);
  return [...corpus, ...libraryTexts()].find(x => x.id === id) || null;
}

// Ajoute des pages à partir d'un texte, puis continue sur l'extrait suivant de la même œuvre si besoin.
async function pushFrom(pages, n, t, from = 0) {
  const pc = state.settings.pageChars;
  while (t && pages.length < n) {
    if (t.source === "wikif") { // article Wikipédia : d'un seul tenant, lu en continu
      pages.push({ full: true, text: t.text, title: t.title, genre: t.genre, source: t.source, textId: t.id, pageIdx: 0, pageCount: 1, startLine: savedLine(t), url: t.url, license: t.license, fr: t.fr });
      break;
    }
    const ps = paginate(t.text, pc);
    for (let i = from; i < ps.length && pages.length < n; i++) pages.push({
      text: ps[i], title: t.title, genre: t.genre, source: t.source || "corpus", textId: t.id, pageIdx: i, pageCount: ps.length,
      author: t.author, url: t.url, license: t.license, fr: t.fr, workId: t.workId, segIndex: t.segIndex, segCount: t.segCount
    });
    if (pages.length >= n) break;
    const nx = t.workId ? nextSegOf(findSeg(t.id)) : null; // œuvre longue : extrait suivant
    t = nx ? await segAsText(nx) : null;
    from = 0;
  }
}
const startPage = id => (state.readTexts[id] && !state.readTexts[id].done ? state.readTexts[id].page || 0 : 0);

// Où reprendre : le texte entamé le plus récemment (page non terminée, ou extrait suivant d'une œuvre).
export async function resumePoint() {
  let best = null;
  const shown = id => { const g = findSeg(id); return !g || !isHidden(work(g).src); };
  for (const [id, r] of Object.entries(state.readTexts)) {
    if (!r.done && r.page > 0 && shown(id) && (!best || r.ts > best.ts)) best = { id, from: r.page, ts: r.ts };
  }
  for (const [wid, p] of Object.entries(state.workProgress || {})) {
    if (best && p.ts <= best.ts || !shown(wid)) continue;
    const seg = findSeg(wid) ? findSeg(wid) : null;
    const next = seg ? (seg.lite ? liteSeg(seg, p.next) : findSegOfWork(wid, p.next)) : findSegOfWork(wid, p.next);
    if (next && !state.readTexts[next.id]?.done) best = { id: next.id, from: startPage(next.id), ts: p.ts };
  }
  if (!best) return null;
  const t = await textById(best.id);
  return t ? { t, from: best.from } : null;
}

async function buildSession({ n, source, textId, cont }) {
  const pages = [];
  const ai = await getSample();
  const target = targetCoverage();
  if (cont) await pushFrom(pages, n, cont.t, cont.from);
  if (textId && pages.length < n) { const t = await textById(textId); if (t) await pushFrom(pages, n, t, startPage(textId)); }
  // reprise automatique du livre / de l'article en cours
  if (!textId && !cont && state.settings.autoResume !== false) { const rp = await resumePoint(); if (rp) await pushFrom(pages, n, rp.t, rp.from); }
  if (pages[0]?.full) return pages.slice(0, 1); // un article à la fois : le suivant est choisi à la fin, selon ce qui vient d'être lu
  if (source === "wikif") for (const r of await rankedPool({ only: "wikif" })) {
    if (pages.length >= n) break;
    if (!pages.some(p => p.textId === r.seg.id)) await pushFrom(pages, n, await poolText(r), startPage(r.seg.id));
    if (pages[0]?.full) return pages.slice(0, 1);
  }
  if (source !== "ai") {
    const pool = await rankedPool();
    for (const r of pool) {
      if (pages.length >= n) break;
      const id = r.kind === "real" ? r.seg.id : r.t.id;
      if (pages.some(p => p.textId === id)) continue;
      const close = Math.abs(r.st.coverage - target) < 0.05;
      if (source === "mix" && ai && !close) break; // plus rien d'adapté dans les textes réels : l'IA complète
      await pushFrom(pages, n, await poolText(r), startPage(id));
    }
  }
  // mode IA sans génération en direct : la banque de textes originaux écrits par Claude, au niveau de l'apprenant
  if (source === "ai" && !ai) {
    for (const includeRead of [false, true]) {
      for (const r of await rankedPool({ only: "ia", includeRead })) {
        if (pages.length >= n) break;
        if (pages.some(p => p.textId === r.seg.id)) continue;
        await pushFrom(pages, n, await poolText(r), startPage(r.seg.id));
      }
      if (pages.length >= n) break;
    }
  }
  while (pages.length < n) {
    if (!ai || source === "real") {
      if (source === "ai") toast("Banque de textes IA épuisée : textes réels à la place.");
      const pool = await rankedPool({ includeRead: true });
      const r = pool.find(x => pages.every(p => p.textId !== (x.kind === "real" ? x.seg.id : x.t.id)));
      if (!r) break;
      const t = await poolText(r);
      await pushFrom(pages, n, t, startPage(t.id));
    } else pages.push({ ai: true, title: "…", genre: "", source: "ai", pageIdx: 0, pageCount: 1 });
  }
  return pages;
}

// La suite immédiate d'une page (page suivante du même texte, ou extrait suivant de l'œuvre).
async function continuationOf(pg) {
  if (!pg?.textId || pg.ai) return null;
  if (pg.full) { const t = state.readTexts[pg.textId]?.done || !pg.startLine ? null : await textById(pg.textId); return t ? { t, from: 0 } : null; }
  if (pg.pageIdx + 1 < pg.pageCount) { const t = await textById(pg.textId); return t ? { t, from: pg.pageIdx + 1 } : null; }
  const nx = pg.workId ? nextSegOf(findSeg(pg.textId)) : null;
  return nx ? { t: await segAsText(nx), from: 0 } : null;
}

// « Encore une page » : la suite du texte en cours, sinon un nouveau texte adapté.
async function extendSession(n = 1) {
  const last = session.pages[session.pages.length - 1];
  const more = [];
  const c = await continuationOf(last);
  if (c) await pushFrom(more, n, c.t, c.from);
  if (!more.length) {
    const fresh = await buildSession({ n, source: state.settings.source });
    more.push(...fresh.filter(p => !session.pages.some(q => q.textId && q.textId === p.textId && q.pageIdx === p.pageIdx)));
  }
  more.forEach(p => { p.extra = true; });
  session.pages.push(...more);
  return more.length;
}

async function buildSentenceSession(n) {
  await loadSentences();
  const list = pickSentences(n * 5);
  if (!list.length) return [];
  markSentencesSeen(list);
  const pages = [];
  for (let i = 0; i < list.length; i += 5) pages.push({ sentences: list.slice(i, i + 5), text: list.slice(i, i + 5).map(x => x.text).join("\n"), title: "Phrases i+1", genre: "Phrases", source: "tatoeba", pageIdx: pages.length, license: "Tatoeba · CC BY 2.0 FR", url: "https://tatoeba.org/fr" });
  pages.forEach(p => { p.pageCount = pages.length; });
  return pages;
}

export async function startSession(view, opts = {}) {
  const n = opts.n || state.settings.pagesPerSession;
  view.replaceChildren(h("div", { class: "loading" }, h("p", { class: "mute", text: "Sélection des textes à ton niveau…" })));
  const pages = opts.mode === "sentences" ? await buildSentenceSession(n) : await buildSession({ n, source: opts.source || state.settings.source, textId: opts.textId, cont: opts.cont });
  if (!pages.length) { view.replaceChildren(h("p", { text: "Aucun texte disponible." })); return; }
  session = { pages, goal: pages.length, i: 0, started: Date.now(), ms: 0, chars: 0, words: 0, lookups: 0, newWords: 0, graded: 0, looked: new Map(), theta0: state.profile.theta, feedback: [] };
  state.profile.sessions = (state.profile.sessions || 0) + 1;
  await renderPage(view);
}

// ---------------- Temps de lecture effectif ----------------
let lastAct = Date.now(), tickN = 0;
for (const ev of ["pointermove", "keydown", "scroll", "pointerdown", "wheel", "touchstart"]) addEventListener(ev, () => { lastAct = Date.now(); }, { passive: true, capture: true });
setInterval(() => {
  if (!session || session.done || document.hidden || Date.now() - lastAct > 45000) return;
  session.ms += 1000;
  today().ms += 1000;
  const el = document.getElementById("rTime");
  if (el) el.textContent = fmtDuration(session.ms);
  if (++tickN % 15 === 0) touchDays();
}, 1000);

// ---------------- Rendu d'une page ----------------
let pageState = null;

function needFuri(t) {
  const mode = state.settings.furigana;
  if (!hasKanji(t.s) || !t.r) return false;
  if (mode === "always") return true;
  if (mode === "never") return false;
  if (t.proper) return true;
  const w = state.words[t.key];
  if (w?.s === "learn") return true;
  return pKnown(t) < 0.6;
}

function tokNode(t, i, noFuri = false) {
  const cls = ["tok"];
  if (t.content || t.entry) cls.push("c");
  const w = state.words[t.key];
  if (t.content && !t.proper) {
    if (pKnown(t) < 0.5) cls.push("u");
    if (w?.s === "learn") cls.push("l");
  }
  const span = h("span", { class: cls.join(" "), "data-i": i });
  if (!noFuri && needFuri(t)) {
    for (const seg of furiSegments(t.s, t.r)) {
      if (seg.r) span.append(h("ruby", {}, seg.t, h("rt", { text: seg.r })));
      else span.append(seg.t);
    }
  } else span.textContent = t.s;
  return span;
}

// spans : furigana d'auteur [{start, end, reading}] dans le texte nettoyé
function renderText(an, box, spans = [], kinds = []) {
  box.replaceChildren();
  let line = 0;
  const flush = () => { if (p.childNodes.length) box.append(block(p, kinds[line])); p = h("p"); };
  const byStart = new Map(spans.map(s => [s.start, s]));
  const mode = state.settings.furigana;
  let p = h("p"), off = 0;
  const toks = an.tokens;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.nl) { flush(); line += t.len || 1; off += t.len || 1; continue; }
    const sp = byStart.get(off);
    if (sp) {
      // les tokens qui couvrent exactement la base du ruby
      let j = i, len = 0;
      while (j < toks.length && !toks[j].nl && off + len < sp.end) len += toks[j++].s.length;
      if (off + len === sp.end) {
        const group = toks.slice(i, j);
        if (group.length === 1) group[0].ar = kataToHira(sp.reading);
        const known = group.every(g => !g.proper && (!g.content || pKnown(g) > 0.95 || state.words[g.key]?.s === "known")); // noms propres : toujours montrer la lecture fournie
        const show = mode === "always" || (mode === "auto" && !known);
        if (mode === "never" || !show) group.forEach((g, k) => p.append(tokNode(g, i + k, true)));
        else p.append(h("ruby", { class: "aruby" }, group.map((g, k) => tokNode(g, i + k, true)), h("rt", { text: sp.reading })));
        off += len; i = j - 1;
        continue;
      }
    }
    p.append(tokNode(t, i));
    off += t.s.length;
  }
  flush();
}

// Habille une ligne : titre de section, élément de liste, image avec sa légende.
function block(p, k) {
  if (!k) return p;
  if (k.h) return h(k.h === 2 ? "h2" : "h3", { class: "sec" }, [...p.childNodes]);
  if (k.li) { p.className = "li"; return p; }
  const img = keptImgs.get(k.img) || h("img", { src: imgUrl(k.img), loading: "lazy", decoding: "async", "data-file": k.img });
  img.alt = p.textContent;
  const fig = h("figure", {}, h("button", { class: "zoom", "aria-label": "Agrandir l'image", onclick: () => zoomImage(k.img, p.textContent) }, img),
    h("figcaption", {}, [...p.childNodes]), k.fr ? h("details", { class: "capfr", lang: "fr" }, h("summary", {}, "Traduire"), k.fr) : null, h("a", { class: "credit", lang: "fr", href: imgPage(k.img), target: "_blank", rel: "noopener", "data-credit": k.img, text: "Auteur et licence : Wikimedia Commons" }));
  // réseau ou quota : un nouvel essai plus petit, puis un lien, sans jamais faire disparaître la légende
  let tries = 0;
  img.addEventListener("error", () => {
    if (!tries++) return void setTimeout(() => { img.src = imgUrl(k.img, 500); }, 2500);
    img.parentNode.replaceWith(h("a", { class: "btn alt", lang: "fr", href: imgPage(k.img), target: "_blank", rel: "noopener", style: "display:inline-block;text-decoration:none;font:15px/1.4 var(--ui);letter-spacing:0" }, "Voir l'image sur Wikimedia Commons"));
  });
  return fig;
}
function zoomImage(file, alt) {
  const d = h("dialog", { class: "zoomed", "aria-label": "Image agrandie" });
  d.append(h("div", { class: "zbox" }, h("img", { src: imgUrl(file, 1920), alt })), h("button", { class: "btn", onclick: () => d.close() }, "Fermer"));
  d.addEventListener("click", e => { if (e.target === d) d.close(); });
  d.addEventListener("close", () => d.remove());
  document.body.append(d); d.showModal();
}

async function renderPage(view, after = null) {
  const pg = session.pages[session.i];
  if (pg.ai && !pg.text) {
    view.replaceChildren(h("div", { class: "reader" }, h("div", { class: "card" },
      h("h2", { text: "Claude écrit un texte pour toi…" }),
      h("p", { class: "mute", text: `Calibré sur ton vocabulaire (≈ ${fmtInt(state.profile.theta)} mots) en intégrant les mots que tu es en train d'apprendre. Cela prend souvent 10 à 40 secondes.` }),
      h("div", { class: "bar" }, h("i", { style: "width:35%" })))));
    try {
      let g = await generatePage({ chars: state.settings.pageChars });
      const st = textStats(await analyze(g.text));
      if (st.coverage < targetCoverage() - 0.07) g = await generatePage({ chars: state.settings.pageChars, harder: -3 });
      Object.assign(pg, { text: g.text, title: g.title, genre: g.genre, textId: g.id, targets: g.targets });
      state.hist.push({ t: Date.now(), gen: g.id, title: g.title });
    } catch (e) {
      const code = e?.code;
      toast(code === "not_granted" ? "Génération IA refusée : on passe au corpus." : "Génération IA impossible : on passe au corpus.");
      const ranked = await rankTexts(corpus);
      const r = ranked.find(x => session.pages.every(p => p.textId !== x.t.id)) || ranked[0];
      const ps = paginate(r.t.text, state.settings.pageChars);
      Object.assign(pg, { ai: false, text: ps[0], title: r.t.title, genre: r.t.genre, source: "corpus", textId: r.t.id, pageIdx: 0, pageCount: ps.length });
    }
  }
  const { plain: marked, kinds } = parseMarkup(pg.text);
  const { plain, spans } = parseRuby(marked);
  const an = await analyze(plain);
  const st = textStats(an);
  pageState = { an, st, spans, kinds, looked: new Set(), opened: Date.now() };
  const box = h("article", { class: "page" + (state.settings.vertical ? " vert" : ""), style: `font-size:${state.settings.fontSize}px${state.settings.font === "gothic" ? ";font-family:var(--ui)" : ""}`, lang: "ja", "aria-label": "Texte à lire" });
  renderText(an, box, spans, kinds);
  const imgs = kinds.filter(k => k?.img).map(k => k.img);
  if (imgs.length) loadCredits(imgs).then(c => box.querySelectorAll("[data-credit]").forEach(e => { const t = c.get(e.dataset.credit); if (t) e.textContent = t + " · Wikimedia Commons"; }));

  const prog = h("div", { class: "prog", "aria-hidden": "true" }, session.pages.map((_, k) => h("i", { class: k < session.i ? "on" : k === session.i ? "cur" : "" })));
  const covTxt = `couverture estimée ${pct(st.coverage)} · ≈ ${st.newPerSentence.toFixed(1)} nouveauté/phrase`;
  const fbBtns = [["easy", "Trop facile"], ["ok", "Parfait"], ["hard", "Trop dur"]].map(([k, l]) => h("button", { "aria-pressed": "false", onclick: e => {
    feedback(k); session.feedback.push(k);
    e.currentTarget.parentNode.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", "false"));
    e.currentTarget.setAttribute("aria-pressed", "true");
    toast(k === "easy" ? "Noté : les prochains textes seront un peu plus riches." : k === "hard" ? "Noté : les prochains textes seront plus accessibles." : "Noté, merci.");
  } }, l));
  const last = session.i >= session.goal - 1 && session.i === session.pages.length - 1;
  const next = h("button", { class: "btn shu", onclick: () => finishPage(view) }, pg.full ? "J'ai fini l'article →" : last ? "Encore une page →" : "Page suivante →");
  const stop = h("button", { class: "btn ghost", onclick: () => finishPage(view, true) }, pg.full ? "Quitter, je finirai plus tard" : last ? "Terminer la session" : "Terminer ici");
  const furiSel = h("select", { "aria-label": "Furigana", onchange: e => { state.settings.furigana = e.target.value; touchCore(); redrawText(box); } },
    [["auto", "Furigana : auto"], ["always", "Furigana : toujours"], ["never", "Furigana : jamais"]].map(([v, l]) => h("option", { value: v, selected: state.settings.furigana === v }, l)));

  view.replaceChildren(h("div", { class: "reader" },
    h("div", { class: "rhead" },
      h("div", {},
        h("div", { class: "small mute" }, `${pg.genre || ""} · ${pg.source === "wikif" && pg.genre === "Original" ? "Wikipédia" : pg.source === "ai" ? "généré par Claude" : pg.source === "import" ? "importé" : pg.source === "aozora" ? (pg.author ? pg.author + " · " : "") + srcLabel(pg.source) : ["wikipedia", "wikinews", "tatoeba", "wikibooks", "wikivoyage", "wikiversity", "globalvoices", "osaka", "ia", "wikif"].includes(pg.source) ? srcLabel(pg.source) : "texte de démo"}${pg.full ? ` · ${fmtInt(st.chars)} caractères` : ` · page ${pg.pageIdx + 1}/${pg.pageCount}`}`),
        h("h1", { lang: "ja", text: pg.title }), pg.fr ? h("div", { class: "mute", text: pg.fr }) : null),
      h("div", { class: "row small" }, h("span", { class: "mute" }, "Temps : ", h("b", { id: "rTime", text: fmtDuration(session.ms) })), canSpeak() ? speakBtn(pg.full ? () => plain.split("\n").slice(pg.startLine || 0) : plain) : null, furiSel)),
    pg.full ? null : prog,
    h("p", { class: "small mute", style: "margin:10px 0" }, covTxt, st.readability ? ` · lisibilité générale : ${st.readability.label}` : "",
      pg.targets?.length ? ` · mots en révision intégrés : ${pg.targets.length}` : ""),
    pg.full ? tableOfContents(plain, kinds, box) : null,
    pg.full ? h("div", { class: "vtop" }, versionPicker(pg, view), h("div", { class: "vprog" }, h("div", { class: "vline", "aria-hidden": "true" }, h("i")), h("div", { class: "row small mute" }, h("span", { class: "vtxt", role: "status" }), h("button", { class: "vquit", onclick: () => finishPage(view, true) }, "Quitter")))) : null,
    box,
    st.grammar.length ? h("div", { class: "gram" }, h("span", { class: "small mute" }, "Grammaire repérée :"),
      st.grammar.slice(0, 12).map(g => h("a", { class: "chip lvN" + g.lvl, href: bunproLink(g.name), target: "_blank", rel: "noopener", title: "Chercher sur Bunpro" }, h("b", { text: "N" + g.lvl }), g.name))) : null,
    h("div", { class: "rfoot" }, h("div", { class: "fb", role: "group", "aria-label": "Difficulté ressentie" }, fbBtns), h("div", { class: "row" }, stop, next)),
    !pg.full && session.i + 1 >= session.goal ? h("p", { class: "small mute", style: "text-align:right", text: session.i + 1 === session.goal ? "Objectif de la session atteint : tu peux t'arrêter là ou continuer autant que tu veux." : `${session.i + 1 - session.goal} page(s) en plus de ton objectif.` }) : null,
    comprBox(pg),
    pg.sentences ? h("details", { class: "card", style: "margin-top:12px" }, h("summary", { style: "cursor:pointer;font-weight:700" }, "Afficher les traductions"),
      h("ol", {}, pg.sentences.map(x => h("li", { style: "margin:6px 0" }, h("div", { lang: "ja", style: "font-family:var(--jp)", text: x.text }), h("div", { text: x.fr || x.en || "—" }),
        h("a", { class: "small", href: x.url, target: "_blank", rel: "noopener" }, `Tatoeba #${x.id}`))))) : null,
    pg.license ? h("p", { class: "small mute" }, attribution(pg)) : null,
    h("p", { class: "small mute" }, state.settings.lookupMode === "hover" ? "Survole un mot pour le dictionnaire (ou touche-le sur mobile). " : "Clique sur un mot pour le dictionnaire. ", pg.text && pg.text.includes("《") ? "Les furigana en bleu sont ceux de l'auteur. " : "", `Les mots soulignés sont probablement nouveaux pour toi. Raccourcis : → ${pg.full ? "écran suivant" : "page suivante"}, F furigana, L écouter, 1/2/3 difficulté.`)
  ));
  bindPopup(box, an);
  bindKeys(view, box, an, fbBtns, pg.full ? { click: () => scrollBy({ top: innerHeight * 0.8, behavior: "smooth" }) } : next);
  const bar = view.querySelector(".vbar"), on = bar?.querySelector("[aria-pressed=true]");
  if (bar) document.documentElement.style.setProperty("--hh", (document.querySelector("header.top")?.offsetHeight || 0) + "px"); // sous l'en-tête fixe, sur ordinateur
  if (on) bar.scrollLeft = on.offsetLeft - bar.offsetLeft - 60;
  if (after) after(box);
  else if (pg.full && pg.startLine > 0 && box.children[pg.startLine]) { // reprise au paragraphe quitté
    scrollBy({ top: box.children[pg.startLine].getBoundingClientRect().top - barBottom(view) - 20, behavior: "instant" });
  } else scrollTo({ top: 0 });
  if (pg.full) pageState.track = trackReading({ view, box, an, pg, idle: () => Date.now() - lastAct > 45000, onRead: c => creditTokens(c.tokens, c.chars, c.words), before: c => collectNew(pg, { tokens: c.tokens, sentences: an.sentences }, pageState.looked) });
}

// ---------------- Lecture à voix haute (synthèse vocale du navigateur) ----------------
export const canSpeak = () => "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
let jaVoice;
function voice() {
  if (jaVoice !== undefined) return jaVoice;
  const vs = speechSynthesis.getVoices();
  if (!vs.length) return null;
  jaVoice = vs.find(v => /^ja/i.test(v.lang)) || null;
  return jaVoice;
}
export function speak(text, rate = 0.9, queue = false) {
  if (!canSpeak()) return;
  if (!queue) speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = "ja-JP"; u.rate = rate;
  const v = voice(); if (v) u.voice = v;
  speechSynthesis.speak(u);
  return u;
}
function speakBtn(text) {
  const b = h("button", { class: "chip speak", title: "Lecture à voix haute (voix japonaise du navigateur)", onclick: () => {
    if (speechSynthesis.speaking) { speechSynthesis.cancel(); b.textContent = "Écouter"; return; }
    const parts = typeof text === "function" ? text() : [text.replace(/\n/g, "。")]; // article : à partir du paragraphe en cours
    let u = null; parts.forEach((x, k) => { u = speak(x, 0.85, k > 0); });
    b.textContent = "Arrêter";
    if (u) u.onend = u.onerror = () => { b.textContent = "Écouter"; };
  } }, "Écouter");
  return b;
}

// ---------------- Raccourcis clavier ----------------
let keyHandler = null;
function bindKeys(view, box, an, fbBtns, next) {
  if (keyHandler) removeEventListener("keydown", keyHandler);
  keyHandler = e => {
    if (!box.isConnected) { removeEventListener("keydown", keyHandler); keyHandler = null; return; }
    if (e.target.closest?.("input,textarea,select") || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "ArrowRight" || e.key === "n") { e.preventDefault(); next.click(); }
    else if (e.key === "1" || e.key === "2" || e.key === "3") fbBtns[+e.key - 1].click();
    else if (e.key === "f") {
      const order = ["auto", "always", "never"];
      state.settings.furigana = order[(order.indexOf(state.settings.furigana) + 1) % 3]; touchCore();
      redrawText(box);
      const sel = document.querySelector('.reader select[aria-label="Furigana"]'); if (sel) sel.value = state.settings.furigana;
      toast("Furigana : " + { auto: "auto", always: "toujours", never: "jamais" }[state.settings.furigana]);
    } else if (e.key === "l" && canSpeak()) view.querySelector(".speak")?.click();
  };
  addEventListener("keydown", keyHandler);
}

// ---------------- Question de compréhension (Claude) ----------------
// Mesure ce que le vocabulaire seul ne capte pas : grammaire, sens global. Résultat utilisé pour ajuster la difficulté.
function comprBox(pg) {
  const box = h("div");
  getSample().then(sample => {
    const text = pg.text ? stripRuby(pg.text) : "";
    if (!sample || text.length < 120) return;
    const btn = h("button", { class: "chip", onclick: async () => {
      btn.disabled = true; btn.textContent = "Claude prépare une question…";
      try {
        const q = await sample.json(`Voici un extrait en japonais lu par un apprenant :\n\n${text.slice(0, 1800)}\n\nÉcris UNE question de compréhension en français qui vérifie le sens global ou une information clé (pas du vocabulaire isolé), avec 3 réponses possibles en français, une seule correcte, des distracteurs plausibles. Réponds uniquement en JSON : {"q": "...", "options": ["...", "...", "..."], "answer": 0, "why": "courte explication en français citant le passage japonais"}`, { modelTier: "default", cache: { gcTime: 864e5 } });
        if (!q || !Array.isArray(q.options) || typeof q.answer !== "number") throw new Error("format");
        const out = h("p", { class: "small" });
        const opts = q.options.map((o, i) => h("button", { class: "btn ghost", style: "text-align:left", onclick: () => {
          const ok = i === q.answer;
          opts.forEach((b, j) => { b.disabled = true; if (j === q.answer) b.style.borderColor = "var(--ok)"; });
          out.textContent = (ok ? "Correct. " : "Pas tout à fait. ") + String(q.why || "");
          state.compr ||= []; state.compr.push([Date.now(), ok ? 1 : 0]); if (state.compr.length > 200) state.compr.shift();
          if (!ok) feedback("hardSoft");
          touchCore();
        } }, String(o)));
        box.replaceChildren(h("div", { class: "card", style: "margin-top:12px" }, h("b", { text: String(q.q) }), h("div", { class: "grid", style: "gap:6px;margin-top:8px" }, opts), out));
      } catch (e) {
        btn.disabled = false; btn.textContent = e?.code === "not_granted" ? "Claude non autorisé" : "Réessayer la question";
      }
    } }, "Vérifier ma compréhension");
    box.replaceChildren(btn);
  });
  return box;
}

// Article adapté : passer à la version plus simple ou plus riche sans quitter la lecture.
function versionPicker(pg, view) {
  if (pg.source !== "wikif") return null;
  const cur = String(pg.textId).split("~")[0], vs = adaptVersions(cur), best = vs.length ? bestVersion(vs, false) : null;
  return h("div", { class: "vbar small", role: "group", "aria-label": "Version de l'article" },
    vs.map(s => h("button", { class: "chip pick", "aria-pressed": String(s.id === cur), onclick: () => { if (s.id !== cur) switchVersion(view, s); } }, `${adaptLabel(s.id)}${s === best ? " (conseillé pour toi)" : ""}`)));
}

const barBottom = view => Math.max(view.querySelector(".vtop")?.getBoundingClientRect().bottom || 0, 0);

// Sommaire de l'article, comme sur Wikipédia
function tableOfContents(plain, kinds, box) {
  const lines = plain.split("\n"), heads = kinds.map((k, i) => k?.h ? { i, h: k.h } : null).filter(Boolean);
  if (heads.length < 3) return null;
  const d = h("details", { class: "toc" }, h("summary", {}, "Sommaire"), h("ul", { lang: "ja" }, heads.map(x => h("li", { style: x.h > 2 ? "margin-left:1.2em" : "" },
    h("button", { onclick: () => { d.open = false; box.children[x.i]?.scrollIntoView({ block: "start", behavior: "smooth" }); } }, lines[x.i])))));
  return d;
}

// Réaffiche le texte (réglage des furigana) sans perdre la place ni recharger les images.
function redrawText(box) {
  const top = barBottom(document) + 16, rows = [...box.children], i = Math.max(0, rows.findIndex(e => e.getBoundingClientRect().bottom > top)), y = rows[i]?.getBoundingClientRect().top;
  keepImages(box);
  renderText(pageState.an, box, pageState.spans, pageState.kinds);
  keptImgs.clear();
  if (box.children[i] && y !== undefined && rows.length > 1) scrollBy({ top: box.children[i].getBoundingClientRect().top - y, behavior: "instant" });
}
const keepImages = box => box.querySelectorAll("figure img").forEach(i => { if (i.complete && i.naturalWidth) keptImgs.set(i.dataset.file, i); });

// Change de niveau sur place : même passage, même endroit de l'écran, même session.
let switching = false;
async function switchVersion(view, seg) {
  if (switching || !pageState || pageState.finished) return;
  switching = true;
  try {
    const pg = session.pages[session.i], old = pageState, chars = state.settings.pageChars;
    const [from, t] = await Promise.all([textById(pg.textId), segAsText(seg)]);
    // ligne en cours de lecture : la première encore visible sous la barre des niveaux
    const box = view.querySelector("article.page"), vert = state.settings.vertical;
    const ref = barBottom(view) + 16;
    const rows = [...box.children], line = vert ? 0 : Math.max(0, rows.findIndex(e => e.getBoundingClientRect().bottom > ref));
    const r = rows[line].getBoundingClientRect();
    const cut = x => (pg.full ? [x] : paginate(x, chars));
    const to = matchPosition(cut(from.text), pg.pageIdx, line, cut(t.text));
    // pages de la session : la suite de l'article passe aussi dans la nouvelle version
    const rest = session.pages.slice(session.i + 1), same = rest.filter(p => p.textId === pg.textId).length, others = rest.slice(same);
    const pages = [];
    await pushFrom(pages, others.length ? 999 : same + 1, t, to.page);
    if (pg.full) Object.assign(pages[0], { startLine: to.line, read: new Set(Array.from({ length: to.line }, (_, k) => k)) });
    session.pages.splice(session.i, 1 + same, ...pages);
    if (others.length) session.goal = Math.max(session.i + 1, session.goal + pages.length - 1 - same);
    // la reprise suit la version affichée
    const was = state.readTexts[pg.textId];
    if (was && !was.done) delete state.readTexts[pg.textId];
    if (pg.full) { if (to.line > 0 && !state.readTexts[t.id]?.done) state.readTexts[t.id] = { ts: Date.now(), page: 1, line: to.line, done: false, title: t.title }; }
    else if (to.page > 0 && !state.readTexts[t.id]?.done) state.readTexts[t.id] = { ts: Date.now(), page: to.page, done: false, title: t.title };
    touchCore();
    hidePop(true);
    window.speechSynthesis?.cancel();
    keepImages(box);
    await renderPage(view, nbox => {
      for (const k of old.looked) pageState.looked.add(k); // mots déjà cherchés sur cette page
      const e = nbox.children[to.line];
      if (e && !vert) {
        const n = e.getBoundingClientRect();
        const want = r.top >= ref ? r.top : ref + (r.top - ref) / r.height * n.height; // paragraphe entamé : même avancement
        scrollBy({ top: n.top - want, behavior: "instant" });
      }
      view.querySelector(".vbar [aria-pressed=true]")?.focus({ preventScroll: true });
    });
  } finally { switching = false; keptImgs.clear(); }
}
// images déjà chargées, reprises telles quelles au changement de niveau (pas de rechargement ni de saut)
const keptImgs = new Map();

// ---------------- Bilan de fin d'article ----------------
// Mots nouveaux ou recherchés, avec leur première phrase, accumulés page après page.
function collectNew(pg, an, looked) {
  const art = pg.source === "wikif" ? String(pg.textId).split("-")[0] : pg.textId; // les versions d'un article partagent le même bilan
  if (session.freshId !== art) { session.freshId = art; session.fresh = new Map(); }
  for (const t of an.tokens) {
    if (!t.content || t.proper || !t.entry || session.fresh.has(t.key)) continue;
    const w = state.words[t.key];
    if (w?.s === "known" || w?.s === "ign") continue;
    if (looked.has(t.key) || (w?.s !== "learn" && pKnown(t) < 0.5)) session.fresh.set(t.key, { t, looked: looked.has(t.key), sent: (an.sentences[t.sent] || "").trim() });
  }
}
function showBilan(view, pg, end, proceed) {
  // d'abord ce que le lecteur a cherché, puis les mots utiles du plus fréquent au plus rare
  const all = [...session.fresh.entries()].map(([key, x]) => ({ key, ...x, useful: isUseful(x.t.rank ?? 40000) }));
  const words = all.sort((a, b) => b.looked - a.looked || b.useful - a.useful || (a.t.rank ?? 4e4) - (b.t.rank ?? 4e4)).slice(0, pg.full || pg.pageCount > 4 ? 8 : 5);
  const inRev = key => !!noteForWord(key);
  const add = x => {
    const w = word(x.key, true);
    w.s = "learn"; w.manual = true; w.prio ||= Date.now(); if (x.sent) w.ctx ||= x.sent.slice(0, 90);
    ensureCard(w); touchWord(x.key);
    addWordCard(x.key, { sent: x.sent.slice(0, 200), surface: x.t.s, title: pg.title || "", url: pg.url || "" });
  };
  const list = h("ul", { style: "list-style:none;padding:0;margin:0" });
  const addAll = h("button", { class: "btn alt", onclick: () => { words.forEach(x => inRev(x.key) || add(x)); draw(); } }, "Tout ajouter à mes flashcards");
  const draw = () => {
    list.replaceChildren(...words.map(x => {
      const e = x.t.entry, on = inRev(x.key), at = x.sent.indexOf(x.t.s);
      return h("li", { class: "bw" },
        h("div", {},
          h("div", {}, h("b", { lang: "ja", style: "font-family:var(--jp);font-size:20px", text: x.key }), e.r[0] !== x.key ? h("span", { lang: "ja", class: "mute", style: "margin-left:8px", text: e.r[0] }) : null,
            h("span", { style: "margin-left:10px", text: e.s[0][1].split(";").slice(0, 2).join(";") })),
          h("div", { lang: "ja", class: "mute", style: "font-family:var(--jp);margin-top:4px" }, at < 0 ? x.sent : [x.sent.slice(0, at), h("b", { style: "color:var(--ink)", text: x.t.s }), x.sent.slice(at + x.t.s.length)])),
        on ? h("span", { class: "small mute", text: "Dans tes flashcards" }) : h("button", { class: "btn alt", "aria-label": `Ajouter ${x.key} à mes flashcards`, onclick: () => { add(x); draw(); } }, "Ajouter"));
    }));
    addAll.hidden = words.every(x => inRev(x.key));
  };
  draw();
  // version suivante du même article : le sujet est déjà connu, les mots nouveaux se devinent mieux
  const base = String(pg.textId).split("~")[0], vs = pg.source === "wikif" ? adaptVersions(base) : [];
  const up = vs[vs.findIndex(s => s.id === base) + 1];
  const reread = up && pg.source === "wikif" ? h("div", { class: "card", style: "margin-top:16px" },
    h("h2", { text: `Relire en ${adaptLabel(up.id) === "Original" ? "version originale" : adaptLabel(up.id)}` }),
    h("p", { class: "mute", text: `Tu connais déjà le sujet : les mots nouveaux seront plus faciles à deviner. ${pct(segStats(up).coverage)} de mots connus.` }),
    h("button", { class: "btn", onclick: async () => {
      const more = [];
      await pushFrom(more, state.settings.pagesPerSession, await segAsText(up), 0); // la suite s'enchaîne page après page
      const seg = more;
      session.pages.splice(session.i + 1, 0, ...seg);
      session.goal = Math.max(session.goal, session.i + 1 + seg.length);
      session.pending = null; session.i++; renderPage(view);
    } }, "Relire maintenant")) : null;
  view.replaceChildren(h("div", { class: "reader" },
    h("style", {}, ".bw{display:flex;gap:12px;justify-content:space-between;align-items:center;padding:12px 0;border-top:1px solid var(--line)}.bw:first-child{border-top:0}.bw>:last-child{flex:none}"),
    h("h1", { style: "font-size:34px" }, "Article terminé"),
    h("p", { class: "mute" }, h("span", { lang: "ja", text: pg.title }), pg.fr ? ` · ${pg.fr}` : ""),
    words.length ? h("section", { class: "card" }, h("h2", { text: words.length > 1 ? `${words.length} mots à retenir` : "Un mot à retenir" }), list, h("div", { class: "row", style: "margin-top:10px" }, addAll))
      : h("section", { class: "card" }, h("p", { style: "margin:0", text: "Aucun mot nouveau dans ces pages." })),
    reread,
    h("div", { class: "row", style: "margin-top:20px" }, h("button", { class: "btn shu", onclick: e => { e.currentTarget.disabled = true; proceed(); } }, end ? "Terminer la session" : pg.full ? "Article suivant →" : "Continuer →"))));
  scrollTo({ top: 0 });
}

// Pourquoi ce texte : mots à revoir et mots utiles qu'il contient.
export function vocabReason(id) {
  const v = textVocab(id);
  if (!v) return null;
  const list = l => l.slice(0, 4).join("、") + (l.length > 4 ? "…" : ""), old = [...v.due, ...v.learning];
  return { old, fresh: v.useful, oldText: old.length ? `${old.length} mot${old.length > 1 ? "s" : ""} que tu apprends : ` : "", oldList: list(old), newText: v.useful.length ? `${v.useful.length} mot${v.useful.length > 1 ? "s" : ""} utile${v.useful.length > 1 ? "s" : ""} à découvrir : ` : "", newList: list(v.useful) };
}

function attribution(pg) {
  const link = (u, l) => (u && /^https:\/\//.test(u) ? h("a", { href: u, target: "_blank", rel: "noopener" }, l) : null);
  if (pg.source === "tatoeba") return ["Phrases et traductions de Tatoeba, licence CC BY 2.0 FR · ", link("https://tatoeba.org/fr", "tatoeba.org")];
  if (pg.source === "wikinews") return ["Dépêche Wikinews (projet en lecture seule depuis 2026), licence CC BY 2.5 · ", link(pg.url, "article original et auteurs")];
  if (["wikibooks", "wikivoyage", "wikiversity", "globalvoices"].includes(pg.source)) return [`Texte de ${srcLabel(pg.source)}, mis en page pour la lecture · licence ${liteLicense(pg.source)} · `, link(pg.url, "texte original et auteurs")];
  if (pg.source === "ia") return ["Texte original écrit par Claude (Anthropic) pour Vaibū, calibré par niveau"];
  if (pg.source === "osaka") return ["出典：大阪市ホームページ（", link(pg.url, pg.url), "）を加工して作成 · mise en page et furigana convertis pour la lecture · licence 政府標準利用規約 2.0 (compatible CC BY 4.0)"];
  if (pg.source === "wikif" && /-1(~|$)/.test(pg.textId)) return ["Texte original de Wikipédia, mis en page pour la lecture · licence CC BY-SA 4.0 · ", link(pg.url, "article et auteurs")];
  if (pg.source === "wikif") return ["Adaptation simplifiée par Claude de l'article de Wikipédia « ", link(pg.url, pg.title), " » (auteurs dans son historique) : vocabulaire, longueur et tournures modifiés · licence CC BY-SA 4.0"];
  if (/wikipedia\.org/.test(pg.url || "")) return ["Extrait de Wikipédia, mis en page pour la lecture · licence CC BY-SA 4.0 · ", link(pg.url, "article original et auteurs")];
  if (pg.source === "aozora") return [`${pg.license} · `, link(pg.url, "fiche Aozora Bunko")];
  return [pg.license, " ", link(pg.url, "source")];
}

// Compte un passage lu : exposition aux mots, révisions implicites, estimation du niveau, statistiques du jour.
function creditTokens(tokens, chars, words) {
  const { looked } = pageState;
  const seen = new Set();
  for (const t of tokens) if (t.content && !t.proper) seen.add(t.key);
  for (const key of seen) { // mots vus sans recherche
    if (looked.has(key)) continue;
    let w = state.words[key];
    if (!w) {
      const t = tokens.find(x => x.key === key);
      if (pPrior(t.rank ?? 40000) > 0.9) continue; // inutile de stocker les mots très probablement connus
      w = word(key, true);
    }
    w.sn = (w.sn || 0) + 1;
    w.ls = Date.now();
    touchWord(key);
  }
  let g = { graded: 0 };
  try { g = gradePage(seen, looked); } catch (e) { console.warn("notation", e); } // une carte abîmée ne doit pas bloquer la lecture
  updateThetaFromPage(tokens, looked);
  const d = today();
  d.chars += chars; d.words += words; d.pages += 1;
  touchDays();
  session.read = (session.read || 0) + 1;
  session.chars += chars; session.words += words; session.graded += g.graded;
}
async function finishPage(view, end = false) {
  if (switching || !pageState || pageState.finished) return; // double clic, ou touche → pendant le bilan
  pageState.finished = true;
  hidePop(true);
  const pg = session.pages[session.i];
  const { an, st, looked } = pageState;
  if (pg.full) {
    pageState.track?.stop(!end); // passages déjà comptés pendant la lecture
    if (end) return endSession(view); // article non terminé : la place est gardée
    // bilan : tout ce qui a été lu, y compris lors de séances précédentes, plus les mots cherchés
    let ln = 0;
    collectNew(pg, { tokens: an.tokens.filter(t => { if (t.nl) { ln++; return false; } return pg.read?.has(ln) || looked.has(t.key); }), sentences: an.sentences }, looked);
  } else {
    collectNew(pg, an, looked); // avant de noter la page : l'état des mots va changer
    creditTokens(an.tokens, st.chars, st.contentCount);
  }
  if (pg.textId) {
    const done = pg.pageIdx + 1 >= pg.pageCount;
    state.readTexts[pg.textId] = { ts: Date.now(), page: pg.pageIdx + 1, done, title: pg.title };
    if (pg.workId) markProgress(pg, done);
    touchCore();
  }
  if (pg.textId && pg.pageIdx + 1 >= pg.pageCount && pg.source !== "aozora" && (session.fresh?.size || pg.source === "wikif")) {
    session.pending = (v = view) => showBilan(v, pg, end, () => { session.pending = null; return nextPage(v, end); });
    return session.pending();
  }
  return nextPage(view, end);
}

async function nextPage(view, end) {
  if (!end && session.i >= session.pages.length - 1) {
    // pas de plafond : on prolonge avec la suite du texte, ou un nouveau texte adapté
    view.querySelector(".rfoot .btn.shu")?.setAttribute("disabled", "");
    await extendSession(1);
  }
  if (!end && session.i < session.pages.length - 1) { session.i++; renderPage(view); }
  else endSession(view);
}

// ---------------- Résumé de session ----------------
function endSession(view) {
  session.done = true;
  state.hist.push({ t: Date.now(), ms: session.ms, chars: session.chars, pages: session.read || 0, lookups: session.lookups });
  if (state.hist.length > 300) state.hist.splice(0, state.hist.length - 300);
  touchCore();
  const cpm = session.ms > 30000 ? session.chars / (session.ms / 60000) : null;
  const words = [...session.looked.entries()];
  const dTheta = state.profile.theta - session.theta0;
  const lastPg = session.pages.some(p => p.full) ? session.pages[Math.min(session.i, session.pages.length - 1)] : session.pages[Math.max(0, (session.read || 1) - 1)];
  const contBtn = h("button", { class: "btn", hidden: true }, "Continuer cette lecture");
  continuationOf(lastPg).then(c => {
    if (!c) return;
    contBtn.hidden = false;
    contBtn.textContent = `Continuer « ${String(lastPg.title).slice(0, 24)} »`;
    contBtn.onclick = () => startSession(view, { cont: c });
  });
  view.replaceChildren(h("div", { class: "reader" },
    h("h1", { style: "font-size:40px" }, "Session terminée"),
    h("p", { class: "mute" }, `${lastPg.full ? "L'équivalent de " : ""}${session.read || 0} page(s) lue(s). Vocabulaire estimé : ${fmtInt(state.profile.theta)} mots (${dTheta >= 0 ? "+" : ""}${fmtInt(dTheta)}).`),
    h("div", { class: "grid g4", style: "margin:18px 0" },
      kpi(fmtDuration(session.ms), "temps de lecture effectif"),
      kpi(fmtInt(session.chars), `caractères lus (≈ ${(session.chars / 600).toFixed(1)} pages de roman)`),
      kpi(cpm ? fmtInt(cpm) : "—", "caractères / minute"),
      kpi(fmtInt(session.words), "mots lus"),
      kpi(fmtInt(session.lookups), "recherches au dictionnaire"),
      kpi(fmtInt(session.newWords), "nouveaux mots rencontrés"),
      kpi(fmtInt(session.graded), "révisions implicites (FSRS)")),
    words.length ? h("div", { class: "card" }, h("h2", { text: "Mots recherchés pendant la session" }),
      h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", { text: "Mot" }), h("th", { text: "Sens" }), h("th", { text: "Recherches" }), h("th", { text: "Statut" }))),
        h("tbody", {}, words.map(([key, info]) => {
          const w = state.words[key] || {};
          return h("tr", {}, h("td", { lang: "ja", style: "font-family:var(--jp);font-size:18px", text: key }), h("td", { text: info.gloss || "" }),
            h("td", { text: String(w.lk || 0) }), h("td", { text: statusFr(w) }));
        }))))) : null,
    h("div", { class: "row", style: "margin-top:20px" },
      contBtn,
      h("button", { class: "btn shu", onclick: () => startSession(view) }, "Nouvelle session"),
      h("a", { class: "btn alt", href: "#progres", style: "text-decoration:none;display:inline-flex;align-items:center" }, "Voir mes progrès"))
  ));
  session = null;
}

export function statusFr(w) {
  if (!w || !w.s) return "—";
  if (w.s === "known") return "acquis";
  if (w.s === "ign") return "ignoré";
  if (w.s === "learn") return w.prio ? "à apprendre (prioritaire)" : "en apprentissage";
  return "vu";
}
export const kpi = (v, l) => h("div", { class: "card kpi" }, h("b", { text: v }), h("span", { text: l }));

// ---------------- Dictionnaire contextuel ----------------
let pop = null, showT = null, hideT = null, countT = null, popFor = null;

function hidePop(now) {
  clearTimeout(showT); clearTimeout(countT);
  const doHide = () => { pop?.remove(); pop = null; document.querySelector(".tok.act")?.classList.remove("act"); popFor = null; };
  if (now) doHide(); else { clearTimeout(hideT); hideT = setTimeout(doHide, 280); }
}

function countLookup(t, an) {
  if (!session || !pageState) return;
  if (pageState.looked.has(t.key)) return;
  pageState.looked.add(t.key);
  const w0 = state.words[t.key];
  const first = !w0 || !w0.lk;
  const ctx = an.sentences[t.sent] || "";
  onLookup(t.key, ctx.trim());
  session.lookups++;
  const d = today(); d.lookups++;
  if (first) { session.newWords++; d.newWords++; }
  touchDays();
  session.looked.set(t.key, { gloss: t.entry?.s?.[0]?.[1]?.split(";")[0] || "" });
  // le mot passe en « apprentissage » : mettre à jour son style
  document.querySelectorAll(".page .tok").forEach(el => {
    const tt = an.tokens[+el.dataset.i];
    if (tt?.key === t.key) el.classList.add("l");
  });
}

function bindPopup(box, an) {
  const hover = state.settings.lookupMode === "hover" && matchMedia("(hover:hover)").matches;
  const open = (el, immediate) => {
    const t = an.tokens[+el.dataset.i];
    if (!t || !t.entry && !t.content) return;
    clearTimeout(hideT);
    if (popFor === el) return;
    showPop(el, t, an);
    if (immediate) countLookup(t, an);
    else { clearTimeout(countT); countT = setTimeout(() => countLookup(t, an), 700); }
  };
  if (hover) {
    box.addEventListener("mouseover", e => {
      const el = e.target.closest(".tok.c");
      if (!el) return;
      clearTimeout(showT); clearTimeout(hideT);
      showT = setTimeout(() => open(el, false), 220);
    });
    box.addEventListener("mouseout", e => { if (e.target.closest(".tok.c")) { clearTimeout(showT); hidePop(); } });
  }
  box.addEventListener("click", e => {
    const el = e.target.closest(".tok.c");
    if (!el) { hidePop(true); return; }
    if (popFor === el && !hover) { hidePop(true); return; }
    popFor = null;
    open(el, true);
  });
}
addEventListener("keydown", e => { if (e.key === "Escape") hidePop(true); });
document.addEventListener("click", e => { if (pop && !e.target.closest(".pop") && !e.target.closest(".tok")) hidePop(true); });

function showPop(el, t, an) {
  pop?.remove();
  document.querySelector(".tok.act")?.classList.remove("act");
  el.classList.add("act");
  popFor = el;
  pop = h("div", { class: "pop", role: "dialog", "aria-label": "Dictionnaire" });
  pop.addEventListener("mouseenter", () => clearTimeout(hideT));
  pop.addEventListener("mouseleave", () => hidePop());
  fillPop(t, an);
  document.body.append(pop);
  const r = el.getBoundingClientRect();
  const pw = pop.offsetWidth, ph = pop.offsetHeight;
  let left = clamp(r.left + scrollX, scrollX + 8, scrollX + innerWidth - pw - 8);
  let top = r.bottom + scrollY + 8;
  if (r.bottom + ph + 16 > innerHeight && r.top - ph - 8 > 0) top = r.top + scrollY - ph - 8;
  pop.style.left = left + "px"; pop.style.top = top + "px";
}

function fillPop(t, an) {
  const e = t.entry;
  const w = state.words[t.key];
  const kids = [];
  const head = e ? (e.k.length && !e.uk ? e.k[0] : (e.k.includes(t.b) ? t.b : e.r[0])) : t.b;
  const reading = e ? e.r[0] : t.r;
  kids.push(h("div", { class: "hw", lang: "ja", text: head }));
  kids.push(h("div", { class: "rd" }, h("span", { lang: "ja", text: reading !== head ? reading : "" }),
    e?.jlpt ? h("span", { class: "chip lv", style: "margin-left:8px" }, "N" + e.jlpt) : null,
    e ? h("span", { class: "small mute", style: "margin-left:8px", text: e.rank < 30000 ? `fréquence ≈ #${fmtInt(e.rank)}` : "peu courant" }) : null,
    t.b !== t.s ? h("span", { class: "small mute", style: "margin-left:8px", text: `(forme : ${t.s})` }) : null));
  if (t.ar && t.ar !== kataToHira(reading)) kids.push(h("div", { class: "small", style: "color:var(--shu)" }, "Lecture donnée par l'auteur ici : ", h("span", { lang: "ja", text: t.ar })));
  if (e) {
    kids.push(h("ol", {}, e.s.map(([pos, g]) => h("li", {}, pos ? h("span", { class: "pos", text: pos.split(",").map(p => POS_FR[p] || p).join(", ") }) : null, g))));
    const alts = (t.entries || []).slice(1, 3);
    if (alts.length) kids.push(h("div", { class: "alt small" }, h("span", { class: "mute" }, "Autres lectures possibles : "),
      alts.map(a => h("div", {}, h("b", { lang: "ja", text: (a.k[0] || a.r[0]) + "【" + a.r[0] + "】" }), " ", a.s[0][1]))));
  } else kids.push(h("p", { class: "mute" }, "Pas dans le dictionnaire embarqué. ", t.r ? `Lecture : ${t.r}. ` : "", h("a", { href: "https://jisho.org/search/" + encodeURIComponent(t.b), target: "_blank", rel: "noopener" }, "Chercher sur Jisho")));
  const kj = [...new Set([...head].filter(isKanji))].map(c => [c, kanjiInfo(c)]).filter(([, k]) => k);
  if (kj.length) kids.push(h("div", { class: "kj" }, kj.flatMap(([c, k]) => [
    h("b", { lang: "ja", text: c }),
    h("div", {}, h("div", { text: k.mean.join(", ") }), h("div", { class: "small mute", lang: "ja", text: [k.on.join("・"), k.kun.join("・")].filter(Boolean).join(" ／ ") }),
      h("div", { class: "small mute", text: [k.grade && k.grade <= 6 ? `kyōiku ${k.grade}e année` : k.grade === 8 ? "jōyō (secondaire)" : k.grade >= 9 ? "jinmeiyō" : "hors jōyō", k.jlpt ? `ancien JLPT ${k.jlpt}` : "", k.freq ? `fréq. #${k.freq}` : ""].filter(Boolean).join(" · ") }))
  ])));
  const ex = sentencesReady() ? examplesFor(t.key) : [];
  if (ex.length) kids.push(h("div", { class: "alt small" }, h("div", { class: "mute", text: "Exemples (Tatoeba)" }),
    ex.map(x => h("div", { style: "margin-top:4px" }, h("div", { lang: "ja", style: "font-family:var(--jp);font-size:15px", text: x.text }), h("div", { class: "mute", text: x.fr || x.en })))));
  const R = w ? retrievability(w) : null;
  kids.push(h("div", { class: "small mute", style: "margin-top:8px" },
    `Statut : ${statusFr(w)}`, w?.lk ? ` · recherché ${w.lk} fois` : "", R != null ? ` · rappel estimé ${pct(R)}` : "",
    w?.c && w.s === "learn" ? ` · prochaine révision ${relDay(w.c.due)}` : ""));
  const act = (label, fn) => h("button", { onclick: ev => { ev.stopPropagation(); fn(); fillPop(t, an); refreshClasses(an); } }, label);
  kids.push(h("div", { class: "acts" },
    act("Je connais", () => { const x = word(t.key, true); x.s = "known"; x.src = "manual"; x.kt = Date.now(); delete x.prio; touchWord(t.key); }),
    act(noteForWord(t.key) ? "Déjà en flashcard" : "+ Flashcard", () => { const x = word(t.key, true); x.s = "learn"; x.prio = Date.now(); x.manual = true; if (!x.ctx) x.ctx = (an.sentences[t.sent] || "").trim().slice(0, 90); ensureCard(x); touchWord(t.key); const pg = session?.pages[session.i]; addWordCard(t.key, { sent: (an.sentences[t.sent] || "").trim().slice(0, 200), surface: t.s, title: pg?.title || "", url: pg?.url || "" }); }),
    act("Ignorer", () => { const x = word(t.key, true); x.s = "ign"; touchWord(t.key); }),
    canSpeak() ? h("button", { onclick: ev => { ev.stopPropagation(); speak(reading || head, 0.8); } }, "Écouter") : null,
    h("a", { class: "small", style: "align-self:center;margin-left:auto", href: "https://jisho.org/search/" + encodeURIComponent(head), target: "_blank", rel: "noopener" }, "Jisho ↗")));
  pop.replaceChildren(...kids.filter(Boolean));
}

function refreshClasses(an) {
  document.querySelectorAll(".page .tok").forEach(el => {
    const t = an.tokens[+el.dataset.i];
    if (!t?.content || t.proper) return;
    const w = state.words[t.key];
    el.classList.toggle("u", pKnown(t) < 0.5);
    el.classList.toggle("l", w?.s === "learn");
  });
}

export function relDay(ts) {
  const ms = ts - Date.now();
  const d = Math.round(ms / 864e5);
  if (ms < 60e3) return "maintenant";
  if (ms < 36e5) return `dans ${Math.round(ms / 60e3)} min`;
  if (d <= 0) return `dans ${Math.round(ms / 36e5)} h`;
  if (d === 1) return "demain";
  if (d < 31) return `dans ${d} j`;
  return `dans ${Math.round(d / 30)} mois`;
}

export function resumeSession(view) { hidePop(true); if (session.pending) return session.pending(view); return renderPage(view); }
