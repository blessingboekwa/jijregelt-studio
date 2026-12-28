// Video's die in de app zijn verwijderd ook echt wissen: het bestand op de laptop en de bekijkversie in de studio.
// Broncode, stem en captions van de video blijven staan. Er wordt alleen gewist wat in de tabel "verwijderd" staat.
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

export function maakVerwijderaar({ out, api, rest, log, droog }) {
  // Staat de tabel nog niet in de database, dan is er ook niets verwijderd.
  async function lijst() {
    try { return await rest("verwijderd?select=nr,titel,klaar"); } catch (err) {
      if (/ 404 |PGRST205|42P01/.test(err.message)) return [];
      throw err;
    }
  }
  const inMap = (map) => (existsSync(map) ? readdirSync(map) : []);
  function wisLokaal(nr) {
    const videos = join(out, "videos");
    for (const naam of inMap(videos)) if (naam.startsWith(`${nr} - `) && naam.endsWith(".mp4")) rmSync(join(videos, naam), { force: true });
    rmSync(join(out, "stills", nr), { recursive: true, force: true });
    const werk = join(out, "werkbestanden");
    for (const map of inMap(werk).filter((n) => n.startsWith(`${nr}-`))) {
      for (const naam of inMap(join(werk, map))) if (naam.endsWith(".mp4")) rmSync(join(werk, map, naam), { force: true });
    }
  }
  async function wisOpslag(nr) {
    const json = { "Content-Type": "application/json" };
    const gevonden = await api("/storage/v1/object/list/videos", { method: "POST", headers: json, body: JSON.stringify({ prefix: nr, limit: 1000 }) });
    const prefixes = (gevonden || []).map((b) => `${nr}/${b.name}`);
    if (prefixes.length) await api("/storage/v1/object/videos", { method: "DELETE", headers: json, body: JSON.stringify({ prefixes }) });
  }

  // Werkt de open verzoeken af en geeft alle verwijderde nummers terug, zodat de bode die nooit meer importeert.
  // Lukt iets niet (bestand nog open, geen internet), dan blijft het verzoek open en komt het de volgende ronde weer.
  return async function verwijder({ bezig = false } = {}) {
    const rijen = await lijst();
    // Is de map met video's even niet bereikbaar, dan niets afvinken.
    if (!bezig && !droog && existsSync(join(out, "videos"))) {
      for (const { nr, titel } of rijen.filter((r) => !r.klaar && /^\d{2,3}$/.test(r.nr))) {
        try {
          wisLokaal(nr);
          await wisOpslag(nr);
          await rest(`videos?nr=eq.${nr}`, { method: "DELETE" });
          await rest(`verwijderd?nr=eq.${nr}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ klaar: new Date().toISOString() }) });
          log(`Video ${nr} (${titel}) verwijderd van de laptop en uit de studio.`);
        } catch (err) {
          log(`Video ${nr} verwijderen lukte nog niet: ${err.message}`);
        }
      }
    }
    return new Set(rijen.map((r) => r.nr));
  };
}
