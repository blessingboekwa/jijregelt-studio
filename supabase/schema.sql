-- Jij regelt 't studio: database-opzet voor fase 1.
-- Plak dit in Supabase > SQL Editor en klik Run. Veilig om opnieuw te draaien.
--
-- Beveiliging in het kort:
-- * Alleen accounts in studio_gebruikers zien iets. Dat lijstje vul je zelf
--   (zie toegang.sql); er staat geen mailadres in deze repo.
-- * De app mag alleen de status van een video wijzigen (goedkeuren of terug
--   naar wachten). Al het andere doet de bode op de laptop met de geheime sleutel.
-- * Video's en stills staan in een privé opslagbak; de app krijgt per keer een
--   link die na een uur verloopt.

-- Wie toegang heeft -------------------------------------------------------
create table if not exists public.studio_gebruikers (
  user_id uuid primary key references auth.users (id) on delete cascade,
  toegevoegd timestamptz not null default now()
);
alter table public.studio_gebruikers enable row level security;

create or replace function public.is_studio_gebruiker()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.studio_gebruikers where user_id = (select auth.uid())
  );
$$;
revoke all on function public.is_studio_gebruiker() from public, anon;
grant execute on function public.is_studio_gebruiker() to authenticated;

drop policy if exists "eigen rij" on public.studio_gebruikers;
create policy "eigen rij" on public.studio_gebruikers
  for select to authenticated using (user_id = (select auth.uid()));

-- Video's -----------------------------------------------------------------
create table if not exists public.videos (
  nr text primary key check (nr ~ '^[0-9]{2,3}$'),
  titel text not null,
  caption text not null default '',
  duur_s numeric,
  versie integer not null default 1,
  status text not null default 'wacht'
    check (status in ('wacht', 'aangepast', 'goedgekeurd', 'online')),
  video_pad text,
  poster_pad text,
  bestand_hash text,
  goedgekeurd_op timestamptz,
  bijgewerkt timestamptz not null default now()
);
alter table public.videos enable row level security;

revoke all on public.videos from anon, authenticated;
grant select on public.videos to authenticated;
grant update (status, goedgekeurd_op) on public.videos to authenticated;

drop policy if exists "studio leest" on public.videos;
create policy "studio leest" on public.videos
  for select to authenticated using ((select public.is_studio_gebruiker()));

-- Goedkeuren of terugzetten; een video die online staat blijft zoals hij is.
drop policy if exists "studio keurt" on public.videos;
create policy "studio keurt" on public.videos
  for update to authenticated
  using ((select public.is_studio_gebruiker()) and status <> 'online')
  with check (status in ('wacht', 'goedgekeurd'));

-- Laptop thuis online? ------------------------------------------------------
create table if not exists public.bode_status (
  id integer primary key default 1 check (id = 1),
  laatst_gezien timestamptz not null default now(),
  versie text
);
alter table public.bode_status enable row level security;
revoke all on public.bode_status from anon, authenticated;
grant select on public.bode_status to authenticated;

drop policy if exists "studio leest" on public.bode_status;
create policy "studio leest" on public.bode_status
  for select to authenticated using ((select public.is_studio_gebruiker()));

-- De bode (geheime sleutel, rol service_role) mag alles in deze tabellen.
grant select, insert, update, delete on public.videos, public.bode_status, public.studio_gebruikers to service_role;

-- Live bijwerken in de app --------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and tablename = 'videos'
  ) then
    alter publication supabase_realtime add table public.videos;
  end if;
end $$;

-- Opslag: privé bak voor video's en stills ----------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('videos', 'videos', false, 52428800, array['video/mp4', 'image/png'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "studio bekijkt videos" on storage.objects;
create policy "studio bekijkt videos" on storage.objects
  for select to authenticated
  using (bucket_id = 'videos' and (select public.is_studio_gebruiker()));
