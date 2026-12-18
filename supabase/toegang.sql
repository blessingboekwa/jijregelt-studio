-- Geef één account toegang tot de studio.
-- Eerst het account aanmaken in Supabase > Authentication > Users > Add user
-- (zie docs/installatie.md), daarna:
-- vervang JOUW-MAILADRES hieronder, plak in Supabase > SQL Editor en klik Run.
-- Sla het ingevulde bestand niet op in de repo.

insert into public.studio_gebruikers (user_id)
select id from auth.users where email = lower('JOUW-MAILADRES')
on conflict do nothing;

-- Controle: hier hoort precies één rij te staan.
select u.email, g.toegevoegd
from public.studio_gebruikers g join auth.users u on u.id = g.user_id;
