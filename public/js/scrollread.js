// Lecture continue d'un article entier : suit le défilement, mémorise la place et compte comme lus les passages
// restés à l'écran assez longtemps. Faire défiler vite ne compte pas : les mots survolés ne sont pas « connus ».
import { state, touchCore } from "./store.js";
import { paginate } from "./nlp.js";

const CHUNK = 450;        // caractères par passage compté (l'équivalent d'une page)
const FAST = 18;          // caractères par seconde : au-delà, on survole

// Ligne où reprendre un article commencé
export function savedLine(t) {
  const r = state.readTexts[t.id];
  if (!r || r.done || !r.page) return 0;
  if (r.line != null) return r.line;
  const ps = paginate(t.text, state.settings.pageChars); // progression enregistrée avant la lecture continue, en pages
  return r.page < ps.length ? ps.slice(0, r.page).join("\n").split("\n").length : 0;
}

// Vitesse de lecture personnelle (caractères/minute), d'après les jours passés
function speed() {
  const d = Object.values(state.days || {}).slice(-14), ms = d.reduce((n, x) => n + (x.ms || 0), 0), c = d.reduce((n, x) => n + (x.chars || 0), 0);
  return ms > 6e5 && c > 1500 ? Math.min(700, Math.max(60, c / (ms / 6e4))) : 160;
}

export function trackReading({ view, box, an, pg, idle, before, onRead }) {
  const lines = [[]];
  for (const t of an.tokens) t.nl ? lines.push([]) : lines[lines.length - 1].push(t);
  const len = lines.map(l => l.reduce((n, t) => n + t.s.length, 0)), total = len.reduce((a, b) => a + b, 0) || 1;
  const read = pg.read ||= new Set(Array.from({ length: pg.startLine || 0 }, (_, i) => i));
  const chunks = [];
  for (let i = 0, a = 0, n = 0; i < lines.length; i++) {
    n += len[i];
    if (n >= CHUNK || i === lines.length - 1) { chunks.push({ a, b: i, chars: n, ms: 0, done: false }); a = i + 1; n = 0; }
  }
  const last = chunks[chunks.length - 1], prev = chunks[chunks.length - 2];
  if (prev && last.chars < CHUNK * 0.3) { prev.b = last.b; prev.chars += last.chars; chunks.pop(); }
  for (const c of chunks) c.done = Array.from({ length: c.b - c.a + 1 }, (_, i) => read.has(c.a + i)).every(Boolean);

  const credit = c => {
    c.done = true;
    const ls = []; for (let i = c.a; i <= c.b; i++) if (!read.has(i)) { ls.push(i); read.add(i); }
    const tokens = ls.flatMap(i => lines[i]);
    if (!tokens.length) return;
    const part = { tokens, chars: ls.reduce((n, i) => n + len[i], 0), words: tokens.filter(t => t.content).length };
    before(part); onRead(part);
  };
  const need = c => c.chars / FAST * 1000;
  const top = () => Math.max(view.querySelector(".vtop")?.getBoundingClientRect().bottom || 0, 0);
  const bar = view.querySelector(".vline i"), txt = view.querySelector(".vtxt"), cpm = speed();

  let raf = 0;
  const progress = () => { // part de l'article déjà passée au-dessus du bas de l'écran
    raf = 0;
    const kids = box.children, foot = innerHeight * 0.85;
    let n = 0;
    for (let i = 0; i < kids.length; i++) {
      const r = kids[i].getBoundingClientRect();
      if (r.bottom <= foot) n += len[i];
      else { if (r.top < foot) n += len[i] * (foot - r.top) / (r.height || 1); break; }
    }
    const f = Math.min(1, n / total), min = Math.ceil(total * (1 - f) / cpm);
    if (bar) bar.style.width = f * 100 + "%";
    const s = f > 0.985 ? "Fin de l'article" : `${Math.round(f * 100)} % · encore ≈ ${min} min`;
    if (txt && txt.textContent !== s) txt.textContent = s;
  };
  const onScroll = () => { raf ||= requestAnimationFrame(progress); };
  addEventListener("scroll", onScroll, { passive: true });
  progress();

  let saved = pg.startLine || 0, savedAt = 0;
  const savePlace = force => {
    if (!box.isConnected) return;
    const y = top() + 16, i = [...box.children].findIndex(e => e.getBoundingClientRect().bottom > y);
    if (i < 0) return;
    pg.startLine = i;
    const r = state.readTexts[pg.textId];
    if (i === saved || r?.done || !force && Date.now() - savedAt < 4000) return;
    saved = i; savedAt = Date.now();
    if (i > 0) state.readTexts[pg.textId] = { ts: Date.now(), page: 1, line: i, done: false, title: pg.title };
    else delete state.readTexts[pg.textId];
    touchCore();
  };
  const tick = () => {
    if (!box.isConnected) return stop(false, true);
    if (document.hidden || idle()) return;
    savePlace();
    const y0 = top(), y1 = innerHeight, kids = box.children, vis = [];
    for (const c of chunks) {
      const A = kids[c.a]?.getBoundingClientRect(), B = kids[c.b]?.getBoundingClientRect();
      if (!A || !B) continue;
      const v = Math.min(B.bottom, y1) - Math.max(A.top, y0);
      if (v > 0) vis.push([c, v]);
      c.passed = B.bottom < y1 * 0.7 || c === chunks[chunks.length - 1] && B.bottom <= y1;
    }
    const sum = vis.reduce((n, [, v]) => n + v, 0);
    for (const [c, v] of vis) c.ms += 1000 * v / sum;
    for (const c of chunks) if (!c.done && c.passed && c.ms >= need(c)) credit(c);
  };
  const iv = setInterval(tick, 1000);
  function stop(finished, gone) {
    clearInterval(iv); removeEventListener("scroll", onScroll);
    if (gone) return;
    if (finished) { for (const c of chunks) if (!c.done && c.ms >= need(c) * 0.5) credit(c); } // fin d'article : les derniers passages comptent s'ils ont été vus
    else savePlace(true);
  }
  return { stop, chunks };
}
