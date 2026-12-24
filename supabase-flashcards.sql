-- Vaibū : flashcards. À exécuter une fois dans Supabase (SQL Editor). N'ajoute que des tables et fonctions nouvelles.

-- Une ligne par note (champs, cartes, planification FSRS, historique dans data).
create table if not exists public.vaibu_notes (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id bigint not null,
  k text not null default '',      -- premier champ sans mise en forme : sert à repérer les doublons
  m text,                          -- type de note
  d text,                          -- paquet
  data jsonb not null default '{}'::jsonb,
  u bigint not null,               -- date de modification (ms), donnée par le client
  del boolean not null default false,
  at timestamptz not null default clock_timestamp(),
  primary key (user_id, id)
);
create index if not exists vaibu_notes_at on public.vaibu_notes (user_id, at);
create index if not exists vaibu_notes_k on public.vaibu_notes (user_id, k);

-- Images et sons envoyés par Yomitan (en base64).
create table if not exists public.vaibu_media (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  n text not null,
  data text not null,
  primary key (user_id, n)
);

-- Clé de liaison Yomitan : une par compte, seule son empreinte SHA-256 est gardée.
create table if not exists public.vaibu_keys (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  h text not null unique,
  created_at timestamptz not null default now(),
  used_at timestamptz
);

create or replace function public.vaibu_notes_touch() returns trigger language plpgsql set search_path = '' as $$
begin new.at := clock_timestamp(); return new; end $$;
drop trigger if exists vaibu_notes_touch on public.vaibu_notes;
create trigger vaibu_notes_touch before insert or update on public.vaibu_notes for each row execute function public.vaibu_notes_touch();

-- Chacun ne voit et ne modifie que ses lignes.
alter table public.vaibu_notes enable row level security;
alter table public.vaibu_media enable row level security;
alter table public.vaibu_keys enable row level security;
drop policy if exists "ses notes" on public.vaibu_notes;
create policy "ses notes" on public.vaibu_notes for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "ses médias" on public.vaibu_media;
create policy "ses médias" on public.vaibu_media for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists "sa clé" on public.vaibu_keys;
create policy "sa clé" on public.vaibu_keys for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
revoke all on public.vaibu_notes, public.vaibu_media, public.vaibu_keys from anon;
grant select, insert, update, delete on public.vaibu_notes, public.vaibu_media, public.vaibu_keys to authenticated;

-- Porte d'entrée du pont Yomitan (worker.js). Sans clé valide, rien n'est lu ni écrit ; avec elle, seulement
-- les flashcards de son propriétaire : chercher, ajouter, compléter une note, déposer un média. Pas de suppression.
create or replace function public.vaibu_yomitan(p_key text, p_op text, p jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid; r jsonb; x jsonb; nid bigint; ids jsonb := '[]'::jsonb; ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  if p_key is null or length(p_key) < 20 then return '{"auth":false}'::jsonb; end if;
  select user_id into uid from public.vaibu_keys where h = encode(sha256(convert_to(p_key, 'UTF8')), 'hex');
  if uid is null then return '{"auth":false}'::jsonb; end if;
  update public.vaibu_keys set used_at = now() where user_id = uid and (used_at is null or used_at < now() - interval '1 minute');

  if p_op = 'meta' then
    select jsonb_build_object(
      'decks', coalesce((select jsonb_agg(jsonb_build_object('id', e.key, 'name', e.value->>'name')) from jsonb_each(data->'decks') e where e.value->'del' is null), '[]'::jsonb),
      'models', coalesce((select jsonb_agg(jsonb_build_object('id', e.key, 'name', e.value->>'name', 'flds', e.value->'flds')) from jsonb_each(data->'models') e where e.value->'del' is null), '[]'::jsonb))
      into r from public.vaibu_docs where user_id = uid and id = 'fc';
    return coalesce(r, '{"decks":[],"models":[]}'::jsonb);

  elsif p_op = 'find' then -- p.k : textes du premier champ ; p.ids : identifiants
    select coalesce(jsonb_agg(jsonb_build_object('id', n.id, 'k', n.k, 'm', n.m, 'd', n.d)), '[]'::jsonb) into r from (
      select id, k, m, d from public.vaibu_notes
      where user_id = uid and not del and (k in (select jsonb_array_elements_text(coalesce(p->'k', '[]'::jsonb))) or id in (select (jsonb_array_elements_text(coalesce(p->'ids', '[]'::jsonb)))::bigint))
      limit 500) n;
    return r;

  elsif p_op = 'get' then
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'm', m, 'd', d, 'f', data->'f', 't', data->'t')), '[]'::jsonb) into r
      from (select * from public.vaibu_notes where user_id = uid and not del and id in (select (jsonb_array_elements_text(p->'ids'))::bigint) limit 200) n;
    return r;

  elsif p_op = 'add' then -- p.notes : [{ k, m, d, f, t, g }]
    if jsonb_array_length(p->'notes') > 100 then return '{"error":"too many notes"}'::jsonb; end if;
    for x in select * from jsonb_array_elements(p->'notes') loop
      if length(x::text) > 400000 then ids := ids || 'null'::jsonb; continue; end if;
      nid := ms;
      while exists (select 1 from public.vaibu_notes where user_id = uid and id = nid) loop nid := nid + 1; end loop;
      insert into public.vaibu_notes (user_id, id, k, m, d, data, u) values (uid, nid, left(x->>'k', 200), x->>'m', x->>'d',
        jsonb_build_object('id', nid, 'g', x->>'g', 'm', x->>'m', 'nd', x->>'d', 'f', x->'f', 't', coalesce(x->'t', '[]'::jsonb), 'c', '[]'::jsonb, 's', 'yomitan'), ms);
      ids := ids || to_jsonb(nid);
    end loop;
    return ids;

  elsif p_op = 'upd' then -- p : { id, k, f, t }
    update public.vaibu_notes set k = left(p->>'k', 200), u = greatest(u + 1, ms),
      data = data || jsonb_build_object('f', p->'f') || case when p ? 't' then jsonb_build_object('t', p->'t') else '{}'::jsonb end
      where user_id = uid and id = (p->>'id')::bigint and not del;
    return to_jsonb(found);

  elsif p_op = 'media' then -- p : { n, data } ; 3 Mo par fichier, 60 Mo par compte
    if length(p->>'data') > 4200000 or length(p->>'n') > 300 then return '{"error":"file too large"}'::jsonb; end if;
    if (select coalesce(sum(length(data)), 0) from public.vaibu_media where user_id = uid) > 80000000 then return '{"error":"media quota reached"}'::jsonb; end if;
    insert into public.vaibu_media (user_id, n, data) values (uid, p->>'n', p->>'data') on conflict (user_id, n) do update set data = excluded.data;
    return 'true'::jsonb;
  end if;
  return '{"error":"unknown op"}'::jsonb;
end $$;
revoke all on function public.vaibu_yomitan(text, text, jsonb) from public;
grant execute on function public.vaibu_yomitan(text, text, jsonb) to anon, authenticated;
