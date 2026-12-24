// SRS : FSRS-6 via ts-fsrs 5.4.2 (MIT). Deux usages :
//  1) SRS « caché » : chaque recherche au dictionnaire = Again ; revoir le mot dans un texte sans le chercher = Good.
//  2) Révisions explicites (cartes avec phrase de contexte) pour les mots prioritaires.
import { state, word, touchWord, today, touchDays } from "./store.js";

const F = window.FSRS;
let scheduler = null, schedRet = null;

export function sched() {
  const ret = state.settings.retention;
  if (!scheduler || schedRet !== ret) {
    scheduler = F.fsrs(F.generatorParameters({ request_retention: ret, enable_fuzz: true, maximum_interval: 3650 }));
    schedRet = ret;
  }
  return scheduler;
}

export const Rating = F.Rating;

export const toCard = c => ({ ...c, due: new Date(c.due), last_review: c.last_review ? new Date(c.last_review) : undefined });
const fromCard = c => ({
  due: +c.due, stability: c.stability, difficulty: c.difficulty, elapsed_days: c.elapsed_days,
  scheduled_days: c.scheduled_days, learning_steps: c.learning_steps ?? 0, reps: c.reps, lapses: c.lapses,
  state: c.state, last_review: c.last_review ? +c.last_review : null
});

export function ensureCard(w, now = new Date()) {
  if (!w.c) w.c = fromCard(F.createEmptyCard(now));
  return w;
}

export function review(key, rating, now = new Date()) {
  const w = word(key, true);
  ensureCard(w, now);
  const res = sched().next(toCard(w.c), now, rating);
  w.c = fromCard(res.card);
  w.rv = (w.rv || 0) + 1;
  if (w.s !== "known" && w.c.stability >= state.settings.learnedDays) { w.s = "known"; w.src = w.src || "srs"; w.kt = Date.now(); }
  touchWord(key);
  return w;
}

export function retrievability(w, now = new Date()) {
  if (!w?.c || !w.c.last_review) return null;
  return sched().get_retrievability(toCard(w.c), now, false);
}

// Prévisualise les intervalles de chaque bouton (affichage en révision explicite)
export function preview(w, now = new Date()) {
  const c = w.c ? toCard(w.c) : F.createEmptyCard(now);
  const rec = sched().repeat(c, now);
  const out = {};
  for (const r of [Rating.Again, Rating.Hard, Rating.Good, Rating.Easy]) out[r] = rec[r].card.due;
  return out;
}

// Appelé à la fin de chaque page lue : notation implicite des mots en apprentissage rencontrés.
export function gradePage(keysSeen, keysLookedUp, now = new Date()) {
  if (!state.settings.hiddenSrs) return { graded: 0 };
  let graded = 0;
  for (const key of keysSeen) {
    const w = state.words[key];
    if (!w || w.s !== "learn" || !w.c) continue;
    if (keysLookedUp.has(key)) continue; // déjà noté Again au moment de la recherche
    const last = w.c.last_review || 0;
    if (now - last < 8 * 3600e3) continue; // pas de double notation dans la même séance
    review(key, Rating.Good, now);
    graded++;
  }
  if (graded) { today().reviews += graded; touchDays(); }
  return { graded };
}

// Recherche d'un mot pendant la lecture
export function onLookup(key, ctx, now = new Date()) {
  const w = word(key, true);
  w.lk = (w.lk || 0) + 1;
  w.ll = +now;
  if (!w.fl) w.fl = +now;
  if (ctx) w.ctx = ctx.slice(0, 90);
  const wasKnownish = w.s === "seen" || !w.s;
  if (w.s === "known" && w.src !== "manual") w.s = "learn"; // un mot « acquis » qu'on recherche redevient à revoir
  else if (wasKnownish) w.s = "learn";
  if (state.settings.hiddenSrs && w.s === "learn") {
    const last = w.c?.last_review || 0;
    if (!w.c || now - last > 10 * 60e3) review(key, Rating.Again, now);
  }
  if (w.lk >= state.settings.lookupThreshold && !w.prio && w.s === "learn") {
    w.prio = +now;
    if (state.settings.fcAuto !== false) dispatchEvent(new CustomEvent("vaibu:card", { detail: { key, sent: ctx || w.ctx || "" } })); // crée la flashcard (fc.js)
  }
  touchWord(key);
  return w;
}

export function dueWords(now = new Date(), horizonMs = 24 * 3600e3) {
  const out = [];
  for (const [k, w] of Object.entries(state.words)) {
    if (w.s !== "learn" || !w.c) continue;
    if (w.c.due <= +now + horizonMs) out.push([k, w]);
  }
  return out.sort((a, b) => (retrievability(a[1], now) ?? 0) - (retrievability(b[1], now) ?? 0));
}

export function reviewQueue(now = new Date()) {
  return Object.entries(state.words)
    .filter(([, w]) => w.s === "learn" && (w.prio || w.manual) && w.c && w.c.due <= +now)
    .sort((a, b) => a[1].c.due - b[1].c.due);
}
