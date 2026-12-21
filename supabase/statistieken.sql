-- Statistieken: cijfers van TikTok en Instagram (via WoopSocial) in de studio.
-- Draai dit één keer in de SQL Editor, na schema.sql en fase3.sql.
-- Alleen toevoegingen; veilig om opnieuw te draaien.
--
-- De bode op de laptop haalt de cijfers elk uur op bij WoopSocial (die ververst
-- ze ongeveer één keer per dag) en schrijft ze hier weg. De app mag alleen lezen.
-- De kolom platform is vrije tekst, zodat YouTube of de website er later bij kunnen.

-- Per account per dag: volgers, weergaven en andere activiteit -----------------
create table if not exists public.stat_accounts (
  platform text not null check (platform ~ '^[a-z]{2,20}$'),
  dag date not null,
  volgers integer,
  weergaven integer,
  likes integer,
  reacties integer,
  shares integer,
  saves integer,
  opgehaald timestamptz not null default now(),
  primary key (platform, dag)
);

-- Per post: de laatste totalen sinds plaatsen --------------------------------------
create table if not exists public.stat_posts (
  id text primary key,                 -- socialAccountPostId van WoopSocial
  post_id text not null,               -- dezelfde post op meerdere platforms deelt deze
  platform text not null check (platform ~ '^[a-z]{2,20}$'),
  video_nr text,                       -- video in de studio, als die te vinden is
  soort text,                          -- weetje, tip, herkenning, ... (uit het script)
  tekst text not null default '',
  url text,
  geplaatst timestamptz not null,
  weergaven integer,
  likes integer,
  reacties integer,
  shares integer,
  saves integer,
  gemeten timestamptz,                 -- wanneer WoopSocial de cijfers verzamelde
  opgehaald timestamptz not null default now()
);
create index if not exists stat_posts_geplaatst on public.stat_posts (geplaatst desc);

-- Per post per dag: zo zie je hoe een video groeit -----------------------------
create table if not exists public.stat_posts_dag (
  id text not null references public.stat_posts (id) on delete cascade,
  dag date not null,
  weergaven integer,
  likes integer,
  reacties integer,
  shares integer,
  saves integer,
  primary key (id, dag)
);

-- Wanneer de bode voor het laatst ophaalde ---------------------------------------
create table if not exists public.stat_status (
  id integer primary key default 1 check (id = 1),
  opgehaald timestamptz not null default now(),
  fout text
);

-- Afscherming: alleen lezen voor de studio, schrijven alleen door de bode ------
do $$
declare t text;
begin
  foreach t in array array['stat_accounts', 'stat_posts', 'stat_posts_dag', 'stat_status'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
    execute format('drop policy if exists "studio leest" on public.%I', t);
    execute format('create policy "studio leest" on public.%I for select to authenticated using ((select public.is_studio_gebruiker()))', t);
  end loop;
end $$;

-- Live bijwerken: de app ververst als de bode nieuwe cijfers heeft ---------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'stat_status'
  ) then
    alter publication supabase_realtime add table public.stat_status;
  end if;
end $$;
