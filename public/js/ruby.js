// Furigana d'auteur (Aozora Bunko). Dans les textes du corpus, une lecture donnée par l'auteur
// est conservée sous la forme « ｜base《lecture》 » ; l'app la retire avant l'analyse et
// s'en sert pour afficher la bonne lecture (l'analyseur se trompe souvent sur les lectures rares).
const RE = /｜([^｜《》\n]+)《([^《》\n]+)》/g;

export const hasRuby = text => text.includes("｜") && text.includes("《");
export const stripRuby = text => (hasRuby(text) ? text.replace(RE, "$1") : text);

// -> { plain, spans: [{ start, end, reading }] } (positions dans le texte nettoyé)
export function parseRuby(text) {
  if (!hasRuby(text)) return { plain: text, spans: [] };
  const spans = [];
  let plain = "", last = 0, m;
  RE.lastIndex = 0;
  while ((m = RE.exec(text))) {
    plain += text.slice(last, m.index);
    spans.push({ start: plain.length, end: plain.length + m[1].length, reading: m[2] });
    plain += m[1];
    last = m.index + m[0].length;
  }
  plain += text.slice(last);
  return { plain, spans };
}

// Normalise la notation Aozora : ruby explicite (｜漢字《かな》) et implicite (漢字《かな》 sur la suite de kanji).
// Les lectures qui ne sont pas en kana (gloses, traductions) sont supprimées.
export function normalizeAozoraRuby(t) {
  const keep = [];
  const put = (base, reading) => {
    if (!/^[\u3040-\u30ffー・]+$/.test(reading)) return base;
    keep.push([base, reading]);
    return `\u0001${keep.length - 1}\u0002`;
  };
  t = t.replace(/[｜|]([^｜|《》\n]+)《([^《》\n]+)》/g, (_, b, r) => put(b, r));
  t = t.replace(/([\u3400-\u9fff\uf900-\ufaff々〆ヶ]+)《([^《》\n]+)》/g, (_, b, r) => put(b, r));
  t = t.replace(/《[^》]*》/g, "").replace(/[｜|]/g, "");
  return t.replace(/\u0001(\d+)\u0002/g, (_, i) => `｜${keep[+i][0]}《${keep[+i][1]}》`);
}
