#!/usr/bin/env node
// De klusjesman: pakt één klus uit de studio en laat Claude Code die doen.
// Fase A: van aanvraag naar script (en een nieuw script na een afwijzing).
//
//   node klus.mjs           doe hooguit één klus en stop
//   node klus.mjs --droog   laat zien welke klus er zou komen, zonder Claude te starten
//
// Wordt gestart door de bode (elke 5 minuten) of later door een geplande taak
// van Hermes. Er draait nooit meer dan één klus tegelijk (klus.lock).
// Claude Code krijgt geen toegang tot Supabase of sleutels: alleen lezen,
// zoeken en de vijf officiële sites. De klusjesman zet het resultaat zelf
// in de studio.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";

const HIER = dirname(fileURLToPath(import.meta.url));
const STUDIO = "https://studio.jijregelthet.nl";
const VIDEOS = resolve(HIER, "../../tiktok-videos");
const WERK = join(VIDEOS, "out", "werkbestanden", "studio");
const LOCK = join(HIER, "klus.lock");
const MAX_MINUTEN = 25;
const VAST_SLOT = ["oproep", "volg"];
// Vast pad: de Taakplanner kent ~/.local/bin niet altijd.
const CLAUDE = existsSync(join(homedir(), ".local", "bin", "claude.exe")) ? join(homedir(), ".local", "bin", "claude.exe") : "claude";
const BRONNEN = ["rijksoverheid.nl", "belastingdienst.nl", "duo.nl", "digid.nl", "nibud.nl"];
const droog = process.argv.includes("--droog");

// ---------- instellingen en hulpjes ----------
const env = {};
for (const regel of readFileSync(join(HIER, ".env"), "utf8").split(/\r?\n/)) {
  const m = regel.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}
const URL_ = env.SUPABASE_URL.replace(/\/$/, "");
const SLEUTEL = env.SUPABASE_GEHEIME_SLEUTEL;

function log(tekst) {
  const regel = `${new Date().toISOString()} [klus] ${tekst}`;
  console.log(regel);
  if (!droog) {
    mkdirSync(join(HIER, "log"), { recursive: true });
    appendFileSync(join(HIER, "log", "bode.log"), regel + "\n");
  }
}
async function rest(pad, opties = {}) {
  const headers = { apikey: SLEUTEL, "Content-Type": "application/json", ...(opties.headers || {}) };
  if (SLEUTEL.startsWith("eyJ")) headers.Authorization = `Bearer ${SLEUTEL}`;
  const r = await fetch(`${URL_}/rest/v1/${pad}`, { ...opties, headers });
  const t = await r.text();
  if (!r.ok) throw new Error(`${opties.method || "GET"} ${pad.split("?")[0]}: ${r.status} ${t.slice(0, 200)}`);
  return t ? JSON.parse(t) : null;
}
async function telegram(tekst) {
  if (droog || !env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: tekst, disable_web_page_preview: true }),
  }).catch(() => {});
}
// Eigen staat (klus-staat.json): hoe vaak een klus mislukte. Los van de
// staat.json van de bode, zodat ze elkaars gegevens niet overschrijven.
const KSTAAT = join(HIER, "klus-staat.json");
function leesStaat() {
  try { return { mislukt: {}, ...JSON.parse(readFileSync(KSTAAT, "utf8")) }; } catch { return { mislukt: {} }; }
}
function bewaarStaat(staat) {
  if (!droog) writeFileSync(KSTAAT, JSON.stringify(staat, null, 2));
}
const MAX_POGINGEN = 2; // daarna stopt de klusjesman met deze klus en meldt het één keer

// ---------- één klus tegelijk ----------
function pakSlot() {
  if (existsSync(LOCK)) {
    const leeftijd = (Date.now() - statSync(LOCK).mtimeMs) / 60000;
    if (leeftijd < MAX_MINUTEN + 5) return false;
    log("Oud slot gevonden (vastgelopen klus?), opgeruimd.");
  }
  writeFileSync(LOCK, String(process.pid));
  return true;
}
const geefSlot = () => rmSync(LOCK, { force: true });

// ---------- Claude Code zonder venster ----------
function claude(prompt) {
  const tools = ["Read", "Glob", "Grep", "Skill", "WebSearch", ...BRONNEN.map((d) => `WebFetch(domain:${d})`), ...BRONNEN.map((d) => `WebFetch(domain:www.${d})`)];
  const args = ["-p", "--output-format", "json", "--strict-mcp-config", "--allowedTools", ...tools, "--disallowedTools", "Bash", "Write", "Edit", "NotebookEdit"];
  return new Promise((ok, fout) => {
    const p = spawn(CLAUDE, args, { cwd: VIDEOS, windowsHide: true });
    let uit = "";
    let err = "";
    const klok = setTimeout(() => { p.kill(); fout(new Error(`Claude deed er langer dan ${MAX_MINUTEN} minuten over.`)); }, MAX_MINUTEN * 60000);
    p.stdout.on("data", (d) => (uit += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("error", (e) => { clearTimeout(klok); fout(e); });
    p.on("close", (code) => {
      clearTimeout(klok);
      if (code !== 0) return fout(new Error(`Claude stopte met code ${code}: ${err.slice(0, 300)}`));
      try {
        const res = JSON.parse(uit);
        if (res.is_error) return fout(new Error(`Claude gaf een fout: ${String(res.result).slice(0, 300)}`));
        log(`Claude: ${Math.round(res.duration_ms / 1000)} s, ${res.num_turns} stappen, ${Math.round(((res.usage?.input_tokens || 0) + (res.usage?.cache_creation_input_tokens || 0) + (res.usage?.cache_read_input_tokens || 0) + (res.usage?.output_tokens || 0)) / 1000)}k tokens.`);
        ok(res.result);
      } catch (e) { fout(new Error(`Onleesbaar antwoord van Claude: ${uit.slice(0, 300)}`)); }
    });
    p.stdin.end(prompt);
  });
}
function haalJson(tekst) {
  const begin = tekst.indexOf("{");
  const eind = tekst.lastIndexOf("}");
  if (begin < 0 || eind < begin) throw new Error("Geen JSON in het antwoord van Claude.");
  return JSON.parse(tekst.slice(begin, eind + 1));
}

// ---------- fase A: script schrijven ----------
const VANDAAG = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });

function scriptPrompt({ aanvraag, nr, bestaand, afwijzing }) {
  return `Je schrijft één nieuw videoscript voor Jij regelt 't. Je werkt zonder dat iemand meekijkt: vraag niets, maar lever het resultaat.

Lees eerst (verplicht):
- CLAUDE.md in deze map (vaste regels, vast slot, veilige zones).
- De skills jij-regelt-t-merk (toon, merk) en jrt-video (werkwijze).
- docs/scripts/videos-08-17.md: dit is het format en het niveau dat we willen. Volg dezelfde opbouw van scènes, stem, beeld en caption.

De aanvraag van Blessing:
- Onderwerp: ${aanvraag.onderwerp}
- Soort: ${aanvraag.soort}
- Gewenste postdatum: ${aanvraag.postdatum || "geen"}
- Toelichting: ${aanvraag.toelichting || "geen"}
${afwijzing ? `
Dit is een NIEUWE VERSIE. Blessing heeft het vorige script afgewezen.
- Vorige tekst:\n${afwijzing.tekst}
- Haar reden: ${afwijzing.reden}
Verwerk haar reden volledig.` : ""}

Regels:
- Videonummer: ${nr}. Bestaande video's (geen dubbele onderwerpen): ${bestaand}.
- Feiten alleen van ${BRONNEN.join(", ")}. Controleer elk feit nu op de site zelf (vandaag is ${VANDAAG}). Geen bedragen, percentages, leeftijden of deadlines zonder bron. Niet zeker: weglaten en naar de officiële site verwijzen. Bij een regel of bedrag: "Informatie, geen advies." met de bron.
- Een herkenning, peiling, vraag of oproep zonder feiten heeft geen bron nodig: laat bron dan leeg.
- Hook in de eerste seconde, maximaal ongeveer 8 woorden, frame 0 volledig in beeld.
- 15 tot 45 seconden inclusief het vaste slot. De oproep kost ongeveer 4,7 s. Is de video zelf een vraag aan de kijker, dan geen oproep (oproep: false).
- Stem: getallen voluit ("achttien", "één januari"), webadressen zoals je ze zegt ("duo punt n l"). Elk woord in beeld hoort bij één gesproken woord.
- Beloof niets wat de app nog niet kan. Geen namen van organisaties in beeld, behalve in de bronregel.
- Caption: eerste regel is de hook, dan 1 tot 3 korte zinnen, bron met controledatum als er feiten in zitten, 3 tot 5 Nederlandse hashtags, hooguit één emoji.

Antwoord met ALLEEN dit JSON-object, zonder uitleg ervoor of erna:
{
  "titel": "hook als titel",
  "map": "${nr}-soort-kort-onderwerp (kleine letters, koppeltekens)",
  "soort": "weetje | tip | herkenning | bouwupdate | peiling | vraag | oproep",
  "scenes": [
    { "id": "scene-1", "beeld": "tekst in beeld", "stem": "gesproken tekst", "visueel": "Briefje-stand en beeld" }
  ],
  (alleen de inhoud: het vaste slot met oproep en eindkaart niet als scène opnemen, dat gaat vanzelf)
  "oproep": true,
  "caption": "volledige caption met regeleinden",
  "bron": "bijvoorbeeld belastingdienst.nl, of leeg",
  "bron_url": "https://... of leeg",
  "controledatum": "${VANDAAG} of leeg",
  "feiten": [ { "feit": "...", "url": "https://...", "gecheckt": "${VANDAAG}" } ],
  "opmerking": "korte toelichting voor Blessing, of leeg"
}`;
}

function controleer(s) {
  const fouten = [];
  if (!s.titel) fouten.push("titel ontbreekt");
  if (!Array.isArray(s.scenes) || !s.scenes.length) fouten.push("geen scènes");
  for (const sc of s.scenes || []) if (!sc.stem || !sc.beeld) fouten.push(`scène ${sc.id} mist stem of beeld`);
  if (!s.caption) fouten.push("caption ontbreekt");
  if (s.bron_url && !BRONNEN.some((b) => new URL(s.bron_url).hostname.endsWith(b))) fouten.push("bron is geen officiële site");
  for (const f of s.feiten || []) if (f.url && !BRONNEN.some((b) => new URL(f.url).hostname.endsWith(b))) fouten.push(`feit met onofficiële bron: ${f.url}`);
  if (/\d/.test((s.scenes || []).map((x) => x.stem).join(" "))) fouten.push("cijfers in de stem (moet voluit)");
  return fouten;
}

function leesbaar(s) {
  return s.scenes.map((sc, i) => `${i + 1}. ${sc.beeld}${sc.stem !== sc.beeld ? `\n   Stem: ${sc.stem}` : ""}${sc.visueel ? `\n   Beeld: ${sc.visueel}` : ""}`).join("\n")
    + (s.oproep ? "\n+ vaste oproep en eindkaart" : "\n+ eindkaart (geen oproep: de video is zelf een vraag)")
    + (s.opmerking ? `\n\nOpmerking van Claude: ${s.opmerking}` : "");
}

async function schrijfScript({ aanvraag, nr, versie, afwijzing, oudScriptId }) {
  const videos = await rest("videos?select=nr,titel&order=nr");
  const bestaand = videos.map((v) => `${v.nr} ${v.titel}`).join("; ");
  log(`Script ${nr} v${versie} schrijven voor aanvraag ${aanvraag.id}: ${aanvraag.onderwerp}`);
  if (droog) return;

  let script;
  let fouten = [];
  for (let poging = 1; poging <= 2; poging++) {
    const prompt = scriptPrompt({ aanvraag, nr, bestaand, afwijzing })
      + (fouten.length ? `\n\nJe vorige poging had deze fouten, herstel ze: ${fouten.join("; ")}` : "");
    script = haalJson(await claude(prompt));
    fouten = controleer(script);
    if (!fouten.length) break;
    log(`Poging ${poging} afgekeurd: ${fouten.join("; ")}`);
  }
  if (fouten.length) throw new Error(`Script voldoet niet: ${fouten.join("; ")}`);

  // Het vaste slot (oproep, eindkaart) bestaat al als audio: telt niet mee.
  script.scenes = script.scenes.filter((sc) => !VAST_SLOT.includes(sc.id));
  const tekens = script.scenes.reduce((n, sc) => n + sc.stem.length, 0);
  const duur = Math.round((tekens / 14 + (script.oproep ? 4.7 : 0) + 2) * 10) / 10;
  mkdirSync(WERK, { recursive: true });
  const bestand = join(WERK, `script-${nr}-v${versie}.json`);
  writeFileSync(bestand, JSON.stringify({ aanvraag_id: aanvraag.id, nr, versie, ...script, tekens, duur_s: duur }, null, 2));

  const [rij] = await rest("scripts", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      aanvraag_id: aanvraag.id, nr, titel: script.titel, soort: script.soort, tekst: leesbaar(script),
      caption: script.caption, bron: script.bron || null, bron_url: script.bron_url || null,
      controledatum: script.controledatum || null, tekens, duur_s: duur, versie, status: "wacht",
    }),
  });
  if (oudScriptId) await rest(`scripts?id=eq.${oudScriptId}`, { method: "PATCH", body: JSON.stringify({ status: "vervangen" }) });
  await rest(`aanvragen?id=eq.${aanvraag.id}`, { method: "PATCH", body: JSON.stringify({ status: "script_klaar", bijgewerkt: new Date().toISOString() }) });
  // De melding in Telegram doet de bode (één keer per script).
  log(`Script ${nr} v${versie} staat in de studio (${tekens} tekens).`);
}

// ---------- welke klus? ----------
async function volgendeKlus() {
  // 1. Afgewezen script waarvan de aanvraag nog openstaat: nieuwe versie.
  const afgewezen = await rest("scripts?status=eq.afgewezen&aanvraag_id=not.is.null&select=*&order=id");
  for (const s of afgewezen) {
    const [a] = await rest(`aanvragen?id=eq.${s.aanvraag_id}&select=*`);
    if (a && a.status === "script_klaar") {
      const sleutel = `herschrijf-${s.id}`;
      if ((leesStaat().mislukt[sleutel] || 0) >= MAX_POGINGEN) continue;
      return { sleutel, doe: () => schrijfScript({ aanvraag: a, nr: s.nr, versie: s.versie + 1, afwijzing: { tekst: s.tekst, reden: s.reden }, oudScriptId: s.id }) };
    }
  }
  // 2. Nieuwe aanvraag.
  const open = await rest("aanvragen?status=eq.ontvangen&select=*&order=id");
  const a = open.find((x) => (leesStaat().mislukt[`aanvraag-${x.id}`] || 0) < MAX_POGINGEN);
  if (a) {
    const v = await rest("videos?select=nr");
    const s = await rest("scripts?select=nr&status=neq.vervangen");
    const hoogste = Math.max(0, ...[...v, ...s].map((x) => parseInt(x.nr, 10)).filter(Number.isFinite));
    return { sleutel: `aanvraag-${a.id}`, doe: () => schrijfScript({ aanvraag: a, nr: String(hoogste + 1).padStart(2, "0"), versie: 1 }) };
  }
  return null;
}

// ---------- starten ----------
if (!pakSlot()) process.exit(0);
let klus = null;
try {
  klus = await volgendeKlus();
  if (klus) await klus.doe();
  else if (droog) log("Geen klus.");
} catch (err) {
  log(`Fout: ${err.message}`);
  if (klus && !droog) {
    const staat = leesStaat();
    staat.mislukt[klus.sleutel] = (staat.mislukt[klus.sleutel] || 0) + 1;
    bewaarStaat(staat);
    const opnieuw = staat.mislukt[klus.sleutel] < MAX_POGINGEN;
    await telegram(`Er ging iets mis bij een klus: ${err.message.slice(0, 300)}\n${opnieuw ? "Ik probeer het over 5 minuten nog één keer." : "Ik stop met deze klus. Start een sessie met Claude Code om het te bekijken."}`);
  }
} finally {
  geefSlot();
}
