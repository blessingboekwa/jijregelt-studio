// Eén klus tegelijk. Het slot is een bestand met het procesnummer van de eigenaar.
// Een levende klus raakt zijn slot niet zomaar kwijt: na slaapstand lijkt het oud,
// dus dan krijgt hij eerst de tijd om het te verversen. Alleen een klus die echt
// hangt wordt gestopt, en pas daarna gaat het slot over.
import { execFile } from "node:child_process";
import { readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { stopBoom } from "./processen.mjs";

const OUD_NA = 10 * 60000;
function leeft(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
}
// Procesnummers worden hergebruikt, dus kijk welk programma het echt is.
function opdrachtVan(pid) {
  return new Promise((ok) => execFile("powershell", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter 'ProcessId=${Number(pid)}').CommandLine`],
    { windowsHide: true, timeout: 30000 }, (err, uit) => ok(err ? null : uit.trim())));
}

export function maakSlot({ pad, log, pid = process.pid, stop = stopBoom, opdracht = opdrachtVan, isLevend = leeft, bedenktijd = 90000, tik = 30000 }) {
  let klok = null;
  let laatsteTik = Date.now();
  let sliep = false;
  const inhoud = () => { try { return { tekst: readFileSync(pad, "utf8"), tijd: statSync(pad).mtimeMs }; } catch { return null; } };
  const vanMij = () => inhoud()?.tekst === String(pid);
  const zelfde = (a, b) => a && b && a.tekst === b.tekst && a.tijd === b.tijd;
  const maak = () => {
    try { writeFileSync(pad, String(pid), { flag: "wx" }); } catch (e) { if (e.code === "EEXIST" || e.code === "EPERM") return false; throw e; }
    laatsteTik = Date.now();
    klok = setInterval(() => {
      if (Date.now() - laatsteTik > 5 * 60000) sliep = true;
      laatsteTik = Date.now();
      // Alleen verversen als het nog van mij is.
      try { if (vanMij()) utimesSync(pad, new Date(), new Date()); } catch { /* volgende keer */ }
    }, tik);
    return true;
  };
  function neemOver(oud) {
    if (!zelfde(oud, inhoud())) return false; // een ander was sneller
    const weg = `${pad}.oud-${pid}`;
    try { renameSync(pad, weg); } catch { return false; }
    if (readFileSync(weg, "utf8") !== oud.tekst) { try { renameSync(weg, pad); } catch { /* niets */ } return false; }
    rmSync(weg, { force: true });
    log("Oud slot gevonden (vastgelopen klus?), opgeruimd.");
    return maak();
  }

  return {
    async pak() {
      if (maak()) return true;
      const oud = inhoud();
      if (!oud) return false; // net vrijgegeven: volgende minuut
      const eigenaar = Number(oud.tekst);
      const leeftijd = Date.now() - oud.tijd;
      if (!eigenaar) return leeftijd > 60000 ? neemOver(oud) : false; // wordt misschien net geschreven
      if (!isLevend(eigenaar)) return neemOver(oud);
      if (leeftijd < OUD_NA) return false;
      const wat = await opdracht(eigenaar);
      if (wat === null || /bode\.mjs/.test(wat)) return false; // onbekend, of de back-up van de bode
      if (!/klus\.mjs/.test(wat)) return neemOver(oud); // nummer is van een ander programma: afblijven
      await new Promise((ok) => setTimeout(ok, bedenktijd));
      if (!zelfde(oud, inhoud())) return false; // hij werkt weer
      log("Een klus hing; ik stop hem met alles wat erbij hoort.");
      await stop(eigenaar);
      return neemOver(oud);
    },
    geef() { clearInterval(klok); if (vanMij()) rmSync(pad, { force: true }); },
    // Heeft de laptop geslapen terwijl deze klus liep?
    geslapen: () => sliep || Date.now() - laatsteTik > 5 * 60000,
  };
}
