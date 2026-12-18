-- Fase 3: posten vanuit de studio. Draai dit één keer in de SQL Editor,
-- na schema.sql, fase2.sql en push.sql.
--
-- Blessing plant een goedgekeurde video in (tijd, platforms, caption).
-- De bode op de laptop zet hem in WoopSocial; WoopSocial plaatst hem op tijd.
-- De app kan alleen inplannen en annuleren. Alleen de bode (geheime sleutel)
-- verandert verder iets, en alleen de bode heeft de WoopSocial-sleutel.
--
-- Statussen:
--   nieuw       net ingepland in de studio, de bode pakt hem op
--   bezig       de bode is aan het uploaden
--   ingepland   staat in WoopSocial, wacht op het tijdstip
--   annuleren   Blessing wil hem niet meer; de bode haalt hem uit WoopSocial
--   geannuleerd uit WoopSocial gehaald (of nooit ingepland)
--   geplaatst   op alle gekozen platforms geplaatst
--   mislukt     (deels) niet gelukt; zie fout

create table if not exists public.inplanningen (
  id bigint generated always as identity primary key,
  video_nr text not null references public.videos (nr) on delete cascade,
  versie integer not null,
  tijd timestamptz not null,
  platforms text[] not null
    check (cardinality(platforms) between 1 and 2 and platforms <@ array['tiktok', 'instagram']),
  tiktok_modus text not null default 'direct' check (tiktok_modus in ('direct', 'inbox')),
  caption text not null check (char_length(caption) between 1 and 2200),
  status text not null default 'nieuw'
    check (status in ('nieuw', 'bezig', 'ingepland', 'annuleren', 'geannuleerd', 'geplaatst', 'mislukt')),
  woop_post_id text,
  links jsonb not null default '{}'::jsonb,
  fout text,
  gemaakt timestamptz not null default now(),
  bijgewerkt timestamptz not null default now()
);

-- Nooit twee lopende inplanningen voor dezelfde video: zo kan er niet dubbel gepost worden.
create unique index if not exists inplanningen_een_lopend
  on public.inplanningen (video_nr)
  where status in ('nieuw', 'bezig', 'ingepland', 'annuleren');

alter table public.inplanningen enable row level security;

drop policy if exists "studio leest" on public.inplanningen;
create policy "studio leest" on public.inplanningen
  for select to authenticated using ((select public.is_studio_gebruiker()));

-- Inplannen mag alleen voor een goedgekeurde video, met de versie die is goedgekeurd,
-- en minstens 10 minuten in de toekomst (de bode kijkt elke 5 minuten).
drop policy if exists "studio plant in" on public.inplanningen;
create policy "studio plant in" on public.inplanningen
  for insert to authenticated
  with check (
    (select public.is_studio_gebruiker())
    and status = 'nieuw'
    and tijd > now() + interval '10 minutes'
    and tijd < now() + interval '60 days'
    and exists (
      select 1 from public.videos v
      where v.nr = inplanningen.video_nr and v.status = 'goedgekeurd' and v.versie = inplanningen.versie
    )
  );

-- Annuleren mag zolang hij nog niet geplaatst wordt.
drop policy if exists "studio annuleert" on public.inplanningen;
create policy "studio annuleert" on public.inplanningen
  for update to authenticated
  using ((select public.is_studio_gebruiker()) and status in ('nieuw', 'ingepland'))
  with check (status = 'annuleren');

revoke all on public.inplanningen from anon, authenticated;
grant select on public.inplanningen to authenticated;
grant insert (video_nr, versie, tijd, platforms, tiktok_modus, caption) on public.inplanningen to authenticated;
grant update (status) on public.inplanningen to authenticated;
grant select, insert, update, delete on public.inplanningen to service_role;

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'inplanningen'
  ) then
    alter publication supabase_realtime add table public.inplanningen;
  end if;
end $$;
