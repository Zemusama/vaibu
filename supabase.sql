-- Vaibū : table de progression, une ligne par (utilisateur, document).
-- Chaque utilisateur ne peut lire et écrire que ses propres lignes (Row Level Security).
create table if not exists public.vaibu_docs (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.vaibu_docs enable row level security;

create policy "lire ses données" on public.vaibu_docs
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "créer ses données" on public.vaibu_docs
  for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "modifier ses données" on public.vaibu_docs
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy "supprimer ses données" on public.vaibu_docs
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Accès à la table via l API pour les utilisateurs connectés (filtré ensuite par les règles ci-dessus)
grant usage on schema public to authenticated;
grant select, insert, update, delete on public.vaibu_docs to authenticated;
