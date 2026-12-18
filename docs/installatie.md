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

1. Links: **Authentication** > **Sign In / Providers** > Email:
   - **Allow new users to sign up: uit.** Zo kan niemand anders een account maken.
   - Email OTP Length: 6.
2. **Authentication** > **Emails** > Templates > **Magic Link**. Vervang de tekst door:
   - Onderwerp: `Je code voor de studio`
   - Inhoud: `<p>Je inlogcode voor Jij regelt 't studio: <b>{{ .Token }}</b></p><p>Niet aangevraagd? Dan kun je deze mail negeren.</p>`
   - Opslaan.
3. **Authentication** > **URL Configuration** > Site URL: `https://studio.jijregelthet.nl`.
4. **Authentication** > **Users** > **Add user** > Create new user: jouw mailadres, vink **Auto Confirm User** aan. Het wachtwoord maakt niet uit (je logt in met een code); laat een willekeurig sterk wachtwoord staan.
5. **SQL Editor** > New query: plak `supabase/toegang.sql`, vervang `JOUW-MAILADRES` door jouw adres en klik Run. Onderaan moet precies één rij met jouw adres staan. Sla die ingevulde versie niet op.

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
3. Open de studio vanaf het beginscherm en log in met je mailadres en de code uit je mail. Je blijft ingelogd.

## 8. De bode automatisch laten starten (Claude, met akkoord)

Een taak in Windows Taakplanner die `node bode.mjs --blijf` start als je inlogt op de laptop. Tot die tijd start Claude de bode met de hand na een nieuwe video.

## Beveiliging in het kort

- De repo bevat alleen code. Geen video's, geen mailadres, geen geheime sleutel.
- Alleen accounts in de lijst `studio_gebruikers` zien iets; nieuwe accounts maken staat uit.
- De app mag alleen goedkeuren of terugzetten. Video's die online staan, kan niemand via de app wijzigen.
- Video's en stills staan in een privé opslag; links verlopen na een uur.
- De app laadt alleen eigen bestanden en praat alleen met Supabase (Content Security Policy).
- De laptop maakt alleen verbinding naar buiten.
