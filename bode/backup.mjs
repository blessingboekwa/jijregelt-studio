// Dagelijkse back-up van het videoproject naar de privé-repo op GitHub.
// Legt captions, rapporten en scriptbestanden vast en pusht daarna alle lokale
// commits (ook die van de klusjesman). Nooit met --force, nooit andere bestanden.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Mappen in out/ die wel in git staan. De klusjesman hoeft er niet op te wachten.
export const BACKUP_PADEN = ["out/rapporten/", "out/werkbestanden/studio/"];

const UUR = 60 * 60 * 1000;
const dagVan = (ms) => new Date(ms).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
const GIT_VAST = "C:\\Program Files\\Git\\cmd\\git.exe";

export function maakBackup({ videos, map, log, meld, git = existsSync(GIT_VAST) ? GIT_VAST : "git", nu = Date.now }) {
  const STAAT = join(map, "backup-staat.json");
  const LOCK = join(map, "klus.lock"); // hetzelfde slot als de klusjesman
  let bezig = false;

  const lees = () => { try { return JSON.parse(readFileSync(STAAT, "utf8")); } catch { return {}; } };
  const bewaar = (staat) => writeFileSync(STAAT, JSON.stringify(staat, null, 2));

  function draai(args, minuten = 1) {
    // Zonder vraag om in te loggen: niemand ziet dat venster, dus liever een fout.
    const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };
    return new Promise((ok, fout) => {
      execFile(git, args, { cwd: videos, env, windowsHide: true, timeout: minuten * 60000, encoding: "utf8" }, (err, uit, fouten) => {
        if (err) return fout(new Error(`git ${args[0]}: ${(fouten || err.message).trim().slice(-300)}`));
        ok(uit.trim());
      });
    });
  }

  async function maak() {
    const branch = await draai(["rev-parse", "--abbrev-ref", "HEAD"]);
    if (branch !== "main") throw new Error(`Het videoproject staat op "${branch}" in plaats van main.`);
    await draai(["add", "--", ...BACKUP_PADEN]);
    if (await draai(["diff", "--cached", "--name-only", "--", ...BACKUP_PADEN])) {
      await draai(["commit", "-q", "-m", "chore: back-up van captions, rapporten en scripts", "--", ...BACKUP_PADEN]);
    }
    // Ook pushen als er niets vast te leggen was: de klusjesman pusht zelf niet.
    await draai(["push", "-q", "origin", "main"], 5);
    return draai(["rev-parse", "--short", "HEAD"]);
  }

  // Elke minuut aanroepen; doet hooguit één gelukte back-up per dag. Gooit nooit een fout.
  return async function backupRonde() {
    if (bezig) return "bezig";
    const staat = lees();
    const vandaag = dagVan(nu());
    if (staat.gelukt && dagVan(staat.gelukt) === vandaag) return "al gedaan";

    let uitkomst = "wacht";
    if (nu() - (staat.poging || 0) >= UUR) {
      // Slot pakken, zodat er geen klus start tijdens de back-up. Bezet: volgende minuut opnieuw.
      try {
        writeFileSync(LOCK, String(process.pid), { flag: "wx" });
      } catch (err) {
        if (err.code !== "EEXIST") log(`Back-up: ${err.message}`);
        return "slot bezet";
      }
      bezig = true;
      try {
        const versie = await maak();
        bewaar({ gelukt: nu() });
        log(`Back-up van het videoproject staat op GitHub (${versie}).`);
        return "gelukt";
      } catch (err) {
        staat.poging = nu();
        staat.fout = err.message;
        bewaar(staat);
        log(`Back-up mislukt: ${err.message}`);
        uitkomst = "mislukt";
      } finally {
        rmSync(LOCK, { force: true });
        bezig = false;
      }
    }
    // Hooguit één melding per dag, en pas afvinken als hij echt is aangekomen.
    if (staat.fout && staat.gemeld !== vandaag) {
      bezig = true;
      try {
        if (await meld({ titel: "Back-up van je video's lukte niet", tekst: "Ik probeer het elk uur opnieuw. Blijft dit komen? Vraag Claude Code om te kijken." })) {
          staat.gemeld = vandaag;
          bewaar(staat);
        }
      } catch { /* geen internet: volgende minuut opnieuw */ } finally { bezig = false; }
    }
    return uitkomst;
  };
}
