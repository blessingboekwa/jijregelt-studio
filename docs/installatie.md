# Installatie: Jij regelt 't studio (fase 1)

Wie wat doet staat erbij. Geheimen (wachtwoorden, de geheime sleutel) deel je nooit in een chat en ze komen nooit in git.

## 1. Supabase-account (jij, ongeveer 10 minuten)

1. Ga naar supabase.com en maak een gratis account.
2. Zet meteen twee-stapsverificatie aan: avatar rechtsboven > Account preferences > Security.
3. Maak een nieuw project:
   - Name: `jijregelt-studio`
   - Database password: laat Supabase er een maken en bewaar het in je wachtwoordmanager. Dit heb je verder niet nodig.
   - Region: **Central EU (Frankfurt)**.
4. Wacht tot het project klaar is (een paar minuten).

## 2. Database klaarzetten (jij plakt, Claude heeft het geschreven)

1. Links: **SQL Editor** > New query.
2. Plak de hele inhoud van `supabase/schema.sql` en klik **Run**. Er moet "Success" staan.

## 3. Inloggen alleen voor jou (jij)

Je logt in met je mailadres en een sterk wachtwoord. Een code per mail kan alleen met een eigen mailserver (SMTP); dat is voor nu niet nodig.

1. **Authentication** > **Sign In / Providers**: **Allow new users to sign up: uit** (opslaan). Zo kan niemand anders een account maken.
2. **Authentication** > **URL Configuration** > Site URL: `https://studio.jijregelthet.nl`.
3. **Authentication** > **Users** > **Add user** > **Create new user**:
   - jouw mailadres;
   - een sterk wachtwoord uit je wachtwoordmanager (laat hem er een maken en sla het op onder `studio.jijregelthet.nl`);
   - vink **Auto Confirm User** aan.
4. **SQL Editor** > New query: plak `supabase/toegang.sql`, vervang `JOUW-MAILADRES` door jouw adres en klik Run. Onderaan moet precies één rij met jouw adres staan. Sla die ingevulde versie niet op.

## 4. Sleutels (jij geeft, Claude zet ze op hun plek)

**Project Settings** > **API Keys**:
- **Project URL** en **Publishable key** (begint met `sb_publishable_`): die zijn openbaar bedoeld. Je mag ze aan Claude geven; ze komen in `app/config.js`.
- **Secret key** (begint met `sb_secret_`): geheim. Claude maakt `bode/.env` klaar; jij opent dat bestand in Kladblok, plakt de sleutel achter `SUPABASE_GEHEIME_SLEUTEL=` en slaat op. Niet in de chat plakken.

## 5. Video's erin (Claude)

- `node bode/bode.mjs --droog` laat zien wat er gebeurt.
- `node bode/bode.mjs` zet alle video's uit `tiktok-videos/out/videos/` in de studio.
- `node bode/bode.mjs --online 01,02` markeert video's die al gepost zijn; die blijven zoals ze zijn.

## 6. Online zetten (Claude, pas na jouw akkoord)

1. Claude controleert dat er geen geheimen in de repo staan en laat je het resultaat zien.
2. Na jouw akkoord: openbare repo `jijregelt-studio` op GitHub, push, GitHub Pages zet de map `app/` online.
3. Jij voegt bij Yourhosting één DNS-regel toe voor jijregelthet.nl:

   | Type | Naam | Waarde |
   | --- | --- | --- |
   | CNAME | `studio` | `blessingboekwa.github.io.` |

4. Claude zet in GitHub het eigen domein en "Enforce HTTPS" aan. Aanrader: verifieer het domein jijregelthet.nl in je GitHub-instellingen (Settings > Pages > Verified domains). Zo kan niemand anders het subdomein gebruiken.

## 7. Op je iPhone (jij)

1. Open `https://studio.jijregelthet.nl` in Safari.
2. Deel-knop > **Zet op beginscherm**.
3. Open de studio vanaf het beginscherm en log in met je mailadres en wachtwoord (je wachtwoordmanager vult het in). Je blijft ingelogd.

## 8. De bode automatisch laten starten (Claude, gedaan)

Taak "Jij regelt t studio - bode" in Windows Taakplanner start `bode/start-bode.vbs` (onzichtbaar) als je inlogt op de laptop. Elke minuut kijkt de bode of er een nieuwe video is. Logboek: `bode/log/bode.log`.

## Beveiliging in het kort

- De repo bevat alleen code. Geen video's, geen mailadres, geen geheime sleutel.
- Alleen accounts in de lijst `studio_gebruikers` zien iets; nieuwe accounts maken staat uit.
- De app mag alleen goedkeuren of terugzetten. Video's die online staan, kan niemand via de app wijzigen.
- Video's en stills staan in een privé opslag; links verlopen na een uur.
- De app laadt alleen eigen bestanden en praat alleen met Supabase (Content Security Policy).
- De laptop maakt alleen verbinding naar buiten.

## Fase 2: feedback, aanvragen en Telegram

1. **Database (Claude, met akkoord):** `supabase/fase2.sql` in de SQL Editor draaien. Alleen toevoegingen; fase 1 blijft werken.
2. **Telegram-bot (jij, 2 minuten):** zoek in Telegram **@BotFather**, stuur `/newbot`, kies een naam (bijv. "Jij regelt 't studio") en een gebruikersnaam die op `bot` eindigt. Je krijgt een token. Claude zet die via het klembord in `bode/.env` (niet in de chat plakken).
3. **Koppelen:** open je nieuwe bot in Telegram en stuur `/start`. Claude draait `node bode/bode.mjs --telegram-koppel` en daarna `--telegram-test`.
4. **Online zetten (Claude, met akkoord):** branch `fase-2` samenvoegen met `main`; GitHub Pages zet de nieuwe app online.

Berichten gaan alleen naar jouw eigen chat en bevatten alleen links naar de studio, nooit naar video's zelf.

## Hermes start de klusjesman

Hermes draait een taak zonder AI (geen tokens) die elke minuut `bode/klus.mjs` los start.
De bode doet dat ook, als reserve wanneer Hermes uit staat; `klus.lock` zorgt dat er nooit
twee tegelijk werken.

1. Kopieer `hermes/jrt-klusjesman.py` naar `%LOCALAPPDATA%\hermes\scripts\`.
2. `hermes cron create "every 5m" --no-agent --script jrt-klusjesman.py --deliver local --name jrt-klusjesman`
3. Test: `hermes cron run jrt-klusjesman` en `hermes cron list`.

## Meldingen in de app

1. `node bode/bode.mjs --push-sleutels` en zet de openbare sleutel in `app/config.js` (`pushSleutel`).
2. Draai `supabase/push.sql` in de SQL Editor.
3. Open de studio vanaf het beginscherm en tik op "Meldingen aanzetten".
4. Test: `node bode/bode.mjs --test-melding`. Zolang er geen toestel is aangemeld, gaat een melding naar Telegram (als dat is ingesteld).

## Fase B: van script naar video

Keurt Blessing een script goed in de studio, dan maakt de klusjesman (`bode/klus.mjs` met `bode/maken.mjs`) de video:

1. voice.json uit het script, oproep en volg gekopieerd uit `public/audio/02/`.
2. Eerst `npm run audio -- <map> --dry-run`: kost de stem meer dan de goedgekeurde tekens (+10%), dan stopt hij. Daarna de echte run, één keer, nooit `--force`.
3. `trim-stilte.py`, dan het sjabloon (`src/shared/Sjabloon.tsx`, gevuld via `video.json`). Past het script niet in het sjabloon, dan bouwt Claude Code de video, met alleen schrijfrechten in die ene videomap.
4. Lint, `finish-video.sh`, caption in `out/rapporten/captions-studio.md`, `overzicht.py`, commit (niet pushen). De bode zet de video in de studio.

Feedback in de studio: Claude Code past de video aan (alleen in de map van die video, nooit voice.json), daarna opnieuw renderen. Feedback die andere gesproken tekst vraagt, voert hij niet uit (dat kost credits). Video's die online staan worden nooit aangepast.

Staan er niet-opgeslagen wijzigingen in het videoproject, dan wacht de klus (melding "Klus wacht even").

## Statistieken (TikTok en Instagram)

De bode haalt elk uur de cijfers op bij WoopSocial (alleen lezen) en zet ze in Supabase. In de studio staan ze onder **Statistieken**: weergaven en volgers per platform, weergaven per dag, top video's, per soort video en TikTok naast Instagram. WoopSocial ververst de cijfers ongeveer één keer per dag; de weergaven per dag van TikTok lopen daar soms vijf dagen achter. De dagen die nog missen, telt de bode op uit de losse video's (`vulDagenAan` in `bode/statistieken.mjs`). Heeft WoopSocial de dag later wel, dan komt dat cijfer ervoor in de plaats.

1. **Database (jij):** plak `supabase/statistieken.sql` in de SQL Editor en klik Run.
2. **Bode herstarten (Claude):** de lopende bode kent de nieuwe code pas na een herstart (of na opnieuw inloggen op de laptop).
3. **Test:** `node bode/bode.mjs --statistieken --vernieuw` en `--rapport dag` / `--rapport week`.
4. **Rapporten via Telegram (Hermes, zonder AI):**
   - Kopieer `hermes/jrt-rapport-dag.py` en `hermes/jrt-rapport-week.py` naar `%LOCALAPPDATA%\hermes\scripts\`.
   - `hermes cron create "0 11 * * *" --no-agent --script jrt-rapport-dag.py --deliver telegram --no-wrap-response --timezone Europe/Amsterdam --catch-up on --name jrt-dagrapport`
   - `hermes cron create "0 11 * * 1" --no-agent --script jrt-rapport-week.py --deliver telegram --no-wrap-response --timezone Europe/Amsterdam --catch-up on --name jrt-weekrapport`
   - Waarom 11:00: WoopSocial meet TikTok rond 01:00 en Instagram rond 10:30. Eerder sturen geeft bij Instagram vaak nog "nog geen cijfers".
5. **Op verzoek:** vraag Hermes in Telegram bijvoorbeeld "hoe doen de video's het deze week?". Hij draait `--statistieken --vernieuw` (zie `hermes/SOUL-project.md`).

De soort van een video komt uit het script in de studio of, voor oudere video's, uit de mapnaam in het videoproject (`12-wist-je-dat-…` = weetje, `vraag-…` = peiling).

### Live cijfers (Composio)

Met een Composio-sleutel haalt de bode de cijfers per video en het aantal volgers rechtstreeks bij TikTok en Instagram op (`bode/live.mjs`, alleen lezen): elk kwartier de nieuwste video's (10 van TikTok, 20 van Instagram), elk uur de volgers en twee keer per dag alle video's. Dat is bewust zuinig: gratis mogen er 10.000 verzoeken per maand. Composio kort een lang antwoord in (bij TikTok vanaf 14 video's); daarom gaat het in kleine pagina's. WoopSocial blijft de bron voor weergaven per dag; de dagelijkse WoopSocial-ronde overschrijft nooit een verser live cijfer.

1. TikTok en Instagram zijn gekoppeld in Composio (gedaan op 21-12-2026).
2. **Sleutel (jij, gedaan op 22-12-2026):** de Composio **Connect**-sleutel (begint met `ck_`) van het account waarin TikTok en Instagram gekoppeld zijn. Die staat als `COMPOSIO_API_KEY` in `bode/.env` (ingevoerd met de skill "sleutel-veilig-invoeren", nooit in de chat). De bode praat ermee met `https://connect.composio.dev/mcp`; een projectsleutel (`ak_`) werkt hier niet.
3. **Alleen de eigen accounts.** In hetzelfde Composio-account staan ook de muziekaccounts van de Visualizer studio (alias "muziek"). De bode kiest het account waarvan de naam met "Jij regelt" begint; vindt hij dat niet, dan geeft hij een fout.
4. **Bode herstarten (Claude).** In het logboek verschijnt elk kwartier "Live opgehaald: ...".
