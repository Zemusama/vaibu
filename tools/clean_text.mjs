// Nettoyage des textes Wikimedia (dumps CirrusSearch) : retire notes, références, boîtes et mentions
// de maintenance qui ne sont pas du texte à lire.
export function cleanText(t, src) {
  if (src === "wikinews") t = t.replace(/ウィキニュースに掲載された記事は、執筆・公開された時点[\s\S]*$/, "");
  if (["wikipedia", "wikibooks", "wikivoyage", "wikiversity", "wikinews"].includes(src)) {
    // notes et références : tout ce qui suit le premier « ^ » de note de bas de page
    const m = /(?:^|[^\x21-\x7e])\^ /.exec(t);
    if (m) t = t.slice(0, m.index + (m.index === 0 && m[0][0] === "^" ? 0 : 1));
    t = t.replace(/ウィキメディア・コモンズには[^\n]*/g, "")
      .replace(/エラー: [^\n。]*[。]?/g, "")
      .replace(/\{\{[^{}\n]*\}\}[^\n。]*(?:\(カテゴリ\))?/g, "")
      .replace(/CS1メンテナンス[^\n]*?\(カテゴリ\)/g, "")
      .replace(/\[\[(?:[^\]|\n]*\|)?([^\]\n]*)\]\]/g, "$1")
      .replace(/[^。\n]*\d{4}年\d{1,2}月\d{1,2}日閲覧。/g, "")
      .replace(/<ref[^>]*>?/g, "")
      .replace(/https?:\/\/\S+/g, "")
      .replace(/\[(?:注釈?\s*\d+|\d+|要出典|要検証|要説明|いつ\?|誰\?|どこ\?|どれ\?|脚注の使い方|疑問点 – ノート)[^\]\n]{0,12}\]/g, "");
  }
  return t.split("\n").map(l => l.trim()).filter(l => l && !l.includes("\\displaystyle") && !l.includes("{{") && /[\u3040-\u30ff\u4e00-\u9fff]/.test(l)).join("\n");
}
