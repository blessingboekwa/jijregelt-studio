-- Video's verwijderen vanuit de app. Eén keer draaien in de SQL Editor van Supabase (na schema.sql, fase2.sql en fase3.sql).
-- Video's die in de app zijn verwijderd. De laptop wist daarna de bestanden; het nummer wordt nooit opnieuw gebruikt.
create table if not exists public.verwijderd (
  nr text primary key,
  titel text not null default '',
  gevraagd timestamptz not null default now(),
  klaar timestamptz
);
alter table public.verwijderd enable row level security;
revoke all on public.verwijderd from anon, authenticated;
grant select, insert, update, delete on public.verwijderd to service_role;

-- "Video verwijderen": haalt de video uit de studio (feedback en inplanningen gaan mee) en zet hem klaar voor de laptop.
create or replace function public.verwijder_video(p_nr text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not (select public.is_studio_gebruiker()) then raise exception 'geen toegang'; end if;
  if exists (select 1 from public.inplanningen where video_nr = p_nr and status in ('nieuw', 'bezig', 'ingepland', 'annuleren')) then
    raise exception 'deze video is ingepland';
  end if;
  if exists (select 1 from public.feedback where video_nr = p_nr and status = 'bezig') then
    raise exception 'claude is met deze video bezig';
  end if;
  insert into public.verwijderd (nr, titel) select nr, titel from public.videos where nr = p_nr
    on conflict (nr) do update set titel = excluded.titel, gevraagd = now(), klaar = null;
  delete from public.videos where nr = p_nr;
end;
$$;
revoke all on function public.verwijder_video(text) from public, anon;
grant execute on function public.verwijder_video(text) to authenticated;
