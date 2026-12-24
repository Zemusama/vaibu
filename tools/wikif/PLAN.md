# Wikipédia adapté : objectif 1 000 articles x 4 niveaux (N5-N2) + original (demande de Zemu, 24/12)
Sources : src/*.jsonl (dump cirrus 2026-12-20 filtré ; relancer `bash run.sh <n°>` pour les parties manquantes, 0 à 14). Champs p=vues, q=label (1 良質, 2 秀逸), k=liens.
Écriture : out/aNN.txt (format dans build.py), toujours d'après le texte source, ne rien ajouter. n° d'article stables, jamais réutilisés.
Kana -> kanji (l'app met les furigana). Lectures douteuses : ruby.txt. Rubrique : cats.txt. Mesure : m.sh. Cibles vocab : N5 <1500, N4 1500-2800, N3 3000-4200, N2 5000-9000, dernier niveau = article ORIGINAL (pas de réécriture N1, demande de Zemu) ; ne jamais durcir volontairement.
Déploiement : MSG=… bash /home/claude/gen/deploy.sh. Fait : lots a01-a02 (12 articles).

## Nouveau format (24/12 après-midi) : prototype de 100 articles
Longueur COMPLÈTE à tous les niveaux (toutes les sections, tous les faits), images + légendes, niveau N3-N2 (« m »), dernier niveau = original.
fetch.py titres… (dump multistream) -> wt/ ; wiki.py titre (texte balisé + n° d'images) ; out/bNNN.txt : « + titre », « ++ sous-titre », « !n légende », « ・ liste » ; niveaux 5 4 3 m 2.
imgcheck.py (404 = pas sur Commons, exclue), cats.txt, ruby.txt, m.sh (contrôle titres/images/longueur + vocabulaire), hard.mjs (mots rares).
Cibles vocab : N5 <1200, N4 1100-2500, N3 2300-3700, N3-N2 2800-5000, N2 6000-9000. Ne pas citer les paroles de chansons.
Sujets : vie quotidienne et culture japonaise d'abord (100 titres déjà dans wt/, articles de 1 800 à 8 000 caractères en priorité).
Complets : ツチノコ てるてる坊主 お年玉 風鈴. Suivants déjà lus : 初詣 おみくじ. Restent courts (à refaire en complet) : les 11 autres de a01/a02.

RÈGLE (Zemu) : toutes les versions, N5 compris, ont toutes les images et gardent tous les faits possibles. Les versions courtes a01/a02 ne sont plus publiées (build.py filtre). Complets : 7 (+ 大福 あやとり おみくじ).
- capfr.txt : traduction française de chaque légende, obligatoire (build.py refuse sinon). Affichée au toucher (« Traduire »).
