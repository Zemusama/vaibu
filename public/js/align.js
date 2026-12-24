// Retrouver le même passage dans une autre version d'un article. Les versions ont les mêmes titres et les mêmes images,
// dans le même ordre : on s'accroche au dernier repère commun, puis à la ligne équivalente à l'intérieur de la section.
const HEAD = /^#{2,3} /, IMG = /^〔img:([^〕|]+)/;
const flat = pages => pages.flatMap((p, page) => p.split("\n").map((text, line) => ({ page, line, text })));
const size = l => l.text.replace(/《[^》]*》|^〔img:[^〕]*〕/g, "").length || 1;
function anchors(lines, byText) {
  let n = 0;
  return lines.flatMap((l, i) => {
    const m = IMG.exec(l.text);
    if (m) return [{ key: "i:" + m[1], i }];
    return HEAD.test(l.text) ? [{ key: byText ? "t:" + l.text : "h:" + n++, i }] : [];
  });
}
// (pages de la version lue, page, ligne) -> { page, line } dans les pages de l'autre version
export function matchPosition(from, page, line, to) {
  const A = flat(from), B = flat(to);
  const at = Math.max(0, A.findIndex(l => l.page === page && l.line === line));
  const heads = L => L.filter(l => HEAD.test(l.text)).length;
  const byText = heads(A) !== heads(B);
  const other = new Map(anchors(B, byText).map(x => [x.key, x.i]));
  let a0 = -1, b0 = -1, a1 = A.length, b1 = B.length;
  for (const x of anchors(A, byText)) {
    const j = other.get(x.key);
    if (j === undefined || j <= b0) continue; // repère absent, ou dans un autre ordre
    if (x.i <= at) { a0 = x.i; b0 = j; } else { a1 = x.i; b1 = j; break; }
  }
  let k;
  if (at === a0 || b1 - b0 <= 1) k = Math.max(b0, 0);
  else if (a1 - a0 === b1 - b0) k = b0 + at - a0; // même nombre de lignes : correspondance directe
  else {
    const sum = (L, i, j) => L.slice(i, j).reduce((n, l) => n + size(l), 0);
    const goal = sum(A, a0 + 1, at) / sum(A, a0 + 1, a1) * sum(B, b0 + 1, b1);
    k = b0 + 1;
    for (let n = size(B[k]) * 0.6; k + 1 < b1 && goal > n; n += size(B[k])) k++;
  }
  return { page: B[k].page, line: B[k].line };
}
