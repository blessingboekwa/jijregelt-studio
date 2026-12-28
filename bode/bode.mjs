#!/usr/bin/env node
// De bode: zet nieuwe en aangepaste video's van de laptop in de studio.
// Maakt alleen verbinding naar buiten (Supabase); er wordt niets opengezet.
//
//   node bode.mjs              één keer bijwerken
//   node bode.mjs --blijf      blijven draaien, elke minuut bijwerken
//   node bode.mjs --droog      alleen laten zien wat er zou gebeuren
//   node bode.mjs --online 01,02   markeer video's als online (al gepost)
//   node bode.mjs --werk       toon open feedback, aanvragen en goedgekeurde scripts
//   node bode.mjs --overzicht  kort overzicht van de studio (voor Hermes)
//   node bode.mjs --aanvraag "onderwerp" [--soort tip] [--datum 2027-01-15] [--toelichting "..."]
//                              vraag een nieuwe video aan (zoals de knop in de studio)
//   node bode.mjs --telegram-koppel  zoek je chat-id na /start aan je bot
//   node bode.mjs --test-melding     stuur één testmelding (app, anders Telegram)
//   node bode.mjs --push-sleutels    maak eenmalig de sleutels voor meldingen in de app
//   node bode.mjs --statistieken [--vernieuw] [--periode 7]
//                              cijfers van TikTok en Instagram (voor Hermes); --vernieuw haalt eerst op
//   node bode.mjs --rapport dag|week [--vernieuw]
//                              dagrapport (gisteren geplaatst) of weekrapport (voor Telegram)
//
// Instellingen in bode/.env (zie .env.voorbeeld). De geheime sleutel komt
// nooit in de app, in git of in het logboek.
import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { maakMelder, maakVapidSleutels } from "./melden.mjs";
import { maakPoster } from "./posten.mjs";
import { maakStatistieken } from "./statistieken.mjs";
import { maakLive } from "./live.mjs";
import { maakBackup } from "./backup.mjs";
import { maakVerwijderaar } from "./verwijderen.mjs";

const HIER = dirname(fileURLToPath(import.meta.url));
const VERSIE = "2";
const STUDIO = "https://studio.jijregelthet.nl";
const ELKE = 60 * 1000; // elke minuut: snel reageren, kost bijna niets
const STAT_ELKE = 60 * 60 * 1000; // statistieken elk uur (WoopSocial ververst ongeveer één keer per dag)
const LIVE_ELKE = 15 * 60 * 1000; // live cijfers via Composio elk kwartier

// ---------- instellingen ----------
function leesEnv() {
  const pad = join(HIER, ".env");
  if (!existsSync(pad)) stop(`Geen ${pad}. Kopieer .env.voorbeeld naar .env en vul hem in.`);
  const env = {};
  for (const regel of readFileSync(pad, "utf8").split(/\r?\n/)) {
    const m = regel.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  for (const k of ["SUPABASE_URL", "SUPABASE_GEHEIME_SLEUTEL"]) {
    if (!env[k] || env[k].includes("JOUW")) stop(`${k} ontbreekt in bode/.env.`);
  }
  return {
    url: env.SUPABASE_URL.replace(/\/$/, ""),
    sleutel: env.SUPABASE_GEHEIME_SLEUTEL,
    out: resolve(HIER, env.VIDEOS_MAP || "../../tiktok-videos/out"),
    telegramToken: env.TELEGRAM_TOKEN && !env.TELEGRAM_TOKEN.includes("JOUW") ? env.TELEGRAM_TOKEN : null,
    telegramChat: env.TELEGRAM_CHAT_ID || null,
    vapidPubliek: env.VAPID_PUBLIEK || null,
    vapidPrive: env.VAPID_PRIVE || null,
    woopSleutel: env.WOOPSOCIAL_API_KEY || null,
    composioSleutel: env.COMPOSIO_API_KEY || null,
  };
}

const args = process.argv.slice(2);
const droog = args.includes("--droog");
const blijf = args.includes("--blijf");
const onlineArg = args.includes("--online") ? args[args.indexOf("--online") + 1] || "" : null;
const werk = args.includes("--werk");
const overzicht = args.includes("--overzicht");
const aanvraagArg = args.includes("--aanvraag") ? args[args.indexOf("--aanvraag") + 1] || "" : null;
const waarde = (vlag) => (args.includes(vlag) ? args[args.indexOf(vlag) + 1] || "" : "");
const telegramKoppel = args.includes("--telegram-koppel");
const telegramTest = args.includes("--test-melding") || args.includes("--telegram-test");
const pushSleutels = args.includes("--push-sleutels");
const statistieken = args.includes("--statistieken");
const rapportArg = args.includes("--rapport") ? waarde("--rapport") : null;
const vernieuw = args.includes("--vernieuw");
const cfg = leesEnv();

// ---------- logboek ----------
const LOGMAP = join(HIER, "log");
function log(tekst) {
  const regel = `${new Date().toISOString()} ${tekst}`;
  console.log(regel);
  if (!droog) {
    mkdirSync(LOGMAP, { recursive: true });
    appendFileSync(join(LOGMAP, "bode.log"), regel + "\n");
  }
}
function stop(tekst) {
  console.error(tekst);
  process.exit(1);
}

// ---------- Supabase (zonder pakketten) ----------
function koppen(extra = {}) {
  const h = { apikey: cfg.sleutel, ...extra };
  // Oude sleutels (JWT) moeten ook als Bearer mee; nieuwe sb_secret_-sleutels niet.
  if (cfg.sleutel.startsWith("eyJ")) h.Authorization = `Bearer ${cfg.sleutel}`;
  return h;
}
async function api(pad, opties = {}) {
  const r = await fetch(cfg.url + pad, { ...opties, headers: koppen(opties.headers) });
  const tekst = await r.text();
  if (!r.ok) throw new Error(`${opties.method || "GET"} ${pad.split("?")[0]}: ${r.status} ${tekst.slice(0, 200)}`);
  return tekst ? JSON.parse(tekst) : null;
}
const rest = (pad, opties) => api(`/rest/v1/${pad}`, opties);
async function upload(pad, bestand, type) {
  await api(`/storage/v1/object/videos/${pad}`, {
    method: "POST",
    headers: { "Content-Type": type, "x-upsert": "true", "Cache-Control": "max-age=3600" },
    body: readFileSync(bestand),
  });
}

// Fase 2-tabellen bestaan misschien nog niet: dan stil overslaan.
async function restOfLeeg(pad, opties) {
  try {
    return await rest(pad, opties);
  } catch (err) {
    if (/ 404 | PGRST205|42P01/.test(err.message)) return null;
    throw err;
  }
}

// ---------- meldingen (app op je toestellen, anders Telegram) ----------
const STAAT = join(HIER, "staat.json");
function leesStaat() {
  try {
    return JSON.parse(readFileSync(STAAT, "utf8"));
  } catch {
    return { gemeld: [] };
  }
}
function bewaarStaat(staat) {
  staat.gemeld = staat.gemeld.slice(-500);
  if (!droog) writeFileSync(STAAT, JSON.stringify(staat, null, 2));
}
const meld = maakMelder({ ...cfg, studio: STUDIO }, log, droog);

const planRonde = maakPoster({ cfg, rest, api, log, meld, droog });
const verwijder = maakVerwijderaar({ out: cfg.out, api, rest, log, droog });
const stats = maakStatistieken({ cfg, rest, log, droog });
let soorten = {};
const live = maakLive({ cfg, rest, log, droog, soortVan: (nr) => (nr && soorten[nr]) || null });
async function haalLive() {
  soorten = await stats.soortKaart();
  const r = await live.haalLive();
  await stats.vulDagenAan();
  return r;
}

// Elk uur de statistieken ophalen. Mislukt het, dan over een kwartier opnieuw.
async function statRonde(staat) {
  if (!cfg.woopSleutel || Date.now() - (staat.statPoging || 0) < (staat.statFout ? 15 * 60 * 1000 : STAT_ELKE)) return;
  staat.statPoging = Date.now();
  try {
    await stats.haalOp();
    staat.statFout = false;
  } catch (err) {
    if (/PGRST205|42P01| 404 /.test(err.message) && !/WoopSocial/.test(err.message)) {
      staat.statFout = false; // statistieken.sql staat nog niet in de database: wacht een uur
      return;
    }
    staat.statFout = true;
    log(`Statistieken: ${err.message}`);
    await stats.bewaarFout(err);
  }
}

// Elk kwartier de live cijfers (Composio). Mislukt het, dan over een uur opnieuw (geen logboek vol fouten).
async function liveRonde(staat) {
  if (!cfg.composioSleutel || Date.now() - (staat.livePoging || 0) < (staat.liveFout ? 60 * 60 * 1000 : LIVE_ELKE)) return;
  staat.livePoging = Date.now();
  try {
    await haalLive();
    staat.liveFout = false;
  } catch (err) {
    staat.liveFout = true;
    log(`Live cijfers: ${err.message}`);
    await stats.bewaarFout(err);
  }
}

// Meld iets één keer (onthoudt wat al gemeld is in staat.json).
async function meldEenKeer(staat, sleutel, bericht) {
  if (staat.gemeld.includes(sleutel)) return;
  if (await meld(bericht)) staat.gemeld.push(sleutel);
}

// ---------- wat staat er op de laptop ----------
function captions() {
  const map = join(cfg.out, "rapporten");
  const result = {};
  if (!existsSync(map)) return result;
  for (const naam of readdirSync(map).filter((n) => /^captions-.*\.md$/.test(n)).sort()) {
    const tekst = readFileSync(join(map, naam), "utf8");
    for (const m of tekst.matchAll(/^## (\d\d)[^\n]*\n([\s\S]*?)(?=^## |(?![\s\S]))/gm)) {
      result[m[1]] = m[2].trim().split(/\r?\n/).filter((l) => !l.startsWith("```")).join("\n").trim();
    }
  }
  return result;
}
function duur(pad) {
  try {
    const s = execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", pad], { encoding: "utf8" });
    return Math.round(parseFloat(s) * 10) / 10;
  } catch {
    return null;
  }
}
function hash(pad) {
  return createHash("sha256").update(readFileSync(pad)).digest("hex");
}
function lokaleVideos() {
  const map = join(cfg.out, "videos");
  if (!existsSync(map)) stop(`Map niet gevonden: ${map}`);
  const caps = captions();
  return readdirSync(map)
    .map((naam) => naam.match(/^(\d{2,3}) - (.+)\.mp4$/))
    .filter(Boolean)
    .map(([naam, nr, titel]) => {
      const pad = join(map, naam);
      const poster = join(cfg.out, "stills", nr, "frame-0.png");
      return { nr, titel, pad, poster: existsSync(poster) ? poster : null, caption: caps[nr] || "", grootte: statSync(pad).size };
    });
}

// ---------- bijwerken ----------
async function ronde() {
  const staat = leesStaat();
  // Loopt er een klus (die misschien net een mp4 schrijft)? Dan de video's overslaan.
  const klusBezig = existsSync(join(HIER, "klus.lock"));
  const verwijderd = await verwijder({ bezig: klusBezig }); // eerst wissen wat in de app is verwijderd
  const online = await rest("videos?select=nr,titel,caption,duur_s,versie,status,bestand_hash");
  const eersteKeer = online.length === 0 && !verwijderd.size; // eerste import: geen 17 berichten sturen
  const perNr = Object.fromEntries(online.map((v) => [v.nr, v]));
  let veranderd = 0;

  for (const lv of klusBezig ? [] : lokaleVideos().filter((v) => !verwijderd.has(v.nr))) {
    const oud = perNr[lv.nr];
    const h = hash(lv.pad);
    if (lv.grootte > 50 * 1024 * 1024) {
      log(`Video ${lv.nr} is groter dan 50 MB en wordt overgeslagen.`);
      continue;
    }

    if (oud && oud.bestand_hash === h) {
      // Zelfde video; alleen tekst bijwerken als die veranderd is.
      if (oud.titel !== lv.titel || oud.caption !== lv.caption) {
        log(`Video ${lv.nr}: titel of caption bijgewerkt.`);
        if (!droog) await rest(`videos?nr=eq.${lv.nr}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ titel: lv.titel, caption: lv.caption, bijgewerkt: new Date().toISOString() }) });
        veranderd++;
      }
      continue;
    }
    if (oud && oud.status === "online") {
      log(`Video ${lv.nr} staat online en is op de laptop veranderd. Niet bijgewerkt: video's die online staan blijven zoals ze zijn.`);
      continue;
    }

    const versie = oud ? oud.versie + 1 : 1;
    const rij = {
      nr: lv.nr,
      titel: lv.titel,
      caption: lv.caption,
      duur_s: duur(lv.pad),
      versie,
      status: oud ? "aangepast" : "wacht",
      video_pad: `${lv.nr}/v${versie}.mp4`,
      poster_pad: lv.poster ? `${lv.nr}/v${versie}.png` : null,
      bestand_hash: h,
      goedgekeurd_op: null,
      bijgewerkt: new Date().toISOString(),
    };
    log(`Video ${lv.nr}: ${oud ? `nieuwe versie ${versie}` : "nieuw"} (${(lv.grootte / 1048576).toFixed(1)} MB).`);
    if (droog) continue;
    await upload(rij.video_pad, lv.pad, "video/mp4");
    if (lv.poster) await upload(rij.poster_pad, lv.poster, "image/png");
    await rest("videos", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify(rij),
    });
    if (!eersteKeer) {
      await meldEenKeer(staat, `video-${lv.nr}-v${versie}`,
        { titel: oud ? `Nieuwe versie van video ${lv.nr}` : `Video ${lv.nr} staat klaar`, tekst: `${lv.titel}\nBekijk en keur goed.`, pad: `#/video/${lv.nr}` });
    }
    veranderd++;
  }

  await fase2(staat);
  await statRonde(staat);
  await liveRonde(staat);
  bewaarStaat(staat);
  await planRonde().catch((err) => log(`Posten: ${err.message}`));

  if (!droog) {
    await rest("bode_status", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify({ id: 1, laatst_gezien: new Date().toISOString(), versie: VERSIE }),
    });
  }
  if (veranderd || droog) log(`Klaar: ${veranderd} bijgewerkt.`);
}

// Feedback en aanvragen oppakken; melden wat klaar is.
async function fase2(staat) {
  const json = { "Content-Type": "application/json" };
  const nieuweFb = await restOfLeeg("feedback?status=eq.nieuw&select=id,video_nr,over,tijdstip_s,tekst&order=id");
  if (nieuweFb === null) return; // fase 2 nog niet in de database
  for (const f of nieuweFb) {
    log(`Feedback ${f.id} op video ${f.video_nr} ontvangen.`);
    if (!droog) await rest(`feedback?id=eq.${f.id}&status=eq.nieuw`, { method: "PATCH", headers: json, body: JSON.stringify({ status: "ontvangen", bijgewerkt: new Date().toISOString() }) });
  }
  const nieuweAv = (await restOfLeeg("aanvragen?status=eq.nieuw&select=id,onderwerp,soort&order=id")) || [];
  for (const a of nieuweAv) {
    log(`Aanvraag ${a.id} ontvangen: ${a.onderwerp}`);
    if (!droog) await rest(`aanvragen?id=eq.${a.id}&status=eq.nieuw`, { method: "PATCH", headers: json, body: JSON.stringify({ status: "ontvangen", bijgewerkt: new Date().toISOString() }) });
  }
  if (nieuweFb.length || nieuweAv.length) {
    const delen = [];
    if (nieuweFb.length) delen.push(`${nieuweFb.length} keer feedback`);
    if (nieuweAv.length) delen.push(`${nieuweAv.length} aanvraag${nieuweAv.length > 1 ? "en" : ""}`);
    await meld({ titel: `Ontvangen: ${delen.join(" en ")}`, tekst: "Claude pakt het op." });
  }
  // Wat Claude klaarzet, één keer melden.
  for (const s of (await restOfLeeg("scripts?status=eq.wacht&select=id,titel,versie,tekens,duur_s")) || []) {
    const extra = s.tekens ? `\n${s.tekens} tekens stem${s.duur_s ? `, ongeveer ${String(s.duur_s).replace(".", ",")} s` : ""}.` : "";
    await meldEenKeer(staat, `script-${s.id}`, { titel: `Script klaar${s.versie > 1 ? ` (versie ${s.versie})` : ""}`, tekst: `${s.titel}${extra}`, pad: `#/script/${s.id}` });
  }
  for (const f of (await restOfLeeg("feedback?status=in.(klaar,niet_gedaan)&select=id,video_nr,status")) || []) {
    await meldEenKeer(staat, `feedback-${f.id}-${f.status}`,
      { titel: f.status === "klaar" ? `Aanpassing klaar bij video ${f.video_nr}` : `Feedback bij video ${f.video_nr} bekeken`, tekst: f.status === "klaar" ? "Bekijk de nieuwe versie." : "Niet aangepast. Lees waarom in de studio.", pad: `#/video/${f.video_nr}` });
  }
}

// De klusjesman (klus.mjs) los starten, zonder erop te wachten: een klus
// kan twintig minuten duren en de bode moet intussen gewoon doordraaien.
// klus.mjs zorgt zelf dat er nooit twee tegelijk draaien.
function startKlus() {
  if (droog) return;
  try {
    const p = spawn(process.execPath, [join(HIER, "klus.mjs")], { cwd: HIER, detached: true, stdio: "ignore", windowsHide: true });
    p.unref();
  } catch (err) { log(`Klus niet gestart: ${err.message}`); }
}

// Overzicht voor Claude: wat ligt er klaar om te doen?
async function toonWerk() {
  const fb = await restOfLeeg("feedback?status=in.(nieuw,ontvangen,bezig)&select=*&order=id");
  if (fb === null) stop("Fase 2 staat nog niet in de database (supabase/fase2.sql).");
  const av = await rest("aanvragen?status=in.(nieuw,ontvangen)&select=*&order=id");
  const sc = await rest("scripts?status=in.(goedgekeurd,afgewezen)&select=*&order=id");
  const regels = [];
  for (const f of fb) regels.push(`FEEDBACK ${f.id} · video ${f.video_nr} v${f.versie} · ${f.over === "caption" ? "caption" : `bij ${f.tijdstip_s}s`} · ${f.status}\n  ${f.tekst}`);
  for (const a of av) regels.push(`AANVRAAG ${a.id} · ${a.soort}${a.postdatum ? ` · posten ${a.postdatum}` : ""} · ${a.status}\n  ${a.onderwerp}${a.toelichting ? `\n  ${a.toelichting}` : ""}`);
  for (const s of sc) regels.push(`SCRIPT ${s.id} · ${s.titel} · ${s.status}${s.reden ? `\n  reden: ${s.reden}` : ""}${s.aangepaste_tekst ? "\n  (met aanpassing van Blessing)" : ""}`);
  console.log(regels.length ? regels.join("\n\n") : "Niets te doen.");
}

// Kort overzicht van de studio, zonder geheimen en zonder links die verlopen.
async function toonOverzicht() {
  const v = await rest("videos?select=nr,titel,status&order=nr");
  const sc = (await restOfLeeg("scripts?status=in.(wacht,goedgekeurd)&select=id,nr,titel,status&order=id")) || [];
  const av = (await restOfLeeg("aanvragen?status=in.(nieuw,ontvangen,script_klaar)&select=id,onderwerp,soort,status&order=id")) || [];
  const fb = (await restOfLeeg("feedback?status=in.(nieuw,ontvangen,bezig)&select=id,video_nr,tekst&order=id")) || [];
  const groep = (st) => v.filter((x) => st.includes(x.status)).map((x) => `${x.nr} ${x.titel}`);
  const regels = [
    `Wacht op Blessing (video's): ${groep(["wacht", "aangepast"]).join("; ") || "geen"}`,
    `Wacht op Blessing (scripts): ${sc.filter((s) => s.status === "wacht").map((s) => `${s.nr} ${s.titel}`).join("; ") || "geen"}`,
    `Goedgekeurd, nog niet online: ${groep(["goedgekeurd"]).join("; ") || "geen"}`,
    `Online: ${groep(["online"]).map((x) => x.split(" ")[0]).join(", ") || "geen"}`,
    `Aanvragen in behandeling: ${av.map((a) => `${a.onderwerp} (${a.soort}, ${a.status})`).join("; ") || "geen"}`,
    `Open feedback: ${fb.map((f) => `video ${f.video_nr}: ${f.tekst.slice(0, 80)}`).join("; ") || "geen"}`,
    `Studio: ${STUDIO}`,
  ];
  console.log(regels.join("\n"));
}

// Nieuwe video aanvragen, net als de knop in de studio. De klusjesman maakt er een script van.
async function maakAanvraag(onderwerp) {
  onderwerp = onderwerp.trim();
  const soort = waarde("--soort") || "anders";
  const SOORTEN_OK = ["weetje", "tip", "herkenning", "bouwupdate", "peiling", "anders"];
  if (onderwerp.length < 3 || onderwerp.length > 200) stop("Geef een onderwerp van 3 tot 200 tekens.");
  if (!SOORTEN_OK.includes(soort)) stop(`Soort moet een van deze zijn: ${SOORTEN_OK.join(", ")}.`);
  const datum = waarde("--datum");
  if (datum && !/^\d{4}-\d{2}-\d{2}$/.test(datum)) stop("Datum als JJJJ-MM-DD.");
  const rij = { onderwerp, soort, postdatum: datum || null, toelichting: waarde("--toelichting").slice(0, 2000) || null, status: "nieuw" };
  if (droog) return console.log("(droog) Aanvraag:", JSON.stringify(rij));
  await rest("aanvragen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(rij) });
  log(`Aanvraag gemaakt via de opdrachtregel: ${onderwerp}`);
  console.log("Aanvraag staat in de studio. Binnen een paar minuten komt er een script.");
}

// Na /start aan je bot: chat-id opzoeken en in .env zetten (zonder de token te tonen).
async function koppelTelegram() {
  if (!cfg.telegramToken) stop("TELEGRAM_TOKEN ontbreekt in bode/.env.");
  const r = await fetch(`https://api.telegram.org/bot${cfg.telegramToken}/getUpdates`);
  const data = await r.json();
  if (!data.ok) stop("Telegram gaf een fout. Klopt de token?");
  const chats = [...new Map(data.result.map((u) => u.message?.chat).filter((c) => c && c.type === "private").map((c) => [c.id, c])).values()];
  if (chats.length !== 1) stop(chats.length ? `Meer dan één chat gevonden (${chats.length}); stuur /start alleen vanaf je eigen account.` : "Geen chat gevonden. Stuur eerst /start aan je bot in Telegram.");
  const pad = join(HIER, ".env");
  let env = readFileSync(pad, "utf8");
  env = /^TELEGRAM_CHAT_ID=.*$/m.test(env) ? env.replace(/^TELEGRAM_CHAT_ID=.*$/m, `TELEGRAM_CHAT_ID=${chats[0].id}`) : env.replace(/\s*$/, `\nTELEGRAM_CHAT_ID=${chats[0].id}\n`);
  writeFileSync(pad, env);
  console.log(`Gekoppeld aan de chat van ${chats[0].first_name || "jou"}.`);
}

// Eenmalig: sleutelpaar voor meldingen. Het geheime deel gaat alleen in .env;
// het openbare deel hoort in app/config.js (pushSleutel).
function maakPushSleutels() {
  const pad = join(HIER, ".env");
  let env = readFileSync(pad, "utf8");
  if (/^VAPID_PRIVE=.+$/m.test(env)) {
    console.log("Er zijn al sleutels. Openbare sleutel:", (env.match(/^VAPID_PUBLIEK=(.*)$/m) || [])[1]);
    return;
  }
  const { publiek, prive } = maakVapidSleutels();
  env = env.replace(/\s*$/, `\nVAPID_PUBLIEK=${publiek}\nVAPID_PRIVE=${prive}\n`);
  writeFileSync(pad, env);
  console.log("Sleutels gemaakt. Openbare sleutel (voor app/config.js):", publiek);
}

// Statistieken of rapport tonen (Hermes stuurt de uitvoer door naar Telegram).
async function toonStatistieken() {
  if (rapportArg !== null && !["dag", "week"].includes(rapportArg)) stop("Gebruik: --rapport dag of --rapport week");
  if (vernieuw) {
    try {
      await stats.haalOp();
    } catch (err) {
      log(`Statistieken: ${err.message}`);
      console.log("Nieuwe cijfers van WoopSocial ophalen lukte niet; dit zijn de laatst bewaarde.\n");
    }
    if (cfg.composioSleutel) {
      try {
        await haalLive();
      } catch (err) {
        log(`Live cijfers: ${err.message}`);
        console.log("Live cijfers ophalen lukte niet; de cijfers per video kunnen tot een dag oud zijn.\n");
      }
    }
  }
  const periode = Math.min(366, Math.max(1, parseInt(waarde("--periode"), 10) || 7));
  try {
    console.log(rapportArg === "dag" ? await stats.dagrapport() : rapportArg === "week" ? await stats.weekrapport() : await stats.overzicht(periode));
  } catch (err) {
    if (/PGRST205|42P01/.test(err.message)) stop("De statistieken staan nog niet in de database (supabase/statistieken.sql).");
    throw err;
  }
}

async function markeerOnline(lijst) {
  const nrs = lijst.split(",").map((s) => s.trim()).filter((s) => /^\d{2,3}$/.test(s));
  if (!nrs.length) stop("Gebruik: node bode.mjs --online 01,02,03");
  log(`Markeer als online: ${nrs.join(", ")}`);
  if (!droog) await rest(`videos?nr=in.(${nrs.join(",")})`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "online", bijgewerkt: new Date().toISOString() }) });
}

// ---------- starten ----------
// Met --blijf mag er maar één bode tegelijk draaien. De Taakplanner start hem elke
// 5 minuten; draait hij al, dan stopt deze nieuwe meteen. Een poort op de eigen
// laptop dient als slot: die komt vanzelf vrij als de bode stopt of crasht.
if (blijf) {
  const { createServer } = await import("node:net");
  const slot = createServer();
  const vrij = await new Promise((ok) => {
    slot.once("error", () => ok(false));
    slot.listen(47831, "127.0.0.1", () => ok(true));
  });
  if (!vrij) process.exit(0);
  slot.unref();
}
try {
  if (onlineArg !== null) await markeerOnline(onlineArg);
  else if (werk) await toonWerk();
  else if (overzicht) await toonOverzicht();
  else if (aanvraagArg !== null) await maakAanvraag(aanvraagArg);
  else if (telegramKoppel) await koppelTelegram();
  else if (telegramTest) console.log((await meld({ titel: "Test vanuit de studio", tekst: "Meldingen werken." })) ? "Testmelding verstuurd." : "Niet verstuurd.");
  else if (pushSleutels) maakPushSleutels();
  else if (statistieken || rapportArg !== null) await toonStatistieken();
  else await ronde();
} catch (err) {
  log(`Fout: ${err.message}`);
  if (!blijf) process.exit(1);
}
if (blijf && onlineArg === null && !werk && !overzicht && aanvraagArg === null && !telegramKoppel && !telegramTest && !pushSleutels && !statistieken && rapportArg === null) {
  log("De bode draait. Elke minuut kijkt hij of er iets nieuws is.");
  // Eén keer per dag een back-up van het videoproject naar GitHub (zie backup.mjs).
  const backup = maakBackup({ videos: dirname(cfg.out), map: HIER, log, meld });
  const elkeKeer = () => ronde().catch((err) => log(`Fout: ${err.message}`))
    .then(() => (droog ? null : backup())).catch((err) => log(`Back-up: ${err.message}`)).finally(startKlus);
  startKlus();
  setInterval(elkeKeer, ELKE);
}
