// Vues : accueil/lecture, révisions, progrès, niveau, bibliothèque, réglages, accueil du premier lancement.
import { h, $, esc, fmtDuration, fmtInt, pct, toast, dayKey, parseDay, addDays, jlptFromVocab, jlptLabel, clamp, isKanji, debounce } from "./util.js";
import { state, today, touchCore, touchWord, word, resetAll, importState, getSyncStatus, getAccountEmail, initSync, logoutReset } from "./store.js";
import { accountsEnabled, signIn, signUp, signOut } from "./account.js";
import { startSession, resumeSession, currentSession, rankTexts, rankedPool, corpus, libraryTexts, statusFr, kpi, relDay, vocabReason } from "./reader.js";
import { pKnown, pPrior, targetCoverage, userJlpt, setTheta, PRIOR_BY_JLPT, textStats, fitScore } from "./model.js";
import { reviewQueue, review, preview, Rating, retrievability, ensureCard, dueWords } from "./srs.js";
import { allEntries, allKanji, entryKey, lookup, kanjiInfo } from "./dict.js";
import { createTest, profilePrior, applyProfile, Q_DEFAULT, CAN_DO, loadPseudo, currentQ, fmtRange } from "./level.js";
import { syncWaniKani, applyWaniKaniWords, WK_CONSOLE_SNIPPET } from "./wk.js";
import { readAnkiPackage, cleanField, applyImported, ankiConnectDecks, ankiConnectRead, jpdbDecks, jpdbRead } from "./anki.js";
import { analyze, paginate } from "./nlp.js";
import { getSample } from "./gen.js";
import { vocabBonus } from "./vocab.js";
import { isHidden, adaptedArticles, bestVersion, adaptLabel, adaptDone, corpusState, THEMES, WIKI_CATS, wikiCatLabel, themeLabel, segTheme, realIndex, realAvailable, allSegs, allWorks, findSeg, findSegOfWork, segStats, work, srcLabel, sentencesReady, segNeed, bookStats, bookWorks, loadBookDetail, bookCurve } from "./real.js";

const ent = key => lookup(key, key, "")[0];
const gloss1 = e => e?.s?.[0]?.[1] || "";

// ---------- utilitaires fichiers ----------
async function saveFile(filename, data, mime = "text/plain") {
  try {
    const dl = window.claude?.use ? await window.claude.use("downloads") : null;
    if (dl) { await dl.save({ filename, data }); toast("Fichier proposé au téléchargement."); return; }
  } catch (e) { if (e?.code === "cancelled" || e?.name === "AbortError") return; }
  try {
    const a = h("a", { href: URL.createObjectURL(new Blob([data], { type: mime })), download: filename });
    document.body.append(a); a.click(); a.remove();
  } catch {
    await navigator.clipboard.writeText(data).then(() => toast("Copié dans le presse-papiers."), () => toast("Export impossible ici."));
  }
}

function dlg(build) {
  const d = h("dialog");
  const close = () => { d.close(); d.remove(); };
  d.append(h("div", { class: "in" }, build(close)));
  document.body.append(d);
  d.showModal();
  d.addEventListener("close", () => d.remove());
  return close;
}

// =====================================================================
// LIRE
// =====================================================================
export async function viewLire(view) {
  const s = currentSession();
  if (s && !s.done) return resumeSession(view);
  const d = today();
  const due = dueWords(new Date(), 0).length;
  const lvl = userJlpt();
  let pages = state.settings.pagesPerSession;
  const sample = await getSample();
  const seg = h("div", { class: "fb", role: "radiogroup", "aria-label": "Nombre de pages" }, [1, 2, 3, 4, 5].map(n => h("button", { "aria-pressed": String(n === pages), onclick: e => {
    pages = n; state.settings.pagesPerSession = n; touchCore();
    seg.querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b === e.currentTarget)));
  } }, `${n} p.`)));
  // les articles Wikipédia se lisent en entier : le nombre de pages ne sert que pour les autres sources
  const segRow = h("div", { class: "row", style: "margin:16px 0", hidden: state.settings.source === "wikif" }, seg);
  const src = h("select", { "aria-label": "Source des textes", onchange: e => { state.settings.source = e.target.value; touchCore(); segRow.hidden = e.target.value === "wikif"; } },
    [["wikif", "Wikipédia, choisi selon tes mots"], ["mix", "Tous les textes, au plus près de ton niveau"], ["real", "Textes réels uniquement"]].map(([v, l]) => h("option", { value: v, selected: state.settings.source === v }, l)));
  const rec = h("div", { class: "grid", style: "gap:10px" }, h("p", { class: "mute small", text: "Calcul de la difficulté de chaque texte pour toi…" }));

  const drawRec = async () => {
    const ranked = await rankedPool();
    rec.replaceChildren(...ranked.slice(0, 4).map(r => textRow(r, view)));
    if (!realAvailable()) rec.append(corpusNotice());
  };
  // l'article adapté le plus utile maintenant : difficulté, mots à revoir, mots utiles, centres d'intérêt
  const nextArt = h("section", { class: "card sect", hidden: true });
  let skip = 0;
  const drawNext = async () => {
    const pool = adaptedArticles().length ? await rankedPool({ only: "wikif" }) : [];
    nextArt.hidden = !pool.length;
    if (!pool.length) return;
    const { seg: s, st } = pool[skip % pool.length], w = work(s);
    nextArt.replaceChildren(h("h2", { text: "Le prochain article pour toi" }),
      h("h3", { style: "font-size:26px;margin:6px 0 2px" }, h("span", { lang: "ja", text: w.title }), w.fr ? h("span", { class: "mute", style: "font-weight:400;font-size:16px;margin-left:10px", text: w.fr }) : null),
      h("p", { class: "small mute", style: "margin:0 0 8px", text: `${adaptLabel(s.id)} · ${pct(st.coverage)} de mots connus` }), reasonLines(s.id),
      h("div", { class: "row", style: "margin-top:12px" }, h("button", { class: "btn", onclick: () => startSession(view, { textId: s.id, n: pages }) }, "Lire cet article"),
        pool.length > 1 ? h("button", { class: "btn ghost", onclick: () => { skip++; drawNext(); } }, "Un autre") : null));
  };
  const chosen = () => new Set(state.settings.interests || []);
  const themeNote = h("p", { class: "small mute", role: "status", style: "margin:8px 0 0" });
  const noteText = () => { const n = chosen().size; themeNote.textContent = n ? "Ces sujets passent devant dans tes sessions, toujours à ton niveau." : "Rien de coché : tous les sujets, au plus près de ton niveau."; };
  const themes = h("div", { class: "row", role: "group", "aria-label": "Centres d'intérêt", style: "gap:8px" }, THEMES.map(([k, l]) => h("button", { class: "chip pick", "aria-pressed": String(chosen().has(k)), onclick: e => {
    const c = chosen(); c.has(k) ? c.delete(k) : c.add(k);
    state.settings.interests = [...c]; touchCore();
    e.currentTarget.setAttribute("aria-pressed", String(c.has(k)));
    noteText(); skip = 0; drawNext(); drawRec();
  } }, l)));
  noteText();

  view.replaceChildren(
    h("style", {}, `.chip.pick{min-height:36px}.chip.pick[aria-pressed=true]{background:var(--ai);color:var(--bg);border-color:var(--ai)}.hero{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,1fr);gap:18px}@media(max-width:820px){.hero{grid-template-columns:1fr}}
      .start{background:var(--brand);color:#fff;border-radius:18px;padding:clamp(20px,4vw,36px);position:relative;overflow:hidden}
      .start h1{font-size:clamp(30px,5vw,46px);font-family:var(--jp);font-weight:600}
      .start .fb button{background:transparent;color:#fff;border-color:rgba(255,255,255,.35)}
      .start .fb button[aria-pressed=true]{background:#fff;color:#1f3f73}
      .start select{background:rgba(255,255,255,.12);color:#fff;border-color:rgba(255,255,255,.3)} .start option{color:#000}
      .start .kanji{position:absolute;right:-10px;bottom:-40px;font-family:var(--jp);font-size:220px;line-height:1;opacity:.09;pointer-events:none}
`),
    h("div", { class: "hero" },
      h("section", { class: "start" },
        h("span", { class: "kanji", "aria-hidden": "true", text: "読" }),
        h("p", { style: "margin:0;opacity:.8", text: `Aujourd'hui : ${fmtDuration(d.ms)} de lecture sur ${state.settings.dailyGoal} min · ${fmtInt(d.chars)} caractères` }),
        h("div", { style: "height:6px;background:rgba(255,255,255,.2);border-radius:9px;margin:8px 0 4px;max-width:360px", role: "progressbar", "aria-label": "Objectif du jour", "aria-valuenow": Math.round(d.ms / 60000), "aria-valuemax": state.settings.dailyGoal },
          h("i", { style: `display:block;height:100%;border-radius:9px;background:#fff;width:${Math.min(100, d.ms / 600 / state.settings.dailyGoal)}%` })),
        h("h1", { text: "Ta lecture du jour" }),
        h("p", { style: "opacity:.9;max-width:44ch" }, `Des textes choisis pour viser ≈ ${pct(targetCoverage())} de mots connus : une nouveauté par phrase, pas plus.`, due ? ` ${due} mot(s) à revoir : les textes qui les contiennent passent devant.` : ""),
        segRow,
        h("div", { class: "row", style: "margin-bottom:18px" }, src, null),
        h("div", { class: "row" }, h("button", { class: "btn shu", style: "font-size:18px;padding:12px 26px", onclick: () => startSession(view, { n: pages }) }, "Commencer la session"),
          sentencesReady() ? h("button", { class: "btn", style: "background:rgba(255,255,255,.14);color:#fff", onclick: () => startSession(view, { n: pages, mode: "sentences" }) }, "Phrases i+1 (Tatoeba)") : null),
        sentencesReady() ? h("p", { class: "small", style: "opacity:.75;margin-top:10px", text: state.profile.theta < 1500 ? "Conseillé à ton niveau : les « Phrases i+1 », des phrases réelles avec une seule nouveauté chacune. Peu de textes réels sont encore à ta portée." : "Phrases i+1 : des phrases réelles avec une seule nouveauté chacune." }) : null),
      h("section", { class: "card" },
        h("h2", { text: "Ton niveau estimé" }),
        h("div", { class: "grid", style: "gap:10px;grid-template-columns:1fr 1fr" },
          kpi(fmtInt(state.profile.theta), "mots connus (estimation)"),
          kpi(jlptLabel(lvl), "équivalent JLPT (vocabulaire)")),
        h("p", { class: "small mute", style: "margin-top:12px" }, state.profile.placementDone ? "L'estimation s'affine à chaque page : chaque mot lu sans recherche, ou recherché, est une observation." : "Estimation provisoire. ",
          state.profile.placementDone ? null : h("a", { href: "#niveau" }, "Passer le test de niveau (3 min)")),
        inProgress())),
    nextArt,
    h("section", { class: "card sect" },
      realAvailable() ? h("div", {}, h("h2", { text: "Tu as envie de lire quoi ?" }), themes, themeNote) : null,
      h("h3", { style: "margin:18px 0 10px", text: "Textes recommandés" }), rec)
  );
  await drawNext();
  await drawRec();
}

// « 3 mots que tu apprends : … » / « 6 mots utiles à découvrir : … »
function reasonLines(id) {
  const v = vocabReason(id);
  if (!v || !v.oldText && !v.newText) return null;
  const line = (t, l) => t ? h("div", {}, h("span", { class: "mute", text: t }), h("span", { lang: "ja", style: "font-family:var(--jp)", text: l })) : null;
  return h("div", { class: "small", style: "margin-top:4px" }, line(v.oldText, v.oldList), line(v.newText, v.newList));
}

// Œuvres longues entamées : reprendre là où on s'est arrêté.
function inProgress() {
  if (!realAvailable()) return null;
  const seen = new Set(), rows = [];
  const items = [
    ...Object.entries(state.workProgress || {}).map(([wid, p]) => ({ seg: findSegOfWork(wid, p.next), ts: p.ts })),
    ...Object.entries(state.readTexts).filter(([, r]) => !r.done && r.page > 0).map(([id, r]) => ({ seg: findSeg(id), ts: r.ts }))
  ].filter(x => x.seg && !isHidden(work(x.seg).src)).sort((a, b) => b.ts - a.ts);
  for (const { seg } of items) {
    const wid = work(seg).id;
    if (seen.has(wid) || state.readTexts[seg.id]?.done) continue;
    seen.add(wid);
    rows.push({ kind: "real", seg, st: segStats(seg) });
    if (rows.length >= 3) break;
  }
  if (!rows.length) return null;
  return h("div", {}, h("h3", { style: "margin-top:18px", text: "Reprendre" }), h("div", { class: "grid", style: "gap:10px" }, rows.map(r => textRow(r))));
}

function textRow(r, view) {
  const real = r.kind === "real";
  const id = real ? r.seg.id : r.t.id;
  const w = real ? work(r.seg) : null;
  const title = real ? (r.seg.n > 1 ? `${w.title}（${r.seg.i + 1}/${r.seg.n}）` : w.title) : r.t.title;
  const meta = real ? (w.src !== "aozora" ? `${wikiCatLabel(w.wcat) || (w.theme ? themeLabel(w.theme) : "")} · ${srcLabel(w.src)}` : `${w.author} · ${srcLabel(w.src)} · ${w.genre}`) : `${r.t.genre} · texte de démo`;
  const nUnk = real ? r.st.unknownCount : r.st.unknownWords.length;
  const need = real ? segNeed(r.seg) : null;
  const lvl = need ? jlptLabel(jlptFromVocab(need)) + (need > 12000 ? "+" : "") : (r.t.level ? "N" + r.t.level : "");
  const rt = state.readTexts[id];
  return h("div", { class: "rt" },
    h("div", {}, h("h3", { lang: "ja", text: title }),
      h("div", { class: "small mute" }, lvl ? h("b", { class: "chip lv", style: "padding:0 8px;margin-right:6px", text: lvl }) : null, `${meta} · pour toi : ${pct(r.st.coverage)} connus · ${nUnk} mot(s) nouveau(x)`, rt ? (rt.done ? " · lu" : ` · en cours (p. ${rt.page + 1})`) : "")),
    h("button", { class: "btn alt", onclick: () => { location.hash = "#lire"; startSession(document.getElementById("app"), { textId: id, n: state.settings.pagesPerSession }); } }, "Lire"));
}

// =====================================================================
// RÉVISIONS
// =====================================================================
export function viewRevisions(view) {
  const q = reviewQueue();
  const all = Object.entries(state.words);
  const learning = all.filter(([, w]) => w.s === "learn");
  const prio = learning.filter(([, w]) => w.prio || w.manual);
  const acquired = all.filter(([, w]) => w.s === "known" && w.src === "srs");
  const hiddenDue = dueWords(new Date(), 0).length;
  let filter = "learn", search = "";
  const tbody = h("tbody");
  const drawTable = () => {
    const rows = all.filter(([k, w]) => (filter === "learn" ? w.s === "learn" : filter === "prio" ? w.s === "learn" && (w.prio || w.manual) : filter === "known" ? w.s === "known" : w.s === "ign") && (!search || k.includes(search)))
      .sort((a, b) => (b[1].lk || 0) - (a[1].lk || 0)).slice(0, 300);
    tbody.replaceChildren(...rows.map(([k, w]) => {
      const e = ent(k);
      const R = retrievability(w);
      const b = (label, fn) => h("button", { class: "chip", onclick: () => { fn(); touchWord(k); drawTable(); } }, label);
      return h("tr", {},
        h("td", { lang: "ja", style: "font-family:var(--jp);font-size:19px;white-space:nowrap" }, k, e && e.r[0] !== k ? h("div", { class: "small mute", text: e.r[0] }) : null),
        h("td", {}, h("div", { text: gloss1(e).split(";").slice(0, 2).join(";") }), w.ctx ? h("div", { class: "small mute", lang: "ja", text: w.ctx }) : null),
        h("td", { class: "small" }, `${statusFr(w)}`, h("br"), `${w.lk || 0} recherche(s)`, R != null ? ` · R ${pct(R)}` : "", w.c && w.s === "learn" ? h("div", { class: "mute", text: "révision " + relDay(w.c.due) }) : null),
        h("td", {}, h("div", { class: "row", style: "gap:4px" },
          w.s !== "known" ? b("Connu", () => { w.s = "known"; w.src = "manual"; w.kt = Date.now(); delete w.prio; }) : b("À revoir", () => { w.s = "learn"; ensureCard(w); }),
          w.s === "learn" && !(w.prio || w.manual) ? b("Prioritaire", () => { w.prio = Date.now(); }) : null,
          w.s !== "ign" ? b("Ignorer", () => { w.s = "ign"; }) : null,
          b("Retirer", () => { delete state.words[k]; }))));
    }));
    if (!rows.length) tbody.append(h("tr", {}, h("td", { colspan: 4, class: "mute", text: "Aucun mot ici pour l'instant. Les mots que tu recherches en lisant apparaîtront automatiquement." })));
  };
  const tabs = h("div", { class: "fb" }, [["learn", "En apprentissage"], ["prio", "Prioritaires"], ["known", "Acquis"], ["ign", "Ignorés"]].map(([f, l]) => h("button", { "aria-pressed": String(f === filter), onclick: e => { filter = f; tabs.querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === e.currentTarget))); drawTable(); } }, l)));
  view.replaceChildren(
    h("h1", { style: "font-size:38px", text: "Révisions" }),
    h("p", { class: "mute", style: "max-width:70ch" }, state.settings.hiddenSrs
      ? `Le SRS caché tourne en arrière-plan : chaque recherche au dictionnaire compte comme un oubli, chaque rencontre sans recherche comme une réussite (FSRS-6, rétention visée ${pct(state.settings.retention)}). Les mots recherchés ${state.settings.lookupThreshold} fois deviennent prioritaires et passent aussi en révision explicite ci-dessous.`
      : "Le SRS intégré est désactivé (Réglages). Les recherches restent enregistrées : exporte-les vers Anki si tu utilises ton propre système."),
    h("div", { class: "grid g4", style: "margin:16px 0" },
      kpi(fmtInt(q.length), "cartes à réviser maintenant"),
      kpi(fmtInt(hiddenDue), "mots dus dans le SRS caché (réinjectés dans les textes)"),
      kpi(fmtInt(learning.length), `en apprentissage (dont ${prio.length} prioritaires)`),
      kpi(fmtInt(acquired.length), "acquis via le SRS")),
    h("div", { class: "row" },
      h("button", { class: "btn shu", disabled: !q.length, onclick: () => runReviews(view) }, q.length ? `Réviser ${q.length} carte(s)` : "Aucune carte due"),
      h("button", { class: "btn ghost", onclick: () => exportAnki() }, "Exporter pour Anki (TSV)")),
    h("div", { class: "sect" },
      h("div", { class: "row", style: "justify-content:space-between" }, tabs,
        h("input", { type: "text", placeholder: "Chercher un mot", "aria-label": "Chercher un mot", oninput: debounce(e => { search = e.target.value.trim(); drawTable(); }, 200) })),
      h("div", { class: "scroll", style: "margin-top:10px" }, h("table", { class: "stack" }, h("thead", {}, h("tr", {}, h("th", { text: "Mot" }), h("th", { text: "Sens et contexte" }), h("th", { text: "Suivi" }), h("th", { text: "Actions" }))), tbody))));
  drawTable();
}

function runReviews(view) {
  const queue = reviewQueue();
  let i = 0, done = 0;
  const box = h("div", { class: "reader" });
  view.replaceChildren(box);
  const show = () => {
    if (i >= queue.length) {
      box.replaceChildren(h("h1", { text: "Révisions terminées" }), h("p", { class: "mute", text: `${done} carte(s) révisée(s).` }), h("a", { class: "btn", href: "#lire", style: "text-decoration:none;display:inline-flex;align-items:center" }, "Retour à la lecture"));
      return;
    }
    const [k, w] = queue[i];
    const e = ent(k);
    const ctx = w.ctx || "";
    const ctxNode = h("p", { lang: "ja", style: "font-family:var(--jp);font-size:20px;line-height:2" });
    const at = ctx.indexOf(k);
    if (at >= 0) ctxNode.append(ctx.slice(0, at), h("b", { style: "color:var(--shu)", text: k }), ctx.slice(at + k.length)); else ctxNode.textContent = ctx;
    const back = h("div", { hidden: true },
      h("p", { lang: "ja", style: "font-size:22px;margin:0", text: e ? e.r[0] : "" }),
      h("p", { text: e ? e.s.map(s => s[1]).slice(0, 3).join(" ・ ") : "(pas de définition embarquée)" }));
    const iv = preview(w);
    const btns = h("div", { class: "row", hidden: true }, [[Rating.Again, "Oublié", "shu"], [Rating.Hard, "Difficile", "ghost"], [Rating.Good, "Correct", ""], [Rating.Easy, "Facile", "alt"]].map(([r, l, c]) =>
      h("button", { class: "btn " + c, onclick: () => { review(k, r); today().reviews++; done++; i++; show(); } }, l, h("span", { class: "small", style: "opacity:.75;margin-left:6px", text: relDay(+iv[r]) }))));
    const reveal = h("button", { class: "btn", onclick: () => { back.hidden = false; btns.hidden = false; reveal.remove(); } }, "Afficher la réponse");
    box.replaceChildren(
      h("p", { class: "small mute", text: `Carte ${i + 1}/${queue.length}` }),
      h("div", { class: "page", style: "min-height:0;text-align:center" },
        h("div", { lang: "ja", style: "font-size:56px;line-height:1.3", text: k }), ctxNode, back),
      h("div", { class: "row", style: "margin-top:16px;justify-content:center" }, reveal, btns));
  };
  show();
}

function exportAnki() {
  const rows = Object.entries(state.words).filter(([, w]) => w.s === "learn" || w.lk);
  const lines = rows.map(([k, w]) => { const e = ent(k); return [k, e?.r[0] || "", e ? e.s.map(s => s[1]).slice(0, 3).join(" / ") : "", w.ctx || "", w.lk || 0].map(x => String(x).replace(/[\t\n]/g, " ")).join("\t"); });
  saveFile("vaibu-mots.tsv", "#separator:tab\n#columns:Mot\tLecture\tSens\tContexte\tRecherches\n" + lines.join("\n"), "text/tab-separated-values");
}

// =====================================================================
// PROGRÈS
// =====================================================================
export function viewProgres(view) {
  const days = state.days;
  const keys = Object.keys(days).sort();
  const tot = keys.reduce((a, k) => ({ ms: a.ms + days[k].ms, chars: a.chars + days[k].chars, pages: a.pages + days[k].pages, lookups: a.lookups + days[k].lookups }), { ms: 0, chars: 0, pages: 0, lookups: 0 });
  const active = k => days[k] && (days[k].ms >= 60000 || days[k].pages > 0);
  let streak = 0;
  for (let d = new Date(); ; d = addDays(d, -1)) {
    const k = dayKey(d);
    if (active(k)) streak++;
    else if (k !== dayKey()) break;
    if (streak > 3650) break;
  }
  const t = today();
  const words = Object.values(state.words);
  const learned = words.filter(w => w.s === "known").length;
  const learning = words.filter(w => w.s === "learn").length;
  const cpm = tot.ms > 60000 ? tot.chars / (tot.ms / 60000) : 0;

  // heatmap 26 semaines
  const start = addDays(new Date(), -7 * 26 + 1);
  while (start.getDay() !== 1) start.setDate(start.getDate() - 1);
  const cells = [];
  for (let d = new Date(start); d <= new Date(); d = addDays(d, 1)) {
    const k = dayKey(d), m = (days[k]?.ms || 0) / 60000;
    const lvl = m <= 0 ? 0 : m < 5 ? 1 : m < 15 ? 2 : m < 30 ? 3 : 4;
    cells.push(h("i", { class: "hm" + lvl, title: `${k} : ${Math.round(m)} min, ${fmtInt(days[k]?.chars || 0)} car.` }));
  }
  // 30 derniers jours
  const last30 = Array.from({ length: 30 }, (_, i) => dayKey(addDays(new Date(), i - 29)));
  const maxC = Math.max(1, ...last30.map(k => days[k]?.chars || 0));
  const hist = state.profile.thetaHist;

  view.replaceChildren(
    h("style", {}, `.hm{display:grid;grid-template-rows:repeat(7,14px);grid-auto-flow:column;grid-auto-columns:14px;gap:3px}
      .hm i{border-radius:3px;background:var(--bg)} .hm i.hm1{background:color-mix(in srgb,var(--ai) 25%,var(--panel))}.hm i.hm2{background:color-mix(in srgb,var(--ai) 50%,var(--panel))}.hm i.hm3{background:color-mix(in srgb,var(--ai) 75%,var(--panel))}.hm i.hm4{background:var(--ai)}
      .cols{display:flex;align-items:flex-end;gap:3px;height:160px;border-bottom:1px solid var(--line)} .cols i{flex:1;background:var(--ai);border-radius:4px 4px 0 0;min-height:1px} .cols i.today{background:var(--shu)}`),
    h("h1", { style: "font-size:38px" }, streak > 1 ? `${streak} jours d'affilée` : "Tes progrès"),
    h("p", { class: "mute", text: `Aujourd'hui : ${fmtDuration(t.ms)} · ${fmtInt(t.chars)} caractères · ${t.lookups} recherche(s) · ${t.reviews} révision(s).` }),
    h("div", { class: "grid g4", style: "margin:16px 0" },
      kpi(fmtDuration(tot.ms), "temps de lecture total"),
      kpi(fmtInt(tot.chars), `caractères lus (≈ ${fmtInt(tot.chars / 600)} pages de roman)`),
      kpi(cpm ? fmtInt(cpm) : "—", "caractères / minute (moyenne)"),
      kpi(fmtInt(learned), `mots marqués acquis (dont ${fmtInt(words.filter(w => w.kt && Date.now() - w.kt < 7 * 864e5).length)} cette semaine)`),
      kpi(fmtInt(learning), "mots en apprentissage"),
      kpi(fmtInt(keys.filter(active).length), "jours de lecture"),
      (state.compr || []).length ? kpi(pct((state.compr || []).reduce((a, x) => a + x[1], 0) / state.compr.length), `de bonnes réponses aux questions de compréhension (${state.compr.length})`) : null),
    h("div", { class: "grid g2" },
      h("section", { class: "card" }, h("h2", { text: "Régularité (26 semaines)" }), h("div", { class: "scroll" }, h("div", { class: "hm", role: "img", "aria-label": "Calendrier des jours de lecture" }, cells)),
        h("p", { class: "small mute", text: "Plus la case est foncée, plus tu as lu ce jour-là (5, 15, 30 min)." })),
      h("section", { class: "card" }, h("h2", { text: "Caractères lus, 30 derniers jours" }),
        h("div", { class: "cols" }, last30.map(k => h("i", { class: k === dayKey() ? "today" : "", style: `height:${(days[k]?.chars || 0) / maxC * 100}%`, title: `${k} : ${fmtInt(days[k]?.chars || 0)}` }))),
        h("div", { class: "row small mute", style: "justify-content:space-between" }, h("span", { text: last30[0].slice(5) }), h("span", { text: "aujourd'hui" })))),
    h("section", { class: "card sect" }, h("h2", { text: "Vocabulaire estimé dans le temps" }), hist.length > 1 ? lineChart(hist) : h("p", { class: "mute", text: "La courbe apparaîtra après quelques jours de lecture." })),
    h("section", { class: "sect" }, h("h2", { text: "Dernières sessions" }),
      h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, ["Date", "Durée", "Pages", "Caractères", "Recherches"].map(x => h("th", { text: x })))),
        h("tbody", {}, state.hist.filter(x => x.ms != null).slice(-12).reverse().map(x => h("tr", {}, h("td", { text: new Date(x.t).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" }) }), h("td", { text: fmtDuration(x.ms) }), h("td", { text: x.pages }), h("td", { text: fmtInt(x.chars) }), h("td", { text: x.lookups }))))))));
}

function lineChart(hist) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("height", "180"); svg.style.width = "100%";
  const draw = () => {
    const W = svg.clientWidth || 600, H = 180, P = 34;
    const xs = hist.map(([k]) => +parseDay(k)), ys = hist.map(([, v]) => v);
    const x0 = Math.min(...xs), x1 = Math.max(...xs) || x0 + 1, y0 = Math.min(...ys) * 0.9, y1 = Math.max(...ys) * 1.05;
    const X = x => P + (x - x0) / (x1 - x0 || 1) * (W - P - 10), Y = y => H - 22 - (y - y0) / (y1 - y0 || 1) * (H - 40);
    const d = hist.map(([k, v], i) => (i ? "L" : "M") + X(+parseDay(k)).toFixed(1) + " " + Y(v).toFixed(1)).join("");
    svg.innerHTML = `<path d="${d}" fill="none" stroke="var(--ai)" stroke-width="2.5"/>
      <text x="${P}" y="14" font-size="12" fill="var(--mute)">${esc(fmtInt(y1))}</text><text x="${P}" y="${H - 6}" font-size="12" fill="var(--mute)">${esc(hist[0][0])}</text>
      <text x="${W - 10}" y="${H - 6}" font-size="12" fill="var(--mute)" text-anchor="end">${esc(hist[hist.length - 1][0])} · ${esc(fmtInt(ys[ys.length - 1]))} mots</text>`;
  };
  const ro = new ResizeObserver(draw); ro.observe(svg);
  return svg;
}

// =====================================================================
// NIVEAU
// =====================================================================
export function viewNiveau(view, resultNode) {
  const theta = state.profile.theta;
  const lvl = userJlpt();
  // couverture des listes JLPT
  const byJ = { 5: [0, 0], 4: [0, 0], 3: [0, 0], 2: [0, 0], 1: [0, 0] };
  const knownKanji = new Set();
  for (const e of allEntries()) {
    const p = pKnown({ key: entryKey(e), rank: e.rank });
    if (e.jlpt && byJ[e.jlpt]) { byJ[e.jlpt][0] += p; byJ[e.jlpt][1]++; }
    if (p > 0.7 && e.k.length && !e.uk) for (const c of e.k[0]) if (isKanji(c)) knownKanji.add(c);
  }
  const kj = allKanji();
  const share = f => { const s = kj.filter(f); return [s.filter(k => knownKanji.has(k.lit)).length, s.length]; };
  const bars = rows => rows.map(([label, [a, b]]) => h("div", { class: "hbar" }, h("span", { text: label }), h("span", { class: "t" }, h("i", { style: `width:${b ? a / b * 100 : 0}%` })), h("span", { class: "small", text: b ? pct(a / b) : "—" })));

  const testBox = h("div", {}, resultNode || null);
  const pl = state.profile.placement;
  const priorBox = h("div");
  const drawPrior = () => {
    const pr = profilePrior();
    priorBox.replaceChildren(priorSummary(pr));
  };
  const form = profileForm(currentQ(), q => { applyProfile(q); drawPrior(); });
  drawPrior();

  view.replaceChildren(
    h("h1", { style: "font-size:38px" }, `≈ ${fmtInt(theta)} mots, niveau ${jlptLabel(lvl)}`),
    h("p", { class: "mute", style: "max-width:72ch", text: "Le niveau est modélisé comme une taille de vocabulaire : plus un mot est fréquent, plus il a de chances d'être connu. Trois sources s'empilent : ton profil donne un point de départ, le test le corrige, puis chaque page lue l'ajuste (mot lu sans recherche ≈ connu, mot recherché = inconnu), tout comme tes retours « trop facile / trop dur »." }),
    h("div", { class: "row", style: "margin:14px 0" },
      h("button", { class: "btn shu", onclick: () => runTest(testBox) }, state.profile.placementDone ? "Refaire le test de niveau" : "Passer le test de niveau (≈ 3 min)"),
      h("span", { class: "small mute", text: pl ? `Dernier test : ≈ ${fmtInt(pl.theta)} mots, le ${new Date(pl.at).toLocaleDateString("fr-FR")} · cible de lecture ${pct(targetCoverage(), 1)} de couverture` : `Cible de lecture : ${pct(targetCoverage(), 1)} de couverture` })),
    testBox,
    h("details", { class: "card sect", open: !state.profile.q }, h("summary", { style: "cursor:pointer;font-weight:700;font-size:20px" }, "Ton profil d'apprenant"),
      h("div", { class: "grid g2", style: "margin-top:14px;align-items:start" }, form, priorBox)),
    h("div", { class: "grid g2 sect" },
      h("section", { class: "card" }, h("h2", { text: "Vocabulaire JLPT couvert" }), bars([5, 4, 3, 2, 1].map(n => [`N${n}`, [byJ[n][0], byJ[n][1]]])),
        h("p", { class: "small mute", text: "Part estimée des listes de vocabulaire JLPT (listes non officielles open-anki-jlpt-decks) que tu connais." })),
      h("section", { class: "card" }, h("h2", { text: "Kanji lisibles" }),
        bars([["Kyōiku 1-2", share(k => k.grade >= 1 && k.grade <= 2)], ["Kyōiku 3-4", share(k => k.grade >= 3 && k.grade <= 4)], ["Kyōiku 5-6", share(k => k.grade >= 5 && k.grade <= 6)], ["Jōyō sec.", share(k => k.grade === 8)],
          ["Top 500", share(k => k.freq && k.freq <= 500)], ["Top 1000", share(k => k.freq && k.freq <= 1000)], ["Top 2000", share(k => k.freq && k.freq <= 2000)]]),
        h("p", { class: "small mute", text: `${fmtInt(knownKanji.size)} kanji présents dans des mots que tu connais probablement (fréquences KANJIDIC2, journaux).` }))),
    h("section", { class: "card sect" }, h("h2", { text: "Textes accessibles" }), h("div", { id: "accBox" }, h("p", { class: "mute small", text: "Calcul…" }))),
    h("section", { class: "card sect" }, h("h2", { text: "Importer ce que tu sais déjà" }), wkSection(), wordListSection(),
      h("p", { class: "small mute", style: "margin-top:14px" }, "Bunpro : pas d'API publique documentée pour la grammaire à ce jour, donc pas de synchro ; chaque point de grammaire repéré dans un texte renvoie vers une recherche Bunpro.")));
  accessible(document.getElementById("accBox"));
}

function priorSummary(pr) {
  return h("div", { class: "card", style: "background:var(--bg)" },
    h("div", { class: "small mute", text: "Point de départ déduit du profil" }),
    h("div", { style: "font-size:30px;font-weight:700;color:var(--ai)", text: `≈ ${fmtInt(Math.exp(pr.mu))} mots` }),
    h("div", { class: "small mute", text: pr.src.length ? `fourchette ${fmtRange(Math.exp(pr.mu), pr.sd)}` : "aucune information : point de départ débutant, très incertain" }),
    pr.src.length ? h("ul", { class: "small", style: "padding-left:18px;margin:10px 0 0" }, pr.src.map(s => h("li", { text: `${s.label} → ≈ ${fmtInt(Math.exp(s.mu))}` }))) : null,
    h("p", { class: "small mute", style: "margin:10px 0 0", text: "Ce point de départ sert d'a priori au test, puis s'efface devant tes vraies lectures. Les correspondances sont des ordres de grandeur." }));
}

// Formulaire de profil, réutilisé à l'accueil et dans l'onglet Niveau. onChange(q) à chaque modification.
function profileForm(q, onChange) {
  const ch = () => onChange({ ...q });
  const sel = (label, key, opts, conv = v => v) => h("label", { class: "f" }, label,
    h("select", { onchange: e => { q[key] = conv(e.target.value); ch(); } }, opts.map(([v, l]) => h("option", { value: v, selected: String(q[key]) === String(v), text: l }))));
  const num = (label, key, min, max) => h("label", { class: "f" }, label,
    h("input", { type: "number", min, max, value: q[key] ?? "", inputmode: "numeric", oninput: e => { const v = e.target.value === "" ? null : Math.max(min, Math.min(max, +e.target.value)); q[key] = v; ch(); } }));
  const chk = (label, key) => h("label", { style: "display:grid;grid-template-columns:22px 1fr;gap:10px;align-items:start;font-size:14px" },
    h("input", { type: "checkbox", checked: !!q[key], style: "width:20px;height:20px;margin-top:2px", onchange: e => { q[key] = e.target.checked; ch(); } }), h("span", { text: label }));
  const canDo = h("fieldset", { style: "border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin:0" },
    h("legend", { class: "small", text: "Aujourd'hui, tu arrives à lire…" }),
    [...CAN_DO.map(([l], i) => [i, l]), [null, "Je ne sais pas"]].map(([i, l]) => h("label", { style: "display:grid;grid-template-columns:22px 1fr;gap:8px;padding:4px 0;font-size:14px" },
      h("input", { type: "radio", name: "cando", checked: q.canDo === i, style: "width:18px;height:18px", onchange: () => { q.canDo = i; ch(); } }), h("span", { text: l }))));
  return h("div", { class: "grid", style: "gap:12px" },
    h("div", { class: "grid g2", style: "gap:10px" },
      sel("Dernier JLPT obtenu", "jlpt", [[0, "Jamais passé"], [5, "N5"], [4, "N4"], [3, "N3"], [2, "N2"], [1, "N1"]], Number),
      h("div", { style: "align-self:end;padding-bottom:10px" }, chk("Obtenu il y a plus de 3 ans", "jlptOld"))),
    h("div", { class: "grid g2", style: "gap:10px" },
      sel("Études de japonais", "formal", [["none", "Aucune"], ["courses", "Cours (lycée, association, école de langue)"], ["degree", "Licence / bachelor de japonais"], ["master", "Master ou plus"]]),
      num("Nombre d'années d'études", "formalYears", 0, 10)),
    h("div", { class: "grid g2", style: "gap:10px" },
      num("Années en autodidacte", "selfYears", 0, 30),
      sel("Rythme en autodidacte", "selfPace", [["light", "Léger (< 2 h / semaine)"], ["regular", "Régulier (2-7 h / semaine)"], ["intense", "Intensif (1 h+ / jour)"]])),
    canDo,
    h("div", { class: "grid g2", style: "gap:10px" },
      sel("Temps passé au Japon", "japan", [["none", "Jamais / tourisme"], ["short", "Moins de 3 mois"], ["mid", "3 à 12 mois"], ["long", "Plus d'un an"]]),
      num("Niveau WaniKani (si tu l'utilises)", "wkLevel", 1, 60)),
    chk("Je lis le chinois couramment (les mots sino-japonais en kanji me sont souvent transparents)", "hanzi"));
}

function wordListSection() {
  return h("div", { style: "margin-top:18px" }, ankiFileSection(), ankiConnectSection(), jpdbSection(), pasteListSection());
}

// liste collée à la main (repli)
function pasteListSection() {
  const ta = h("textarea", { placeholder: "食べる\n学校\n勉強\n… (un mot par ligne, ou la première colonne d'un export)", style: "min-height:100px", "aria-label": "Liste de mots connus" });
  const msg = h("p", { class: "small mute", text: "Une liste de n'importe quelle source : les mots collés sont marqués comme acquis." });
  return h("details", { style: "margin-top:14px" }, h("summary", { text: "Coller une liste de mots" }), msg, ta,
    h("button", { class: "btn alt", style: "margin-top:8px", onclick: () => {
      const words = [...new Set(ta.value.split(/\r?\n/).map(l => l.split(/[\t,;]/)[0].replace(/<[^>]*>/g, "").replace(/[〜～\s]/g, "")).filter(w => w && /[\u3040-\u30ff\u3400-\u9fff]/.test(w)))];
      const r = applyImported(words.map(w => ({ w, state: "known" })), { src: "import" });
      msg.textContent = `${fmtInt(words.length)} mots lus, ${fmtInt(r.added)} nouveaux marqués comme acquis.`;
      ta.value = "";
    } }, "Importer la liste"));
}

const IVL_OPTS = [["21", "cartes mûres seulement (intervalle ≥ 21 jours, recommandé)"], ["7", "intervalle ≥ 7 jours"], ["1", "toute carte déjà révisée"], ["all", "tous les mots, même jamais étudiés"]];
function ivlSelect(id, def = "21") { return h("select", { id }, IVL_OPTS.map(([v, l]) => h("option", { value: v, selected: v === def, text: l }))); }
const ivlOpts = v => v === "all" ? { allKnown: true } : { minIvl: +v };

function ankiFileSection() {
  const msg = h("p", { class: "small mute", text: "Exporte ton deck depuis Anki (Fichier → Exporter → « Paquet de cartes Anki (.apkg) », en cochant « Inclure la planification »), ou utilise une sauvegarde .colpkg. Le fichier est lu dans ton navigateur et n'est envoyé nulle part." });
  const out = h("div", { class: "grid", style: "gap:10px;margin-top:8px" });
  const file = h("input", { type: "file", accept: ".apkg,.colpkg", "aria-label": "Fichier Anki .apkg ou .colpkg" });
  file.addEventListener("change", async () => {
    const f = file.files[0]; if (!f) return;
    out.replaceChildren(h("p", { class: "small", text: "Lecture…" }));
    try {
      const pkg = await readAnkiPackage(f, m => { out.firstChild.textContent = m; });
      const sel = h("select", { id: "ankiIvl" }, IVL_OPTS.map(([v, l]) => h("option", { value: v, selected: v === (pkg.hasSched ? "21" : "all"), text: l })));
      const blocks = pkg.models.filter(m => m.notes.length).map(m => {
        const chk = h("input", { type: "checkbox", checked: m.notes.length >= 20, style: "width:18px;height:18px" });
        const fsel = h("select", { "aria-label": "Champ contenant le mot" }, m.fields.map((n, i) => h("option", { value: i, selected: i === m.field, text: n })));
        const prev = h("span", { class: "small mute" });
        const showPrev = () => { prev.textContent = "ex. : " + m.notes.map(n => cleanField(n.f[+fsel.value])).filter(Boolean).slice(0, 6).join("、"); };
        fsel.onchange = showPrev; showPrev();
        return { m, chk, fsel, el: h("div", { class: "card", style: "padding:10px 12px" },
          h("label", { style: "display:flex;gap:8px;align-items:center" }, chk, h("b", { text: `${m.name}` }), h("span", { class: "small mute", text: ` · ${fmtInt(m.notes.length)} notes` })),
          h("label", { class: "f small", style: "margin-top:6px" }, "Champ du mot japonais", fsel), prev) };
      });
      const res = h("p", { class: "small", role: "status" });
      out.replaceChildren(
        h("p", { class: "small", text: `${fmtInt(pkg.nNotes)} notes trouvées${pkg.hasSched ? ", avec ton historique de révision" : " (pas d'historique de révision : choisis « tous les mots » si tu connais ce deck)"}.` }),
        ...blocks.map(b => b.el),
        h("label", { class: "f" }, "Marquer comme acquis", sel),
        h("button", { class: "btn alt", onclick: () => {
          const rows = [];
          for (const b of blocks) if (b.chk.checked) for (const n of b.m.notes) if (n.st !== "suspended") rows.push({ w: cleanField(n.f[+b.fsel.value]), ivl: n.ivl });
          const r = applyImported(rows, { src: "anki", ...ivlOpts(sel.value) });
          res.textContent = `${fmtInt(r.known)} mots retenus comme acquis, dont ${fmtInt(r.added)} nouveaux pour Vaibū.`;
        } }, "Importer"), res);
    } catch (e) { out.replaceChildren(h("p", { class: "small", text: "Impossible de lire ce fichier : " + e.message })); }
  });
  return h("div", {}, h("h3", { text: "Anki : fichier .apkg / .colpkg" }), msg, file, out);
}

function ankiConnectSection() {
  const origin = location.origin;
  const out = h("div", { class: "grid", style: "gap:10px;margin-top:8px" });
  const go = h("button", { class: "btn", onclick: async () => {
    out.replaceChildren(h("p", { class: "small", text: "Connexion à Anki…" }));
    try {
      const decks = (await ankiConnectDecks()).sort();
      const dsel = h("select", { "aria-label": "Deck Anki" }, decks.map(d => h("option", { value: d, text: d })));
      const ivl = ivlSelect("acIvl");
      const res = h("p", { class: "small", role: "status" });
      out.replaceChildren(h("label", { class: "f" }, "Deck", dsel), h("label", { class: "f" }, "Marquer comme acquis", ivl),
        h("button", { class: "btn alt", onclick: async () => {
          try {
            const r0 = await ankiConnectRead(dsel.value, m => { res.textContent = m; });
            const fname = r0.names[r0.field];
            const rows = r0.rows.filter(c => c.queue !== -1).map(c => ({ w: cleanField(c.fields[fname]?.value), ivl: c.ivl }));
            const r = applyImported(rows, { src: "anki", ...ivlOpts(ivl.value) });
            res.textContent = `Champ utilisé : « ${fname} ». ${fmtInt(r.known)} mots retenus comme acquis, dont ${fmtInt(r.added)} nouveaux.`;
          } catch (e) { res.textContent = "Erreur : " + e.message; }
        } }, "Importer ce deck"), res);
    } catch (e) {
      out.replaceChildren(h("p", { class: "small", text: "Anki ne répond pas. Vérifie qu'Anki est ouvert sur cet ordinateur avec l'extension AnkiConnect, que ce site est autorisé (étapes ci-dessus) et que le navigateur a reçu l'accès au réseau local s'il l'a demandé." }));
    }
  } }, "Se connecter à Anki");
  return h("div", { style: "margin-top:18px" }, h("h3", { text: "Anki en direct (AnkiConnect)" }),
    h("p", { class: "small mute", text: "Sur ordinateur, avec Anki ouvert : Vaibū lit tes decks et l'état de tes cartes, sans export. À refaire quand tu veux pour mettre à jour." }),
    h("details", {}, h("summary", { class: "small", text: "Installation (une seule fois)" }),
      h("ol", { class: "small" },
        h("li", { text: "Dans Anki : Outils → Modules complémentaires → Obtenir des modules, code 2055492159 (AnkiConnect), puis redémarre Anki." }),
        h("li", {}, "Outils → Modules complémentaires → AnkiConnect → Configuration : ajoute ", h("code", { text: `"${origin}"` }), " dans la liste ", h("code", { text: "webCorsOriginList" }), ", puis redémarre Anki."),
        h("li", { text: "Au premier essai, le navigateur peut demander d'autoriser l'accès aux appareils du réseau local : accepte." }))),
    go, out);
}

function jpdbSection() {
  const key = h("input", { type: "password", id: "jpdbKey", placeholder: "Clé API jpdb (Settings → API key)", autocomplete: "off", "aria-label": "Clé API jpdb" });
  const out = h("div", { class: "grid", style: "gap:8px;margin-top:8px" });
  const go = h("button", { class: "btn", onclick: async () => {
    const k = key.value.trim(); if (!k) return;
    out.replaceChildren(h("p", { class: "small", text: "Connexion à jpdb…" }));
    try {
      const decks = await jpdbDecks(k);
      const boxes = decks.map(d => ({ d, c: h("input", { type: "checkbox", checked: true, style: "width:18px;height:18px" }) }));
      const res = h("p", { class: "small", role: "status" });
      out.replaceChildren(...boxes.map(b => h("label", { style: "display:flex;gap:8px;align-items:center;font-size:14px" }, b.c, h("span", { text: `${b.d.name} · ${fmtInt(b.d.n || 0)} mots` }))),
        h("button", { class: "btn alt", onclick: async () => {
          try {
            const rows = await jpdbRead(k, boxes.filter(b => b.c.checked).map(b => b.d.id), m => { res.textContent = m; });
            const r = applyImported(rows, { src: "jpdb" });
            res.textContent = `${fmtInt(rows.length)} mots lus, ${fmtInt(r.known)} connus sur jpdb, dont ${fmtInt(r.added)} nouveaux pour Vaibū.`;
            key.value = "";
          } catch (e) { res.textContent = "Erreur : " + e.message; }
        } }, "Importer les mots connus"), res);
    } catch (e) { out.replaceChildren(h("p", { class: "small", text: "Erreur : " + e.message + (location.hostname.endsWith("claude.ai") || location.hostname.includes("claudeusercontent") ? " (fonctionne uniquement sur le site vaibu.zer0mune.workers.dev)" : "") })); }
  } }, "Lister mes decks");
  return h("div", { style: "margin-top:18px" }, h("h3", { text: "jpdb.io" }),
    h("p", { class: "small mute", text: "Les mots que jpdb considère comme connus (état « known » ou « never forget ») dans les decks choisis sont marqués comme acquis. La clé n'est pas enregistrée." }),
    h("div", { class: "row" }, key, go), out);
}

async function accessible(box) {
  const groups = {};
  const add = (g, c) => (groups[g] ||= []).push(c);
  for (const seg of allSegs()) { const w = work(seg); add(`${srcLabel(w.src)}${w.src === "aozora" ? " · " + w.genre : ""}`, segStats(seg).coverage); }
  for (const t of corpus) add("Textes de démo", textStats(await analyze(t.text)).coverage);
  for (const t of libraryTexts()) add("Mes textes importés", textStats(await analyze(t.text.slice(0, 20000))).coverage);
  box.replaceChildren(...Object.entries(groups).map(([g, cs]) => {
    const easy = cs.filter(c => c >= 0.95).length, ok = cs.filter(c => c >= 0.9).length;
    return h("div", { class: "hbar", style: "grid-template-columns:minmax(0,12em) 1fr 11em" }, h("span", { text: g }),
      h("span", { class: "t", style: "position:relative" }, h("i", { style: `width:${ok / cs.length * 100}%;opacity:.35;position:absolute;inset:0 auto 0 0` }), h("i", { style: `width:${easy / cs.length * 100}%;position:relative` })),
      h("span", { class: "small", text: `${pct(easy / cs.length)} · ${pct(ok / cs.length)} / ${fmtInt(cs.length)}` }));
  }),
    h("p", { class: "small mute", text: "Barre foncée : extraits lisibles confortablement (≥ 95 % de mots connus). Barre claire : lisibles avec un dictionnaire (≥ 90 %). Extraits d'environ 2 500 caractères." }));
}

async function runTest(box) {
  await loadPseudo(new URL("../", import.meta.url).href);
  const test = createTest(profilePrior());
  const SCREENS = 4;
  let screen = 0;
  const yesNo = () => {
    const items = test.yesNoScreen();
    const chosen = new Set();
    const pr = test.progress();
    box.replaceChildren(h("div", { class: "card" },
      h("p", { class: "small mute", text: `Étape 1 · écran ${screen + 1}/${SCREENS} · estimation actuelle ≈ ${fmtInt(pr.theta)} mots` }),
      h("h2", { text: "Coche les mots dont tu connais le sens" }),
      h("p", { class: "small mute", text: "Lis-les tels qu'ils sont écrits. Attention : certains mots n'existent pas ; cocher un faux mot fait baisser la confiance accordée à tes « oui »." }),
      h("div", { class: "grid g4", style: "gap:8px;margin:12px 0" }, items.map(it => h("button", { class: "chip", "aria-pressed": "false", lang: "ja", style: "justify-content:center;font-family:var(--jp);font-size:22px;padding:10px;min-height:56px", onclick: e => {
        const on = !chosen.has(it.word); on ? chosen.add(it.word) : chosen.delete(it.word);
        e.currentTarget.setAttribute("aria-pressed", String(on));
        e.currentTarget.style.background = on ? "var(--ai)" : ""; e.currentTarget.style.color = on ? "var(--bg)" : "";
      } }, it.word))),
      h("button", { class: "btn", onclick: () => { test.answerYesNo(items, chosen); screen++; screen < SCREENS ? yesNo() : mcq(); } }, screen < SCREENS - 1 ? "Suivant" : "Passer à l'étape 2")));
  };
  const mcq = () => {
    const item = test.nextMC();
    if (!item) return done();
    const pr = test.progress();
    box.replaceChildren(h("div", { class: "card", style: "max-width:640px" },
      h("p", { class: "small mute", text: `Étape 2 · question ${pr.mc + 1} · estimation actuelle ≈ ${fmtInt(pr.theta)} mots` }),
      h("div", { lang: "ja", style: "font-family:var(--jp);font-size:46px;line-height:1.3;margin:6px 0 14px", text: item.word }),
      h("div", { class: "grid", style: "gap:8px" }, item.options.map(o => h("button", { class: "btn ghost", style: "text-align:left", onclick: () => { test.answerMC(item, o.id); mcq(); } }, o.text)),
        h("button", { class: "btn alt", onclick: () => { test.answerMC(item, null); mcq(); } }, "Je ne sais pas")),
      h("p", { class: "small mute", text: "Choisis le sens du mot (sens en anglais, issus de JMdict). Ne devine pas : « je ne sais pas » rend l'estimation plus juste." })));
  };
  const done = () => {
    const r = test.finish();
    const faRate = r.nPseudo ? r.fa / r.nPseudo : 0;
    const res = h("div", { class: "card" }, h("h2", { text: `Résultat : ≈ ${fmtInt(r.theta)} mots (${jlptLabel(jlptFromVocab(r.theta))})` }),
      h("p", { class: "mute", text: `Fourchette plausible : ${fmtRange(r.theta, r.sd)} mots. Étape 1 : ${r.hits}/${r.ynN} vrais mots cochés, ${r.fa}/${r.nPseudo} faux mots cochés. Étape 2 : ${r.mcOk}/${r.mcN} bonnes réponses.` }),
      faRate > 0.25 ? h("p", { style: "color:var(--shu)", text: "Tu as coché plusieurs mots qui n'existent pas : tes « oui » ont été fortement pondérés à la baisse. Si c'était par erreur, refais le test." }) : null,
      h("p", { class: "small mute", text: "Le niveau continuera de s'ajuster pendant tes lectures." }),
      h("button", { class: "btn", onclick: () => { location.hash = "#lire"; } }, "Commencer à lire"));
    viewNiveau(document.getElementById("app"), res);
    scrollTo({ top: 0 });
  };
  yesNo();
  box.scrollIntoView({ behavior: "smooth", block: "start" });
}

function wkSection() {
  const msg = h("p", { class: "small mute", text: state.wk ? `Dernière synchro : ${new Date(state.wk.lastSync).toLocaleString("fr-FR")} · ${fmtInt(state.wk.words)} mots Guru+.` : "Les mots au stade Guru ou plus sur WaniKani seront marqués comme connus." });
  const tok = h("input", { type: "password", id: "wkTok", placeholder: "Jeton API v2 (lecture seule)", autocomplete: "off", "aria-label": "Jeton WaniKani" });
  const paste = h("textarea", { placeholder: '{"vaibuWaniKani": ["食べる", …]}', style: "min-height:80px;font-family:var(--ui)", "aria-label": "Données WaniKani collées" });
  return h("div", {},
    h("h3", { text: "WaniKani" }), msg,
    h("div", { class: "row" }, tok, h("button", { class: "btn", onclick: async () => {
      if (!tok.value.trim()) return;
      msg.textContent = "Synchronisation…";
      try {
        const r = await syncWaniKani(tok.value.trim(), m => { msg.textContent = m; });
        msg.textContent = `${fmtInt(r.total)} mots WaniKani importés (${fmtInt(r.added)} nouveaux).`;
        tok.value = "";
      } catch (e) {
        msg.textContent = (e.message || "Échec") + " — si le navigateur bloque l'appel (c'est le cas dans la version hébergée sur Claude), utilise la méthode ci-dessous.";
      }
    } }, "Synchroniser")),
    h("details", { style: "margin-top:10px" }, h("summary", { text: "Méthode alternative : depuis wanikani.com" }),
      h("ol", { class: "small" }, h("li", { text: "Ouvre wanikani.com, puis la console du navigateur (F12)." }), h("li", { text: "Colle le script ci-dessous et valide : il te demande ton jeton et copie tes mots." }), h("li", { text: "Colle le résultat dans la zone ci-dessous." })),
      h("div", { class: "row" }, h("button", { class: "btn ghost", onclick: () => navigator.clipboard.writeText(WK_CONSOLE_SNIPPET).then(() => toast("Script copié.")) }, "Copier le script")),
      h("div", { style: "margin-top:8px" }, paste),
      h("button", { class: "btn alt", style: "margin-top:8px", onclick: () => {
        try { const j = JSON.parse(paste.value); const r = applyWaniKaniWords(j.vaibuWaniKani || j); msg.textContent = `${fmtInt(r.total)} mots importés (${fmtInt(r.added)} nouveaux).`; paste.value = ""; }
        catch { toast("Données illisibles."); }
      } }, "Importer")));
}

// =====================================================================
// BIBLIOTHÈQUE
// =====================================================================
function saveLib(lib) {
  try { localStorage.setItem("vaibu.lib", JSON.stringify(lib)); return true; } catch { toast("Stockage local plein : texte trop long."); return false; }
}

export async function viewBibliotheque(view) {
  const list = h("div", { class: "grid g2" }, h("p", { class: "mute", text: "Analyse des textes…" }));
  const libBox = h("div", { class: "grid", style: "gap:10px" });
  const title = h("input", { type: "text", id: "impTitle", placeholder: "Titre", "aria-label": "Titre du texte" });
  const ta = h("textarea", { id: "impText", placeholder: "Colle ici un texte japonais (article, chapitre de roman, page Wikipédia…)", "aria-label": "Texte à importer" });
  const file = h("input", { type: "file", accept: ".txt,.epub,text/plain,application/epub+zip", "aria-label": "Fichier .txt ou .epub" });
  const status = h("p", { class: "small mute" });
  file.addEventListener("change", async () => {
    const f = file.files[0]; if (!f) return;
    status.textContent = "Lecture du fichier…";
    try {
      const txt = f.name.endsWith(".epub") ? await readEpub(f) : await f.text();
      ta.value = txt.slice(0, 300000); title.value ||= f.name.replace(/\.(txt|epub)$/i, "");
      status.textContent = `${fmtInt(txt.length)} caractères extraits${txt.length > 300000 ? " (tronqué à 300 000)" : ""}.`;
    } catch (e) { status.textContent = "Impossible de lire ce fichier : " + e.message; }
  });
  const addBtn = h("button", { class: "btn", onclick: () => {
    const text = ta.value.trim(); if (!text) return;
    const lib = libraryTexts();
    lib.unshift({ id: "imp-" + Date.now().toString(36), title: title.value.trim() || text.slice(0, 16), genre: "importé", source: "import", text, added: Date.now() });
    if (saveLib(lib)) { ta.value = ""; title.value = ""; drawLib(); toast("Texte ajouté à la bibliothèque."); }
  } }, "Ajouter à ma bibliothèque");

  const drawLib = async () => {
    const lib = libraryTexts();
    libBox.replaceChildren(...(lib.length ? [] : [h("p", { class: "mute", text: "Aucun texte importé pour l'instant." })]));
    for (const t of lib) {
      const an = await analyze(t.text.slice(0, 20000));
      const st = textStats(an);
      const prep = h("div");
      const rt = state.readTexts[t.id];
      libBox.append(h("div", { class: "card" },
        h("div", { class: "row", style: "justify-content:space-between" },
          h("div", {}, h("h3", { lang: "ja", style: "font-family:var(--jp);margin:0", text: t.title }),
            h("div", { class: "small mute" }, `${fmtInt(t.text.length)} car. · ${paginate(t.text, state.settings.pageChars).length} pages · couverture ${pct(st.coverage)} (début du texte)`, rt ? ` · page ${rt.page + 1}` : "")),
          h("div", { class: "row" },
            h("button", { class: "btn alt", onclick: () => prepare(t, st, prep) }, "Préparer la lecture"),
            h("button", { class: "btn", onclick: () => { location.hash = "#lire"; startSession(document.getElementById("app"), { textId: t.id, n: state.settings.pagesPerSession }); } }, "Lire"),
            h("button", { class: "btn ghost", "aria-label": "Supprimer " + t.title, onclick: () => { saveLib(libraryTexts().filter(x => x.id !== t.id)); drawLib(); } }, "Supprimer"))),
        prep));
    }
  };

  view.replaceChildren(
    h("h1", { style: "font-size:38px", text: "Bibliothèque" }),
    h("p", { class: "mute", style: "max-width:70ch", text: "Des articles de Wikipédia réécrits à ton niveau, et d'autres textes libres, tous classés selon leur difficulté pour toi. Tu peux aussi importer tes propres textes (copier-coller, .txt, .epub ou un article Wikipédia) : Vaibū mesure leur difficulté et liste les mots à préparer." }),
    adaptedSection(view),
    realAvailable() ? realSection(view, "wiki") : h("section", { class: "card sect" }, h("h2", { text: "Catalogue de textes" }), corpusNotice()),
    booksSection(view),
    realAvailable() && !isHidden("ia") ? realSection(view, "ia") : "",
    realSection(view),
    h("section", { class: "card sect" }, h("h2", { text: "Importer un texte" }),
      h("div", { class: "grid", style: "gap:10px" }, title, ta, h("div", { class: "row" }, file, addBtn), status,
        h("p", { class: "small mute", text: "Les textes importés restent dans ce navigateur (non synchronisés). N'importe que des textes que tu as le droit d'utiliser." }),
        wikiImport(() => drawLib()))),
    h("section", { class: "sect" }, h("h2", { text: "Mes textes" }), libBox),
    realAvailable() ? "" : h("section", { class: "sect" }, h("h2", { text: "Textes de démo" }), h("p", { class: "small mute", text: "20 courts textes écrits par Claude pour tester l'app, du N5 au N1. Utiles surtout aux débutants, pour qui peu de textes réels conviennent." }), list));
  drawLib();
  if (realAvailable()) return; // les démos ne servent que tant que le catalogue n'est pas chargé
  const ranked = await rankTexts(corpus);
  ranked.sort((a, b) => b.t.level - a.t.level);
  list.replaceChildren(...ranked.map(r => textRow(r, view)));
}

// Livres entiers : œuvres Aozora classées sur l'ensemble du texte, à lire du début à la fin.
function booksSection(view) {
  if (!bookWorks().length) return "";
  const box = h("div", { class: "grid g2", style: "gap:10px" });
  let sort = "fit", genre = "all", q = "", shown = 12, len = "all";
  const more = h("button", { class: "btn ghost", style: "margin-top:10px", onclick: () => { shown += 12; draw(); } }, "Afficher plus");
  const pageChars = () => state.settings.pageChars || 450;
  const draw = () => {
    const target = targetCoverage();
    let rows = bookWorks().filter(b => (genre === "all" || b.wk.genre === genre) && (!q || b.wk.title.includes(q) || b.wk.author.includes(q)))
      .map(b => ({ b, st: bookStats(b) }))
      .filter(r => { const p = r.st.chars / pageChars(); return len === "all" || (len === "short" ? p <= 15 : len === "mid" ? p > 15 && p <= 60 : len === "long" ? p > 60 && p <= 300 : p > 300); });
    if (sort === "fit") rows.sort((a, b) => Math.abs(a.st.coverage - target) - Math.abs(b.st.coverage - target));
    else if (sort === "easy") rows.sort((a, b) => b.st.coverage - a.st.coverage);
    else if (sort === "short") rows.sort((a, b) => a.st.chars - b.st.chars);
    else rows.sort((a, b) => b.st.chars - a.st.chars);
    box.replaceChildren(...rows.slice(0, shown).map(r => bookRow(r, view)));
    more.hidden = rows.length <= shown;
    if (!rows.length) box.append(h("p", { class: "mute", text: "Aucun livre ne correspond." }));
  };
  const sel = (label, opts, fn) => h("select", { "aria-label": label, onchange: e => { fn(e.target.value); shown = 12; draw(); } }, opts.map(([v, l]) => h("option", { value: v, text: l })));
  const genres = [...new Set(bookWorks().map(b => b.wk.genre))];
  const sec = h("section", { class: "sect" }, h("h2", { text: "Livres entiers" }),
    h("p", { class: "small mute", text: `${fmtInt(bookWorks().length)} œuvres d'Aozora Bunko (domaine public), à lire du début à la fin. La difficulté est calculée sur tout le livre ; « Difficulté par partie » montre comment elle évolue au fil du texte, avec les mots que tu connais. Ta progression est gardée d'une session à l'autre.` }),
    h("div", { class: "row", style: "margin-bottom:10px" },
      sel("Tri", [["fit", "Les mieux adaptés à mon niveau"], ["easy", "Les plus faciles"], ["short", "Les plus courts"], ["long", "Les plus longs"]], v => { sort = v; }),
      sel("Longueur", [["all", "Toutes longueurs"], ["short", "Courts (≤ 15 pages)"], ["mid", "Moyens (15 à 60 pages)"], ["long", "Longs (60 à 300 pages)"], ["xl", "Très longs (> 300 pages)"]], v => { len = v; }),
      sel("Genre", [["all", "Tous les genres"], ...genres.map(g => [g, g])], v => { genre = v; }),
      h("input", { type: "text", placeholder: "Titre ou auteur", "aria-label": "Chercher un livre", oninput: debounce(e => { q = e.target.value.trim(); shown = 12; draw(); }, 300) })),
    box, more);
  draw();
  return sec;
}

function bookRow(r, view) {
  const { b, st } = r;
  const w = b.wk, n = b.n;
  const prog = state.workProgress?.[w.id];
  const next = prog ? Math.min(prog.next, n - 1) : 0;
  const done = prog && prog.next >= n;
  const pc = state.settings.pageChars || 450;
  const pages = Math.max(1, Math.round(st.chars / pc));
  const start = k => { location.hash = "#lire"; startSession(document.getElementById("app"), { textId: k ? `${w.id}~${k}` : w.id, n: state.settings.pagesPerSession }); };
  const curveBox = h("div");
  const showCurve = async () => {
    curveBox.replaceChildren(h("p", { class: "small mute", text: "Calcul…" }));
    await loadBookDetail(w.id);
    const c = bookCurve(w.id);
    if (!c) { curveBox.replaceChildren(h("p", { class: "small mute", text: "Détail indisponible." })); return; }
    const target = targetCoverage();
    let at = 0;
    curveBox.replaceChildren(
      h("div", { style: "display:flex;align-items:flex-end;gap:2px;height:56px;margin-top:8px", "aria-label": "Couverture par partie" },
        ...c.map((x, i) => {
          const hgt = Math.max(4, Math.round((x.coverage - 0.7) / 0.3 * 56));
          const col = x.coverage >= target ? "var(--ai)" : x.coverage >= target - 0.04 ? "#c9a227" : "var(--shu)";
          return h("div", { title: `Partie ${i + 1} : ${pct(x.coverage)} connus, ${x.fresh} mots nouveaux`, style: `flex:1;min-width:2px;height:${Math.min(56, hgt)}px;background:${col};border-radius:2px;opacity:${i < next ? 0.45 : 1}` });
        })),
      h("p", { class: "small mute", text: (() => {
        const first = c.slice(0, Math.max(1, Math.ceil(c.length / 4))), last = c.slice(-Math.max(1, Math.ceil(c.length / 4)));
        const avg = a => a.reduce((s, x) => s + x.coverage, 0) / a.length;
        const fresh = c.reduce((s, x) => s + x.fresh, 0);
        return `Début : ${pct(avg(first))} connus · fin : ${pct(avg(last))} · ${fmtInt(fresh)} mots nouveaux en tout, dont ${fmtInt(c.slice(0, Math.ceil(c.length / 4)).reduce((s, x) => s + x.fresh, 0))} dans le premier quart. Bleu : à ton niveau · jaune : un peu dense · rouge : difficile.`;
      })() }));
  };
  return h("div", { class: "rt" },
    h("div", {}, h("h3", { lang: "ja", text: w.title }),
      h("div", { class: "small mute", text: `${w.author} · ${w.genre} · ≈ ${fmtInt(pages)} pages · ${pct(st.coverage)} connus en moyenne · ≈ ${fmtInt(st.newWords)} mots nouveaux sur tout le livre${prog ? (done ? " · terminé" : ` · en cours (partie ${next + 1}/${n})`) : ""}` }),
      n > 1 ? h("button", { class: "chip", style: "margin-top:6px", onclick: e => { e.target.remove(); showCurve(); } }, "Difficulté par partie") : null,
      curveBox),
    h("div", { class: "row", style: "gap:6px" },
      prog && !done ? h("button", { class: "btn alt", onclick: () => start(next) }, "Reprendre") : null,
      h("button", { class: prog && !done ? "btn ghost" : "btn alt", onclick: () => start(0) }, prog ? "Recommencer" : "Commencer")));
}

// Tant que le catalogue n'est pas là : dire s'il arrive ou s'il a échoué, au lieu de ne montrer que les démos.
function corpusNotice() {
  if (corpusState() !== "err") return h("p", { class: "mute", role: "status", text: "Chargement du catalogue de textes (4 Mo)… Les autres textes arrivent dans quelques secondes." });
  return h("div", { role: "alert" }, h("p", { text: "Le catalogue de textes n'a pas pu être téléchargé. Seuls les 20 textes de démo sont disponibles pour l'instant." }),
    h("button", { class: "btn", onclick: () => dispatchEvent(new Event("vaibu:retry")) }, "Réessayer"));
}

// Articles Wikipédia réécrits en quatre niveaux, plus l'original : une ligne par article, la version conseillée ouverte par défaut.
function adaptedSection(view) {
  const arts = adaptedArticles();
  if (!arts.length) return "";
  const open = id => { location.hash = "#lire"; startSession(document.getElementById("app"), { textId: id, n: state.settings.pagesPerSession }); };
  const rows = arts.map(vs => { const best = bestVersion(vs); return { vs, best, w: work(best), st: segStats(best), done: adaptDone(vs), fit: fitScore(segStats(best)) + vocabBonus(best.id) }; });
  const STEP = 12, box = h("div", { class: "grid g2", style: "gap:10px" });
  let cat = "all", q = "", order = "fit", shown = STEP;
  const nRes = h("p", { class: "small mute", role: "status", style: "margin:0 0 10px" });
  const more = h("button", { class: "btn ghost", style: "margin-top:10px", onclick: () => { shown += STEP; draw(); } }, "Afficher plus");
  const row = r => h("div", { class: "rt" },
    h("div", {}, h("h3", {}, h("span", { lang: "ja", text: r.w.title }), r.w.fr ? h("span", { class: "small mute", style: "font-weight:400;margin-left:8px", text: r.w.fr }) : null),
      h("div", { class: "small mute", text: `${wikiCatLabel(r.w.wcat)} · ${pct(r.st.coverage)} de mots connus en ${adaptLabel(r.best.id) === "Original" ? "version originale" : adaptLabel(r.best.id)}${r.done ? " · lu" : ""}` }), r.done ? null : reasonLines(r.best.id),
      h("div", { class: "row", role: "group", "aria-label": `Versions de ${r.w.title}`, style: "gap:6px;margin-top:6px" }, r.vs.map(s => h("button", { class: "chip pick", style: "min-height:36px" + (s === r.best ? ";border-color:var(--ai);font-weight:700" : ""), "aria-label": `Lire en version ${adaptLabel(s.id)}`, onclick: () => open(s.id) }, adaptLabel(s.id) + (s === r.best ? " (conseillé pour toi)" : ""))))),
    h("button", { class: "btn alt", onclick: () => open(r.best.id) }, "Lire"));
  const draw = () => {
    const k = q.toLowerCase();
    const l = rows.filter(r => (cat === "all" || r.w.theme === cat) && (!k || r.w.title.includes(q) || r.w.fr.toLowerCase().includes(k)));
    if (order === "fit") l.sort((a, b) => a.done - b.done || b.fit - a.fit);
    else if (order === "easy") l.sort((a, b) => segNeed(a.vs[0]) - segNeed(b.vs[0]));
    else l.sort((a, b) => (b.best.links || 0) - (a.best.links || 0));
    box.replaceChildren(...l.slice(0, shown).map(row)); more.hidden = l.length <= shown;
    nRes.textContent = `${fmtInt(l.length)} article${l.length > 1 ? "s" : ""}`;
    if (!l.length) box.append(h("p", { class: "mute", text: "Aucun article ne correspond." }));
  };
  const pick = (label, opts, fn) => h("select", { "aria-label": label, onchange: e => { fn(e.target.value); shown = STEP; draw(); } }, opts.map(([v, l]) => h("option", { value: v, text: l })));
  const has = new Set(rows.map(r => r.w.theme));
  draw();
  return h("section", { class: "sect", id: "wikipedia-adapte" }, h("h2", { text: `Wikipédia à ton niveau (${fmtInt(arts.length)} articles)` }),
    h("p", { class: "small mute", text: "Des articles entiers du Wikipédia japonais, avec leurs images, réécrits par Claude de N5 à N2. Le dernier palier est l'article original. « Lire » ouvre la version la plus proche de ton vocabulaire ; tu peux en changer à tout moment." }),
    h("div", { class: "row", style: "margin-bottom:10px" }, pick("Sujet", [["all", "Tous les sujets"], ...THEMES.filter(([k]) => has.has(k))], v => { cat = v; }),
      pick("Tri", [["fit", "Les plus utiles pour mon vocabulaire"], ["easy", "Les plus faciles"], ["known", "Les plus consultés"]], v => { order = v; }),
      h("input", { type: "text", placeholder: "Titre, en japonais ou en français", "aria-label": "Chercher un article adapté", oninput: debounce(e => { q = e.target.value.trim(); shown = STEP; draw(); }, 300) })), nRes, box, more);
}

// mode "ia" : textes écrits pour Vaibū ; "wiki" : articles Wikipédia, par rubrique ; "real" : tout le reste
function realSection(view, mode = "real") {
  const ia = mode === "ia", wiki = mode === "wiki";
  const mine = w => (w.src === "wikif" ? "wikif" : w.src === "ia" ? "ia" : w.src === "wikipedia" ? "wiki" : "real") === mode;
  if (!realAvailable()) return ia ? h("section", { class: "card sect" }, h("h2", { text: "Catalogue de textes" }), corpusNotice()) : "";
  const ri = realIndex();
  const segs = allSegs().filter(s => mine(work(s))), works = allWorks().filter(mine);
  const STEP = ia || wiki ? 12 : 40;
  const box = h("div", { class: "grid g2", style: "gap:10px" });
  const nRes = h("p", { class: "small mute", role: "status", style: "margin:0 0 10px" });
  let src = "all", q = "", band = "fit", shown = STEP, theme = "all", cat = "all";
  const more = h("button", { class: "btn ghost", style: "margin-top:10px", onclick: () => { shown += STEP; draw(); } }, "Afficher plus");
  const draw = () => {
    let rows = segs.filter(s => s.i === 0 || (state.workProgress?.[work(s).id]?.next === s.i));
    rows = rows.filter(s => { const w = work(s); return (src === "all" || w.src === src || w.genre === src) && (theme === "all" || segTheme(s) === theme) && (cat === "all" || w.wcat === cat || "*" + w.theme === cat) && (!q || w.title.includes(q) || w.author.includes(q) || (w.genre || "").includes(q)); })
      .map(seg => ({ kind: "real", seg, st: segStats(seg) }));
    const target = targetCoverage();
    if (band === "fit") rows.sort((a, b) => Math.abs(a.st.coverage - target) - Math.abs(b.st.coverage - target));
    else if (band === "easy") rows.sort((a, b) => b.st.coverage - a.st.coverage);
    else if (band === "hard") rows.sort((a, b) => a.st.coverage - b.st.coverage);
    else rows.sort((a, b) => (b.seg.links || 0) - (a.seg.links || 0));
    box.replaceChildren(...rows.slice(0, shown).map(r => textRow(r, view)));
    more.hidden = rows.length <= shown;
    nRes.textContent = `${fmtInt(rows.length)} texte${rows.length > 1 ? "s" : ""} · ${fmtInt(Math.min(shown, rows.length))} affiché${Math.min(shown, rows.length) > 1 ? "s" : ""}`;
    if (!rows.length) box.append(h("p", { class: "mute", text: "Aucun texte ne correspond." }));
  };
  const genres = [...new Set(works.filter(w => w.src === "aozora").map(w => w.genre))];
  const sel = (label, opts, fn) => h("select", { "aria-label": label, onchange: e => { fn(e.target.value); shown = STEP; draw(); } }, opts.map(([v, l]) => h("option", { value: v, text: l })));
  const cnt = s => works.filter(w => w.src === s).length;
  const search = h("input", { type: "text", placeholder: ia ? "Chercher un titre (ex. 猫, 月)" : "Titre, auteur ou thème (ex. 寿司, 猫, 宇宙)", "aria-label": ia ? "Chercher un texte Vaibū" : "Chercher un titre, un auteur ou un thème", oninput: debounce(e => { q = e.target.value.trim(); shown = STEP; draw(); }, 300) });
  const present = new Set(works.map(w => w.theme));
  const topic = sel("Sujet", [["all", "Tous les sujets"], ...THEMES.filter(([k]) => present.has(k))], v => { theme = v; });
  const order = sel("Tri", [["fit", "Les mieux adaptés à mon niveau"], ["easy", "Les plus faciles"], ["hard", "Les plus difficiles"], ...(ia ? [] : [["popular", "Les sujets les plus connus"]])], v => { band = v; });
  if (ia) {
    const sec = h("section", { class: "sect", id: "textes-vaibu" }, h("h2", { text: `Écrits pour Vaibū (${fmtInt(works.length)} textes)` }),
      h("p", { class: "small mute", text: "Histoires, articles, dialogues et essais courts écrits par Claude, du niveau débutant au N1. C'est ici que tu trouveras le plus de choix avant 3 000 mots connus." }),
      h("div", { class: "row", style: "margin-bottom:10px" }, topic, order, search), nRes, box, more);
    draw();
    return sec;
  }
  if (wiki) {
    const n = {}; for (const w of works) { n[w.wcat] = (n[w.wcat] || 0) + 1; n["*" + w.theme] = (n["*" + w.theme] || 0) + 1; }
    const opt = (v, l) => h("option", { value: v, text: `${l} (${fmtInt(n[v] || 0)})` });
    const cats = h("select", { "aria-label": "Catégorie", onchange: e => { cat = e.target.value; shown = STEP; draw(); } }, h("option", { value: "all", text: "Toutes les catégories" }),
      THEMES.filter(([k]) => n["*" + k]).map(([k, l]) => { const sub = WIKI_CATS.filter(c => c[1] === k && n[c[0]]);
        return h("optgroup", { label: l }, sub.length > 1 ? opt("*" + k, `${l} : tout`) : null, sub.map(c => opt(c[0], c[2]))); }));
    search.placeholder = "Titre ou catégorie (ex. 猫, 映画)"; search.setAttribute("aria-label", "Chercher un article Wikipédia");
    const sec = h("section", { class: "sect", id: "articles-wikipedia" }, h("h2", { text: `Articles Wikipédia (${fmtInt(works.length)})` }),
      h("p", { class: "small mute", text: "De vrais articles du Wikipédia japonais, rangés par catégorie. Difficiles : N1 pour la plupart, quelques-uns N2. Trie par « Les plus faciles » pour commencer." }),
      h("div", { class: "row", style: "margin-bottom:10px" }, cats, order, search), nRes, box, more);
    draw();
    return sec;
  }
  const sec = h("section", { class: "sect" }, h("h2", { text: "Autres textes réels" }),
    h("p", { class: "small mute", text: `${isHidden("aozora") ? "" : `${fmtInt(cnt("aozora"))} œuvres d'Aozora Bunko (domaine public), `}${fmtInt(cnt("wikinews"))} dépêches Wikinews, ${fmtInt(cnt("globalvoices"))} articles Global Voices, ${fmtInt(cnt("osaka"))} pages en やさしい日本語 de la ville d'Osaka, ${fmtInt(cnt("wikivoyage") + cnt("wikibooks") + cnt("wikiversity"))} pages Wikivoyage, Wikibooks et Wikiversity, tous sous licence libre.${ri ? ` Corpus construit le ${new Date(ri.built).toLocaleDateString("fr-FR")}.` : ""}` }),
    h("div", { class: "row", style: "margin-bottom:10px" },
      sel("Source", [["all", "Toutes les sources"], ["wikinews", "Wikinews"], ["globalvoices", "Global Voices (actualité)"], ["osaka", "やさしい日本語 (ville d'Osaka)"], ["wikivoyage", "Wikivoyage (voyage)"], ["wikibooks", "Wikibooks (manuels)"], ["wikiversity", "Wikiversity (cours)"], ...genres.map(g => [g, "Aozora · " + g])], v => { src = v; }),
      topic, order, search), nRes,
    box, more);
  draw();
  return sec;
}

// Import d'un article Wikipédia à la demande (fonctionne en local : l'API Wikipédia accepte les appels navigateur).
function wikiImport(onAdded) {
  const inp = h("input", { type: "text", placeholder: "Titre d'un article (ex. 富士山)", "aria-label": "Titre d'un article Wikipédia" });
  const msg = h("span", { class: "small mute" });
  const go = async () => {
    const title = inp.value.trim(); if (!title) return;
    msg.textContent = "Récupération…";
    try {
      const u = "https://ja.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&origin=*&redirects=1&prop=extracts|info&inprop=url&explaintext=1&exsectionformat=plain&titles=" + encodeURIComponent(title);
      const j = await (await fetch(u)).json();
      const p = j.query.pages[0];
      if (p.missing) throw new Error("article introuvable");
      const text = cleanWikiText(p.extract || "");
      const lib = libraryTexts();
      lib.unshift({ id: "wp-" + Date.now().toString(36), title: p.title, genre: "Wikipédia", source: "import", text, added: Date.now(), url: p.fullurl, license: "Wikipédia · CC BY-SA 4.0", author: "Wikipédia (contributeurs)" });
      if (saveLib(lib)) { msg.textContent = `« ${p.title} » ajouté (${fmtInt(text.length)} caractères).`; inp.value = ""; onAdded(); }
    } catch (e) {
      msg.textContent = e.message === "article introuvable" ? "Article introuvable." : "Impossible de joindre Wikipédia d'ici (c'est le cas dans la version hébergée sur Claude) : utilise la version locale, ou copie-colle le texte de l'article.";
    }
  };
  return h("div", {}, h("h3", { text: "Depuis Wikipédia" }), h("div", { class: "row" }, inp, h("button", { class: "btn alt", onclick: go }, "Importer l'article")), msg);
}
function cleanWikiText(text) {
  const out = [];
  for (const l0 of text.split("\n")) {
    const l = l0.trim();
    if (/^(脚注|注釈|出典|参考文献|関連項目|外部リンク|関連文献|参考資料)$/.test(l)) break;
    if (!l || (!/[。！？]$/.test(l) && l.length < 40)) continue;
    out.push(l);
  }
  return out.join("\n");
}

function prepare(t, st, box) {
  // Mots inconnus les plus fréquents du texte entier, triés par nombre d'occurrences
  analyze(t.text.slice(0, 60000)).then(an => {
    const counts = new Map();
    for (const tok of an.tokens) if (tok.content && !tok.proper && pKnown(tok) < 0.5) {
      const c = counts.get(tok.key) || { n: 0, tok }; c.n++; counts.set(tok.key, c);
    }
    const top = [...counts.values()].sort((a, b) => b.n - a.n).slice(0, 25);
    box.replaceChildren(h("h4", { text: "Mots inconnus les plus utiles pour ce texte" }),
      h("div", { class: "row" }, top.map(({ n, tok }) => h("button", { class: "chip", title: tok.entry ? gloss1(tok.entry) : "", onclick: e => {
        const w = word(tok.key, true); w.s = "learn"; w.manual = true; w.prio = Date.now();
        const sIdx = tok.sent; w.ctx = (an.sentences[sIdx] || "").trim().slice(0, 90);
        ensureCard(w); touchWord(tok.key); e.currentTarget.disabled = true;
      } }, h("span", { lang: "ja", text: tok.key }), h("span", { class: "mute", text: `×${n}` })))),
      h("p", { class: "small mute", text: "Clique pour ajouter un mot à tes révisions avant de lire." }));
  });
}

async function readEpub(f) {
  if (!window.JSZip) await new Promise((res, rej) => { const s = h("script", { src: "https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js" }); s.onload = res; s.onerror = () => rej(new Error("JSZip indisponible")); document.head.append(s); });
  const zip = await window.JSZip.loadAsync(f);
  const container = await zip.file("META-INF/container.xml")?.async("string");
  const opfPath = container?.match(/full-path="([^"]+)"/)?.[1];
  if (!opfPath) throw new Error("epub sans container.xml");
  const opf = new DOMParser().parseFromString(await zip.file(opfPath).async("string"), "application/xml");
  const base = opfPath.includes("/") ? opfPath.slice(0, opfPath.lastIndexOf("/") + 1) : "";
  const items = {};
  opf.querySelectorAll("manifest > item").forEach(i => { items[i.getAttribute("id")] = i.getAttribute("href"); });
  const out = [];
  for (const ref of opf.querySelectorAll("spine > itemref")) {
    const href = items[ref.getAttribute("idref")];
    const zf = href && zip.file(decodeURIComponent(base + href));
    if (!zf) continue;
    const doc = new DOMParser().parseFromString(await zf.async("string"), "application/xhtml+xml");
    doc.querySelectorAll("rt, rp, script, style").forEach(n => n.remove());
    doc.querySelectorAll("p, div, br, h1, h2, h3, li").forEach(n => n.append("\n"));
    out.push((doc.body?.textContent || "").replace(/[ \t\u3000]+\n/g, "\n").replace(/\n{2,}/g, "\n").trim());
  }
  return out.filter(Boolean).join("\n");
}

// =====================================================================
// RÉGLAGES
// =====================================================================
export function viewReglages(view) {
  const S = state.settings;
  const set = (k, v) => { S[k] = v; touchCore(); };
  const sel = (id, k, opts) => h("select", { id, onchange: e => set(k, isNaN(+e.target.value) ? e.target.value : +e.target.value) }, opts.map(([v, l]) => h("option", { value: v, selected: S[k] === v, text: l })));
  const range = (id, k, min, max, step, fmt) => {
    const out = h("b", { text: fmt(S[k]) });
    return h("label", { class: "f" }, h("span", {}, h("span", { text: labels[k] + " : " }), out),
      h("input", { type: "range", id, min, max, step, value: S[k], oninput: e => { out.textContent = fmt(+e.target.value); set(k, +e.target.value); } }));
  };
  const labels = { dailyGoal: "Objectif quotidien", retention: "Rétention visée (FSRS)", lookupThreshold: "Recherches avant « prioritaire »", pageChars: "Longueur d'une page", fontSize: "Taille du texte", learnedDays: "Stabilité pour « acquis »" };
  const chk = (id, k, label) => h("label", { style: "display:grid;grid-template-columns:22px 1fr;gap:10px;align-items:start" }, h("input", { type: "checkbox", id, checked: S[k], onchange: e => set(k, e.target.checked), style: "width:20px;height:20px;margin-top:3px" }), h("span", { text: label }));
  const status = getSyncStatus();
  view.replaceChildren(
    h("h1", { style: "font-size:38px", text: "Réglages" }),
    accountCard(),
    h("div", { class: "grid g2" },
      h("section", { class: "card grid", style: "gap:14px" }, h("h2", { text: "Lecture" }),
        h("label", { class: "f" }, "Dictionnaire", sel("sLookup", "lookupMode", [["hover", "Au survol (souris)"], ["click", "Au clic / toucher"]])),
        h("label", { class: "f" }, "Furigana", sel("sFuri", "furigana", [["auto", "Automatiques (mots probablement inconnus)"], ["always", "Toujours"], ["never", "Jamais"]])),
        h("label", { class: "f" }, "Police du texte", sel("sFamily", "font", [["mincho", "Mincho (style livre)"], ["gothic", "Gothique (style écran, plus lisible en petit)"]])),
        range("sFont", "fontSize", 16, 34, 1, v => v + " px"),
        range("sChars", "pageChars", 200, 900, 50, v => `${v} caractères`),
        range("sGoal", "dailyGoal", 5, 90, 5, v => `${v} min`),
        chk("sVert", "vertical", "Texte vertical (tategaki)"),
        chk("sResume", "autoResume", "Chaque session reprend d'abord le livre ou l'article en cours"),
        h("fieldset", { style: "border:1px solid var(--line);border-radius:12px;padding:10px 14px;margin:0" }, h("legend", { class: "small", text: "Sources proposées dans les sessions" }),
          [["aozora", "Littérature du domaine public (Aozora Bunko)"], ["wikipedia", "Articles Wikipédia"], ["wikinews", "Dépêches Wikinews"], ["globalvoices", "Actualité internationale (Global Voices)"], ["osaka", "Informations pratiques en やさしい日本語 (ville d'Osaka)"], ["wikif", "Articles Wikipédia adaptés à ton niveau"], ["ia", "Histoires et textes originaux écrits par Claude"], ["wikivoyage", "Guides de voyage (Wikivoyage)"], ["wikibooks", "Manuels scolaires et pratiques (Wikibooks)"], ["wikiversity", "Cours (Wikiversity)"], ["demo", "Textes de démo"]].filter(([k]) => !isHidden(k)).map(([k, l]) =>
            h("label", { style: "display:grid;grid-template-columns:22px 1fr;gap:8px;padding:3px 0;font-size:14px" },
              h("input", { type: "checkbox", checked: S.sources?.[k] !== false, style: "width:18px;height:18px", onchange: e => { S.sources = { ...S.sources, [k]: e.target.checked }; touchCore(); } }), h("span", { text: l }))))),
      h("section", { class: "card grid", style: "gap:14px" }, h("h2", { text: "Répétition espacée" }),
        chk("sSrs", "hiddenSrs", "SRS intégré activé (décoche si tu utilises ton propre combo Yomitan + Anki)"),
        range("sRet", "retention", 0.8, 0.97, 0.01, v => pct(v)),
        range("sThr", "lookupThreshold", 1, 6, 1, v => `${v}`),
        range("sLearned", "learnedDays", 21, 120, 1, v => `${v} jours`),
        h("p", { class: "small mute", text: "Rétention plus haute = révisions plus fréquentes. FSRS-6 (ts-fsrs 5.4.2), paramètres par défaut." }))),
    h("section", { class: "card sect grid", style: "gap:12px" }, h("h2", { text: "Données" }),
      h("p", { class: "small mute", text: status === "ok" || status === "loaded" ? "Ta progression est synchronisée avec ton compte Claude : tu la retrouves sur tes autres appareils." : status === "err" ? "La synchronisation a échoué ; tes données restent dans ce navigateur." : "Tes données sont enregistrées dans ce navigateur." }),
      h("div", { class: "row" },
        h("button", { class: "btn alt", onclick: () => saveFile("vaibu-sauvegarde.json", JSON.stringify(state), "application/json") }, "Exporter mes données (JSON)"),
        h("label", { class: "btn ghost", style: "display:inline-flex;align-items:center" }, "Importer une sauvegarde", h("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: async e => {
          try { const j = JSON.parse(await e.target.files[0].text()); if (!j.words || !j.profile) throw 0; importState(j); toast("Sauvegarde importée."); } catch { toast("Fichier invalide."); }
        } })),
        h("button", { class: "btn shu", onclick: () => confirmReset() }, "Réinitialiser ma progression"))),
    h("section", { class: "sect small mute" }, h("h2", { text: "Sources et licences" }),
      h("p", {}, "Dictionnaire : JMdict et KANJIDIC2 © EDRDG, licence CC BY-SA 4.0 (sous-ensemble des mots courants, sens en anglais ; sens des kanji en français quand disponibles). Analyse morphologique : kuromoji.js + IPADIC (Apache 2.0). Répétition espacée : ts-fsrs (MIT). Listes JLPT : open-anki-jlpt-decks (MIT, non officielles). Lisibilité : formule de Lee & Hasebe (jReadability), kango/wago approximés.")));
}

function confirmReset() {
  dlg(close => {
    const inp = h("input", { type: "text", placeholder: "RESET", "aria-label": "Tape RESET pour confirmer" });
    return [h("h2", { text: "Réinitialiser la progression ?" }),
      h("p", { text: "Mots connus, cartes FSRS, historique et niveau estimé seront effacés (sur tous tes appareils synchronisés). Tes réglages et ta bibliothèque sont conservés. Exporte d'abord tes données si tu veux pouvoir revenir en arrière." }),
      h("p", { class: "small", text: "Tape RESET pour confirmer." }), inp,
      h("div", { class: "row", style: "margin-top:14px" }, h("button", { class: "btn ghost", onclick: close }, "Annuler"),
        h("button", { class: "btn shu", onclick: () => { if (inp.value.trim() !== "RESET") return toast("Tape RESET pour confirmer."); resetAll(); close(); toast("Progression réinitialisée."); location.hash = "#lire"; } }, "Réinitialiser"))];
  });
}

// =====================================================================
// PREMIER LANCEMENT
// =====================================================================
export function onboarding() {
  dlg(close => {
    const q = currentQ();
    const sum = h("div");
    const draw = () => sum.replaceChildren(priorSummary(profilePrior(q)));
    const form = profileForm(q, nq => { Object.assign(q, nq); draw(); });
    draw();
    const finish = goTest => {
      applyProfile(q);
      state.profile.onboarded = true; touchCore();
      close();
      location.hash = goTest ? "#niveau" : "#lire";
      if (goTest) setTimeout(() => document.querySelector("#app .btn.shu")?.click(), 80);
    };
    return [h("h2", { style: "font-size:28px", text: "Bienvenue sur Vaibū" }),
      h("p", { text: "Vaibū te propose chaque jour 1 à 5 pages de japonais calibrées pour toi : presque tout est compréhensible, avec une seule nouveauté par phrase. Quelques questions pour estimer ton point de départ (toutes facultatives) :" }),
      form, h("div", { style: "margin-top:14px" }, sum),
      h("div", { class: "row", style: "margin-top:16px" }, h("button", { class: "btn shu", onclick: () => finish(true) }, "Affiner avec le test (≈ 3 min)"), h("button", { class: "btn ghost", onclick: () => finish(false) }, "Commencer à lire"))];
  });
}


// ---------- Compte (site hébergé) ----------
export function accountCard() {
  if (!accountsEnabled()) return "";
  const email = getAccountEmail();
  if (email) {
    return h("section", { class: "card", id: "account", style: "margin-bottom:16px;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between" },
      h("div", {}, h("h2", { text: "Compte" }), h("p", { class: "small", text: `Connecté : ${email} · ta progression est sauvegardée en ligne et suit ton compte sur tous tes appareils.` })),
      h("button", { class: "btn", text: "Se déconnecter", onclick: async () => {
        await logoutReset(); await signOut(); toast("Déconnecté"); location.hash = "#lire"; location.reload();
      } }));
  }
  const mail = h("input", { type: "email", id: "accMail", autocomplete: "email", placeholder: "e-mail", style: "min-height:44px;font-size:16px" });
  const pass = h("input", { type: "password", id: "accPass", autocomplete: "current-password", placeholder: "mot de passe (6 caractères min.)", style: "min-height:44px;font-size:16px" });
  const msg = h("p", { class: "small", role: "status" });
  const go = fn => async e => {
    e.preventDefault();
    const em = mail.value.trim(), pw = pass.value;
    if (!em || !pw) { msg.textContent = "Indique un e-mail et un mot de passe."; return; }
    msg.textContent = "…";
    try { await fn(em, pw); await initSync(); toast("Connecté : progression synchronisée"); location.reload(); }
    catch (err) { msg.textContent = err.message; }
  };
  return h("section", { class: "card", id: "account", style: "margin-bottom:16px" },
    h("h2", { text: "Compte" }),
    h("p", { class: "small", text: "Sans compte, ta progression reste dans ce navigateur seulement. Avec un compte, elle est sauvegardée en ligne et retrouvée sur tous tes appareils. Ce que tu as déjà fait ici est repris dans le compte à la première connexion." }),
    h("form", { style: "display:grid;gap:10px;max-width:420px;margin-top:10px", onsubmit: go(signIn) },
      mail, pass,
      h("div", { style: "display:flex;gap:10px;flex-wrap:wrap" },
        h("button", { class: "btn primary", type: "submit", text: "Se connecter" }),
        h("button", { class: "btn", type: "button", text: "Créer un compte", onclick: go(signUp) })),
      msg));
}
