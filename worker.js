// Cloudflare Worker : sert le site statique (public/), reçoit les cartes de Yomitan (anki-bridge.js) et relaie quelques appels en lecture seule vers l'API jpdb.io.
// La clé jpdb de l'utilisateur transite dans l'en-tête Authorization de sa requête ; elle n'est ni stockée ni journalisée.
import { ankiBridge } from "./anki-bridge.js";

const JPDB_ALLOWED = new Set(["ping", "list-user-decks", "list-special-decks", "deck/list-vocabulary", "lookup-vocabulary"]);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (url.pathname === "/anki" || url.pathname.startsWith("/anki/")) return ankiBridge(req, url); // Yomitan -> flashcards
    if (url.pathname.startsWith("/api/jpdb/")) {
      const path = url.pathname.slice("/api/jpdb/".length);
      const origin = req.headers.get("Origin");
      if (origin && origin !== url.origin) return json({ error: "origine non autorisée" }, 403);
      if (req.method !== "POST") return json({ error: "POST uniquement" }, 405);
      if (!JPDB_ALLOWED.has(path)) return json({ error: "point d'accès non autorisé" }, 400);
      const r = await fetch("https://jpdb.io/api/v1/" + path, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: req.headers.get("Authorization") || "" },
        body: await req.text(),
      });
      return new Response(r.body, { status: r.status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    }
    return env.ASSETS.fetch(req);
  },
};

const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });
