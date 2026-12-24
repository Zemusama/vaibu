# Wikipédia adapté : objectif 1 000 articles x 4 niveaux (N5-N2) + original (demande de Zemu, 24/12)
Sources : src/*.jsonl (dump cirrus 2026-12-20 filtré ; relancer `bash run.sh <n°>` pour les parties manquantes, 0 à 14). Champs p=vues, q=label (1 良質, 2 秀逸), k=liens.
Écriture : out/aNN.txt (format dans build.py), toujours d'après le texte source, ne rien ajouter. n° d'article stables, jamais réutilisés.
Kana -> kanji (l'app met les furigana). Lectures douteuses : ruby.txt. Rubrique : cats.txt. Mesure : m.sh. Cibles vocab : N5 <1500, N4 1500-2800, N3 3000-4200, N2 5000-9000, dernier niveau = article ORIGINAL (pas de réécriture N1, demande de Zemu) ; ne jamais durcir volontairement.
Déploiement : MSG=… bash /home/claude/gen/deploy.sh. Fait : lots a01-a02 (12 articles).
