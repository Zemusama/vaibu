// Comptes utilisateurs sur le site hébergé (Supabase : e-mail + mot de passe).
// Fournit à store.js un « db » de même forme que la capacité db de l'artefact :
// db.doc("data/users/<uid>/<id>").get() / .set(obj), stocké dans la table vaibu_docs.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

let client = null, loading = null;
export const accountsEnabled = () => !!(SUPABASE_URL && SUPABASE_KEY) && !window.claude?.use;

async function sb() {
  if (client) return client;
  if (!loading) loading = import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.1/+esm")
    .then(m => (client = m.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true } })));
  return loading;
}

const FR = {
  "Invalid login credentials": "E-mail ou mot de passe incorrect.",
  "User already registered": "Un compte existe déjà avec cet e-mail : connecte-toi.",
  "Password should be at least 6 characters": "Le mot de passe doit faire au moins 6 caractères.",
};
const fr = e => FR[e?.message] || e?.message || String(e);

export async function currentUser() {
  if (!accountsEnabled()) return null;
  const c = await sb();
  const { data } = await c.auth.getSession();
  return data.session?.user || null;
}
export async function signIn(email, password) {
  const c = await sb();
  const { data, error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw new Error(fr(error));
  return data.user;
}
export async function signUp(email, password) {
  const c = await sb();
  const { data, error } = await c.auth.signUp({ email, password });
  if (error) throw new Error(fr(error));
  if (!data.session) throw new Error("Compte créé, mais la confirmation par e-mail est activée côté Supabase : connexion impossible pour l'instant.");
  return data.user;
}
export async function signOut() { const c = await sb(); await c.auth.signOut(); }

export async function accountDb() {
  const user = await currentUser();
  if (!user) return null;
  const c = await sb();
  const idOf = path => path.split("/").pop();
  return {
    uid: user.id,
    email: user.email,
    doc: path => ({
      async get() {
        const { data, error } = await c.from("vaibu_docs").select("data").eq("user_id", user.id).eq("id", idOf(path)).maybeSingle();
        if (error) throw error;
        return data ? { exists: true, data: () => data.data } : { exists: false, data: () => null };
      },
      async set(obj) {
        const { error } = await c.from("vaibu_docs").upsert({ user_id: user.id, id: idOf(path), data: obj, updated_at: new Date().toISOString() });
        if (error) throw error;
      },
    }),
  };
}

// Accès direct aux tables des flashcards (js/fc.js) ; null si on n'est pas connecté.
export async function accountClient() {
  const user = await currentUser();
  return user ? { c: await sb(), uid: user.id } : null;
}
