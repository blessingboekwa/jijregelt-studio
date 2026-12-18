-- Jij regelt 't studio, fase 2: feedback, video aanvragen en scripts.
-- Alleen toevoegingen: fase 1 blijft zoals hij is. Veilig om opnieuw te draaien.
-- Let op: dit verandert de database die de online studio gebruikt.

-- Feedback op een video (op een tijdstip) of op de caption ---------------
create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  video_nr text not null references public.videos (nr) on delete cascade,
  versie integer not null,
  over text not null check (over in ('video', 'caption')),
  tijdstip_s numeric check (tijdstip_s is null or tijdstip_s >= 0),
  tekst text not null check (length(tekst) between 1 and 2000),
  status text not null default 'nieuw'
    check (status in ('nieuw', 'ontvangen', 'bezig', 'klaar', 'niet_gedaan')),
  antwoord text,
  gemaakt timestamptz not null default now(),
  bijgewerkt timestamptz not null default now()
);
alter table public.feedback enable row level security;
revoke all on public.feedback from anon, authenticated;
grant select, insert (video_nr, versie, over, tijdstip_s, tekst) on public.feedback to authenticated;
grant select, insert, update, delete on public.feedback to service_role;

drop policy if exists "studio leest" on public.feedback;
create policy "studio leest" on public.feedback
  for select to authenticated using ((select public.is_studio_gebruiker()));
-- Geen feedback op video's die online staan: die blijven zoals ze zijn.
drop policy if exists "studio schrijft" on public.feedback;
create policy "studio schrijft" on public.feedback
  for insert to authenticated
  with check (
    (select public.is_studio_gebruiker())
    and exists (select 1 from public.videos v where v.nr = video_nr and v.status <> 'online')
  );

-- Nieuwe video aanvragen ----------------------------------------------------
create table if not exists public.aanvragen (
  id bigint generated always as identity primary key,
  onderwerp text not null check (length(onderwerp) between 2 and 300),
  soort text not null check (soort in ('weetje', 'tip', 'herkenning', 'bouwupdate', 'peiling', 'anders')),
  postdatum date,
  toelichting text check (toelichting is null or length(toelichting) <= 3000),
  status text not null default 'nieuw'
    check (status in ('nieuw', 'ontvangen', 'script_klaar', 'afgewezen', 'goedgekeurd', 'gemaakt')),
  gemaakt timestamptz not null default now(),
  bijgewerkt timestamptz not null default now()
);
alter table public.aanvragen enable row level security;
revoke all on public.aanvragen from anon, authenticated;
grant select, insert (onderwerp, soort, postdatum, toelichting) on public.aanvragen to authenticated;
grant select, insert, update, delete on public.aanvragen to service_role;

drop policy if exists "studio leest" on public.aanvragen;
create policy "studio leest" on public.aanvragen
  for select to authenticated using ((select public.is_studio_gebruiker()));
drop policy if exists "studio vraagt aan" on public.aanvragen;
create policy "studio vraagt aan" on public.aanvragen
  for insert to authenticated with check ((select public.is_studio_gebruiker()));

-- Scripts ter goedkeuring (Claude schrijft, jij keurt) -----------------------
create table if not exists public.scripts (
  id bigint generated always as identity primary key,
  aanvraag_id bigint references public.aanvragen (id) on delete set null,
  nr text check (nr is null or nr ~ '^[0-9]{2,3}$'),
  titel text not null,
  soort text,
  tekst text not null,               -- gesproken tekst, per scène op een eigen regel
  caption text not null default '',
  bron text,                          -- bijvoorbeeld "belastingdienst.nl"
  bron_url text,
  controledatum date,
  tekens integer,                     -- ElevenLabs-tekens volgens --dry-run
  duur_s numeric,                     -- verwachte duur inclusief oproep
  versie integer not null default 1,
  status text not null default 'wacht'
    check (status in ('wacht', 'goedgekeurd', 'afgewezen', 'vervangen')),
  aangepaste_tekst text,              -- jouw eigen aanpassing, gaat vóór tekst
  reden text,                         -- waarom afgewezen
  beoordeeld timestamptz,
  gemaakt timestamptz not null default now()
);
alter table public.scripts enable row level security;
revoke all on public.scripts from anon, authenticated;
grant select on public.scripts to authenticated;
grant update (status, aangepaste_tekst, reden, beoordeeld) on public.scripts to authenticated;
grant select, insert, update, delete on public.scripts to service_role;

drop policy if exists "studio leest" on public.scripts;
create policy "studio leest" on public.scripts
  for select to authenticated using ((select public.is_studio_gebruiker()));
-- Alleen een script dat wacht kun je goedkeuren of afwijzen.
drop policy if exists "studio beoordeelt" on public.scripts;
create policy "studio beoordeelt" on public.scripts
  for update to authenticated
  using ((select public.is_studio_gebruiker()) and status = 'wacht')
  with check (status in ('goedgekeurd', 'afgewezen'));

-- Live bijwerken -------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['feedback', 'aanvragen', 'scripts'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
