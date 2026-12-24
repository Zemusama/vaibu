// Point d'entrée : chargement des données, routeur par #hash, synchro du compte.
import { $, $$, h, toast } from "./util.js";
import { state, initSync, onSync } from "./store.js";
import { accountsEnabled } from "./account.js";
import { loadDict } from "./dict.js";
import { initTokenizer, analyze } from "./nlp.js";
import { setCorpus, currentSession } from "./reader.js";
import { loadRealIndex, loadSentences, loadLite } from "./real.js";
import { initFc, dueTotal, onFc } from "./fc.js";
import * as V from "./views.js";

const BASE = new URL("../", import.meta.url).href;
const app = $("#app");
const bar = $("#bootBar"), msg = $("#bootMsg");

const ROUTES = { lire: V.viewLire, revisions: V.viewRevisions, progres: V.viewProgres, niveau: V.viewNiveau, bibliotheque: V.viewBibliotheque, reglages: V.viewReglages };

function route() {
  const name = (location.hash || "#lire").slice(1);
  const fn = ROUTES[name] || ROUTES.lire;
  $$("nav.tabs a").forEach(a => { if (a.dataset.v === (ROUTES[name] ? name : "lire")) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  document.querySelector(".pop")?.remove();
  Promise.resolve(fn(app)).catch(e => { console.error(e); app.replaceChildren(h("p", { text: "Erreur : " + e.message })); });
  updateBadge();
}

export function updateBadge() {
  const n = dueTotal();
  const b = $("#revBadge");
  b.hidden = !n; b.textContent = n > 999 ? "999+" : n;
}

async function boot() {
  let dictBytes = 0, tokBytes = 0;
  const upd = () => {
    const p = Math.min(1, (dictBytes / 3.4e6) * 0.15 + (tokBytes / 23.7e6) * 0.85);
    bar.style.width = (p * 100).toFixed(1) + "%";
    msg.textContent = `${((dictBytes + tokBytes) / 1e6).toFixed(1)} Mo reçus`;
  };
  try {
    const corpusP = fetch(BASE + "data/corpus.json").then(r => r.json());
    await Promise.all([
      loadDict(BASE, n => { dictBytes = n; upd(); }),
      initTokenizer(BASE, (n) => { tokBytes = n; upd(); })
    ]);
    setCorpus((await corpusP).map(t => ({ ...t, source: "corpus" })));
    if (state.settings.source === "corpus") state.settings.source = "real";
    msg.textContent = "Prêt.";
  } catch (e) {
    console.error(e);
    msg.textContent = "Échec du chargement : " + e.message;
    return;
  }
  addEventListener("hashchange", route);
  // un clic sur le logo ou sur l'onglet de la page déjà affichée recharge la vue (sinon le hash ne change pas et rien ne se passe)
  document.addEventListener("click", e => {
    const a = e.target.closest?.("a.logo, nav.tabs a");
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const target = a.getAttribute("href");
    if (target && target === (location.hash || "#lire")) { e.preventDefault(); route(); scrollTo({ top: 0 }); }
  });
  // Wikipédia adapté devient la source par défaut ; l'ancien défaut (« mix ») est remplacé une seule fois, le choix reste modifiable
  const wikiDefault = () => { const S = state.settings; if (!S.wikiFirst) { S.wikiFirst = true; if (S.source === "mix") S.source = "wikif"; }
    if (S.source === "ai") S.source = "wikif"; // banque de textes masquée pour l'instant
  };
  wikiDefault();
  onFc(m => { if (m.ready || m.synced) updateBadge(); });
  await initFc();
  route();
  // corpus réel puis phrases Tatoeba en arrière-plan : l'app est utilisable tout de suite
  const idle = () => ["#lire", "#bibliotheque", "#niveau", ""].includes(location.hash) && !currentSession();
  // (l'ancien index détaillé des œuvres Aozora est remplacé par le catalogue des livres entiers, dans le corpus léger)
  const getLite = () => loadLite(BASE).then(l => { if (idle()) route(); return l; });
  addEventListener("vaibu:retry", () => { getLite(); route(); });
  // la bibliothèque ne dépend pas des phrases : ne pas la redessiner, ça effacerait les filtres choisis
  getLite().then(() => loadSentences()).then(s => { if (s && idle() && !location.hash.startsWith("#bibliotheque")) route(); });
  if (!state.profile.onboarded) V.onboarding();
  // synchro du compte (si la page tourne dans Claude avec la capacité db)
  const chip = $("#syncChip");
  onSync(s => {
    chip.textContent = { sync: "synchronisation…", ok: "synchronisé", err: "synchro en échec", loaded: "synchronisé" }[s] || (accountsEnabled() ? "se connecter" : "stockage local");
    if (s === "loaded") { wikiDefault(); route(); }
  });
  if (accountsEnabled()) { chip.style.cursor = "pointer"; chip.onclick = () => { location.hash = "#reglages"; }; }
  initSync();
  setInterval(updateBadge, 60000);
}
boot();
