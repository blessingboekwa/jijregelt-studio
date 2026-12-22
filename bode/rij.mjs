// Regels voor de wachtrij van de klusjesman.
export const MAX_POGINGEN = 2; // daarna stopt de klusjesman met deze klus en meldt het één keer
export const MAX_STORINGEN = 3; // zoveel storingen per klus zijn gratis; elke nieuwe poging kan Claude-gebruik of stemtekens kosten
export const RUST_NA_STORING = 10 * 60000;

// Geen internet is geen fout van de klus.
export const isStoring = (tekst) => /fetch failed|ENOTFOUND|EAI_AGAIN|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|UND_ERR_|Unable to connect|Connection error/i.test(tekst);

export function magNu(staat, sleutel, nu = Date.now()) {
  if ((staat.mislukt?.[sleutel] || 0) >= MAX_POGINGEN) return false;
  const s = staat.storing?.[sleutel];
  return !s || nu - s.laatst >= RUST_NA_STORING;
}

// Werkt de staat bij na een fout. De storingen worden pas gewist als de klus lukt. Geeft "storing", "opnieuw" of "gestopt".
export function naFout(staat, sleutel, storing, nu = Date.now()) {
  staat.storing ||= {};
  staat.mislukt ||= {};
  if (storing) {
    const aantal = (staat.storing[sleutel]?.aantal || 0) + 1;
    if (aantal <= MAX_STORINGEN) { staat.storing[sleutel] = { aantal, laatst: nu }; return "storing"; }
  }
  staat.mislukt[sleutel] = (staat.mislukt[sleutel] || 0) + 1;
  return staat.mislukt[sleutel] < MAX_POGINGEN ? "opnieuw" : "gestopt";
}

// Doet één klus. Moet die wachten (doe() geeft "wacht"), dan de volgende in de rij.
export async function doeEerste(zoek, begin = () => {}) {
  const overgeslagen = new Set();
  for (;;) {
    begin(null); // een fout bij het zoeken hoort niet bij de vorige klus
    const klus = await zoek(overgeslagen);
    if (!klus || overgeslagen.has(klus.sleutel)) return null;
    begin(klus);
    if ((await klus.doe()) !== "wacht") return klus;
    overgeslagen.add(klus.sleutel);
  }
}
