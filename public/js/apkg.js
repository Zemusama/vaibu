// Paquets Anki complets : import (.apkg / .colpkg, tous formats) et export (.apkg), avec types de notes, médias,
// planification et historique. Tout se passe dans le navigateur.
import { FC, ensureDeck, touchMeta, touchNote, putMedia, getMedia, mimeOf, newId, subtree, deckName, decks, genCards, dayStart, DEFAULT_CFG } from "./fc.js";
import { loadSql, guessField, cleanField } from "./anki.js";
import { state } from "./store.js";
import { sched } from "./srs.js";
import { stripHtml } from "./fcrender.js";
import { clamp } from "./util.js";

const BASE = new URL("../", import.meta.url).href;
const DAY = 864e5;

// ---------- protobuf minimal (format récent d'Anki) ----------
function pb(u8) {
  const o = {}; let i = 0;
  const vi = () => { let r = 0, m = 1, b; do { b = u8[i++]; r += (b & 127) * m; m *= 128; } while (b & 128); return r; };
  while (i < u8.length) {
    const t = vi(), f = Math.floor(t / 8), w = t % 8; let v;
    if (w === 0) v = vi(); else if (w === 2) { const n = vi(); v = u8.subarray(i, i + n); i += n; } else if (w === 5) { v = u8.subarray(i, i + 4); i += 4; } else if (w === 1) { v = u8.subarray(i, i + 8); i += 8; } else break;
    (o[f] ||= []).push(v);
  }
  return o;
}
const td = new TextDecoder(), str = v => (v?.[0] ? td.decode(v[0]) : "");

// ---------- lecture ----------
export async function openApkg(file, onProgress = () => {}) {
  onProgress("Ouverture du fichier…");
  const [{ unzipSync }, { decompress }, SQL] = await Promise.all([import(BASE + "vendor/fflate-0.8.2.mjs"), import(BASE + "vendor/fzstd-0.1.1.mjs"), loadSql()]);
  const zip = new Uint8Array(await file.arrayBuffer()), sizes = {};
  const head = unzipSync(zip, { filter: f => { sizes[f.name] = f.originalSize; return /^(collection\.anki2|collection\.anki21b?|media)$/.test(f.name); } });
  const modern = !!head["collection.anki21b"];
  const dbBytes = modern ? decompress(head["collection.anki21b"]) : head["collection.anki21"] || head["collection.anki2"];
  if (!dbBytes) throw new Error("ce fichier n'est pas un export Anki (.apkg ou .colpkg)");
  onProgress("Lecture des cartes…");
  const d = new SQL.Database(dbBytes);
  const q = sql => { try { const r = d.exec(sql)[0]; return r ? r.values : []; } catch { return []; } };
  const col = q("select crt, models, decks, dconf from col")[0] || [0, "{}", "{}", "{}"];
  const models = {}, dk = {}, J = s => { try { return JSON.parse(s || "{}"); } catch { return {}; } };
  const nts = q("select id, name, config from notetypes");
  if (nts.length) {
    for (const [id, name, cfg] of nts) { const c = pb(cfg || new Uint8Array()); models[id] = { id: String(id), name, cloze: c[1]?.[0] === 1, css: str(c[3]), flds: [], tmpls: [] }; }
    for (const [nt, ord, name] of q("select ntid, ord, name from fields")) if (models[nt]) models[nt].flds[ord] = name;
    for (const [nt, ord, name, cfg] of q("select ntid, ord, name, config from templates")) if (models[nt]) { const c = pb(cfg); models[nt].tmpls[ord] = { name, q: str(c[1]), a: str(c[2]) }; }
    for (const [id, name] of q("select id, name from decks")) dk[id] = { name: String(name).replace(/\x1f/g, "::") };
  } else {
    for (const m of Object.values(J(col[1]))) models[m.id] = { id: String(m.id), name: m.name, cloze: m.type === 1, css: m.css || "", flds: m.flds.map(f => f.name), tmpls: m.tmpls.map(t => ({ name: t.name, q: t.qfmt, a: t.afmt })) };
    const dconf = J(col[3]);
    for (const x of Object.values(J(col[2]))) { const c = dconf[x.conf]; dk[x.id] = { name: x.name, cfg: c ? { n: c.new?.perDay ?? 20, r: c.rev?.perDay ?? 200 } : null }; }
  }
  const notes = q("select id, guid, mid, mod, tags, flds from notes");
  const cards = q("select id, nid, did, ord, type, queue, due, ivl, factor, reps, lapses, odue, odid, flags, data from cards");
  const revs = new Map();
  for (const [id, cid, ease, ivl, last, factor, time, type] of q("select id, cid, ease, ivl, lastIvl, factor, time, type from revlog order by id")) { let l = revs.get(cid); if (!l) revs.set(cid, l = []); l.push([id, ease, ivl, last, factor, time, type]); }
  d.close();
  if (notes.length <= 1 && cards.length <= 1 && /update|mettre à jour|アップデート|更新/i.test(notes[0]?.[5] || "") && !modern) throw new Error("export incomplet : dans Anki, refais l'export en cochant « Prise en charge des anciennes versions d'Anki », ou utilise un .colpkg");
  // médias : { nom dans le zip : nom du fichier }
  const media = {};
  if (head.media) {
    if (modern) { const o = pb(decompress(head.media)); (o[1] || []).forEach((e, i) => { const x = pb(e); media[x[255]?.[0] ?? i] = str(x[1]); }); }
    else Object.assign(media, J(td.decode(head.media)));
  }
  for (const k of Object.keys(media)) if (!(k in sizes)) delete media[k];
  const perDeck = {}; for (const c of cards) { const id = c[12] || c[2]; perDeck[id] = (perDeck[id] || 0) + 1; }
  const used = {}; for (const n of notes) (used[n[2]] ||= []).push(n);
  const list = Object.entries(used).map(([mid, ns]) => { const m = models[mid]; return { ...m, count: ns.length, sample: ns.slice(0, 200).map(n => n[5].split("\x1f")) }; });
  for (const m of list) m.wf = guessField(m.flds, m.sample);
  return {
    name: file.name, crt: col[0], models: list, notes, cards, revs, media,
    decks: Object.entries(perDeck).map(([id, n]) => ({ id, n, name: dk[id]?.name || "Paquet", cfg: dk[id]?.cfg })).sort((a, b) => a.name.localeCompare(b.name, "ja")),
    studied: cards.filter(c => c[4] > 0).length,
    mediaBytes: Object.keys(media).reduce((a, k) => a + (sizes[k] || 0), 0), nMedia: Object.keys(media).length,
    readMedia: names => { const o = unzipSync(zip, { filter: f => names.has(f.name) }); if (modern) for (const k in o) o[k] = decompress(o[k]); return o; },
    sizes,
  };
}

const dFromFactor = f => clamp(5 + (2.5 - (f || 2500) / 1000) * 4.17, 1, 10); // facilité SM-2 -> difficulté FSRS
const factorFromD = D => Math.round(clamp(2.5 - ((D || 5) - 5) / 4.17, 1.3, 3.5) * 1000);

// Mémoire FSRS recalculée d'après l'historique quand Anki ne l'a pas enregistrée.
function replay(h) {
  if (!h.length || h[0][6] !== 0) return null;
  let m = null, last = 0;
  try { for (const [t, e, , , , , ty] of h) { if (e < 1 || e > 4 || ty === 4 || ty === 3) continue; m = sched().next_state(m, last ? Math.max(0, Math.round((t - last) / DAY)) : 0, e); last = t; } } catch { return null; }
  return m && m.stability > 0 ? { s: m.stability, D: m.difficulty } : null;
}

function cardFrom(c, crt, revs, keep, i) {
  const [id, , did, ord, type, queue, due, ivl, factor, reps, lapses, odue, odid, flags, data] = c;
  const deck = odid || did, o = { i: id, o: ord, d: deck, q: 0, due: 0, s: 0, D: 0, sd: 0, el: 0, ls: 0, r: 0, l: 0, lr: 0, p: type === 0 ? (odid && odue ? odue : due) : i, h: [] };
  if (flags % 8) o.fl = flags % 8;
  if (factor) o.ef = factor; // facilité SM-2 d'origine, rendue telle quelle à l'export
  if (!keep) return o;
  if (queue === -1) o.x = 1;
  if (type === 0) return o;
  const h = revs.get(id) || []; let mem = {}; try { mem = JSON.parse(data || "{}"); } catch { /* données d'extension */ }
  const d0 = odid && odue ? odue : due, ms = d0 > 1e8 ? d0 * 1000 : crt * 1000 + d0 * DAY; // jour de la collection, ou horodatage en apprentissage
  const real = h.filter(x => x[1] >= 1);
  o.h = h; o.r = reps; o.l = lapses; o.q = type; o.due = ms;
  o.lr = real.length ? real[real.length - 1][0] : mem.lrt ? mem.lrt * 1000 : type === 2 ? ms - Math.max(1, ivl) * DAY : Date.now();
  const m = mem.s ? { s: mem.s, D: mem.d || 5 } : replay(h);
  o.s = Math.max(0.1, m?.s ?? (ivl > 0 ? ivl : 0.4)); o.D = m?.D ?? dFromFactor(factor);
  o.sd = type === 2 ? Math.max(1, ivl) : 0; o.el = o.sd;
  if (type === 3) o.sd = 0;
  return o;
}

const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// opts : { decks:Set d'ids retenus, keep:garder la progression, media:bool, lvl:compte pour le niveau, wf:{mid:champ} }
export async function importApkg(pkg, opts, onProgress = () => {}) {
  const mmap = {}, dmap = {};
  for (const m of pkg.models) {
    const { count, sample, ...def } = m, wf = opts.wf?.[m.id] ?? m.wf;
    let cur = FC.models[m.id];
    if (!cur || cur.del) cur = Object.values(FC.models).find(x => !x.del && x.name === m.name && same(x.flds, m.flds)) || null;
    if (cur && same(cur.flds, m.flds)) { Object.assign(cur, { tmpls: def.tmpls, css: def.css, wf }); touchMeta(cur); mmap[m.id] = cur.id; } // même type : on prend la dernière mise en page
    else { const id = cur ? String(newId()) : m.id; FC.models[id] = { ...def, id, wf, u: 1 }; touchMeta(FC.models[id]); mmap[m.id] = id; }
  }
  for (const d of pkg.decks) if (!opts.decks || opts.decks.has(d.id)) { const x = ensureDeck(d.name, { id: +d.id > 1e9 ? d.id : null, cfg: d.cfg || {}, lvl: opts.lvl }); x.lvl = opts.lvl !== false; touchMeta(x); dmap[d.id] = x.id; }
  const byNote = new Map(); pkg.cards.forEach((c, i) => { let l = byNote.get(c[1]); if (!l) byNote.set(c[1], l = []); l.push([c, i]); });
  const guids = new Map(); for (const n of FC.notes.values()) guids.set(n.g, n);
  const res = { added: 0, updated: 0, same: 0, cards: 0, media: 0 }, wanted = new Set();
  let k = 0;
  for (const [id, guid, mid, mod, tags, flds] of pkg.notes) {
    if (++k % 2000 === 0) { onProgress(`Notes : ${k}/${pkg.notes.length}`); await new Promise(r => setTimeout(r)); }
    const cs = (byNote.get(id) || []).filter(([c]) => dmap[c[12] || c[2]]).map(([c, i]) => { const x = cardFrom(c, pkg.crt, pkg.revs, opts.keep, i); x.d = dmap[x.d]; return x; });
    if (!cs.length) continue;
    const f = flds.split("\x1f"), t = String(tags).trim().split(/\s+/).filter(Boolean), old = guids.get(guid);
    res.cards += cs.length;
    for (const m of flds.matchAll(/\[sound:([^\]]+)\]|\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>"']+))/gi)) { const n = m[1] || m[2] || m[3] || m[4]; wanted.add(n); }
    if (old) {
      // réimport : contenu mis à jour, et la révision la plus récente est gardée carte par carte
      let ch = false;
      if (!same(old.f, f) && mod * 1000 >= (old.mod || 0)) { old.f = f; old.t = t; ch = true; }
      for (const c of cs) { const o = old.c.find(x => x.o === c.o); if (!o) { old.c.push(c); ch = true; } else if (opts.keep && c.lr > (o.lr || 0)) { Object.assign(o, c, { d: o.d }); if (!c.x) delete o.x; ch = true; } }
      if (ch) { old.mod = mod * 1000; touchNote(old); res.updated++; } else res.same++;
      continue;
    }
    let nid = id; while (FC.notes.has(nid)) nid++;
    const n = { id: nid, g: guid, m: mmap[mid], f, t, c: cs, s: guid.startsWith("vaibu") ? "vaibu" : "anki", mod: mod * 1000 };
    FC.tomb.delete(nid); FC.notes.set(nid, n); touchNote(n); res.added++;
  }
  if (opts.media && pkg.nMedia) {
    // fichiers utilisés par les notes retenues, plus ceux des mises en page (préfixe « _ »)
    const dec = s => { try { return decodeURIComponent(s); } catch { return s; } }, w = new Set([...wanted].map(dec));
    const todo = Object.entries(pkg.media).filter(([, n]) => n.startsWith("_") || w.has(n) || wanted.has(n));
    for (let i = 0; i < todo.length;) {
      const lot = new Map(); let sz = 0;
      while (i < todo.length && lot.size < 200 && sz < 40e6) { lot.set(todo[i][0], todo[i][1]); sz += pkg.sizes[todo[i][0]] || 0; i++; }
      const got = pkg.readMedia(lot);
      await putMedia(Object.entries(got).map(([z, u]) => ({ n: lot.get(z), b: new Blob([u], { type: mimeOf(lot.get(z)) }) })));
      res.media += Object.keys(got).length; onProgress(`Images et sons : ${res.media}/${todo.length}`); await new Promise(r => setTimeout(r));
    }
    navigator.storage?.persist?.().catch(() => {});
  }
  return res;
}
export const sampleWords = (m, wf) => m.sample.map(r => cleanField(r[wf])).filter(Boolean).slice(0, 6);

// ---------- export ----------
const SCHEMA = `create table col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);
create table notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
create table cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
create table revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
create table graves (usn integer not null, oid integer not null, type integer not null);
create index ix_notes_usn on notes (usn); create index ix_cards_usn on cards (usn); create index ix_revlog_usn on revlog (usn); create index ix_cards_nid on cards (nid); create index ix_cards_sched on cards (did, queue, due); create index ix_revlog_cid on revlog (cid); create index ix_notes_csum on notes (csum);`;
const LATEX = ["\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n", "\\end{document}"];
async function csum(s) { const h = new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(s))); return ((h[0] << 24) | (h[1] << 16) | (h[2] << 8) | h[3]) >>> 0; }

export async function exportApkg(deckId, { keep = true, media = true } = {}, onProgress = () => {}) {
  const [{ zipSync }, SQL] = await Promise.all([import(BASE + "vendor/fflate-0.8.2.mjs"), loadSql()]);
  const ids = new Set(deckId ? subtree(deckId) : decks().map(d => d.id)), notes = [...FC.notes.values()].filter(n => n.c.some(c => ids.has(c.d)));
  if (!notes.length) throw new Error("ce paquet est vide");
  const now = Date.now(), sec = Math.floor(now / 1000);
  let first = now; for (const n of notes) for (const c of n.c) if (c.q === 2) first = Math.min(first, c.due, c.lr || now);
  const crt = Math.floor(dayStart(first) / 1000), day = ms => Math.floor((dayStart(ms) / 1000 - crt + 7200) / 86400); // + 2 h : heure d'été
  const mj = {}, dj = {};
  for (const mid of new Set(notes.map(n => n.m))) {
    const m = FC.models[mid];
    mj[mid] = { id: +mid, name: m.name, type: m.cloze ? 1 : 0, mod: sec, usn: -1, sortf: 0, did: 1, css: m.css, latexPre: LATEX[0], latexPost: LATEX[1], latexsvg: false, req: m.tmpls.map((_, i) => [i, "any", [0]]), tags: [], vers: [],
      flds: m.flds.map((name, ord) => ({ name, ord, sticky: false, rtl: false, font: "Arial", size: 20, media: [] })),
      tmpls: m.tmpls.map((t, ord) => ({ name: t.name, ord, qfmt: t.q, afmt: t.a, did: null, bqfmt: "", bafmt: "" })) };
  }
  const deckJson = (id, name, conf = 1) => ({ id: +id, name, mod: sec, usn: -1, desc: "", dyn: 0, conf, collapsed: false, browserCollapsed: false, extendNew: 0, extendRev: 0, newToday: [0, 0], revToday: [0, 0], lrnToday: [0, 0], timeToday: [0, 0] });
  dj[1] = deckJson(1, "Default");
  const conf = (id, name, c) => ({ id, name, mod: sec, usn: -1, maxTaken: 60, autoplay: true, timer: 0, replayq: true, dyn: false, new: { bury: true, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 0], order: 1, perDay: c.n }, rev: { bury: true, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: c.r, hardFactor: 1.2 }, lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 } });
  const dconf = { 1: conf(1, "Default", DEFAULT_CFG) };
  for (const id of new Set([...ids].filter(i => FC.decks[i]))) { const c = { ...DEFAULT_CFG, ...FC.decks[id].cfg }, own = c.n !== DEFAULT_CFG.n || c.r !== DEFAULT_CFG.r; if (own) dconf[id] = conf(+id, "Vaibū " + deckName(id), c); dj[id] = deckJson(id, deckName(id), own ? +id : 1); }
  const db = new SQL.Database(); db.run("pragma page_size=4096;" + SCHEMA);
  db.run("insert into col values (1,?,?,?,11,0,0,0,?,?,?,?,'{}')", [crt, now, now, JSON.stringify({ nextPos: 1, estTimes: true, activeDecks: [1], sortType: "noteFld", timeLim: 0, sortBackwards: false, addToCur: true, curDeck: 1, newSpread: 0, dueCounts: true, curModel: +Object.keys(mj)[0], collapseTime: 1200, schedVer: 2 }), JSON.stringify(mj), JSON.stringify(dj), JSON.stringify(dconf)]);
  db.run("begin");
  const sn = db.prepare("insert into notes values (?,?,?,?,-1,?,?,?,?,0,'')"), sc = db.prepare("insert into cards values (?,?,?,?,?,-1,?,?,?,?,?,?,?,?,0,0,?,?)"), sr = db.prepare("insert or ignore into revlog values (?,?,-1,?,?,?,?,?,?)");
  const cids = new Set(), rids = new Set(), files = new Set(), ret = state.settings.retention; let k = 0, pos = 1;
  for (const n of notes) {
    if (++k % 1000 === 0) { onProgress(`Notes : ${k}/${notes.length}`); await new Promise(r => setTimeout(r)); }
    const m = FC.models[n.m], f = m.flds.map((_, i) => n.f[i] ?? ""), sf = stripHtml(f[0]);
    sn.run([n.id, n.g, +n.m, Math.floor((n.u || now) / 1000), n.t?.length ? ` ${n.t.join(" ")} ` : "", f.join("\x1f"), sf, await csum(sf)]);
    for (const x of f.join(" ").matchAll(/\[sound:([^\]]+)\]|\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>"']+))/gi)) { const u = x[1] || x[2] || x[3] || x[4]; if (!/^(https?:|data:)/i.test(u)) { let v = u.replace(/&amp;/g, "&"); try { v = decodeURIComponent(v); } catch { /* nom brut */ } files.add(v); } }
    for (const c of n.c) {
      if (!ids.has(c.d)) continue;
      let id = c.i || n.id + c.o; while (cids.has(id)) id++; cids.add(id);
      const q = keep ? c.q : 0, due = q === 0 ? pos++ : q === 2 ? day(c.due) : Math.floor(c.due / 1000), ivl = q === 2 ? Math.max(1, Math.round(c.sd)) : q === 3 ? 1 : 0;
      const data = q && c.s ? JSON.stringify({ s: +c.s.toFixed(4), d: +c.D.toFixed(3), dr: ret, lrt: Math.floor(c.lr / 1000) }) : "{}";
      sc.run([id, n.id, +c.d, c.o, sec, q, keep && c.x ? -1 : q === 0 ? 0 : q === 2 ? 2 : 1, due, ivl, q ? c.ef || factorFromD(c.D) : 0, q ? c.r : 0, q ? c.l : 0, q === 1 ? 2002 : q === 3 ? 1001 : 0, c.fl || 0, data]);
      if (keep) for (const h of c.h || []) { let t = h[0]; while (rids.has(t)) t++; rids.add(t); sr.run([t, id, h[1], h[2], h[3] || 0, h[4] || 0, h[5] || 0, h[6] || 0]); }
    }
  }
  sn.free(); sc.free(); sr.free(); db.run("commit");
  for (const m of Object.values(mj)) for (const x of (m.css + m.tmpls.map(t => t.qfmt + t.afmt).join(" ")).matchAll(/["'(\s](_[^"')\s]+\.\w{2,5})/g)) files.add(x[1]);
  const out = {}, map = {}; let i = 0;
  if (media) for (const name of files) { const b = await getMedia(name); if (b) { map[i] = name; out[i] = [new Uint8Array(await b.arrayBuffer()), { level: 0 }]; i++; if (i % 100 === 0) onProgress(`Images et sons : ${i}/${files.size}`); } }
  out["collection.anki2"] = db.export(); db.close();
  out.media = new TextEncoder().encode(JSON.stringify(map));
  return { blob: new Blob([zipSync(out, { level: 6 })], { type: "application/octet-stream" }), notes: notes.length, media: i, name: (deckId ? deckName(deckId) : "Vaibu") .replace(/::/g, "-").replace(/[^\p{L}\p{N} ._-]/gu, "").trim() + ".apkg" };
}
