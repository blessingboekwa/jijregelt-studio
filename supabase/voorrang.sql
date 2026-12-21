-- Voorrang: welke video's feedback de klusjesman als eerste oppakt.
-- Draai dit één keer in de SQL Editor, na schema.sql en fase2.sql.
-- Alleen toevoegingen; veilig om opnieuw te draaien.
--
-- De app mag alleen via zet_voorrang() de voorrang aan- of uitzetten, en
-- alleen voor video's die niet online staan. De bode haalt de voorrang weg
-- zodra de feedback verwerkt is.

alter table public.videos add column if not exists voorrang timestamptz;

create or replace function public.zet_voorrang(p_nr text, p_aan boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select public.is_studio_gebruiker()) then
    raise exception 'geen toegang';
  end if;
  update public.videos
     set voorrang = case when p_aan then now() else null end
   where nr = p_nr and status <> 'online';
end;
$$;

revoke all on function public.zet_voorrang(text, boolean) from public, anon;
grant execute on function public.zet_voorrang(text, boolean) to authenticated;
