# Jij regelt 't studio: overzicht voor Claude chat

Bijgewerkt: 21 december 2026. Zet dit bestand in het project in Claude chat en vervang het als de app verandert.

## Wat het is

Een kleine web-app (PWA) waarmee Blessing korte video's (TikTok, Instagram) voor de app "Jij regelt 't" bekijkt, goedkeurt, van feedback voorziet en inplant. Ze gebruikt hem op de iPhone en op de laptop: https://studio.jijregelthet.nl

Werkwijze: Blessing vraagt een video aan, Claude schrijft een script, Blessing keurt het goed, de laptop maakt de video, Blessing geeft feedback of keurt goed en plant hem in.

## Onderdelen

| Onderdeel | Waar | Wat |
| --- | --- | --- |
| App | `app/` (gewone HTML, CSS, JS) | De studio. Staat op GitHub Pages; elke push naar `main` die `app/` raakt zet hem online. |
| Database | Supabase (project jijregelthet-studio) | Tabellen: videos, scripts, aanvragen, feedback, inplanningen. SQL in `supabase/`. |
| Bode | `bode/bode.mjs` (draait elke minuut op de laptop) | Zet video's in de studio, pakt feedback en aanvragen op, stuurt meldingen. |
| Klusjesman | `bode/klus.mjs` + `bode/maken.mjs` | Maakt scripts en video's en verwerkt feedback. Één klus tegelijk (`klus.lock`). Hermes en de bode starten hem. |
| Posten | `bode/posten.mjs` | Zet ingeplande video's in WoopSocial, dat ze op TikTok/Instagram plaatst. |
| Videoproject | `C:\Users\b.boekwa\Apps\tiktok-videos` (Remotion) | Hier staan de video's, stemmen (ElevenLabs) en renders. Eigen CLAUDE.md. |
| Live cijfers | `bode/live.mjs` | Via Composio (TikTok, Instagram), als `COMPOSIO_API_KEY` in `bode/.env` staat: elk kwartier de nieuwste video's, elk uur de volgers, twee keer per dag alle video's. Tests: `bode/statistieken.test.mjs`. |
| Statistieken | `bode/statistieken.mjs` | Haalt elk uur de cijfers van TikTok en Instagram op bij WoopSocial (alleen lezen). Scherm "Statistieken" in de app; `--statistieken` en `--rapport dag|week` voor Hermes. SQL: `supabase/statistieken.sql`. |
| Hermes | `hermes/` | Assistent van Blessing die de klusjesman start en overzichten geeft. |

## Schermen in de app

- **Start:** knop "Nieuwe video aanvragen", dan blokken: *Wacht op jou*, *Feedback gegeven*, *Aangevraagd*, *Ingepland*, *Goedgekeurd*, *Online*.
- **Video:** afspelen, goedkeuren, feedback geven op een tijdstip of op de caption, voorrang geven aan feedback, inplannen (TikTok/Instagram, tijd, caption).
- **Script:** tekst aanpassen en goedkeuren, of afwijzen met reden.
- **Statistieken:** periode 7 dagen, 30 dagen of alles; tegels per platform, weergaven per dag, top video's, per soort, TikTok vs Instagram.
- **Aanvraag:** onderwerp, soort (weetje, tip, herkenning, bouwupdate, peiling, anders), gewenste datum, toelichting.

Kleuren van labels: oranje = wacht op Blessing, roze = feedback gegeven, blauw = nieuwe versie, paars = script of ingepland, zandkleurig = Claude is bezig met een aanvraag, groen = goedgekeurd, grijs = online.

## Feedback: hoe het werkt

1. Blessing stuurt feedback. De klusjesman begint meteen (geen wachttijd meer).
2. Claude Code krijgt de video, de stills op de momenten van de feedback, de caption en de eerdere feedback op die video met zijn antwoorden. Een los "akkoord" hoort dus ergens bij.
3. **Haar feedback is het akkoord, ook voor ElevenLabs-credits.** Claude mag `voice.json` en `uitspraak.json` aanpassen; de code spreekt daarna de hele video opnieuw in als één doorlopende opname en meldt het aantal tekens.
4. Is de feedback onduidelijk, dan kiest Claude de meest logische uitleg en voert die uit. Blessings wens gaat voor op de huisregels (bijv. bron in beeld).
5. Daarna: lint, controle-stills, renderen, commit. Het antwoord aan Blessing is hooguit twee korte zinnen.
6. **Voorrang:** de knop "Voorrang geven" laat de klusjesman die video als eerste oppakken. Na verwerking verdwijnt de voorrang.
7. Video's die al online staan worden nooit aangepast.

Een goedgekeurd script, ook met aangepaste tekst, geldt eveneens als akkoord voor de stem. Er is geen extra goedkeuringsronde.

## Regels die blijven gelden

- Posten, inplannen of verwijderen op sociale accounts alleen met Blessings uitdrukkelijke akkoord per post.
- Geen geheimen (`bode/.env`, sleutels) tonen, kopiëren of in chat zetten.
- Geen feiten verzinnen. Bronnen: rijksoverheid.nl, belastingdienst.nl, duo.nl, digid.nl, nibud.nl.
- Geen reacties of DM's beantwoorden.
- Nooit pushen of mergen zonder akkoord (Blessing gaf op 21-12-2026 akkoord voor deze wijzigingen).

## Werkwijze voor wijzigingen

- Git-branch `automatisch` is de werkbranch; `main` is wat online staat. Wijzigingen: commit op `automatisch`, `main` bijwerken (fast-forward) en pushen.
- Na elke app-wijziging het cachenummer in `app/sw.js` ophogen (nu `studio-v9`).
- Database-wijzigingen: een SQL-bestand in `supabase/`, draaien in de Supabase SQL Editor. Het zijn alleen toevoegingen en veilig om opnieuw te draaien: `schema.sql`, `toegang.sql`, `fase2.sql`, `push.sql`, `fase3.sql`, `voorrang.sql`, `statistieken.sql`.
- De GitHub-publicatie mislukt af en toe met "No artifacts named github-pages": gewoon opnieuw starten (`gh run rerun`).

## Wat Blessing het liefst heeft

Dat een wijziging gewoon wordt uitgevoerd, zonder gedoe of dubbele toestemming, en dat antwoorden kort zijn.

## Mappen en bestanden

- `app/app.js`: alle schermen en logica, `app/app.css`: opmaak, `app/sw.js`: offline en meldingen.
- `bode/klus.mjs`: welke klus is aan de beurt (voorrang, afgewezen scripts, video maken, feedback, aanvragen).
- `bode/maken.mjs`: script naar video, feedback verwerken, stem maken.
- `docs/installatie.md`: installatiehandleiding.
