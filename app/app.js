"use strict";
// Jij regelt 't studio: inloggen met mailadres en wachtwoord, video's bekijken
// en goedkeuren (fase 1), feedback geven, video's aanvragen en scripts
// beoordelen (fase 2). Geen bibliotheken behalve supabase-js.

const cfg = window.STUDIO || {};
const lokaal = ["localhost", "127.0.0.1"].includes(location.hostname);
const ingesteld = cfg.supabaseUrl && !cfg.supabaseUrl.includes("JOUW-");
// Voorbeeldweergave: alleen lokaal, met ?demo of zonder instellingen. Raakt Supabase nooit.
const demo = lokaal && (new URLSearchParams(location.search).has("demo") || !ingesteld);
const sb = ingesteld && !demo
  ? window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    })
  : null;

const scherm = document.getElementById("scherm");
const STATUS = {
  wacht: "Wacht op jou",
  aangepast: "Nieuwe versie",
  goedgekeurd: "Goedgekeurd",
  online: "Online",
};
const FEEDBACK_STATUS = {
  nieuw: ["Verstuurd", "feedback"],
  ontvangen: ["Ontvangen door je laptop", "feedback"],
  bezig: ["Claude past aan", "feedback"],
  klaar: ["Aangepast", "goedgekeurd"],
  niet_gedaan: ["Niet aangepast", "online"],
};
const AANVRAAG_STATUS = {
  nieuw: ["Verstuurd", "wacht"],
  ontvangen: ["Claude schrijft het script", "bezig"],
  script_klaar: ["Script wacht op jou", "script"],
  afgewezen: ["Script afgewezen", "online"],
  goedgekeurd: ["Video wordt gemaakt", "bezig"],
  gemaakt: ["Video gemaakt", "goedgekeurd"],
};
const SOORTEN = [
  ["weetje", "Weetje"], ["tip", "Tip"], ["herkenning", "Herkenning"],
  ["bouwupdate", "Bouwupdate"], ["peiling", "Peiling"], ["anders", "Anders"],
];
const SNEL_VIDEO = ["Stem te snel", "Tekst te klein", "Andere hook", "Briefje anders"];
const SNEL_CAPTION = ["Korter", "Andere hashtags", "Vraag toevoegen"];
const LINK_GELDIG = 3600; // seconden dat een video- of stilllink werkt

let videos = [];
let scripts = [];
let aanvragen = [];
let feedback = [];
let inplanningen = [];
let posters = {}; // nr -> tijdelijke link
let postersVerloopt = 0;

// ---------- kleine hulpjes ----------
function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) n.addEventListener(k.slice(2), v);
    else if (k === "class") n.className = v;
    else n.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) n.append(kid);
  return n;
}
function toon(...kids) {
  scherm.replaceChildren(...kids.filter((k) => k != null && k !== false));
}
function melding(tekst) {
  const m = document.getElementById("melding");
  m.textContent = tekst;
  m.hidden = false;
  clearTimeout(melding.t);
  melding.t = setTimeout(() => (m.hidden = true), 3500);
}
function duur(s) {
  return s ? `${Number(s).toFixed(1).replace(".", ",")} s` : "";
}
function tijd(s) {
  const t = Math.max(0, Math.floor(Number(s) || 0));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}
function datum(iso) {
  return new Date(iso).toLocaleString("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
function dag(d) {
  return new Date(d).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "long" });
}
function chip(tekst, soort) {
  return el("span", { class: `chip ${soort}` }, tekst);
}
// Een veilige link naar een bron: alleen https.
function bronLink(url, tekst) {
  try {
    const u = new URL(url);
    if (u.protocol === "https:") return el("a", { href: u.href, target: "_blank", rel: "noopener noreferrer", class: "link" }, tekst || u.hostname);
  } catch { /* geen geldige link */ }
  return tekst || null;
}
// Tijdens typen of kijken niet het scherm vervangen.
function bezigMetIets() {
  const a = document.activeElement;
  if (a && (a.tagName === "TEXTAREA" || a.tagName === "INPUT")) return true;
  if ([...document.querySelectorAll("textarea")].some((t) => t.value.trim())) return true;
  const speler = document.querySelector("video");
  return !!(speler && !speler.paused);
}

// ---------- thema: volgt de telefoon, met schakelaar ----------
function zetThema(t) {
  document.documentElement.classList.remove("licht", "donker");
  if (t) document.documentElement.classList.add(t);
}
zetThema(localStorage.getItem("thema"));
document.getElementById("thema").addEventListener("click", () => {
  const nuDonker = getComputedStyle(document.documentElement).colorScheme === "dark";
  const nieuw = nuDonker ? "licht" : "donker";
  const systeem = matchMedia("(prefers-color-scheme: dark)").matches ? "donker" : "licht";
  if (nieuw === systeem) localStorage.removeItem("thema");
  else localStorage.setItem("thema", nieuw);
  zetThema(nieuw === systeem ? null : nieuw);
});

// ---------- gegevens ----------
async function laadAlles() {
  if (demo) {
    if (!videos.length) Object.assign(window, demoGegevens());
    window.inplanningen ||= [];
    ({ videos, scripts, aanvragen, feedback, inplanningen } = window);
    return;
  }
  const [v, s, a, f, i] = await Promise.all([
    sb.from("videos").select("*").order("nr", { ascending: false }),
    sb.from("scripts").select("*").order("gemaakt", { ascending: false }).limit(50),
    sb.from("aanvragen").select("*").order("gemaakt", { ascending: false }).limit(50),
    sb.from("feedback").select("*").order("gemaakt", { ascending: false }).limit(300),
    sb.from("inplanningen").select("*").order("gemaakt", { ascending: false }).limit(200),
  ]);
  if (v.error) throw v.error;
  videos = v.data;
  // Fase 2-tabellen bestaan misschien nog niet: dan gewoon leeg.
  scripts = s.error ? [] : s.data;
  aanvragen = a.error ? [] : a.data;
  feedback = f.error ? [] : f.data;
  inplanningen = i.error ? [] : i.data; // fase 3 misschien nog niet in de database
  await laadPosters();
}

async function laadPosters() {
  if (demo || Date.now() < postersVerloopt) return;
  const paden = videos.map((v) => v.poster_pad).filter(Boolean);
  if (!paden.length) return;
  const { data, error } = await sb.storage.from("videos").createSignedUrls(paden, LINK_GELDIG);
  if (error) return;
  posters = {};
  for (const v of videos) {
    const hit = data.find((d) => d.path === v.poster_pad);
    if (hit && hit.signedUrl) posters[v.nr] = hit.signedUrl;
  }
  postersVerloopt = Date.now() + (LINK_GELDIG - 120) * 1000;
}

async function laadLaptop() {
  const p = document.getElementById("laptop");
  const t = document.getElementById("laptop-tekst");
  let gezien = demo ? new Date().toISOString() : null;
  if (!demo) {
    const { data } = await sb.from("bode_status").select("laatst_gezien").maybeSingle();
    gezien = data && data.laatst_gezien;
  }
  if (!gezien) {
    p.hidden = true;
    return;
  }
  const online = Date.now() - new Date(gezien).getTime() < 15 * 60 * 1000;
  p.hidden = false;
  p.classList.toggle("uit", !online);
  t.textContent = online ? "Laptop thuis online" : `Laptop thuis offline sinds ${datum(gezien)}`;
}

// Schrijven: in de voorbeeldweergave alleen in het geheugen.
async function bewaar(tabel, actie, waarden, nr) {
  if (demo) {
    const lijst = window[tabel];
    if (actie === "insert") {
      const rij = { id: Date.now(), status: "nieuw", gemaakt: new Date().toISOString(), ...waarden };
      lijst.unshift(rij);
      return rij;
    }
    Object.assign(lijst.find((r) => (r.id ?? r.nr) === nr), waarden);
    return null;
  }
  if (actie === "insert") {
    const { error } = await sb.from(tabel).insert(waarden);
    if (error) throw error;
    return null;
  }
  const sleutel = tabel === "videos" ? "nr" : "id";
  const { error } = await sb.from(tabel).update(waarden).eq(sleutel, nr);
  if (error) throw error;
  return null;
}

async function zetStatus(v, status) {
  const goedgekeurd_op = status === "goedgekeurd" ? new Date().toISOString() : null;
  await bewaar("videos", "update", { status, goedgekeurd_op }, v.nr);
  Object.assign(v, { status, goedgekeurd_op });
}

// Voorrang: de klusjesman pakt de feedback van deze video als eerste op.
async function zetVoorrang(v, aan) {
  const voorrang = aan ? new Date().toISOString() : null;
  if (!demo) {
    const { error } = await sb.rpc("zet_voorrang", { p_nr: v.nr, p_aan: aan });
    if (error) throw error;
  }
  v.voorrang = voorrang;
}

// ---------- schermen ----------
// ---------- inplannen (fase 3) ----------
const PLATFORMS = [["tiktok", "TikTok"], ["instagram", "Instagram"]];
const PLAN_STATUS = {
  nieuw: "Wordt ingepland", bezig: "Wordt ingepland", ingepland: "Ingepland", annuleren: "Wordt geannuleerd",
  geannuleerd: "Geannuleerd", geplaatst: "Geplaatst", mislukt: "Niet gelukt",
};
const LOPEND = ["nieuw", "bezig", "ingepland", "annuleren"];
const lopend = (nr) => inplanningen.find((i) => i.video_nr === nr && LOPEND.includes(i.status));
const laatste = (nr) => inplanningen.filter((i) => i.video_nr === nr).sort((a, b) => b.id - a.id)[0];
const kort = (iso) => new Date(iso).toLocaleString("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const platformNamen = (lijst) => lijst.map((p) => (PLATFORMS.find(([w]) => w === p) || [p, p])[1]).join(" en ");

async function kopieer(tekst) {
  try {
    await navigator.clipboard.writeText(tekst);
    melding("Caption gekopieerd");
  } catch {
    melding("Kopiëren lukte niet. Houd de tekst ingedrukt om te kopiëren.");
  }
}

// Voorstel: morgen om 18:00 (of overmorgen als het al laat is), in lokale tijd.
function voorstelTijd() {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(18, 0, 0, 0);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function planFormulier(v, klaar) {
  const tijdVeld = el("input", { id: "plantijd", type: "datetime-local", value: voorstelTijd(), required: true });
  const vinkjes = PLATFORMS.map(([w, t]) => {
    const vak = el("input", { type: "checkbox", value: w, checked: true, onchange: () => tikTok.hidden = !vinkjes[0].vak.checked });
    return { vak, label: el("label", { class: "vink" }, vak, " ", t) };
  });
  let modus = "direct";
  const keuze = (w, t, uitleg) => el("label", { class: "vink" },
    el("input", { type: "radio", name: "ttmodus", value: w, checked: w === modus, onchange: () => (modus = w) }), " ", t,
    el("span", { class: "uitleg" }, ` ${uitleg}`));
  const tikTok = el("fieldset", { class: "ttmodus" },
    el("legend", {}, "TikTok"),
    keuze("direct", "Direct openbaar", "op het gekozen moment, met caption"),
    keuze("inbox", "Concept naar je inbox", "je plaatst hem zelf in TikTok en plakt de caption"));
  const caption = el("textarea", { id: "plancaption", rows: "6", maxlength: "2200" });
  caption.value = v.caption || "";
  const fout = el("p", { class: "fout", role: "alert" });
  const knop = el("button", { class: "knop", type: "submit" }, "Inplannen");
  return el("form", { class: "blok plan", onsubmit: async (e) => {
    e.preventDefault();
    fout.textContent = "";
    const platforms = vinkjes.filter((x) => x.vak.checked).map((x) => x.vak.value);
    const tijd = new Date(tijdVeld.value);
    if (!platforms.length) return (fout.textContent = "Kies minstens één platform.");
    if (!(tijd > new Date(Date.now() + 15 * 60000))) return (fout.textContent = "Kies een tijd die minstens een kwartier in de toekomst ligt.");
    if (!caption.value.trim()) return (fout.textContent = "De caption is leeg.");
    knop.disabled = true;
    try {
      await bewaar("inplanningen", "insert", {
        video_nr: v.nr, versie: v.versie, tijd: tijd.toISOString(), platforms,
        tiktok_modus: modus, caption: caption.value.trim(),
      });
      if (!demo) await laadAlles();
      else inplanningen = window.inplanningen;
      melding(`Ingepland voor ${kort(tijd)}`);
      klaar();
    } catch (err) {
      console.error(err);
      fout.textContent = err?.code === "23505" ? "Deze video is al ingepland." : "Inplannen lukte niet. Is de video nog goedgekeurd?";
      knop.disabled = false;
    }
  } },
    el("strong", {}, "Inplannen"),
    el("label", { for: "plantijd", class: "label" }, "Wanneer"), tijdVeld,
    el("div", { class: "label" }, "Waar"), el("div", { class: "rij vinken" }, vinkjes.map((x) => x.label)),
    tikTok,
    el("label", { for: "plancaption", class: "label" }, "Caption"), caption,
    el("button", { class: "knop rand smal", type: "button", onclick: () => kopieer(caption.value) }, "Kopieer caption"),
    fout, knop);
}

function planBlok(v, i, klaar) {
  const kanAnnuleren = ["nieuw", "ingepland"].includes(i.status) && !demo;
  const linkjes = Object.entries(i.links || {}).filter(([, u]) => u && u.startsWith("https://"))
    .map(([p, u]) => el("a", { href: u, target: "_blank", rel: "noopener" }, `Bekijk op ${platformNamen([p])}`));
  return el("div", { class: "blok vast plan" },
    el("strong", {}, `${PLAN_STATUS[i.status] || i.status}`),
    el("span", {}, `${platformNamen(i.platforms)} · ${kort(i.tijd)}${i.platforms.includes("tiktok") ? ` · TikTok ${i.tiktok_modus === "inbox" ? "als concept" : "direct"}` : ""}`),
    i.fout ? el("p", { class: "fout" }, i.fout) : null,
    i.links?.tiktok === "inbox" ? el("p", { class: "uitleg" }, "TikTok: open je inbox, plak de caption en plaats hem.") : null,
    linkjes.length ? el("div", { class: "rij" }, linkjes) : null,
    el("button", { class: "knop rand smal", type: "button", onclick: () => kopieer(i.caption) }, "Kopieer caption"),
    kanAnnuleren ? el("button", { class: "knop rand rood smal", type: "button", onclick: async (e) => {
      e.currentTarget.disabled = true;
      try {
        await bewaar("inplanningen", "update", { status: "annuleren" }, i.id);
        await laadAlles();
        melding("Wordt uit de planning gehaald");
        klaar();
      } catch (err) {
        console.error(err);
        melding("Annuleren lukte niet. Misschien wordt hij al geplaatst.");
      }
    } }, "Annuleren") : null);
}

const OPEN_FB = ["nieuw", "ontvangen", "bezig"];
const openFeedback = (nr) => feedback.filter((f) => f.video_nr === nr && OPEN_FB.includes(f.status));

function kaartVideo(v) {
  const poster = posters[v.nr];
  const open = openFeedback(v.nr).length;
  return el("a", { class: "kaart", href: `#/video/${v.nr}` },
    poster ? el("img", { src: poster, alt: "" }) : el("div", { class: "geen" }),
    el("div", { class: "tekst" },
      el("span", { class: "soort" }, `Video ${v.nr}${v.versie > 1 ? ` · versie ${v.versie}` : ""} · ${duur(v.duur_s)}`),
      el("span", { class: "titel" }, v.titel),
      el("div", { class: "chips" },
        open ? null : lopend(v.nr) ? chip(`Ingepland · ${kort(lopend(v.nr).tijd)}`, "script") : chip(STATUS[v.status] || v.status, v.status),
        open ? chip(openFeedback(v.nr).some((f) => f.status === "bezig") ? "Claude past aan" : `Feedback gegeven: ${open}`, "feedback") : null,
        open && v.voorrang ? chip("Voorrang", "wacht") : null)));
}

function kaartScript(s) {
  return el("a", { class: "kaart", href: `#/script/${s.id}` },
    el("div", { class: "geen icoon", "aria-hidden": "true" }, "📝"),
    el("div", { class: "tekst" },
      el("span", { class: "soort" }, `${s.nr ? `Video ${s.nr} · ` : ""}${s.soort || "script"}`),
      el("span", { class: "titel" }, s.titel),
      chip("Script ter goedkeuring", "script")));
}

function kaartAanvraag(a) {
  const [tekst, soort] = AANVRAAG_STATUS[a.status] || [a.status, "online"];
  return el("div", { class: "kaart" },
    el("div", { class: "geen icoon", "aria-hidden": "true" }, "✉️"),
    el("div", { class: "tekst" },
      el("span", { class: "soort" }, `Aanvraag · ${a.soort}${a.postdatum ? ` · posten ${dag(a.postdatum)}` : ""}`),
      el("span", { class: "titel" }, a.onderwerp),
      chip(tekst, soort)));
}

function sectie(titel, kaarten, leeg) {
  return el("section", { class: "sectie" },
    el("h2", {}, titel, " ", el("span", { class: "tel" }, String(kaarten.length))),
    kaarten.length ? kaarten : el("p", { class: "leeg" }, leeg));
}

// ---------- meldingen in de app (Web Push) ----------
// Op de iPhone werkt dit alleen als de studio op het beginscherm staat.
const pushKan = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && !!cfg.pushSleutel;
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent);
const losseApp = matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
let pushAan = false;

function sleutelBytes(b64) {
  const s = (b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
async function controleerPush() {
  if (!pushKan || demo || Notification.permission !== "granted") return (pushAan = false);
  const reg = await navigator.serviceWorker.getRegistration();
  pushAan = !!(reg && (await reg.pushManager.getSubscription()));
  return pushAan;
}
async function zetPushAan(knop) {
  knop.disabled = true;
  try {
    if ((await Notification.requestPermission()) !== "granted") {
      melding("Meldingen staan uit. Zet ze aan bij Instellingen > Meldingen.");
      return;
    }
    const reg = await navigator.serviceWorker.ready;
    const abo = (await reg.pushManager.getSubscription())
      || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: sleutelBytes(cfg.pushSleutel) }));
    const j = abo.toJSON();
    const apparaat = ios ? "iPhone" : /Android/.test(navigator.userAgent) ? "Android" : "Computer";
    const { error } = await sb.from("push_abonnementen").insert({ endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, apparaat });
    if (error && error.code !== "23505") throw error; // 23505: dit toestel stond er al
    pushAan = true;
    melding("Meldingen staan aan op dit toestel.");
    route();
  } catch (err) {
    console.error(err);
    melding("Meldingen aanzetten lukte niet. Probeer het opnieuw.");
  } finally {
    knop.disabled = false;
  }
}
async function zetPushUit() {
  const reg = await navigator.serviceWorker.getRegistration();
  const abo = reg && (await reg.pushManager.getSubscription());
  if (abo) {
    await sb.from("push_abonnementen").delete().eq("endpoint", abo.endpoint);
    await abo.unsubscribe();
  }
  pushAan = false;
  melding("Meldingen staan uit op dit toestel.");
  route();
}
function meldingenBlok() {
  if (demo) return null;
  if (ios && !losseApp) {
    return el("div", { class: "blok vast push" },
      el("strong", {}, "Meldingen krijgen?"),
      el("p", { class: "uitleg" }, "Zet de studio eerst op je beginscherm: tik op de deelknop en kies Zet op beginscherm. Open hem daarna vanaf je beginscherm."));
  }
  if (!pushKan || pushAan) return null;
  const knop = el("button", { class: "knop", type: "button", onclick: () => zetPushAan(knop) }, "Meldingen aanzetten");
  return el("div", { class: "blok vast push" },
    el("strong", {}, "Krijg een melding als er iets klaarstaat"),
    el("p", { class: "uitleg" }, "Een script, een video of een aanpassing. Tikken opent meteen de studio."),
    knop);
}

function startScherm() {
  const wachtScripts = scripts.filter((s) => s.status === "wacht");
  // Video's met open feedback staan apart: daar is Claude mee bezig, niet jij.
  const metFeedback = videos.filter((v) => v.status !== "online" && openFeedback(v.nr).length)
    .sort((a, b) => (b.voorrang ? Date.parse(b.voorrang) : 0) - (a.voorrang ? Date.parse(a.voorrang) : 0));
  const zonderFb = videos.filter((v) => !metFeedback.includes(v));
  const wachtVideos = zonderFb.filter((v) => v.status === "wacht" || v.status === "aangepast");
  const aangevraagd = aanvragen.filter((a) => ["nieuw", "ontvangen", "goedgekeurd"].includes(a.status));
  const ingepland = zonderFb.filter((v) => v.status === "goedgekeurd" && lopend(v.nr));
  const goed = zonderFb.filter((v) => v.status === "goedgekeurd" && !lopend(v.nr));
  const online = videos.filter((v) => v.status === "online");
  const breed = matchMedia("(min-width: 900px)").matches;
  toon(
    meldingenBlok(),
    el("a", { class: "knop aanvraag-knop", href: "#/aanvragen" }, "+ Nieuwe video aanvragen"),
    el("div", { class: "kolommen" },
      el("div", {},
        sectie("Wacht op jou", [...wachtScripts.map(kaartScript), ...wachtVideos.map(kaartVideo)], "Niets te doen. Alles is bekeken."),
        metFeedback.length ? sectie("Feedback gegeven", metFeedback.map(kaartVideo), "") : null,
        aangevraagd.length ? sectie("Aangevraagd", aangevraagd.map(kaartAanvraag), "") : null,
        ingepland.length ? sectie("Ingepland", ingepland.map(kaartVideo), "") : null),
      el("details", { class: "dicht", open: breed }, el("summary", {}, `Goedgekeurd (${goed.length})`),
        sectie("Goedgekeurd", goed.map(kaartVideo), "Nog niets goedgekeurd.")),
      el("details", { class: "dicht", open: breed }, el("summary", {}, `Online (${online.length})`),
        sectie("Online", online.map(kaartVideo), "Nog niets gemarkeerd als online."))),
    demo ? el("p", { class: "uitleg" }, "Voorbeeldweergave: niets wordt echt opgeslagen.") : null,
    !demo && pushAan ? el("button", { class: "uitlog", type: "button", onclick: zetPushUit }, "Meldingen uitzetten op dit toestel") : null,
    !demo ? el("button", { class: "uitlog", type: "button", onclick: uitloggen }, "Uitloggen") : null,
  );
}

// Tekstvak met snelknoppen. Inspreken kan met de microfoon van het toetsenbord.
function tekstvak(id, placeholder, snel = []) {
  const vak = el("textarea", { id, rows: "4", placeholder, maxlength: "2000" });
  const knoppen = snel.map((label) => el("button", { type: "button", class: "snel", onclick: () => {
    vak.value = (vak.value.trim() ? vak.value.trim() + " " : "") + label + ".";
    vak.focus();
  } }, `+ ${label}`));
  return { vak, knoppen: knoppen.length ? el("div", { class: "snelknoppen" }, knoppen) : null };
}

function feedbackLijst(v, speler) {
  const lijst = feedback.filter((f) => f.video_nr === v.nr);
  if (!lijst.length) return null;
  return el("section", { class: "sectie" },
    el("h2", {}, "Feedback ", el("span", { class: "tel" }, String(lijst.length))),
    lijst.map((f) => {
      const [tekst, soort] = FEEDBACK_STATUS[f.status] || [f.status, "online"];
      const waar = f.over === "caption" ? "Caption" : el("button", { type: "button", class: "tijdlink", onclick: () => {
        speler.currentTime = Number(f.tijdstip_s) || 0;
        speler.scrollIntoView({ behavior: "smooth", block: "center" });
      } }, `Bij ${tijd(f.tijdstip_s)}`);
      return el("div", { class: "blok fb" },
        el("span", { class: "label" }, waar, ` · versie ${f.versie} · ${datum(f.gemaakt)}`),
        f.tekst,
        el("div", { class: "chips" }, chip(tekst, soort)),
        f.antwoord ? el("p", { class: "antwoord" }, f.antwoord) : null);
    }));
}

async function videoScherm(nr, actueel = () => true) {
  const v = videos.find((x) => x.nr === nr);
  if (!v) return toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), el("p", { class: "leeg" }, "Deze video bestaat niet (meer)."));

  const speler = el("video", { controls: true, playsinline: true, preload: "metadata", poster: posters[v.nr] || null });
  if (!demo && v.video_pad) {
    const { data } = await sb.storage.from("videos").createSignedUrl(v.video_pad, LINK_GELDIG);
    if (data) speler.src = data.signedUrl;
  }
  if (!actueel()) return;

  const acties = el("div", { class: "rechts" });
  let modus = "rust"; // rust | feedback
  let over = "video";

  const fbKnop = el("button", { class: "knop rand", type: "button", onclick: () => {
    speler.pause();
    modus = "feedback";
    teken();
  } });
  const zetFbKnop = () => (fbKnop.textContent = `Feedback bij ${tijd(speler.currentTime)}`);
  speler.addEventListener("timeupdate", zetFbKnop);
  speler.addEventListener("seeked", zetFbKnop);
  zetFbKnop();

  function feedbackFormulier() {
    const t = speler.currentTime;
    const opVideo = over === "video";
    const { vak, knoppen } = tekstvak("fb", opVideo ? `Wat moet er anders bij ${tijd(t)}? Typ of spreek in.` : "Wat moet er anders aan de caption?", opVideo ? SNEL_VIDEO : SNEL_CAPTION);
    const tab = (naam, tekst) => el("button", { type: "button", class: `tab${over === naam ? " actief" : ""}`, "aria-pressed": String(over === naam), onclick: () => {
      over = naam;
      teken();
    } }, tekst);
    const fout = el("p", { class: "fout", role: "alert" });
    const stuur = el("button", { class: "knop", type: "submit" }, "Stuur naar Claude");
    const form = el("form", { class: "fbform", onsubmit: async (e) => {
      e.preventDefault();
      const tekst = vak.value.trim();
      if (!tekst) return (fout.textContent = "Schrijf eerst wat er anders moet.");
      stuur.disabled = true;
      try {
        const rij = { video_nr: v.nr, versie: v.versie, over, tijdstip_s: opVideo ? Math.round(t * 10) / 10 : null, tekst };
        const demoRij = await bewaar("feedback", "insert", rij);
        if (!demo) await laadAlles();
        else if (demoRij) feedback = window.feedback;
        melding("Verstuurd naar je laptop");
        modus = "rust";
        teken();
      } catch (err) {
        console.error(err);
        fout.textContent = "Versturen lukte niet. Probeer het opnieuw.";
        stuur.disabled = false;
      }
    } },
      el("div", { class: "tabs", role: "group", "aria-label": "Feedback over" }, tab("video", `Video bij ${tijd(t)}`), tab("caption", "Caption")),
      el("label", { for: "fb", class: "verborgen" }, "Wat moet er anders?"),
      vak, knoppen,
      el("p", { class: "uitleg" }, "Inspreken: tik op de microfoon van je toetsenbord."),
      fout,
      el("div", { class: "rij" },
        el("button", { class: "knop rand smal", type: "button", onclick: () => {
          modus = "rust";
          teken();
        } }, "Annuleren"),
        stuur));
    setTimeout(() => vak.focus(), 0);
    return form;
  }

  const teken = () => {
    const knoppen = [];
    const plan = lopend(v.nr);
    const vorige = laatste(v.nr);
    if (v.status === "online") {
      knoppen.push(el("p", { class: "uitleg" }, "Deze video staat online en blijft zoals hij is."));
      if (vorige && ["geplaatst", "mislukt"].includes(vorige.status)) knoppen.push(planBlok(v, vorige, teken));
    } else if (modus === "feedback") {
      knoppen.push(feedbackFormulier());
    } else {
      if (v.status === "wacht" || v.status === "aangepast") {
        knoppen.push(el("button", { class: "knop", type: "button", onclick: (e) => wijzig(e, "goedgekeurd", "Goedgekeurd") }, "Goedkeuren"));
      } else if (v.status === "goedgekeurd") {
        knoppen.push(el("div", { class: "goed" }, el("b", {}, "Goedgekeurd"), el("br"), v.goedgekeurd_op ? `Op ${datum(v.goedgekeurd_op)}.` : ""));
        if (plan) knoppen.push(planBlok(v, plan, teken));
        else {
          if (vorige && ["mislukt", "geannuleerd"].includes(vorige.status)) knoppen.push(planBlok(v, vorige, teken));
          knoppen.push(planFormulier(v, teken));
        }
      }
      knoppen.push(fbKnop);
      if (openFeedback(v.nr).some((f) => f.status !== "bezig")) {
        knoppen.push(el("button", { class: `knop rand${v.voorrang ? "" : " voorrang"}`, type: "button", onclick: async (e) => {
          e.currentTarget.disabled = true;
          try {
            await zetVoorrang(v, !v.voorrang);
            melding(v.voorrang ? "Voorrang: deze feedback is als eerste aan de beurt." : "Voorrang weggehaald.");
          } catch (err) {
            melding("Dat lukte niet. Probeer het opnieuw.");
            console.error(err);
          }
          teken();
        } }, v.voorrang ? "Voorrang weghalen" : "⚡ Voorrang geven"));
      }
      if (v.status === "goedgekeurd" && !plan) {
        knoppen.push(el("button", { class: "knop rand", type: "button", onclick: (e) => wijzig(e, "wacht", "Terug naar wachten") }, "Toch niet, terug naar wachten"));
      }
    }
    acties.replaceChildren(...[
      el("span", { class: "soort" }, `Video ${v.nr}${v.versie > 1 ? ` · versie ${v.versie}` : ""} · ${duur(v.duur_s)}`),
      el("h1", {}, v.titel),
      chip(STATUS[v.status] || v.status, v.status),
      v.caption ? el("div", { class: "blok" }, el("span", { class: "label" }, "Caption"), v.caption) : null,
      ...knoppen,
      feedbackLijst(v, speler)].filter((k) => k != null && k !== false));
  };
  async function wijzig(e, status, tekst) {
    e.currentTarget.disabled = true;
    try {
      await zetStatus(v, status);
      melding(tekst);
    } catch (err) {
      melding("Dat lukte niet. Probeer het opnieuw.");
      console.error(err);
    }
    teken();
  }
  teken();
  toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), el("div", { class: "video-scherm" }, speler, acties));
}

function aanvraagScherm() {
  let soort = "weetje";
  const onderwerp = el("input", { id: "onderwerp", type: "text", maxlength: "300", required: true, placeholder: "Bijvoorbeeld: je eerste huurcontract" });
  const keuzes = el("div", { class: "snelknoppen", role: "radiogroup", "aria-label": "Soort video" });
  const tekenKeuzes = () => keuzes.replaceChildren(...SOORTEN.map(([w, t]) => el("button", {
    type: "button", role: "radio", "aria-checked": String(soort === w), class: `snel${soort === w ? " actief" : ""}`,
    onclick: () => { soort = w; tekenKeuzes(); },
  }, t)));
  tekenKeuzes();
  const morgen = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  const postdatum = el("input", { id: "postdatum", type: "date", min: morgen });
  const { vak } = tekstvak("toelichting", "Wat moet erin? Een bron, een idee voor de hook… Typ of spreek in.");
  const fout = el("p", { class: "fout", role: "alert" });
  const stuur = el("button", { class: "knop", type: "submit" }, "Vraag aan bij Claude");
  const form = el("form", { class: "inlog breed", onsubmit: async (e) => {
    e.preventDefault();
    if (onderwerp.value.trim().length < 2) return (fout.textContent = "Vul een onderwerp in.");
    stuur.disabled = true;
    try {
      await bewaar("aanvragen", "insert", {
        onderwerp: onderwerp.value.trim(), soort,
        postdatum: postdatum.value || null, toelichting: vak.value.trim() || null,
      });
      if (!demo) await laadAlles();
      else aanvragen = window.aanvragen;
      melding("Aangevraagd. Je krijgt bericht als het script klaar is.");
      location.hash = "#/";
    } catch (err) {
      console.error(err);
      fout.textContent = "Aanvragen lukte niet. Probeer het opnieuw.";
      stuur.disabled = false;
    }
  } },
    el("h1", {}, "Nieuwe video aanvragen"),
    el("label", { for: "onderwerp" }, "Onderwerp"), onderwerp,
    el("span", { class: "labeltekst" }, "Soort video"), keuzes,
    el("label", { for: "postdatum" }, "Gewenste postdatum (mag leeg)"), postdatum,
    el("label", { for: "toelichting" }, "Toelichting (mag leeg)"), vak,
    el("p", { class: "uitleg" }, "Inspreken: tik op de microfoon van je toetsenbord. Claude schrijft een script met bron; daarna keur jij het goed. Er worden pas credits gebruikt als jij het script goedkeurt."),
    stuur, fout);
  const eerder = aanvragen.slice(0, 10);
  toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), form,
    eerder.length ? sectie("Eerder aangevraagd", eerder.map(kaartAanvraag), "") : null);
  onderwerp.focus();
}

function scriptScherm(id) {
  const s = scripts.find((x) => String(x.id) === id);
  if (!s) return toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), el("p", { class: "leeg" }, "Dit script bestaat niet (meer)."));
  let modus = "lezen"; // lezen | aanpassen | afwijzen
  const vak = el("textarea", { id: "scripttekst", rows: "12" });
  vak.value = s.aangepaste_tekst || s.tekst;
  const reden = el("textarea", { id: "reden", rows: "3", placeholder: "Waarom niet? Typ of spreek in.", maxlength: "1000" });
  const fout = el("p", { class: "fout", role: "alert" });
  const inhoud = el("div", { class: "rechts script" });

  async function beoordeel(status) {
    fout.textContent = "";
    const waarden = { status, beoordeeld: new Date().toISOString() };
    if (status === "afgewezen") {
      if (!reden.value.trim()) return (fout.textContent = "Schrijf kort waarom je het afwijst.");
      waarden.reden = reden.value.trim();
    }
    const nieuweTekst = vak.value.trim();
    if (status === "goedgekeurd" && nieuweTekst && nieuweTekst !== s.tekst.trim()) waarden.aangepaste_tekst = nieuweTekst;
    try {
      await bewaar("scripts", "update", waarden, s.id);
      Object.assign(s, waarden);
      melding(status === "goedgekeurd" ? "Goedgekeurd. Claude gaat de video maken." : "Afgewezen. Claude krijgt je reden.");
      location.hash = "#/";
    } catch (err) {
      console.error(err);
      fout.textContent = "Dat lukte niet. Probeer het opnieuw.";
    }
  }

  const teken = () => {
    const tekst = s.aangepaste_tekst || s.tekst;
    const kop = [
      el("span", { class: "soort" }, `${s.nr ? `Video ${s.nr} · ` : ""}${s.soort || "script"}${s.versie > 1 ? ` · versie ${s.versie}` : ""}`),
      el("h1", {}, s.titel),
      chip(s.status === "wacht" ? "Script ter goedkeuring" : s.status === "goedgekeurd" ? "Goedgekeurd" : "Afgewezen", s.status === "wacht" ? "script" : s.status === "goedgekeurd" ? "goedgekeurd" : "online"),
      // Bron en credits staan altijd in beeld (vaste regel).
      el("div", { class: "blok vast" },
        el("span", { class: "label" }, "Bron"),
        s.bron || s.bron_url ? bronLink(s.bron_url, s.bron) : "Geen bron nodig (geen feiten in dit script).",
        s.controledatum ? ` · gecontroleerd ${dag(s.controledatum)}` : ""),
      el("div", { class: "blok vast" },
        el("span", { class: "label" }, "Credits"),
        s.tekens ? `${s.tekens.toLocaleString("nl-NL")} tekens stem (ElevenLabs)` : "Aantal tekens volgt",
        s.duur_s ? ` · ongeveer ${duur(s.duur_s)} inclusief oproep` : ""),
    ];
    let midden;
    if (s.status !== "wacht") {
      midden = [
        el("div", { class: "blok" }, el("span", { class: "label" }, "Tekst"), tekst),
        s.reden ? el("div", { class: "blok" }, el("span", { class: "label" }, "Jouw reden"), s.reden) : null,
      ];
    } else if (modus === "aanpassen") {
      midden = [
        el("label", { for: "scripttekst", class: "labeltekst" }, "Tekst (één scène per regel)"), vak,
        el("p", { class: "uitleg" }, "Pas je de tekst aan, dan telt Claude de tekens opnieuw voordat er audio komt."),
        el("button", { class: "knop", type: "button", onclick: () => beoordeel("goedgekeurd") }, "Goedkeuren met mijn aanpassing"),
        el("button", { class: "knop rand", type: "button", onclick: () => { vak.value = tekst; modus = "lezen"; teken(); } }, "Annuleren"),
      ];
    } else if (modus === "afwijzen") {
      midden = [
        el("div", { class: "blok" }, el("span", { class: "label" }, "Tekst"), tekst),
        el("label", { for: "reden", class: "labeltekst" }, "Reden"), reden,
        el("button", { class: "knop rood", type: "button", onclick: () => beoordeel("afgewezen") }, "Afwijzen"),
        el("button", { class: "knop rand", type: "button", onclick: () => { modus = "lezen"; teken(); } }, "Annuleren"),
      ];
      setTimeout(() => reden.focus(), 0);
    } else {
      midden = [
        el("div", { class: "blok" }, el("span", { class: "label" }, "Tekst"), tekst),
        s.caption ? el("div", { class: "blok" }, el("span", { class: "label" }, "Caption"), s.caption) : null,
        el("button", { class: "knop", type: "button", onclick: () => beoordeel("goedgekeurd") }, "Goedkeuren"),
        el("div", { class: "rij" },
          el("button", { class: "knop rand", type: "button", onclick: () => { modus = "aanpassen"; teken(); } }, "Tekst aanpassen"),
          el("button", { class: "knop rand", type: "button", onclick: () => { modus = "afwijzen"; teken(); } }, "Afwijzen")),
      ];
    }
    inhoud.replaceChildren(...kop, ...midden.filter(Boolean), fout);
  };
  teken();
  toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), inhoud);
}

function inlogScherm() {
  const fout = el("p", { class: "fout", role: "alert" });
  const mail = el("input", { id: "mail", name: "email", type: "email", autocomplete: "username", inputmode: "email", required: true });
  const ww = el("input", { id: "ww", name: "password", type: "password", autocomplete: "current-password", required: true });
  const knop = el("button", { class: "knop", type: "submit" }, "Inloggen");
  const form = el("form", { class: "inlog", onsubmit: async (e) => {
    e.preventDefault();
    knop.disabled = true;
    fout.textContent = "";
    const { error } = await sb.auth.signInWithPassword({ email: mail.value.trim(), password: ww.value });
    if (error) {
      // Zelfde tekst bij elk probleem: zo verraadt de app niet welke adressen bestaan.
      fout.textContent = error.status === 429 ? "Te vaak geprobeerd. Wacht even." : "Mailadres of wachtwoord klopt niet.";
      knop.disabled = false;
      return;
    }
    ww.value = "";
    start();
  } },
    el("h1", {}, "Inloggen"),
    el("label", { for: "mail" }, "Je mailadres"), mail,
    el("label", { for: "ww" }, "Wachtwoord"), ww,
    knop, fout);
  toon(form);
  mail.focus();
}

async function uitloggen() {
  await sb.auth.signOut();
  videos = [];
  posters = {};
  inlogScherm();
}

// ---------- route ----------
// Alleen de laatste navigatie telt: een trager, ouder scherm (bijv. een video
// die nog laadt) mag een nieuwer scherm niet meer overschrijven.
let routeNr = 0;
async function route() {
  const mijn = ++routeNr;
  const actueel = () => mijn === routeNr;
  await laadPosters();
  if (!actueel()) return;
  const h = location.hash;
  let m;
  if ((m = h.match(/^#\/video\/(\d{2,3})$/))) await videoScherm(m[1], actueel);
  else if ((m = h.match(/^#\/script\/(\d+)$/))) scriptScherm(m[1]);
  else if (h === "#/aanvragen") aanvraagScherm();
  else startScherm();
  scherm.focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

async function verversStil() {
  await laadAlles().catch(() => {});
  if (!bezigMetIets()) await route();
}

async function start() {
  if (!ingesteld && !demo) {
    return toon(el("p", { class: "leeg" }, "De studio is nog niet ingesteld (config.js)."));
  }
  if (!demo) {
    const { data } = await sb.auth.getSession();
    if (!data.session) return inlogScherm();
  }
  try {
    await laadAlles();
  } catch (err) {
    console.error(err);
    return toon(el("p", { class: "leeg" }, "Kon de video's niet laden. Heeft dit account toegang?"),
      el("button", { class: "uitlog", type: "button", onclick: uitloggen }, "Uitloggen"));
  }
  laadLaptop();
  await controleerPush().catch(() => {});
  await route();
  if (!demo && !start.live) {
    start.live = true;
    const kanaal = sb.channel("studio");
    for (const table of ["videos", "scripts", "aanvragen", "feedback", "inplanningen"]) {
      kanaal.on("postgres_changes", { event: "*", schema: "public", table }, verversStil);
    }
    kanaal.subscribe();
  }
}

window.addEventListener("hashchange", () => videos.length && route());
// Tik op het logo terwijl je al op start staat: geen hashchange, dus zelf verversen.
document.querySelector(".merk").addEventListener("click", () => {
  if ((location.hash === "#/" || location.hash === "") && videos.length) route();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible" || (!demo && !videos.length)) return;
  laadLaptop();
  verversStil();
});
if ("serviceWorker" in navigator && isSecureContext) navigator.serviceWorker.register("sw.js");
// Tik op een melding terwijl de studio al open is: de service worker zegt waarheen.
navigator.serviceWorker?.addEventListener("message", (e) => {
  if (e.data?.type === "open" && typeof e.data.pad === "string" && e.data.pad.startsWith("#/")) location.hash = e.data.pad;
});
start();

// ---------- voorbeeldgegevens (alleen lokaal) ----------
function demoGegevens() {
  const nu = Date.now();
  const r = (nr, titel, status, duur_s, caption = "", versie = 1) => ({ nr, titel, status, duur_s, caption, versie, goedgekeurd_op: status === "goedgekeurd" ? new Date(nu).toISOString() : null });
  return {
    videos: [
      r("17", "Volwassen worden is vier tabbladen open.", "wacht", 21.4, "Volwassen worden is vier tabbladen open voor één formulier.\n#volwassenworden #18worden"),
      r("13", "POV: je moet zelf de huisarts bellen.", "aangepast", 19.2, "", 2),
      r("12", "Je OV stopzetten na je studie.", "wacht", 18.0),
      r("10", "Je DigiD-code komt per post.", "aangepast", 20.9, "", 2),
      r("08", "Zorgtoeslag over 2025? Je kunt hem nog aanvragen.", "goedgekeurd", 25.3, "Zorgtoeslag over 2025? Je kunt hem nog aanvragen.\nDat kan tot en met 31 december. Het gaat niet vanzelf."),
      r("02", "Je eerste brief van de Belastingdienst", "online", 22.0),
    ],
    scripts: [{
      id: 1, nr: "18", soort: "herkenning", titel: "Je eerste huurcontract", status: "wacht", versie: 1,
      tekst: "Je eerste huurcontract. Lees dit voordat je tekent.\nCheck of de huur past bij de punten van de woning.\nWat moet er nog meer in de app? Zet het in de reacties.",
      caption: "Je eerste huurcontract? Lees dit eerst.\n#18worden #huren", bron: "rijksoverheid.nl", bron_url: "https://www.rijksoverheid.nl/",
      controledatum: "2026-12-18", tekens: 412, duur_s: 24.5, gemaakt: new Date(nu - 36e5).toISOString(),
    }],
    aanvragen: [{ id: 2, onderwerp: "Je eerste huurcontract", soort: "herkenning", status: "script_klaar", postdatum: "2026-12-28", gemaakt: new Date(nu - 72e5).toISOString() },
      { id: 5, onderwerp: "Briefje legt uit", soort: "tip", status: "goedgekeurd", postdatum: null, gemaakt: new Date(nu - 3e5).toISOString() },
      { id: 3, onderwerp: "Toeslagen terugbetalen", soort: "weetje", status: "ontvangen", postdatum: null, gemaakt: new Date(nu - 6e5).toISOString() }],
    feedback: [{ id: 4, video_nr: "13", versie: 1, over: "video", tijdstip_s: 7.2, tekst: "Kalenderblad komt te laat.", status: "klaar", antwoord: "Het kalenderblad staat nu meteen in beeld (versie 2).", gemaakt: new Date(nu - 864e5).toISOString() },
      { id: 6, video_nr: "12", versie: 1, over: "video", tijdstip_s: 3.1, tekst: "Tekst te klein.", status: "bezig", antwoord: null, gemaakt: new Date(nu - 6e4).toISOString() },
      { id: 7, video_nr: "10", versie: 2, over: "video", tijdstip_s: 1.0, tekst: "Post klinkt Engels.", status: "ontvangen", antwoord: null, gemaakt: new Date(nu - 3e4).toISOString() }],
  };
}
