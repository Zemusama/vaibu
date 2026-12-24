// État de l'utilisateur : stockage local + synchro facultative du compte (capacité db de l'artefact).
import { dayKey, debounce } from "./util.js";
import { accountsEnabled, accountDb } from "./account.js";

const LS_KEY = "vaibu.v1";
const SHARDS = 16;

export const DEFAULT_SETTINGS = {
  fcLevel: true,            // les flashcards comptent pour le choix des textes
  fcAuto: true,             // un mot recherché plusieurs fois devient une flashcard
  hiddenSrs: true,          // SRS caché basé sur les recherches au dictionnaire
  retention: 0.9,           // rétention visée par FSRS
  lookupThreshold: 3,       // n recherches -> mot « prioritaire » (révision explicite)
  furigana: "auto",         // auto | always | never
  lookupMode: "hover",      // hover | click
  pagesPerSession: 3,
  dailyGoal: 15,            // minutes de lecture par jour
  pageChars: 450,
  source: "wikif",          // wikif | mix | real | ai
  fontSize: 22,
  autoResume: true,         // une session commence par la suite du texte en cours
  font: "mincho",
  sources: { aozora: true, wikipedia: true, wikinews: true, demo: true }, // sources proposées dans les sessions            // mincho | gothic
  vertical: false,
  learnedDays: 45           // stabilité FSRS (jours) à partir de laquelle un mot est « acquis »
};

function fresh() {
  return {
    v: 1,
    profile: { jlptSelf: null, theta: 300, thetaHist: [], placementDone: false, coverageOffset: 0, createdAt: Date.now(), onboarded: false },
    settings: { ...DEFAULT_SETTINGS },
    words: {},
    days: {},
    readTexts: {},
    workProgress: {},
    hist: [],
    wk: null,
    u: { core: 0, days: 0 }
  };
}

export let state = load();

function load() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (raw) {
      const s = JSON.parse(raw);
      const f = fresh();
      return { ...f, ...s, profile: { ...f.profile, ...s.profile }, settings: { ...f.settings, ...s.settings }, u: { ...f.u, ...(s.u || {}) } };
    }
  } catch (e) { /* stockage indisponible */ }
  return fresh();
}

const dirty = { core: false, days: false, shards: new Set() };

function saveLocal() {
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch (e) { /* quota ou mode privé */ }
}
const saveLocalSoon = debounce(saveLocal, 400);

export function touchCore() { state.u.core = Date.now(); dirty.core = true; saveLocalSoon(); flushSoon(); }
export function touchDays() { state.u.days = Date.now(); dirty.days = true; saveLocalSoon(); flushSoon(); }
export function touchWord(key) {
  const w = state.words[key];
  if (w) w.u = Date.now();
  state.u.words = (state.u.words || 0) + 1;
  dirty.shards.add(shardOf(key));
  saveLocalSoon(); flushSoon();
}

export function word(key, create = false) {
  let w = state.words[key];
  if (!w && create) { w = state.words[key] = { s: "seen", lk: 0, sn: 0, u: Date.now() }; }
  return w;
}

export function today() {
  const k = dayKey();
  if (!state.days[k]) state.days[k] = { ms: 0, chars: 0, words: 0, lookups: 0, newWords: 0, pages: 0, reviews: 0 };
  return state.days[k];
}

export function resetAll(keepSettings = true) {
  const s = state.settings;
  const f = fresh();
  if (keepSettings) f.settings = s;
  f.u = { core: Date.now(), days: Date.now() };
  Object.assign(state, f);
  for (let i = 0; i < SHARDS; i++) dirty.shards.add(i);
  dirty.core = dirty.days = true;
  saveLocal(); flushSoon();
}

export function importState(obj) {
  const f = fresh();
  Object.assign(state, f, obj, { profile: { ...f.profile, ...obj.profile }, settings: { ...f.settings, ...obj.settings } });
  state.u = { core: Date.now(), days: Date.now() };
  for (const k in state.words) state.words[k].u = Date.now();
  for (let i = 0; i < SHARDS; i++) dirty.shards.add(i);
  dirty.core = dirty.days = true;
  saveLocal(); flushSoon();
}

// ---------- Synchronisation (compte claude.ai via la capacité db) ----------
function shardOf(key) {
  let h = 0;
  for (const c of key) h = (h * 31 + c.codePointAt(0)) >>> 0;
  return h % SHARDS;
}

let db = null, uid = null, syncStatus = "local", accountEmail = null;
export const getAccountEmail = () => (db ? accountEmail : null);
const listeners = new Set();
export const onSync = fn => listeners.add(fn);
const setStatus = s => { syncStatus = s; listeners.forEach(f => f(s)); };
export const getSyncStatus = () => syncStatus;

const coreOf = () => ({ profile: state.profile, settings: state.settings, readTexts: state.readTexts, workProgress: state.workProgress, sentSeen: state.sentSeen, compr: state.compr, hist: state.hist.slice(-120), wk: state.wk });

export async function initSync() {
  try {
    if (accountsEnabled()) {
      // site hébergé : compte Supabase (rien à synchroniser tant qu'on n'est pas connecté)
      const a = await accountDb();
      if (!a) { db = null; uid = null; setStatus("local"); return; }
      db = a; uid = a.uid; accountEmail = a.email;
    } else {
    if (!window.claude?.use) return;
    const [d, user] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
    if (!d || !user) return;
    uid = await user.id();
    if (!uid) return;
    db = d;
    }
    setStatus("sync");
    const col = "data/users/" + uid;
    const snaps = await Promise.all(["core", "days", ...Array.from({ length: SHARDS }, (_, i) => "w" + i)].map(id => db.doc(col + "/" + id).get().catch(() => null)));
    const [core, days, ...shards] = snaps;
    if (core?.exists) {
      const c = core.data();
      if ((c.u || 0) > (state.u.core || 0)) {
        Object.assign(state, JSON.parse(JSON.stringify(c.data)));
        state.u.core = c.u;
      } else if ((c.u || 0) < (state.u.core || 0)) dirty.core = true;
    } else dirty.core = true;
    if (days?.exists) {
      const rd = days.data().data || {};
      for (const [k, v] of Object.entries(rd)) {
        const l = state.days[k];
        if (!l) state.days[k] = { ...v };
        else for (const f in v) l[f] = Math.max(l[f] || 0, v[f] || 0);
      }
      if (JSON.stringify(rd) !== JSON.stringify(state.days)) dirty.days = true;
    } else dirty.days = true;
    shards.forEach((sn, i) => {
      const remote = sn?.exists ? (sn.data().data || {}) : {};
      let differs = !sn?.exists;
      for (const [k, w] of Object.entries(remote)) {
        const l = state.words[k];
        if (!l || (w.u || 0) > (l.u || 0)) state.words[k] = JSON.parse(JSON.stringify(w));
        else if ((w.u || 0) < (l.u || 0)) differs = true;
      }
      for (const k in state.words) if (shardOf(k) === i && !(k in remote)) differs = true;
      if (differs) dirty.shards.add(i);
    });
    saveLocal();
    await flush();
    setStatus("ok");
    listeners.forEach(f => f("loaded"));
  } catch (e) {
    console.warn("sync", e);
    setStatus("err");
  }
}

let flushing = false;
async function flush() {
  if (!db || flushing) return;
  flushing = true;
  const col = "data/users/" + uid;
  try {
    if (dirty.core) { dirty.core = false; await db.doc(col + "/core").set({ u: state.u.core || Date.now(), data: JSON.parse(JSON.stringify(coreOf())) }); }
    if (dirty.days) { dirty.days = false; await db.doc(col + "/days").set({ u: state.u.days || Date.now(), data: state.days }); }
    for (const i of [...dirty.shards]) {
      dirty.shards.delete(i);
      const data = {};
      for (const [k, w] of Object.entries(state.words)) if (shardOf(k) === i) data[k] = w;
      await db.doc(col + "/w" + i).set({ u: Date.now(), data });
    }
    setStatus("ok");
  } catch (e) {
    console.warn("flush", e);
    setStatus("err");
  } finally { flushing = false; }
}
const flushSoon = debounce(flush, 4000);

// Déconnexion : on envoie ce qui reste, puis on repart d'un état vierge sur cet appareil
// (la progression reste dans le compte et revient à la prochaine connexion).
export async function logoutReset() {
  saveLocal(); await flush();
  db = null; uid = null; accountEmail = null;
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, fresh());
  saveLocal(); setStatus("local");
}
addEventListener("pagehide", () => { saveLocal(); flush(); });
