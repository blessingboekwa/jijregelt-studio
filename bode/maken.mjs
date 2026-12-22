// Fase B: van goedgekeurd script naar video, en feedback verwerken.
// Wordt gebruikt door klus.mjs (één klus tegelijk, onder klus.lock).
//
// Werkverdeling:
// - Alles met een vaste uitkomst doet deze code zelf, zonder AI: voice.json,
//   stem (ElevenLabs), stilte, sjabloon, lint, renderen, captions, overzicht, git.
// - Claude Code doet alleen het denkwerk: een bijzondere video bouwen die niet
//   in het sjabloon past, en feedback vertalen naar een aanpassing. Hij mag dan
//   alleen schrijven in de map van díe ene video en geen opdrachten uitvoeren.
//
// Credits: een goedgekeurd script (ook met Blessings aangepaste tekst) en
// feedback gelden als akkoord. Bij feedback mag Claude voice.json aanpassen;
// deze code maakt daarna alleen de fragmenten die echt veranderd zijn.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKUP_PADEN } from "./backup.mjs";
import { draaiProces } from "./processen.mjs";

const MAP_PATROON = /^\d{2}-[a-z0-9-]+$/;
const SOORTEN = ["hook", "tekst", "lijst", "bron"];
const STANDEN = ["praat", "wijst", "verrast", "bang", "schouders", "trots", "wenkbrauw", "knipoog"];
const ICONEN = ["kalender", "munt", "pas", "huisje", "telefoon", "vinkje"];

// Programma's met vaste paden: de Taakplanner en Hermes kennen het PATH van een terminal niet.
function zoek(...kandidaten) {
  return kandidaten.find((p) => p && existsSync(p)) || kandidaten[kandidaten.length - 1];
}
const LOCAL = process.env.LOCALAPPDATA || "";
const BASH = zoek("C:\\Program Files\\Git\\bin\\bash.exe", "bash");
const PYTHON = zoek(join(LOCAL, "Programs", "Python", "Python312", "python.exe"), join(LOCAL, "Programs", "Python", "Python313", "python.exe"), "python");
const FFMPEG_MAP = zoek(join(LOCAL, "Microsoft", "WinGet", "Packages", "Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe", "ffmpeg-9.1-full_build", "bin"), "");
const NODE_MAP = "C:\\Program Files\\nodejs";
const GIT = zoek("C:\\Program Files\\Git\\cmd\\git.exe", "git");
const PATH_EXTRA = [NODE_MAP, FFMPEG_MAP, join(PYTHON, ".."), "C:\\Program Files\\Git\\usr\\bin", "C:\\Program Files\\Git\\bin"].filter(Boolean);

export function maakMaker({ VIDEOS, WERK, rest, log, meld, claude, droog }) {
  const env = { ...process.env, PATH: [...PATH_EXTRA, process.env.PATH || ""].join(";") };

  // Bij een time-out stopt ook alles wat dit programma gestart heeft (zie processen.mjs).
  async function draai(bestand, args, { minuten = 15, invoer } = {}) {
    try {
      return (await draaiProces(bestand, args, { cwd: VIDEOS, env, minuten, invoer })).stdout;
    } catch (err) {
      const uitleg = err.verlopen ? err.message : (err.stderr || err.stdout || err.message).trim().slice(-500);
      throw new Error(`${[bestand.split(/[\\/]/).pop(), ...args].join(" ").slice(0, 120)}: ${uitleg}`);
    }
  }
  const bash = (opdracht, opties) => draai(BASH, ["-c", opdracht], opties);
  const npx = (args, opties) => bash(`npx ${args}`, opties);

  // ---------- git: niet in de weg zitten ----------
  // Is er iets gewijzigd buiten de bestanden van deze video, dan werkt Blessing
  // (of een andere sessie) in het project: wachten.
  async function vrijeWerkmap(eigen) {
    const uit = await draai(GIT, ["status", "--porcelain", "--untracked-files=all"]);
    const anders = uit.split(/\r?\n/).filter(Boolean).map((r) => r.slice(3).replace(/^"|"$/g, ""))
      .filter((pad) => !BACKUP_PADEN.some((b) => pad.startsWith(b))) // captions en scripts: de dagelijkse back-up legt die vast
      .filter((pad) => !eigen.some((e) => pad === e || pad.startsWith(e.endsWith("/") ? e : `${e}/`)));
    return anders;
  }
  // Half werk van een ANDERE video (bijv. een render die mislukte toen de laptop sliep)
  // mag niet alle volgende klussen blokkeren: als wip opslaan, dan gaat de betaalde stem
  // niet verloren en kan de klus door. Alleen als het uitsluitend om videomappen gaat;
  // andere wijzigingen (Blessing of een sessie werkt in het project) blijven wachten.
  const VIDEO_PAD = /^(src\/videos\/(\d{2,3})-[^/]+\/|public\/audio\/(\d{2,3})\/)/;
  const AANMELDING = /^(import \{ calculateVideo\d+Metadata, Video\d+ \} from "\.\/videos\/[a-z0-9-]+\/Video\d+";|<Composition|id="\d{2}-[a-z0-9-]+"|component=\{Video\d+\}|(width|height|fps)=\{VIDEO\.\w+\}|durationInFrames=\{VIDEO\.fps \* \d+\}|defaultProps=\{\{ scenes: \[\] \}\}|calculateMetadata=\{calculateVideo\d+Metadata\}|\/>)$/;
  async function alleenAangemeld() {
    const regels = (await draai(GIT, ["diff", "HEAD", "-U0", "--", "src/Root.tsx"])).split(/\r?\n/).filter((r) => /^[+-]/.test(r) && !/^(\+\+\+|---) /.test(r));
    return regels.length > 0 && regels.every((r) => r[0] === "+" && AANMELDING.test(r.slice(1).trim()));
  }
  async function bewaarHalfWerk(anders) {
    const rest = anders.filter((pad) => pad !== "src/Root.tsx");
    if (!anders.length || !rest.every((pad) => VIDEO_PAD.test(pad))) return anders;
    // Root.tsx hoort erbij als er alleen een nieuwe video in is aangemeld (scripts/new-video.mjs).
    if (rest.length < anders.length && !(await alleenAangemeld())) return anders;
    const nrs = [...new Set(rest.map((pad) => { const m = pad.match(VIDEO_PAD); return m[2] || m[3]; }))];
    if (!nrs.length) nrs.push("onbekend (alleen Root.tsx)");
    log(`Half werk van video ${nrs.join(", ")} gevonden; als wip opgeslagen zodat de klus door kan.`);
    if (droog || process.env.KLUS_TEST) return [];
    await commit(`wip: half werk van video ${nrs.join(", ")} bewaard\n\nEen eerdere klus stopte halverwege (bijv. renderen mislukt). Bewaard zodat de stem niet verloren gaat.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, anders);
    return [];
  }
  async function commit(bericht, paden) {
    await draai(GIT, ["add", "--", ...paden]);
    const staged = await draai(GIT, ["diff", "--cached", "--name-only", "--", ...paden]);
    if (!staged.trim()) return false;
    await draai(GIT, ["commit", "-q", "-m", bericht, "--", ...paden]);
    return true;
  }

  // ---------- het script uit de studio ----------
  function leesWerkbestand(s) {
    const bestand = join(WERK, `script-${s.nr}-v${s.versie}.json`);
    if (!existsSync(bestand)) throw new Error(`Werkbestand ${bestand} ontbreekt. Ik kan dit script niet omzetten.`);
    return JSON.parse(readFileSync(bestand, "utf8"));
  }

  // Blessings aangepaste tekst terugvertalen. Format (zie leesbaar() in klus.mjs):
  //   "1. beeld" met optioneel "   Stem: ..." en "   Beeld: ..." eronder.
  function leesAanpassing(tekst, oud) {
    const regels = tekst.split(/\r?\n/);
    const scenes = [];
    for (const r of regels) {
      if (/^\+ /.test(r) || /^Opmerking van Claude:/.test(r)) break;
      const kop = r.match(/^\s*(\d+)\.\s+(.+)$/);
      if (kop) { scenes.push({ beeld: kop[2].trim(), stem: null }); continue; }
      const stem = r.match(/^\s+Stem:\s*(.+)$/);
      if (stem && scenes.length) scenes[scenes.length - 1].stem = stem[1].trim();
    }
    if (scenes.length !== oud.length) throw new Error(`Je aangepaste tekst heeft ${scenes.length} scènes, het script ${oud.length}. Pas de tekst aan per genummerde regel, of wijs af met je wens als reden.`);
    return oud.map((sc, i) => {
      const nieuw = scenes[i];
      const beeldVeranderd = nieuw.beeld !== sc.beeld;
      // Zonder Stem-regel is de stem gelijk aan de tekst in beeld.
      const stem = nieuw.stem ?? (beeldVeranderd || sc.stem === sc.beeld ? nieuw.beeld : sc.stem);
      const punten = beeldVeranderd && sc.soort === "lijst" ? undefined : sc.punten;
      return { ...sc, beeld: nieuw.beeld, stem, punten, soort: !punten && sc.soort === "lijst" ? "tekst" : sc.soort };
    });
  }

  function pastInSjabloon(script) {
    if (!script.oproep) return "zonder oproep (vraagvideo)";
    const sc = script.scenes;
    if (sc.length < 2 || sc.length > 7) return `${sc.length} scènes`;
    if (sc[0].soort !== "hook") return "eerste scène is geen hook";
    for (const s of sc) {
      if (!SOORTEN.includes(s.soort)) return `onbekende soort ${s.soort}`;
      if (s.briefje && !STANDEN.includes(s.briefje)) return `onbekende Briefje-stand ${s.briefje}`;
      if (s.icoon && !ICONEN.includes(s.icoon.soort)) return `onbekend icoon ${s.icoon.soort}`;
      if (s.soort === "lijst" && (!Array.isArray(s.punten) || !s.punten.length)) return "lijst zonder punten";
      if ((s.beeld || "").length > 120) return "tekst te lang voor het sjabloon";
    }
    return null;
  }

  const sjabloonCode = (nr) => `import { metadataFor, type VideoProps } from "../../shared/scenes";
import { Sjabloon, type SjabloonSpec } from "../../shared/Sjabloon";
import spec from "./video.json";
import voice from "./voice.json";

// Sjabloonvideo (gemaakt door de studio): alles staat in video.json en voice.json.
export const calculateVideo${nr}Metadata = metadataFor(voice, 3, { spokenEndCard: true });
export const Video${nr} = (props: VideoProps) => <Sjabloon {...props} spec={spec as SjabloonSpec} />;
`;

  const veiligeTitel = (t) => t.replace(/[<>:"/\\|?*]/g, "").replace(/\s+/g, " ").replace(/[. ]+$/, "").trim().slice(0, 90);

  function zetCaption(nr, caption) {
    const map = join(VIDEOS, "out", "rapporten");
    mkdirSync(map, { recursive: true });
    const bestand = join(map, "captions-studio.md");
    let tekst = existsSync(bestand) ? readFileSync(bestand, "utf8") : "# Captions uit de studio\n";
    const blok = `## ${nr}\n\n${caption.trim()}\n`;
    const re = new RegExp(`^## ${nr}\\b[\\s\\S]*?(?=^## |(?![\\s\\S]))`, "m");
    tekst = re.test(tekst) ? tekst.replace(re, `${blok}\n`) : `${tekst.trimEnd()}\n\n${blok}`;
    writeFileSync(bestand, tekst);
  }

  async function lint(map, poging = 1, herstel) {
    try {
      await npx(`eslint src/videos/${map} src/shared/Sjabloon.tsx`, { minuten: 5 });
      await npx("tsc --noEmit", { minuten: 5 });
    } catch (err) {
      if (!herstel || poging >= 3) throw new Error(`De code klopt niet: ${err.message.slice(-400)}`);
      log(`Lint mislukt (poging ${poging}), Claude herstelt het.`);
      await herstel(err.message.slice(-2000));
      return lint(map, poging + 1, herstel);
    }
  }

  // Claude mag alleen in deze ene map schrijven, en niets uitvoeren.
  // Edit-regels gelden voor alle schrijftools. voice.json is altijd verboden: andere tekst kost credits.
  const schrijfRechten = (map) => ({ mag: [`Edit(./src/videos/${map}/**)`], magNiet: [`Edit(./src/videos/${map}/voice.json)`] });
  // Bij feedback mag voice.json wel: haar feedback is het akkoord. De code maakt daarna de stem.
  const feedbackRechten = (map) => ({ mag: [`Edit(./src/videos/${map}/**)`, "Edit(./uitspraak.json)"], magNiet: [] });

  // Stem opnieuw maken na een wijziging in voice.json of uitspraak.json (of bij opnieuw inspreken).
  // scripts/audio.mjs spreekt dan de hele video in als één doorlopende opname. Geeft het aantal tekens.
  async function maakStem(map, nr, opnieuw = []) {
    const forceer = opnieuw.length ? ["--force"] : [];
    const proef = await draai(process.execPath, ["--env-file-if-exists=.env", "scripts/audio.mjs", map, "--dry-run", ...forceer]);
    const m = proef.match(/(\d+) bestand\(en\), (\d+) tekens/);
    if (!m) throw new Error("Kon het aantal tekens niet lezen uit de proefrun.");
    const [bestanden, tekens] = [Number(m[1]), Number(m[2])];
    if (tekens > 2000) throw new Error(`De nieuwe stem zou ${tekens} tekens kosten; dat is meer dan een hele video. Er is niets gemaakt.`);
    if (bestanden > 0) {
      log(`Nieuwe stem voor video ${nr}: ${bestanden} fragmenten, ${tekens} tekens.`);
      await draai(process.execPath, ["--env-file-if-exists=.env", "scripts/audio.mjs", map, ...forceer], { minuten: 10 });
    }
    await draai(PYTHON, ["scripts/trim-stilte.py", nr]);
    return bestanden > 0 ? tekens : 0;
  }

  // ---------- B1: script -> video ----------
  async function maakVideo(s, aanvraag) {
    const begin = Date.now();
    let script = leesWerkbestand(s);
    const nr = s.nr;
    const map = script.map;
    if (!MAP_PATROON.test(map || "") || map.slice(0, 2) !== nr) throw new Error(`Ongeldige mapnaam in het script: ${map}`);
    const eigen = [`src/videos/${map}/`, `public/audio/${nr}/`, "src/Root.tsx"];
    const anders = await bewaarHalfWerk(await vrijeWerkmap(eigen));
    if (anders.length) return { wacht: `Er staan wijzigingen in het videoproject die nog niet zijn opgeslagen (${anders.slice(0, 3).join(", ")}). Ik wacht tot dat klaar is.` };

    // Aangepaste tekst van Blessing: terugvertalen en opnieuw tellen.
    if (s.aangepaste_tekst) {
      const scenes = leesAanpassing(s.aangepaste_tekst, script.scenes);
      const tekens = scenes.reduce((n, sc) => n + sc.stem.length, 0);
      if (/\d/.test(scenes.map((x) => x.stem).join(" "))) throw new Error("Je aangepaste tekst heeft cijfers in de stem. Schrijf getallen voluit (achttien, één januari).");
      // Goedkeuren met aangepaste tekst is het akkoord: geen extra ronde.
      script = { ...script, scenes, tekens };
    }

    log(`Video ${nr} maken uit script ${s.id} (${map}).`);
    if (droog) return { klaar: false };

    // 1. Map en registratie (kost niets).
    if (!existsSync(join(VIDEOS, "src", "videos", map))) await draai(process.execPath, ["scripts/new-video.mjs", map]);

    // 2. voice.json met het vaste slot. Altijd byte-voor-byte hetzelfde bij een nieuwe poging,
    //    zodat er nooit opnieuw audio gemaakt wordt. Het slot wordt meegesproken in dezelfde
    //    opname als de rest, zodat de overgang naar de oproep vloeiend klinkt.
    const voice = {
      audioDir: nr,
      scenes: [
        ...script.scenes.map((sc) => ({ id: sc.id, text: sc.stem })),
        ...(script.oproep ? [{ id: "oproep", text: "Wat moet er nog meer in de app? Zet het in de reacties. Of ga naar de site." }] : []),
        { id: "volg", text: "Volg voor de bouw." },
      ],
    };
    writeFileSync(join(VIDEOS, "src", "videos", map, "voice.json"), `${JSON.stringify(voice, null, 2)}\n`);

    // 3. Eerst tellen, dan pas de stem maken.
    const proef = await draai(process.execPath, ["--env-file-if-exists=.env", "scripts/audio.mjs", map, "--dry-run"]);
    const m = proef.match(/(\d+) bestand\(en\), (\d+) tekens/);
    if (!m) throw new Error("Kon het aantal tekens niet lezen uit de proefrun.");
    const [bestanden, tekens] = [Number(m[1]), Number(m[2])];
    // Veiligheidsgrens tegen een fout in de code (niet tegen Blessings eigen tekst).
    // De opname bevat ook de oproep en volg (ongeveer honderd tekens).
    const grens = Math.ceil((script.tekens || s.tekens) * 1.5) + 200;
    if (tekens > grens) throw new Error(`De stem zou ${tekens} tekens kosten, veel meer dan het script (${script.tekens || s.tekens}). Er is niets gemaakt.`);
    if (bestanden > 0) {
      log(`Stem maken: ${bestanden} fragmenten, ${tekens} tekens.`);
      await draai(process.execPath, ["--env-file-if-exists=.env", "scripts/audio.mjs", map], { minuten: 10 });
    }
    await draai(PYTHON, ["scripts/trim-stilte.py", nr]);

    // 4. Beeld: sjabloon, of Claude voor een bijzondere video.
    const reden = pastInSjabloon(script);
    const videoMap = join(VIDEOS, "src", "videos", map);
    if (!reden) {
      writeFileSync(join(videoMap, "video.json"), `${JSON.stringify({ scenes: script.scenes.map(({ id, soort, beeld, klein, punten, accent, briefje, icoon }) => ({ id, soort, beeld, klein, punten, accent, briefje, icoon })) }, null, 2)}\n`);
      writeFileSync(join(videoMap, `Video${nr}.tsx`), sjabloonCode(nr));
      await lint(map);
    } else {
      log(`Past niet in het sjabloon (${reden}): Claude bouwt video ${nr}.`);
      await claude(bouwPrompt(script, nr, map, reden), { schrijven: schrijfRechten(map), minuten: 45 });
      await lint(map, 1, (fout) => claude(`De code van src/videos/${map}/Video${nr}.tsx geeft deze fouten bij npm run lint. Herstel ze, alleen in die map. Antwoord daarna met "klaar".\n\n${fout}`, { schrijven: schrijfRechten(map), minuten: 15 }));
    }

    // 5. Renderen, stills, overzicht, caption.
    const titel = veiligeTitel(script.titel);
    await draai(BASH, ["scripts/finish-video.sh", map, titel], { minuten: 20 });
    zetCaption(nr, script.caption);
    await draai(PYTHON, ["scripts/overzicht.py"]);

    // 6. Opslaan in git (niet pushen).
    if (process.env.KLUS_TEST) log("(test) geen commit");
    else await commit(`feat: video ${nr} ${script.titel.toLowerCase().replace(/[.?!]+$/, "")}\n\nGemaakt door de studio uit script ${s.id}${reden ? "" : " met het sjabloon"}.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, eigen);
    log(`Video ${nr} klaar in ${Math.round((Date.now() - begin) / 1000)} s${reden ? " (door Claude gebouwd)" : " (sjabloon)"}. De bode zet hem in de studio.`);
    return { klaar: true, titel };
  }

  function bouwPrompt(script, nr, map, reden) {
    return `Je bouwt video ${nr} voor Jij regelt 't. Je werkt zonder dat iemand meekijkt: vraag niets.
Deze video past niet in het vaste sjabloon (${reden}), dus je bouwt hem zelf.

Lees eerst: CLAUDE.md, de skills jrt-video en jij-regelt-t-merk, src/shared/Sjabloon.tsx en voorbeelden: src/videos/04-zorgverzekering-overstappen/Video04.tsx, src/videos/03-wist-je-dat-tegemoetkoming/Video03.tsx, src/videos/06-vraag-uitstellen/Video06.tsx (zonder oproep), src/videos/12-wist-je-dat-ov-stopzetten/Video12.tsx.

De stem is al gemaakt: src/videos/${map}/voice.json en public/audio/${nr}/. Verander voice.json NIET (dat kost credits).
Schrijf alleen src/videos/${map}/Video${nr}.tsx (en eventueel kleine hulpbestanden in die map). Raak niets anders aan: geen gedeelde onderdelen, geen andere video's. Is er een nieuw gedeeld onderdeel nodig, noem het dan in je antwoord.
Exporteer calculateVideo${nr}Metadata en Video${nr} zoals de voorbeelden (Root.tsx is al bijgewerkt).

Het goedgekeurde script:
${JSON.stringify({ titel: script.titel, soort: script.soort, oproep: script.oproep, scenes: script.scenes }, null, 2)}

Houd je aan de vaste regels: hook op frame 0 volledig in beeld, veilige zones, Briefje linksonder, tekst nooit over tekst of Briefje, vast slot ${script.oproep ? "met oproep en eindkaart" : "alleen eindkaart (geen oproep)"}.
Antwoord aan het eind met één korte zin over wat je gebouwd hebt.`;
  }

  // ---------- B2: feedback -> nieuwe versie ----------
  async function verwerkFeedback(video, lijst, eerder = []) {
    const nr = video.nr;
    const map = readdirSync(join(VIDEOS, "src", "videos")).find((d) => d.startsWith(`${nr}-`));
    if (!map) throw new Error(`Map van video ${nr} niet gevonden.`);
    const eigen = [`src/videos/${map}/`, `public/audio/${nr}/`, "uitspraak.json"];
    const anders = await bewaarHalfWerk(await vrijeWerkmap(eigen));
    if (anders.length) return { wacht: `Er staan wijzigingen in het videoproject die nog niet zijn opgeslagen (${anders.slice(0, 3).join(", ")}). Ik wacht tot dat klaar is.` };
    const voicePad = join(VIDEOS, "src", "videos", map, "voice.json");
    const voiceVoor = readFileSync(voicePad, "utf8");
    const uitspraakPad = join(VIDEOS, "uitspraak.json");
    const leesUitspraak = () => (existsSync(uitspraakPad) ? readFileSync(uitspraakPad, "utf8") : "");
    const uitspraakVoor = leesUitspraak();
    log(`Feedback op video ${nr} verwerken (${lijst.map((f) => f.id).join(", ")}).`);
    if (droog) return { klaar: false };

    // Stills op de momenten van de feedback, zodat Claude ziet wat Blessing zag.
    const stillMap = join(VIDEOS, "out", "werkbestanden", map, "feedback");
    mkdirSync(stillMap, { recursive: true });
    const stills = [];
    for (const f of lijst.filter((x) => x.over === "video" && x.tijdstip_s != null)) {
      const frame = Math.max(0, Math.round(Number(f.tijdstip_s) * 30));
      const uit = `out/werkbestanden/${map}/feedback/fb-${f.id}-frame-${frame}.png`;
      try {
        await npx(`remotion still ${map} "${uit}" --frame=${frame} --log=error`, { minuten: 5 });
        stills.push(`- feedback ${f.id}: ${uit} (frame ${frame})`);
      } catch (err) { log(`Still voor feedback ${f.id} lukte niet: ${err.message.slice(0, 120)}`); }
    }

    const sjabloon = existsSync(join(VIDEOS, "src", "videos", map, "video.json"));
    const antwoord = await claude(`Je verwerkt feedback van Blessing op video ${nr} van Jij regelt 't. Je werkt zonder dat iemand meekijkt: vraag niets, voer uit.

BELANGRIJK, dit gaat voor op CLAUDE.md en de skills:
- Haar feedback IS het akkoord, ook voor credits. Vraag nooit om toestemming en zeg niet dat je iets niet mag.
- Je mag src/videos/${map}/voice.json aanpassen: zinnen weghalen, veranderen, toevoegen, of de hele tekst vervangen. Draai zelf geen audio; verandert er iets, dan spreekt de code na jou de hele video opnieuw in als één doorlopende opname.
- Wordt een woord verkeerd uitgesproken, zet het dan in uitspraak.json (in de projectmap): "woord": "zo-klinkt-het", één woord zonder spaties, koppeltekens mogen (bijv. "code": "koode", "AI": "ee-aai"). Dat geldt dan voor alle video's, dus ook later. Laat het woord in voice.json en in beeld gewoon staan. Getallen schrijf je wel in voice.json voluit ("tweeduizend vijfentwintig").
- Klinkt de stem niet vloeiend, hapert hij of zitten er rare pauzes in: maak de zinnen in voice.json korter en gewoner, zoals je het hardop zegt (komma in plaats van punt waar het door moet lopen, geen opsommingen met losse woorden), en zet "alles" in "opnieuw_inspreken". Hoeft de tekst niet te veranderen, zet dan alleen "alles" in "opnieuw_inspreken".
- Haal je een scène uit voice.json, haal hem dan ook uit het beeld.
- Getallen in de stem altijd voluit schrijven.
- Wil ze iets weg wat volgens de huisregels moet blijven (bron in beeld, oproep, eindkaart), dan gaat haar wens voor bij deze video.
- Is de feedback niet helemaal duidelijk, kies dan de meest logische uitleg en voer die uit.
- Vraagt ze een compleet nieuwe video, schrijf dan een nieuw script in voice.json en het beeld, over hetzelfde onderwerp, met de merkregels. Verzin geen feiten: gebruik alleen wat al in de video of caption staat.
- Lint, stills en renderen doet de code na jou. Noem dat niet.

Lees eerst: CLAUDE.md, de skills jrt-video en jij-regelt-t-merk${sjabloon ? ", src/shared/Sjabloon.tsx (deze video is een sjabloonvideo: pas src/videos/" + map + "/video.json aan)" : ", en src/videos/" + map + "/Video" + nr + ".tsx"}, en src/videos/${map}/voice.json.
Bekijk de stills (Read) om te zien wat ze zag:
${stills.join("\n") || "- geen stills"}
${eerder.length ? `
Eerdere feedback op deze video en wat jij toen antwoordde. Zegt ze nu "akkoord", "ja" of "doe het", dan gaat dat over je voorstel hieronder: voer dat uit.
${eerder.map((f) => `- id ${f.id} (${f.status === "klaar" ? "gedaan" : "niet gedaan"}): "${f.tekst}"\n  jouw antwoord: ${(f.antwoord || "").slice(0, 700)}`).join("\n")}
` : ""}
De nieuwe feedback (tijdstip in seconden):
${lijst.map((f) => `- id ${f.id}, over ${f.over}${f.tijdstip_s != null ? ` bij ${f.tijdstip_s} s` : ""}: ${f.tekst}`).join("\n")}

Huidige caption:
${video.caption || "(leeg)"}

Verder:
- Schrijf alleen in src/videos/${map}/ en uitspraak.json. Geen gedeelde onderdelen, geen andere video's.
- Tekst in beeld moet bij de stem blijven passen.
- Houd je aan de vaste regels (veilige zones, hook op frame 0, Briefje linksonder, niets over elkaar).
- Muziek: elke video krijgt na het renderen vanzelf een zacht vast deuntje. Wil ze het anders, schrijf dan src/videos/${map}/muziek.json met {"volume": "uit"}, "zachter", "normaal" of "harder" (gewoon = "normaal"). Een ander nummer kan alleen als zij het aanlevert.
- Kan iets echt niet (bijv. een bestand dat niet bestaat), zet dan gedaan op false en zeg in één zin wat ze moet aanleveren.

Antwoord met ALLEEN dit JSON-object. "antwoord" is hooguit twee korte zinnen, je-vorm, Nederlands: wat je gedaan hebt. Geen uitleg over regels of credits.
{
  "feedback": [ { "id": 0, "gedaan": true, "antwoord": "..." } ],
  "opnieuw_inspreken": [],
  "caption": "nieuwe caption als feedback daarom vroeg, anders leeg"
}`, { schrijven: feedbackRechten(map), minuten: 30, json: true });

    const uitkomst = typeof antwoord === "string" ? JSON.parse(antwoord.slice(antwoord.indexOf("{"), antwoord.lastIndexOf("}") + 1)) : antwoord;
    const gedaan = (uitkomst.feedback || []).filter((f) => f.gedaan);
    if (uitkomst.caption && uitkomst.caption.trim()) zetCaption(nr, uitkomst.caption);
    // Stem: alleen als Claude voice.json veranderde of een fragment opnieuw wil.
    const opnieuw = Array.isArray(uitkomst.opnieuw_inspreken) ? uitkomst.opnieuw_inspreken.map(String) : [];
    const stemVeranderd = readFileSync(voicePad, "utf8") !== voiceVoor || leesUitspraak() !== uitspraakVoor;
    let tekens = 0;
    if (stemVeranderd || opnieuw.length) {
      tekens = await maakStem(map, nr, opnieuw);
      if (tekens && gedaan[0]) gedaan[0].antwoord = `${gedaan[0].antwoord} Nieuwe stem: ${tekens} tekens.`.trim();
    }
    const nieuw = gedaan.length || stemVeranderd || tekens > 0;
    if (nieuw) {
      await lint(map, 1, (fout) => claude(`De code in src/videos/${map}/ geeft deze fouten bij npm run lint. Herstel ze, alleen in die map. Antwoord daarna met "klaar".\n\n${fout}`, { schrijven: schrijfRechten(map), minuten: 15 }));
      // Controleronde: nieuwe stills op dezelfde momenten (plus frame 0), Claude kijkt één keer.
      const na = [];
      const frames = [0, ...lijst.filter((x) => x.over === "video" && x.tijdstip_s != null).map((x) => Math.max(0, Math.round(Number(x.tijdstip_s) * 30)))];
      for (const frame of [...new Set(frames)]) {
        const uit = `out/werkbestanden/${map}/feedback/na-frame-${frame}.png`;
        try { await npx(`remotion still ${map} "${uit}" --frame=${frame} --log=error`, { minuten: 5 }); na.push(uit); } catch { /* lint is al goed; zonder still geen controle */ }
      }
      if (na.length) {
        const controle = await claude(`Je hebt video ${nr} net aangepast op feedback. Bekijk deze stills van het resultaat (Read):
${na.map((x) => `- ${x}`).join("\n")}

De feedback van Blessing was:
${lijst.map((f) => `- ${f.tekst}`).join("\n")}

Controleer alleen: tekst die over tekst, Briefje of een afbeelding valt (of er te dicht tegenaan staat), tekst die buiten beeld of in de onderste 20% / rechterrand valt, de hook die op frame 0 niet volledig in beeld staat. Zie je zo'n probleem, herstel het dan in src/videos/${map}/ (niet voice.json).
Maak haar feedback daarbij NIET ongedaan: wat zij vroeg (groter, lager, andere stand, enzovoort) blijft staan. Maak ruimte door iets anders te verplaatsen of te verkleinen, bijvoorbeeld de afbeelding. Antwoord met één zin: wat je hersteld hebt, of "in orde".`, { schrijven: schrijfRechten(map), minuten: 15 });
        log(`Controle: ${String(controle).slice(0, 160)}`);
        await lint(map, 1, (fout) => claude(`De code in src/videos/${map}/ geeft deze fouten bij npm run lint. Herstel ze, alleen in die map. Antwoord daarna met "klaar".\n\n${fout}`, { schrijven: schrijfRechten(map), minuten: 15 }));
      }
      const titel = veiligeTitel(video.titel);
      await draai(BASH, ["scripts/finish-video.sh", map, titel], { minuten: 20 });
    }
    await draai(PYTHON, ["scripts/overzicht.py"]);
    if (process.env.KLUS_TEST) log("(test) geen commit");
    else if (nieuw) await commit(`fix: video ${nr} aangepast op feedback\n\nFeedback ${gedaan.map((f) => f.id).join(", ")} uit de studio.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, eigen);
    return { klaar: true, uitkomst };
  }

  async function bewaarHalf(s) {
    const script = leesWerkbestand(s);
    if (!MAP_PATROON.test(script.map || "")) return;
    await commit(`wip: video ${s.nr} half af (mislukt in de studio)\n\nBewaard zodat de gemaakte stem niet verloren gaat.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, [`src/videos/${script.map}/`, `public/audio/${s.nr}/`, "src/Root.tsx"]);
  }

  return { maakVideo, verwerkFeedback, vrijeWerkmap, bewaarHalfWerk, bewaarHalf };
}
