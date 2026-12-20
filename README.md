# Vaibū

Application web d'entraînement à la lecture du japonais : textes réels (Aozora Bunko, Wikipédia, Wikinews,
Global Voices, Wikibooks, Wikivoyage, Wikiversity, ville d'Osaka) calibrés au niveau du lecteur, lookups,
révisions FSRS cachées.

- `public/` : le site statique déployé tel quel (Cloudflare Pages, dossier de sortie `public`, aucune commande de build).
  Le corpus (`public/data/real/*.gz.txt`) est stocké en gzip + base64 et décompressé dans le navigateur.
- `tools/` : scripts de construction du dictionnaire et du corpus.

Licences des textes : voir l'attribution affichée sous chaque texte dans le lecteur
(domaine public, CC BY-SA, CC BY, 政府標準利用規約 2.0).
