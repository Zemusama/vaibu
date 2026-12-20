// Rang de fréquence d'une clé de lemme, même règle partout (finalize-lite, build-books, measure-gen, fix-book-ranks) :
// rang JMdict (corrigé) ; sinon sans préfixe お/ご/御 ; sinon rang « sous-titres » des mots hors dictionnaire ; sinon 40 000.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export function loadRanks() {
  const D = JSON.parse(fs.readFileSync(path.join(ROOT, "data/dict.json"), "utf8"));
  const rank = new Map();
  for (const e of D) { const key = e[1].length && !e[6] ? e[1][0] : e[2][0]; if (!rank.has(key) || rank.get(key) > e[4]) rank.set(key, e[4]); }
  const xp = path.join(ROOT, "data/extra-ranks.json");
  const extra = fs.existsSync(xp) ? JSON.parse(fs.readFileSync(xp, "utf8")) : {};
  const POT = { え: "う", け: "く", げ: "ぐ", せ: "す", て: "つ", ね: "ぬ", べ: "ぶ", め: "む", れ: "る" };
  const pot = key => (key.endsWith("る") && POT[key.slice(-2, -1)] && [...key].length >= 3) ? rank.get(key.slice(0, -2) + POT[key.slice(-2, -1)]) : undefined;
  return key => rank.get(key) ?? (/^[おご御]./.test(key) ? rank.get(key.slice(1)) : undefined) ?? pot(key) ?? extra[key] ?? 40000;
}
