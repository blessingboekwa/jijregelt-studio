# Jij regelt 't studio

Een kleine webapp (PWA) om video's voor Jij regelt 't te bekijken en goed te keuren, op de iPhone en op de laptop.

| Map | Inhoud |
| --- | --- |
| `app/` | de app: gewone HTML, CSS en JS, plus supabase-js (vast op versie 2.120.1) |
| `supabase/` | database-opzet en afscherming (`schema.sql`), toegang geven (`toegang.sql`) |
| `bode/` | script op de laptop dat nieuwe video's in de studio zet (Node, zonder pakketten) |
| `docs/` | installatiehandleiding |

Installatie: zie `docs/installatie.md`. Lokaal bekijken zonder Supabase: `python -m http.server 8765` in `app/` en open `http://127.0.0.1:8765` (voorbeeldweergave).

Geheimen staan alleen in `bode/.env` en komen nooit in deze repo.
