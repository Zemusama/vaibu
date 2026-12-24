// Mise en forme légère des articles, ligne par ligne :
//   « ## Titre » / « ### Sous-titre » ;  « ・élément de liste » ;  « 〔img:Nom du fichier.jpg|traduction française〕Légende » (fichier Wikimedia Commons)
// Les marques sont retirées avant l'analyse ; titres et légendes restent du texte lisible au dictionnaire.
const LINE = /^(?:(#{2,3}) |〔img:([^〕|]+)(?:\|([^〕]*))?〕)/;
export const isMarked = l => LINE.test(l);
export function parseMarkup(text) {
  const kinds = [];
  const plain = text.split("\n").map(l => {
    const m = LINE.exec(l);
    kinds.push(m ? (m[1] ? { h: m[1].length } : { img: m[2], fr: m[3] || "" }) : l.startsWith("・") ? { li: true } : null);
    return m ? l.slice(m[0].length) || "図" : l;
  }).join("\n");
  return { plain, kinds };
}
export const stripMarkup = text => (/^(#{2,3} |〔img:)/m.test(text) ? parseMarkup(text).plain : text);

const enc = f => encodeURIComponent(f.replace(/ /g, "_"));
export const imgUrl = (f, w = 960) => `https://commons.wikimedia.org/wiki/Special:FilePath/${enc(f)}?width=${w}`;
export const imgPage = f => `https://commons.wikimedia.org/wiki/File:${enc(f)}`;

// Auteur et licence de chaque image, demandés à Commons au moment de l'affichage.
const credits = new Map();
// Crédits de Commons en français : mentions automatiques et licences sans nom propre.
const frAuthor = a => a.replace(/^No machine-readable author provided\.\s*(.+?) assumed.*$/i, "$1").replace(/^(Unknown author|Unknown|Anonymous)(\s*(Unknown author|Anonymous))*$/i, "Auteur inconnu")
  .replace(/^(User:|Photo(graph)? by |Created by |Author: ?)/i, "").replace(/^The original uploader was (.+?) at (.+?)\.?$/i, "$1 ($2)").replace(/ at (Japanese|English|Chinese) Wikipedia$/i, " (Wikipédia)").replace(/\s*\((talk|contributions|talk · contribs)\)/gi, "");
const frLicense = l => l.replace(/^Public domain$/i, "Domaine public").replace(/^CC0$/i, "CC0 (domaine public)").replace(/^Copyrighted free use$/i, "Libre d'usage").replace(/^Attribution$/i, "Avec attribution");
const plainText = html => new DOMParser().parseFromString(html || "", "text/html").body.textContent.replace(/\s+/g, " ").trim();
export async function loadCredits(files) {
  const todo = [...new Set(files)].filter(f => !credits.has(f)).slice(0, 50);
  if (todo.length) try {
    const u = "https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&origin=*&prop=imageinfo&iiprop=extmetadata&iiextmetadatafilter=Artist|LicenseShortName&titles=" + encodeURIComponent(todo.map(f => "File:" + f).join("|"));
    const j = await (await fetch(u)).json();
    const norm = new Map((j.query.normalized || []).map(n => [n.to, n.from]));
    for (const p of j.query.pages || []) {
      const m = p.imageinfo?.[0]?.extmetadata; if (!m) continue;
      const auto = /^No machine-readable author/i.test(plainText(m.Artist?.value)) && /public domain|CC0/i.test(m.LicenseShortName?.value || ""); // mention automatique de Commons : sans intérêt
      credits.set((norm.get(p.title) || p.title).replace(/^File:/, ""), [auto ? "" : frAuthor(plainText(m.Artist?.value)).slice(0, 80), frLicense(plainText(m.LicenseShortName?.value))].filter(Boolean).join(" · "));
    }
  } catch { /* hors ligne ou limite atteinte : le lien vers la page Commons suffit */ }
  return credits;
}
