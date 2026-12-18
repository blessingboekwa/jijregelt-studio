#!/usr/bin/env node
// De bode: zet nieuwe en aangepaste video's van de laptop in de studio.
// Maakt alleen verbinding naar buiten (Supabase); er wordt niets opengezet.
//
//   node bode.mjs              één keer bijwerken
//   node bode.mjs --blijf      blijven draaien, elke 5 minuten bijwerken
//   node bode.mjs --droog      alleen laten zien wat er zou gebeuren
//   node bode.mjs --online 01,02   markeer video's als online (al gepost)
//
// Instellingen in bode/.env (zie .env.voorbeeld). De geheime sleutel komt
// nooit in de app, in git of in het logboek.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HIER = dirname(fileURLToPath(import.meta.url));
const VERSIE = "1";
const ELKE = 5 * 60 * 1000;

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
  };
}

const args = process.argv.slice(2);
const droog = args.includes("--droog");
const blijf = args.includes("--blijf");
const onlineArg = args.includes("--online") ? args[args.indexOf("--online") + 1] || "" : null;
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
  const online = await rest("videos?select=nr,titel,caption,duur_s,versie,status,bestand_hash");
  const perNr = Object.fromEntries(online.map((v) => [v.nr, v]));
  let veranderd = 0;

  for (const lv of lokaleVideos()) {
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
    veranderd++;
  }

  if (!droog) {
    await rest("bode_status", {
      method: "POST",
      headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify({ id: 1, laatst_gezien: new Date().toISOString(), versie: VERSIE }),
    });
  }
  if (veranderd || droog) log(`Klaar: ${veranderd} bijgewerkt.`);
}

async function markeerOnline(lijst) {
  const nrs = lijst.split(",").map((s) => s.trim()).filter((s) => /^\d{2,3}$/.test(s));
  if (!nrs.length) stop("Gebruik: node bode.mjs --online 01,02,03");
  log(`Markeer als online: ${nrs.join(", ")}`);
  if (!droog) await rest(`videos?nr=in.(${nrs.join(",")})`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "online", bijgewerkt: new Date().toISOString() }) });
}

// ---------- starten ----------
try {
  if (onlineArg !== null) await markeerOnline(onlineArg);
  else await ronde();
} catch (err) {
  log(`Fout: ${err.message}`);
  if (!blijf) process.exit(1);
}
if (blijf) {
  log("De bode draait. Elke 5 minuten kijkt hij of er iets nieuws is.");
  setInterval(() => ronde().catch((err) => log(`Fout: ${err.message}`)), ELKE);
}
