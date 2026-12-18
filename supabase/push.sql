-- Meldingen in de app: welke toestellen willen een melding krijgen?
-- Draai dit één keer in de SQL Editor van Supabase, na schema.sql en fase2.sql.
-- Een rij is een "adres" van de browser op je toestel. Er staat geen
-- persoonlijke informatie in; alleen de bode (geheime sleutel) stuurt meldingen.

create table if not exists public.push_abonnementen (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  endpoint text not null unique check (endpoint like 'https://%'),
  p256dh text not null,
  auth text not null,
  apparaat text check (char_length(apparaat) <= 80),
  gemaakt timestamptz not null default now()
);

alter table public.push_abonnementen enable row level security;

drop policy if exists "eigen toestel lezen" on public.push_abonnementen;
create policy "eigen toestel lezen" on public.push_abonnementen
  for select to authenticated
  using (user_id = (select auth.uid()) and (select public.is_studio_gebruiker()));

drop policy if exists "eigen toestel aanmelden" on public.push_abonnementen;
create policy "eigen toestel aanmelden" on public.push_abonnementen
  for insert to authenticated
  with check (user_id = (select auth.uid()) and (select public.is_studio_gebruiker()));

drop policy if exists "eigen toestel afmelden" on public.push_abonnementen;
create policy "eigen toestel afmelden" on public.push_abonnementen
  for delete to authenticated
  using (user_id = (select auth.uid()));

revoke all on public.push_abonnementen from anon, authenticated;
grant select (id, endpoint, apparaat, gemaakt), delete on public.push_abonnementen to authenticated;
grant insert (endpoint, p256dh, auth, apparaat) on public.push_abonnementen to authenticated;
grant select, insert, update, delete on public.push_abonnementen to service_role;
