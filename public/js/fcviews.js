// Écrans des flashcards : paquets, révision, liste des cartes, éditeur, import/export Anki, liaison Yomitan.
import { h, $, fmtInt, pct, toast, debounce, clamp } from "./util.js";
import { state, touchCore, word, touchWord, getAccountEmail } from "./store.js";
import { accountsEnabled } from "./account.js";
import { setTheta } from "./model.js";
import { relDay, speak, canSpeak } from "./reader.js";
import { FC, DECK0, MODEL0, DEFAULT_CFG, onFc, decks, deckName, deckCounts, dueTotal, ensureDeck, renameDeck, deleteDeck, touchMeta, touchNote, deleteNote, addNote, genCards, studySession, answer, undoAnswer, previewCard, cardR, setSuspended, bury, forget, keyOfNote, wordField, matureWords, getMedia, subtree, syncFc, yomitanKey, yomitanStatus, yomitanRevoke } from "./fc.js";
import { renderCard, cardDocument, soundsIn, stripHtml } from "./fcrender.js";

const isDark = () => { const c = getComputedStyle(document.body).backgroundColor.match(/[\d.]+/g).map(Number); return c[0] + c[1] + c[2] < 380; };
const STYLE = `
.fctabs{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;margin:0 0 18px}.fctabs::-webkit-scrollbar{display:none}
.fctabs button{flex:none;border:0;background:none;padding:10px 14px;min-height:44px;border-radius:10px;font-weight:500;color:var(--mute)}
.fctabs button[aria-selected=true]{background:var(--aiS);color:var(--ai);font-weight:700}
.dk{display:grid;grid-template-columns:minmax(0,1fr) 52px 52px 52px 44px;align-items:center;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}
.dk>span{text-align:right;padding-right:6px}.dk.hd{font-size:12px;color:var(--mute)}.dk.hd>:first-child{text-align:left}
.dk .nm{border:0;background:none;text-align:left;padding:13px 6px 13px 0;min-height:48px;font-weight:700;overflow-wrap:anywhere}.dk .nm:hover{color:var(--ai)}.dk .nm.sub{font-weight:500}
.dk .more{border:0;background:none;min-height:44px;font-size:20px;color:var(--mute)}
.cn{color:#2a6fdb}.cl{color:var(--shu)}.cr{color:var(--ok)}.zero{color:var(--mute);opacity:.45}
@media(max-width:480px){.dk{grid-template-columns:minmax(0,1fr) 40px 40px 40px 40px}}
.fcframe{width:100%;border:0;display:block;min-height:120px;background:transparent}
.fccard{border:1px solid var(--line);border-radius:16px;background:var(--bg);overflow:hidden}
.fcbar{position:sticky;bottom:0;background:var(--bg);padding:12px 0 max(12px,env(safe-area-inset-bottom));display:flex;gap:8px;justify-content:center;z-index:5}
.fcbar .btn{flex:1;max-width:220px;padding:8px 6px;line-height:1.25}.fcbar small{display:block;font-weight:500;opacity:.85;font-size:12px}
.fcbar .g1{background:var(--shu);color:#fff}.fcbar .g2{background:var(--panel);color:var(--ink);border:1px solid var(--line)}.fcbar .g3{background:var(--ok);color:light-dark(#fff,#0e1320)}.fcbar .g4{background:var(--aiS);color:var(--ai)}
.fchead{display:flex;justify-content:space-between;gap:10px;align-items:center;margin-bottom:10px;flex-wrap:wrap}
@media(max-width:700px){.fccard{min-height:46vh}}
.lnk{border:0;background:none;color:var(--mute);text-decoration:underline;min-height:40px;padding:6px}
.nt td{cursor:pointer}.nt .sel{width:34px}.nt td:nth-child(2){font-family:var(--jp);font-size:17px}
.steps{padding-left:20px;display:grid;gap:12px}.steps li::marker{font-weight:700;color:var(--ai)}
.cp{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:6px}.cp code{background:var(--panel);padding:10px 12px;border-radius:8px;overflow-wrap:anywhere;font-size:14px;flex:1 1 260px}
.tog{display:grid;grid-template-columns:22px 1fr;gap:10px;align-items:start}.tog input{width:20px;height:20px;margin:2px 0 0}
dialog.wide{max-width:min(860px,96vw);width:860px}
dialog h2{margin-right:20px}`;

// Délai court pour les boutons de réponse
const short = ms => { const m = ms / 6e4, d = ms / 864e5; return m < 1.5 ? "1 min" : m < 60 ? Math.round(m) + " min" : d < 0.9 ? Math.round(m / 60) + " h" : d < 31 ? Math.max(1, Math.round(d)) + " j" : d < 365 ? Math.round(d / 30.4) + " mois" : (d / 365).toFixed(1).replace(".", ",").replace(",0", "") + " an" + (d >= 730 ? "s" : ""); };

let tab = "paquets", off = null, studying = null;
let wordsView = null; // liste des mots suivis (views.js)
export const setWordsView = f => { wordsView = f; };

export function dialog(build, wide = false) {
  const d = h("dialog", { class: wide ? "wide" : "" });
  const close = () => { d.close(); };
  d.append(h("div", { class: "in" }, build(close, d)));
  document.body.append(d); d.addEventListener("close", () => d.remove()); d.showModal();
  return close;
}
const ask = (title, text, ok, fn) => dialog(close => [h("h2", { text: title }), h("p", { text }), h("div", { class: "row", style: "margin-top:16px" }, h("button", { class: "btn ghost", onclick: close }, "Annuler"), h("button", { class: "btn shu", onclick: () => { close(); fn(); } }, ok))]);
const tog = (checked, label, on, note) => h("label", { class: "tog" }, h("input", { type: "checkbox", checked, onchange: e => on(e.target.checked) }), h("span", {}, label, note ? h("span", { class: "small mute", style: "display:block", text: note }) : null));

export function viewFlashcards(view, go) {
  if (go) tab = go;
  off?.(); stopStudy();
  if (!FC.ready) { view.replaceChildren(h("p", { class: "mute", text: "Ouverture de tes flashcards…" })); off = onFc(() => FC.ready && location.hash === "#revisions" && viewFlashcards(view)); return; }
  const body = h("div");
  const tabs = h("div", { class: "fctabs", role: "tablist" }, [["paquets", "Paquets"], ["cartes", "Toutes les cartes"], ["mots", "Mots suivis"], ["yomitan", "Yomitan"]].map(([k, l]) => h("button", { role: "tab", "aria-selected": String(k === tab), onclick: () => { tab = k; viewFlashcards(view); } }, l)));
  view.replaceChildren(h("style", {}, STYLE), h("h1", { style: "font-size:38px", text: "Flashcards" }), tabs, body);
  const draw = { paquets: () => viewDecks(body, view), cartes: () => viewBrowse(body, view), mots: () => wordsView(body), yomitan: () => viewYomitan(body) }[tab];
  draw();
  if (tab === "paquets") off = onFc(m => { if (location.hash === "#revisions" && tab === "paquets" && !studying && (m.synced || m.ready) && !document.querySelector("dialog[open]")) viewDecks(body, view); });
}

// ---------- paquets ----------
function viewDecks(box, view) {
  const cnt = deckCounts(), all = decks(), total = dueTotal();
  const num = (n, c) => h("span", { class: n ? c : "zero", text: String(n) });
  const list = h("div", {}, h("div", { class: "dk hd" }, h("span", { text: "Paquet" }), h("span", { text: "Neuves" }), h("span", { text: "En cours" }), h("span", { text: "À revoir" }), h("span")),
    all.map(d => { const c = cnt[d.id], lvl = d.name.split("::").length - 1; return h("div", { class: "dk" },
      h("button", { class: "nm" + (lvl ? " sub" : ""), style: `padding-left:${lvl * 18}px`, onclick: () => (c.n + c.l + c.r ? study(view, d.id) : toast(c.total ? "Rien à réviser ici pour aujourd'hui." : "Ce paquet est vide.")) }, d.name.split("::").pop()),
      num(c.n, "cn"), num(c.l, "cl"), num(c.r, "cr"),
      h("button", { class: "more", "aria-label": `Options du paquet ${d.name}`, onclick: () => deckDialog(d, () => viewDecks(box, view)) }, "⋯")); }));
  const file = h("input", { type: "file", accept: ".apkg,.colpkg", hidden: true, onchange: e => { const f = e.target.files[0]; e.target.value = ""; if (f) importDialog(f, () => viewDecks(box, view)); } });
  const nMat = matureWords(), known = Object.values(state.words).filter(w => w.s === "known").length;
  const nb = Math.max(nMat, known);
  const nb1 = d => cnt[d.id].n + cnt[d.id].l + cnt[d.id].r, first = all.filter(d => !d.name.includes("::") && nb1(d)).sort((a, b) => cnt[b.id].r + cnt[b.id].l - cnt[a.id].r - cnt[a.id].l || nb1(b) - nb1(a))[0];
  box.replaceChildren(
    h("div", { class: "row", style: "margin-bottom:18px" },
      first ? h("button", { class: "btn shu", onclick: () => study(view, first.id) }, `Réviser « ${first.name} »`) : null,
      h("button", { class: "btn alt", onclick: () => file.click() }, "Importer un paquet Anki"), file,
      h("button", { class: "btn ghost", onclick: () => noteDialog(null, () => viewDecks(box, view)) }, "Ajouter une carte")),
    list,
    h("p", { class: "small mute", style: "margin-top:8px", text: total ? `${fmtInt(total)} carte${total > 1 ? "s" : ""} pour aujourd'hui.` : FC.notes.size ? "Tout est à jour pour aujourd'hui." : "Les mots que tu ajoutes en lisant arrivent dans le paquet « Vaibū ». Tu peux aussi importer tes paquets Anki." }),
    h("div", { class: "row" },
      h("button", { class: "lnk", onclick: () => deckDialog(null, () => viewDecks(box, view)) }, "Créer un paquet"),
      h("button", { class: "lnk", onclick: () => exportDialog(null) }, "Exporter vers Anki"),
      h("button", { class: "lnk", onclick: () => modelsDialog() }, "Types de notes")),
    h("section", { class: "card sect grid", style: "gap:14px" }, h("h2", { text: "Flashcards et lectures" }),
      tog(state.settings.fcLevel !== false, "Tenir compte de mes flashcards pour choisir les textes", v => { state.settings.fcLevel = v; touchCore(); FC.ver++; viewDecks(box, view); }, "Les mots que tu maîtrises comptent comme connus, et les articles qui contiennent les mots que tu apprends passent devant. Chaque paquet peut aussi être exclu dans ses options."),
      tog(state.settings.fcAuto !== false, `Créer une flashcard quand je cherche un mot ${state.settings.lookupThreshold} fois`, v => { state.settings.fcAuto = v; touchCore(); }),
      state.settings.fcLevel !== false && nb > state.profile.theta * 1.05 ? h("div", { class: "row", style: "justify-content:space-between" }, h("p", { style: "margin:0;flex:1 1 260px", text: `Tes cartes et tes mots acquis montrent au moins ${fmtInt(nb)} mots connus. Vaibū t'estime à ${fmtInt(state.profile.theta)}.` }),
        h("button", { class: "btn", onclick: () => { setTheta(nb); toast("Niveau relevé."); viewDecks(box, view); } }, `Passer à ${fmtInt(nb)} mots`)) : null),
    h("p", { class: "small mute", style: "margin-top:14px", text: syncText() }));
}
function syncText() {
  if (!accountsEnabled()) return "";
  if (!getAccountEmail()) return "Sans compte, tes flashcards restent dans ce navigateur.";
  return { ok: "Cartes et progression synchronisées avec ton compte. Les images et sons des paquets importés restent sur l'appareil où tu as fait l'import.", err: "La synchronisation des flashcards a échoué ; elles restent enregistrées sur cet appareil. " + (FC.syncErr || ""), absent: "La synchronisation des flashcards n'est pas encore activée côté serveur ; elles restent sur cet appareil." }[FC.sync] || "Synchronisation en cours…";
}

function deckDialog(d, done) {
  const cfg = { ...DEFAULT_CFG, ...d?.cfg };
  const name = h("input", { type: "text", value: d?.name || "", placeholder: "Nom (Parent::Enfant pour un sous-paquet)" });
  const n = h("input", { type: "number", min: 0, max: 9999, value: cfg.n }), r = h("input", { type: "number", min: 0, max: 9999, value: cfg.r });
  let lvl = d ? d.lvl !== false : true;
  dialog(close => [h("h2", { text: d ? "Options du paquet" : "Nouveau paquet" }),
    h("div", { class: "grid", style: "gap:14px" },
      h("label", { class: "f" }, "Nom", name),
      h("div", { class: "grid g2", style: "gap:12px" }, h("label", { class: "f" }, "Nouvelles cartes par jour", n), h("label", { class: "f" }, "Révisions maximum par jour", r)),
      tog(lvl, "Ce paquet compte pour mon niveau et le choix des textes", v => { lvl = v; }, "À décocher pour un paquet qui n'est pas du vocabulaire japonais."),
      h("div", { class: "row" }, h("button", { class: "btn", onclick: () => {
        try {
          const nm = name.value.trim(); if (!nm) return toast("Donne un nom au paquet.");
          let x = d; if (d) renameDeck(d.id, nm); else x = ensureDeck(nm);
          x.cfg = { ...x.cfg, n: clamp(+n.value || 0, 0, 9999), r: clamp(+r.value || 0, 0, 9999) }; x.lvl = lvl; touchMeta(x); close(); done();
        } catch (e) { toast("Impossible : " + e.message); }
      } }, "Enregistrer"), h("button", { class: "btn ghost", onclick: close }, "Annuler")),
      d ? h("div", { class: "row", style: "border-top:1px solid var(--line);padding-top:12px" },
        h("button", { class: "lnk", onclick: () => { close(); exportDialog(d.id); } }, "Exporter vers Anki"),
        d.id !== DECK0 ? h("button", { class: "lnk", style: "color:var(--shu)", onclick: () => { close(); const k = deckCounts()[d.id].total; ask(`Supprimer « ${d.name} » ?`, k ? `${fmtInt(k)} cartes et leur historique seront supprimés, sous-paquets compris. Exporte-le d'abord si tu veux en garder une copie.` : "Ce paquet est vide.", "Supprimer", () => { deleteDeck(d.id); done(); }); } }, "Supprimer le paquet") : null) : null)]);
}

// ---------- révision ----------
function stopStudy() { if (!studying) return; removeEventListener("keydown", studying.key); removeEventListener("message", studying.msg); studying.audio?.pause(); studying = null; }
addEventListener("hashchange", stopStudy);

export function study(view, deckId) {
  off?.(); stopStudy();
  const S = studySession(deckId), undo = [];
  let cur = null, back = false, t0 = 0, typed = "", sounds = [], again = null;
  const frame = h("iframe", { class: "fcframe", sandbox: "allow-scripts", title: "Carte", style: "color-scheme:light" });
  const bar = h("div", { class: "fcbar" }), counts = h("div", { style: "font-variant-numeric:tabular-nums;font-weight:700;display:flex;gap:12px" });
  const undoB = h("button", { class: "lnk", hidden: true, onclick: () => doUndo() }, "Annuler");
  const menu = h("button", { class: "lnk", onclick: () => cardMenu() }, "Options");
  const quit = () => { stopStudy(); viewFlashcards(view, "paquets"); };
  const root = h("div", { class: "reader" }, h("div", { class: "fchead" }, h("div", {}, h("div", { class: "small mute", text: deckName(deckId) }), counts), h("div", {}, undoB, menu, h("button", { class: "lnk", onclick: quit }, "Quitter"))), h("div", { class: "fccard" }, frame), bar);
  view.replaceChildren(h("style", {}, STYLE), root); scrollTo({ top: 0 });
  const audio = new Audio();
  const play = async list => { if (!list.length) return; const b = await getMedia(list[0]); if (!studying) return; if (!b) return play(list.slice(1)); audio.src = URL.createObjectURL(b); audio.onended = () => play(list.slice(1)); audio.play().catch(() => {}); };
  const show = async autoplay => {
    const [n, c] = cur, m = FC.models[n.m], dn = deckName(c.d);
    const q = renderCard(m, n, c, { deck: dn }), html = back ? renderCard(m, n, c, { back: true, deck: dn, typed }) : q;
    sounds = soundsIn(html); const fresh = back ? sounds.filter(s => !soundsIn(q).includes(s)) : sounds;
    const token = (show.t = {}); const doc = await cardDocument(html, m.css, c.o, getMedia, { dark: isDark() });
    if (show.t !== token || !studying) return;
    frame.srcdoc = doc; if (autoplay) play(fresh);
  };
  const cts = () => { const l = S.left(), q = cur?.[1].q; const add = { n: q === 0, l: q === 1 || q === 3, r: q === 2 }; counts.replaceChildren(...[["n", "cn", "neuves"], ["l", "cl", "en cours"], ["r", "cr", "à revoir"]].map(([k, c, t]) => h("span", { class: c, title: t, text: String(l[k] + (cur && add[k] ? 1 : 0)) }))); };
  const next = () => {
    clearTimeout(again); audio.pause(); cur = S.next(); back = false; typed = ""; undoB.hidden = !undo.length; menu.hidden = !cur; cts();
    if (!cur) return finish();
    root.querySelector(".fccard").hidden = false; t0 = Date.now(); show(true);
    bar.replaceChildren(h("button", { class: "btn", onclick: reveal }, "Afficher la réponse"));
  };
  const finish = () => {
    root.querySelector(".fccard").hidden = true; const w = S.waiting();
    if (w) again = setTimeout(() => studying && !cur && next(), Math.max(1000, w - Date.now() - 19 * 60e3));
    bar.replaceChildren(h("div", { style: "text-align:center;padding:40px 0" }, h("h1", { text: "C'est fini pour l'instant" }), h("p", { class: "mute", text: `${S.done} réponse${S.done > 1 ? "s" : ""}.${w ? ` Une carte en cours d'apprentissage revient ${relDay(w)}.` : ""}` }),
      h("div", { class: "row", style: "justify-content:center" }, h("a", { class: "btn shu", href: "#lire", style: "text-decoration:none;max-width:none;flex:none" }, "Lire un article"), h("button", { class: "btn ghost", style: "flex:none", onclick: quit }, "Mes paquets"))));
  };
  const reveal = () => {
    if (!cur || back) return; back = true; show(true);
    const iv = previewCard(cur[1]);
    bar.replaceChildren(...[[1, "Oublié"], [2, "Difficile"], [3, "Correct"], [4, "Facile"]].map(([r, l]) => h("button", { class: "btn g" + r, onclick: () => rate(r) }, l, h("small", { text: short(iv[r] - Date.now()) }))));
  };
  const rate = r => { if (!cur || !back) return; const [n, c] = cur; const u = answer(n, c, r, Date.now() - t0); u.o = c.o; undo.push(u); if (undo.length > 30) undo.shift(); S.after(n, c); next(); };
  const doUndo = () => { const u = undo.pop(); if (!u) return; if (cur) S.push(...cur); const n = undoAnswer(u), c = n.c.find(x => x.o === u.o); S.back(n, c); S.push(n, c); next(); };
  const skip = fn => { const [n, c] = cur; fn(n, c); undo.length = 0; next(); };
  const cardMenu = () => { if (!cur) return; const [n, c] = cur, key = keyOfNote(n), R = cardR(c); dialog(close => { const b = (l, fn) => h("button", { class: "btn ghost", style: "text-align:left", onclick: () => { close(); fn(); } }, l); return [h("h2", { text: "Options de la carte" }),
    h("div", { class: "grid", style: "gap:8px" }, b("Modifier la note", () => noteDialog(n, () => { if (!FC.notes.has(n.id)) next(); else { cur = [n, n.c.find(x => x.o === c.o) || n.c[0]]; show(false); } })),
      key ? b(`Je connais « ${stripHtml(n.f[wordField(FC.models[n.m])]).slice(0, 20)} » : ne plus la montrer`, () => skip((n, c) => { const w = word(key, true); w.s = "known"; w.src = "manual"; w.kt = Date.now(); delete w.prio; touchWord(key); n.c.forEach(x => setSuspended(n, x, true)); })) : null,
      b("Reporter à demain", () => skip(bury)), b("Suspendre", () => skip((n, c) => setSuspended(n, c, true))),
      b("Remettre à zéro", () => skip(forget)), b("Supprimer la note", () => skip(n => deleteNote(n.id)))),
    h("p", { class: "small mute", style: "margin-top:12px", text: `${c.r} révision${c.r > 1 ? "s" : ""}, ${c.l} oubli${c.l > 1 ? "s" : ""}${R != null ? ` · chance de rappel ${pct(R)} · stabilité ${Math.round(c.s)} j` : ""}` })]; }); };
  const onKey = (k, ctrl) => {
    if (document.querySelector("dialog[open]")) return false;
    if (ctrl && k !== "z") return false;
    if (k === " " || k === "Enter") { back ? rate(3) : reveal(); return true; }
    if (/^[1-4]$/.test(k)) { rate(+k); return true; }
    if (k === "z" || k === "u") { doUndo(); return true; }
    if (k === "r") { play(sounds); return true; }
    if (k === "e" && cur) { cardMenu(); return true; }
    return false;
  };
  studying = { audio,
    key: e => { if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || (e.target.tagName === "BUTTON" && (e.key === " " || e.key === "Enter"))) return; if (onKey(e.key, e.ctrlKey || e.metaKey)) e.preventDefault(); },
    msg: e => { if (e.source !== frame.contentWindow || !e.data?.vaibuCard) return; const d = e.data; if (d.h) frame.style.height = clamp(d.h, 120, 6000) + "px"; if (d.snd != null) play([sounds[d.snd]]); if (d.typed != null) typed = d.typed; if (d.key) onKey(d.key, d.ctrl); } };
  addEventListener("keydown", studying.key); addEventListener("message", studying.msg);
  next();
}

// ---------- éditeur de note ----------
export function noteDialog(n, done = () => {}) {
  const isNew = !n; let mid = n?.m || MODEL0;
  const models = Object.values(FC.models).filter(m => !m.del).sort((a, b) => a.name.localeCompare(b.name));
  const vals = n ? [...n.f] : [];
  dialog((close, dlgEl) => {
    const fbox = h("div", { class: "grid", style: "gap:10px" });
    const drawF = () => fbox.replaceChildren(...FC.models[mid].flds.map((name, i) => h("label", { class: "f" }, name, h("textarea", { style: "min-height:52px;font-size:16px", rows: 1, oninput: e => { vals[i] = e.target.value; } }, vals[i] || ""))));
    drawF();
    const deck = h("select", {}, decks().map(d => h("option", { value: d.id, text: d.name, selected: d.id === (n?.c[0]?.d || DECK0) })));
    const tags = h("input", { type: "text", value: (n?.t || []).join(" "), placeholder: "séparées par des espaces" });
    const save = () => {
      const m = FC.models[mid], f = m.flds.map((_, i) => vals[i] || ""), t = tags.value.trim().split(/\s+/).filter(Boolean);
      if (!stripHtml(f[0]) && !/<img|\[sound:/.test(f[0])) return toast(`Remplis au moins « ${m.flds[0]} ».`);
      if (isNew) addNote({ model: mid, deck: deck.value, fields: f, tags: t });
      else { n.f = f; n.t = t; for (const c of n.c) c.d = deck.value; genCards(n, deck.value); touchNote(n); }
      toast(isNew ? "Carte ajoutée." : "Note enregistrée."); close(); done();
    };
    return [h("h2", { text: isNew ? "Nouvelle carte" : "Modifier la note" }), h("div", { class: "grid", style: "gap:12px" },
      h("div", { class: "grid g2", style: "gap:12px" }, h("label", { class: "f" }, "Paquet", deck),
        h("label", { class: "f" }, "Type de note", h("select", { disabled: !isNew, onchange: e => { mid = e.target.value; drawF(); } }, models.map(m => h("option", { value: m.id, text: m.name, selected: m.id === mid }))))),
      fbox, h("label", { class: "f" }, "Étiquettes", tags),
      n ? h("table", {}, h("thead", {}, h("tr", {}, ["Carte", "Prochaine révision", "Révisions", "Oublis", "Rappel"].map(x => h("th", { text: x })))), h("tbody", {}, n.c.map(c => h("tr", {}, h("td", { text: FC.models[n.m].cloze ? "Trou " + (c.o + 1) : FC.models[n.m].tmpls[c.o]?.name || "Carte " + (c.o + 1) }), h("td", { text: c.x ? "suspendue" : c.q ? relDay(c.due) : "neuve" }), h("td", { text: String(c.r) }), h("td", { text: String(c.l) }), h("td", { text: cardR(c) != null ? pct(cardR(c)) : "" }))))) : null,
      h("div", { class: "row" }, h("button", { class: "btn", onclick: save }, "Enregistrer"), h("button", { class: "btn ghost", onclick: close }, "Annuler"),
        n ? h("button", { class: "lnk", style: "color:var(--shu);margin-left:auto", onclick: () => { deleteNote(n.id); close(); done(); } }, "Supprimer") : null))];
  }, true);
}

// ---------- types de notes ----------
function modelsDialog() {
  const list = Object.values(FC.models).filter(m => !m.del).sort((a, b) => a.name.localeCompare(b.name)); let m = list[0], ti = 0;
  dialog(close => {
    const box = h("div", { class: "grid", style: "gap:12px" });
    const draw = () => {
      const t = m.tmpls[ti] || m.tmpls[0], ta = (v, k, o) => h("textarea", { style: "font:13px/1.5 ui-monospace,monospace;min-height:110px", spellcheck: false, oninput: e => { o[k] = e.target.value; m.dirty = 1; } }, v || "");
      box.replaceChildren(
        h("label", { class: "f" }, "Type de note", h("select", { onchange: e => { m = FC.models[e.target.value]; ti = 0; draw(); } }, list.map(x => h("option", { value: x.id, text: x.name, selected: x === m })))),
        h("label", { class: "f" }, "Champ qui contient le mot japonais (pour le niveau et le choix des textes)", h("select", { onchange: e => { m.wf = +e.target.value; m.dirty = 1; } }, m.flds.map((f, i) => h("option", { value: i, text: f, selected: i === wordField(m) })))),
        m.tmpls.length > 1 && !m.cloze ? h("label", { class: "f" }, "Carte", h("select", { onchange: e => { ti = +e.target.value; draw(); } }, m.tmpls.map((x, i) => h("option", { value: i, text: x.name, selected: i === ti })))) : null,
        h("label", { class: "f" }, "Recto", ta(t.q, "q", t)), h("label", { class: "f" }, "Verso", ta(t.a, "a", t)), h("label", { class: "f" }, "Style (CSS)", ta(m.css, "css", m)));
    };
    draw();
    return [h("h2", { text: "Types de notes" }), h("p", { class: "small mute", text: "Même syntaxe que dans Anki : {{Champ}}, {{#Champ}}…{{/Champ}}, {{furigana:Champ}}, {{cloze:Champ}}, {{type:Champ}}, {{hint:Champ}}." }), box,
      h("div", { class: "row", style: "margin-top:14px" }, h("button", { class: "btn", onclick: () => { for (const x of list) if (x.dirty) { delete x.dirty; touchMeta(x); } close(); toast("Types de notes enregistrés."); } }, "Enregistrer"))];
  }, true);
}

// ---------- toutes les cartes ----------
// Recherche façon Anki : deck:"…", tag:…, is:new|due|learn|review|suspended, champ:…, -exclusion, texte libre.
export function searchCards(q) {
  const terms = [...q.matchAll(/(-?)(?:([^\s:"]+):)?(?:"([^"]*)"|(\S+))/g)].map(m => ({ neg: !!m[1], f: m[2]?.toLowerCase(), v: (m[3] ?? m[4]).toLowerCase() })).map(t => { const m = !t.f && /^([^:]+):(.*)$/.exec(t.v); return m ? { ...t, f: m[1], v: m[2] } : t; });
  const now = Date.now(), out = [];
  for (const n of FC.notes.values()) for (const c of n.c) {
    const m = FC.models[n.m];
    if (terms.every(({ neg, f, v }) => {
      let ok;
      if (f === "deck") { const d = deckName(c.d).toLowerCase(); ok = v === "*" || d === v || d.startsWith(v + "::"); }
      else if (f === "tag") ok = (n.t || []).some(x => x.toLowerCase() === v || x.toLowerCase().startsWith(v + "::"));
      else if (f === "is") ok = { new: c.q === 0, learn: c.q === 1 || c.q === 3, review: c.q === 2, due: c.q > 0 && c.due <= now && !c.x, suspended: !!c.x, buried: c.b > now }[v] ?? false;
      else if (f === "note") ok = m?.name.toLowerCase() === v;
      else if (f === "nid") ok = v.split(",").includes(String(n.id));
      else if (f) { const i = m?.flds.findIndex(x => x.toLowerCase() === f); ok = i >= 0 && stripHtml(n.f[i]).toLowerCase().includes(v); }
      else ok = n.f.some(x => x.toLowerCase().includes(v));
      return ok !== neg;
    })) out.push([n, c]);
  }
  return out;
}
let bq = "";
function viewBrowse(box, view) {
  const sel = new Set(); let lim = 100;
  const id = (n, c) => n.id + "|" + c.o, tbody = h("tbody"), info = h("p", { class: "small mute" }), acts = h("div", { class: "row", hidden: true }), more = h("button", { class: "btn ghost", hidden: true, onclick: () => { lim += 200; draw(); } }, "Afficher plus");
  let rows = [];
  const draw = () => {
    rows = searchCards(bq).sort((a, b) => b[0].id - a[0].id);
    info.textContent = `${fmtInt(rows.length)} carte${rows.length > 1 ? "s" : ""}`; more.hidden = rows.length <= lim;
    tbody.replaceChildren(...rows.slice(0, lim).map(([n, c]) => { const m = FC.models[n.m], k = id(n, c), wf = m ? wordField(m) : 0, txt = i => stripHtml(String(n.f[i] || "").replace(/\[sound:[^\]]*\]/g, ""));
      const w = txt(wf) || n.f.map((_, i) => txt(i)).find(Boolean) || "(image ou son)", rest = n.f.map((_, i) => i).filter(i => i !== wf).map(txt).filter(Boolean).slice(0, 3).join(" · ");
      return h("tr", {}, h("td", { class: "sel" }, h("input", { type: "checkbox", checked: sel.has(k), "aria-label": "Sélectionner", style: "width:20px;height:20px", onchange: e => { e.target.checked ? sel.add(k) : sel.delete(k); drawActs(); } })),
        ...[h("td", { lang: "ja" }, w.slice(0, 40), h("div", { class: "small mute", style: "font-family:var(--ui)", text: rest.slice(0, 110) })), h("td", { class: "small", title: deckName(c.d), text: deckName(c.d).split("::").pop() }), h("td", { class: "small", text: c.x ? "suspendue" : c.q === 0 ? "neuve" : relDay(c.due) })].map(td => { td.onclick = () => noteDialog(n, draw); return td; })); }));
    if (!rows.length) tbody.append(h("tr", {}, h("td", { colspan: 4, class: "mute", text: FC.notes.size ? "Aucune carte ne correspond." : "Aucune carte pour l'instant." })));
    drawActs();
  };
  const each = fn => { for (const [n, c] of rows) if (sel.has(id(n, c))) fn(n, c); sel.clear(); draw(); };
  const drawActs = () => { acts.hidden = !sel.size; if (!sel.size) return; const b = (l, fn, s) => h("button", { class: "chip", style: s || "", onclick: fn }, l);
    acts.replaceChildren(h("b", { text: `${sel.size} sélectionnée${sel.size > 1 ? "s" : ""}` }),
      h("select", { "aria-label": "Déplacer vers", onchange: e => { const d = e.target.value; if (d) each((n, c) => { c.d = d; touchNote(n); }); } }, h("option", { value: "", text: "Déplacer vers…" }), decks().map(d => h("option", { value: d.id, text: d.name }))),
      b("Suspendre", () => each((n, c) => setSuspended(n, c, true))), b("Réactiver", () => each((n, c) => setSuspended(n, c, false))), b("Remettre à zéro", () => each(forget)),
      b("Supprimer", () => ask("Supprimer ces notes ?", "Toutes les cartes des notes choisies sont supprimées, avec leur historique.", "Supprimer", () => each(n => deleteNote(n.id))), "color:var(--shu)")); };
  const inp = h("input", { type: "text", value: bq, placeholder: "Mot, sens, ou recherche Anki : deck:Core is:due", "aria-label": "Rechercher une carte", style: "flex:1 1 260px", oninput: debounce(e => { bq = e.target.value.trim(); lim = 100; sel.clear(); draw(); }, 200) });
  const all = h("input", { type: "checkbox", "aria-label": "Tout sélectionner", style: "width:20px;height:20px", onchange: e => { sel.clear(); if (e.target.checked) rows.forEach(([n, c]) => sel.add(id(n, c))); draw(); } });
  box.replaceChildren(h("div", { class: "row" }, inp, h("select", { "aria-label": "Paquet", onchange: e => { bq = e.target.value; inp.value = bq; lim = 100; draw(); } }, h("option", { value: "", text: "Tous les paquets" }), decks().map(d => h("option", { value: `deck:"${d.name}"`, text: d.name, selected: bq === `deck:"${d.name}"` })))),
    info, acts, h("div", { class: "scroll" }, h("table", { class: "nt" }, h("thead", {}, h("tr", {}, h("th", { class: "sel" }, all), h("th", { text: "Carte" }), h("th", { text: "Paquet" }), h("th", { text: "Prochaine révision" }))), tbody)), h("div", { style: "margin-top:12px" }, more));
  draw();
}

// ---------- import / export Anki ----------
async function importDialog(file, done) {
  const msg = h("p", { role: "status", text: "Ouverture du fichier…" }), box = h("div", {}, msg);
  dialog(close => [h("h2", { text: "Importer un paquet Anki" }), box, (setTimeout(run), "")].slice(0, 2), true);
  async function run() {
    try {
      const A = await import("./apkg.js"), p = await A.openApkg(file, m => { msg.textContent = m; });
      const o = { keep: true, media: p.nMedia > 0, lvl: true, wf: {}, decks: new Set(p.decks.map(d => d.id)) };
      const go = h("button", { class: "btn shu", onclick: async () => {
        const st = h("p", { role: "status", text: "Import…" }); box.replaceChildren(st); await new Promise(r => setTimeout(r, 30));
        try {
          const r = await A.importApkg(p, o, m => { st.textContent = m; });
          box.replaceChildren(h("p", { text: `${fmtInt(r.cards)} cartes importées (${fmtInt(r.added)} notes ajoutées${r.updated ? `, ${fmtInt(r.updated)} mises à jour` : ""}${r.same ? `, ${fmtInt(r.same)} déjà à jour` : ""})${r.media ? ` et ${fmtInt(r.media)} images ou sons` : ""}.` }),
            h("button", { class: "btn", onclick: e => { e.target.closest("dialog").close(); done(); } }, "Voir mes paquets"));
        } catch (e) { console.error(e); box.replaceChildren(h("p", { text: "L'import s'est arrêté : " + (e.name === "QuotaExceededError" ? "plus assez de place dans ce navigateur. Réessaie sans les images et sons." : e.message) })); }
      } }, "Importer");
      box.replaceChildren(h("div", { class: "grid", style: "gap:16px" },
        h("p", { style: "margin:0", text: `${fmtInt(p.notes.length)} notes, ${fmtInt(p.cards.length)} cartes${p.studied ? `, dont ${fmtInt(p.studied)} déjà étudiées` : ", jamais étudiées"}.` }),
        p.decks.length > 1 ? h("details", {}, h("summary", { text: `${p.decks.length} paquets (tous choisis)` }), h("div", { class: "grid", style: "gap:4px;margin-top:8px" }, p.decks.map(d => tog(true, `${d.name} · ${fmtInt(d.n)} cartes`, v => { v ? o.decks.add(d.id) : o.decks.delete(d.id); go.disabled = !o.decks.size; })))) : h("p", { style: "margin:0" }, "Paquet : ", h("b", { text: p.decks[0]?.name || "?" })),
        p.studied ? tog(true, "Garder ma progression et mon historique", v => { o.keep = v; }, "Dates de révision, intervalles et historique repris d'Anki.") : null,
        p.nMedia ? tog(true, `Importer les images et sons (${fmtInt(p.nMedia)} fichiers, ${fmtInt(p.mediaBytes / 1e6)} Mo)`, v => { o.media = v; }, "Gardés sur cet appareil uniquement.") : null,
        tog(true, "Compte pour mon niveau et le choix des textes", v => { o.lvl = v; }),
        h("details", {}, h("summary", { text: "Champ qui contient le mot japonais" }), h("div", { class: "grid", style: "gap:12px;margin-top:8px" }, p.models.map(m => { const ex = h("span", { class: "small mute", lang: "ja" }), up = i => { o.wf[m.id] = i; ex.textContent = A.sampleWords(m, i).join("、") || "aucun mot reconnu dans ce champ"; }; up(m.wf); return h("label", { class: "f" }, `${m.name} · ${fmtInt(m.count)} notes`, h("select", { onchange: e => up(+e.target.value) }, m.flds.map((f, i) => h("option", { value: i, text: f, selected: i === m.wf }))), ex); }))),
        h("div", { class: "row" }, go, h("button", { class: "btn ghost", onclick: e => e.target.closest("dialog").close() }, "Annuler"))));
    } catch (e) { console.error(e); box.replaceChildren(h("p", { text: "Impossible de lire ce fichier : " + e.message })); }
  }
}
function exportDialog(deckId) {
  const o = { keep: true, media: true }; let id = deckId || "";
  dialog(close => { const msg = h("p", { class: "small", role: "status" }); return [h("h2", { text: "Exporter vers Anki" }), h("div", { class: "grid", style: "gap:14px" },
    h("label", { class: "f" }, "Paquet", h("select", { onchange: e => { id = e.target.value; } }, h("option", { value: "", text: "Tous les paquets" }), decks().map(d => h("option", { value: d.id, text: d.name, selected: d.id === id })))),
    tog(true, "Inclure ma progression et mon historique", v => { o.keep = v; }), tog(true, "Inclure les images et sons présents sur cet appareil", v => { o.media = v; }),
    h("p", { class: "small mute", style: "margin:0", text: "Si une carte existe déjà dans Anki, Anki garde sa propre progression pour elle : le fichier complète ta collection, il ne l'écrase pas." }),
    h("div", { class: "row" }, h("button", { class: "btn", onclick: async e => {
      e.target.disabled = true;
      try { const A = await import("./apkg.js"), r = await A.exportApkg(id || null, o, m => { msg.textContent = m; }); const a = h("a", { href: URL.createObjectURL(r.blob), download: r.name }); document.body.append(a); a.click(); a.remove(); msg.textContent = `${r.name} : ${fmtInt(r.notes)} notes. Dans Anki : Fichier → Importer.`; }
      catch (x) { console.error(x); msg.textContent = "Export impossible : " + x.message; }
      e.target.disabled = false;
    } }, "Créer le fichier .apkg"), h("button", { class: "btn ghost", onclick: close }, "Fermer")), msg)]; });
}

// ---------- Yomitan ----------
async function viewYomitan(box) {
  const copy = t => h("button", { class: "btn alt", onclick: () => navigator.clipboard.writeText(t).then(() => toast("Copié."), () => toast("Sélectionne et copie le texte à la main.")) }, "Copier");
  const intro = h("p", { style: "max-width:65ch", text: "Yomitan peut envoyer ici les mots que tu lis sur n'importe quel site, avec leur phrase, au lieu de les envoyer à Anki. Pas besoin d'avoir Anki ouvert, et Vaibū en tient compte pour choisir tes textes." });
  if (!getAccountEmail()) { box.replaceChildren(intro, h("p", {}, "Il faut d'abord un compte, pour que Yomitan sache où envoyer tes cartes."), h("a", { class: "btn", href: "#reglages", style: "text-decoration:none;display:inline-flex;align-items:center" }, "Me connecter")); return; }
  box.replaceChildren(intro, h("p", { class: "mute", text: "…" }));
  let st; try { st = await yomitanStatus(); } catch (e) { box.replaceChildren(intro, h("p", { text: /vaibu_keys|schema cache/.test(e.message) ? "La liaison Yomitan n'est pas encore activée côté serveur." : "La liaison Yomitan est indisponible pour l'instant : " + e.message })); return; }
  if (!box.isConnected || tab !== "yomitan") return;
  const steps = url => h("ol", { class: "steps" },
    h("li", {}, "Dans Yomitan, ouvre les réglages puis la section « Anki », et active « Enable Anki integration ».", h("span", { class: "small mute", style: "display:block", text: "Tu utilises déjà Yomitan avec Anki ? Garde un profil Yomitan pour Anki et crée-en un autre pour Vaibū." })),
    h("li", {}, "Dans « AnkiConnect server address », remplace l'adresse par la tienne :", url ? h("div", { class: "cp" }, h("code", { text: url }), copy(url)) : null, url ? h("span", { class: "small mute", style: "display:block;margin-top:6px", text: "Cette adresse contient ta clé personnelle : ne la partage pas. Elle ne sera plus affichée ensuite, mais tu peux en créer une autre." }) : null),
    h("li", {}, "Ouvre « Configure Anki flashcards… ». Choisis le paquet « Vaibū » (Deck) et le type « Vaibū » (Model) : les champs se remplissent tout seuls."),
    h("li", {}, "C'est prêt : le bouton + de Yomitan ajoute le mot ici. Il apparaît dans la minute qui suit quand Vaibū est ouvert."));
  const make = async e => { e.target.disabled = true; try { const k = await yomitanKey(); box.replaceChildren(intro, steps(`${location.origin}/anki/${k}`)); } catch (x) { toast("Erreur : " + x.message); e.target.disabled = false; } };
  const mined = [...FC.notes.values()].filter(n => n.s === "yomitan").length;
  box.replaceChildren(intro, st
    ? h("div", { class: "grid", style: "gap:14px" }, h("p", { style: "margin:0" }, h("b", { text: st.used_at ? "Yomitan est relié. " : "Adresse créée, en attente de Yomitan. " }), st.used_at ? `Dernier échange ${new Date(st.used_at).toLocaleString("fr-FR")}. ` : "", `${fmtInt(mined)} mot${mined > 1 ? "s" : ""} reçu${mined > 1 ? "s" : ""}.`),
        h("div", { class: "row" }, h("button", { class: "btn alt", onclick: async () => { await syncFc(); toast("À jour."); viewYomitan(box); } }, "Récupérer maintenant"), h("button", { class: "btn ghost", onclick: make }, "Créer une nouvelle adresse"), h("button", { class: "lnk", onclick: async () => { await yomitanRevoke(); toast("Yomitan ne peut plus rien envoyer."); viewYomitan(box); } }, "Couper la liaison")),
        h("details", {}, h("summary", { text: "Revoir les étapes" }), steps(null)))
    : h("div", {}, h("button", { class: "btn shu", onclick: make }, "Créer mon adresse Yomitan")),
    h("details", { style: "margin-top:20px" }, h("summary", { text: "Questions" }), h("div", { class: "small", style: "max-width:65ch" },
      h("p", { text: "Sur téléphone : ça marche aussi dans les navigateurs Android qui acceptent Yomitan (Firefox, Edge), sans rien d'autre à installer." }),
      h("p", { text: "Tes anciens réglages : si tu as importé ici tes paquets Anki, leurs noms et leurs types de notes sont proposés à Yomitan. Tu peux alors garder ta configuration et ne changer que l'adresse." }),
      h("p", { text: "Limite : le bouton de Yomitan qui ouvre une carte dans Anki ne fait rien ici. Retrouve la carte dans « Toutes les cartes »." }))));
}
