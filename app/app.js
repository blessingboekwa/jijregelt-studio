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
  ontvangen: ["Ontvangen door de server", "feedback"],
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
let geplaatstePosts = []; // alles wat echt online staat, ook handmatig geplaatst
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
    geplaatstePosts = demoStatistieken().posts;
    return;
  }
  const [v, s, a, f, i, p] = await Promise.all([
    sb.from("videos").select("*").order("nr", { ascending: false }),
    sb.from("scripts").select("*").order("gemaakt", { ascending: false }).limit(50),
    sb.from("aanvragen").select("*").order("gemaakt", { ascending: false }).limit(50),
    sb.from("feedback").select("*").order("gemaakt", { ascending: false }).limit(300),
    sb.from("inplanningen").select("*").order("gemaakt", { ascending: false }).limit(200),
    sb.from("stat_posts").select("post_id,video_nr,platform,geplaatst,tekst").order("geplaatst", { ascending: false }).limit(500),
  ]);
  if (v.error) throw v.error;
  videos = v.data;
  // Fase 2-tabellen bestaan misschien nog niet: dan gewoon leeg.
  scripts = s.error ? [] : s.data;
  aanvragen = a.error ? [] : a.data;
  feedback = f.error ? [] : f.data;
  inplanningen = i.error ? [] : i.data; // fase 3 misschien nog niet in de database
  geplaatstePosts = p.error ? [] : p.data;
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
  t.textContent = online ? "Server online" : `Server offline sinds ${datum(gezien)}`;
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

// Video verwijderen: eerst een knop, dan pas na een tweede tik echt weg.
function verwijderBlok(v) {
  const vak = el("div", { class: "verwijder" });
  const dicht = () => vak.replaceChildren(el("button", { class: "knop rand gevaar", type: "button", onclick: open }, "Video verwijderen"));
  function open() {
    const reden = lopend(v.nr) ? "Deze video is ingepland. Annuleer eerst het inplannen."
      : openFeedback(v.nr).some((f) => f.status === "bezig") ? "Claude past deze video nu aan. Wacht tot dat klaar is." : null;
    const weg = el("button", { class: "knop rood", type: "button", onclick: async () => {
      weg.disabled = true;
      try {
        await verwijderVideo(v);
        melding("Video verwijderd.");
        location.hash = "#/";
      } catch (err) {
        console.error(err);
        melding("Verwijderen lukte niet. Probeer het opnieuw.");
        weg.disabled = false;
      }
    } }, "Ja, definitief verwijderen");
    vak.replaceChildren(el("div", { class: "blok" },
      el("b", {}, reden || "Deze video definitief verwijderen?"),
      reden ? null : el("p", { class: "uitleg" }, "Hij verdwijnt uit de studio, met je feedback. De server wist ook het videobestand. Dit kun je niet terugdraaien."),
      reden || v.status !== "online" ? null : el("p", { class: "uitleg" }, "Wat al op TikTok of Instagram staat, blijft daar staan."),
      reden ? null : weg,
      el("button", { class: "knop rand", type: "button", onclick: dicht }, "Annuleren")));
  }
  dicht();
  return vak;
}
async function verwijderVideo(v) {
  if (!demo) {
    const { error } = await sb.rpc("verwijder_video", { p_nr: v.nr });
    if (error) throw error;
  }
  const i = videos.indexOf(v);
  if (i >= 0) videos.splice(i, 1);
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

// ---------- uploaddagen ----------
// Eén regel per video per dag, uit de planning en uit wat echt geplaatst is.
function uploads() {
  const regels = new Map();
  const gehad = new Set(); // video + platform die al online staan of nog komen
  const zet = (moment, sleutel, nr, titel, platform, soort) => {
    const d = dagNL(moment);
    const k = `${d}|${sleutel}|${soort}`;
    if (!regels.has(k)) regels.set(k, { dag: d, moment, nr, titel, soort, platforms: new Set() });
    regels.get(k).platforms.add(platform);
    if (soort !== "mislukt") gehad.add(`${sleutel}|${platform}`);
  };
  // Niet elke geplaatste post weet bij welke video hij hoort: dan via het post-id, anders via de tijd.
  const nrVan = (p) => p.video_nr
    || inplanningen.find((i) => i.woop_post_id && i.woop_post_id === p.post_id)?.video_nr
    || inplanningen.find((i) => i.status === "geplaatst" && i.platforms.includes(p.platform) && Math.abs(Date.parse(i.tijd) - Date.parse(p.geplaatst)) < 15 * 60000)?.video_nr;
  for (const p of geplaatstePosts) {
    const nr = nrVan(p);
    zet(p.geplaatst, nr ? `v${nr}` : p.post_id, nr, videoNaam({ ...p, video_nr: nr }), p.platform, "geplaatst");
  }
  const online = new Set(gehad); // tot hier alleen wat echt geplaatst is
  const titelVan = (i) => videos.find((v) => v.nr === i.video_nr)?.titel || eersteRegel(i.caption) || `Video ${i.video_nr}`;
  const rij = (i, pf, soort) => zet(i.tijd, `v${i.video_nr}`, i.video_nr, titelVan(i), pf, soort);
  for (const i of inplanningen) {
    for (const pf of i.platforms) {
      if (LOPEND.includes(i.status) && i.status !== "annuleren") rij(i, pf, "gepland");
      else if (i.status === "geplaatst" && !online.has(`v${i.video_nr}|${pf}`)) rij(i, pf, pf === "tiktok" && i.links?.tiktok === "inbox" ? "concept" : "geplaatst");
    }
  }
  // Mislukt alleen tonen als het daarna niet alsnog gelukt of opnieuw ingepland is.
  for (const i of inplanningen.filter((x) => x.status === "mislukt")) {
    for (const pf of i.platforms) if (!gehad.has(`v${i.video_nr}|${pf}`)) rij(i, pf, "mislukt");
  }
  return [...regels.values()].sort((a, b) => Date.parse(a.moment) - Date.parse(b.moment));
}

const UPLOAD_SOORT = { gepland: ["Ingepland", "goedgekeurd"], geplaatst: ["Geplaatst", "aangepast"], concept: ["Concept in TikTok", "wacht"], mislukt: ["Niet gelukt", "mislukt"] };
const uur = (iso) => new Date(iso).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Amsterdam" });
const langeDag = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const weekdag = (d) => (new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7; // maandag = 0
const WEEKDAGEN = ["ma", "di", "wo", "do", "vr", "za", "zo"];
let planMaand = null; // "2026-12"
let planDag = null; // gekozen dag, of null voor de hele maand

function uploadKaart(u) {
  const [tekst, soort] = UPLOAD_SOORT[u.soort];
  const bekend = u.nr && videos.some((v) => v.nr === u.nr);
  return el(bekend ? "a" : "div", { class: `kaart upload ${u.soort}`, href: bekend ? `#/video/${u.nr}` : null },
    el("div", { class: "uur" }, uur(u.moment)),
    el("div", { class: "tekst" },
      el("span", { class: "titel" }, u.titel),
      el("div", { class: "chips" }, chip(tekst, soort), [...u.platforms].map((pf) => chip(pfNaam(pf), "online")))));
}

// Een vakje voor één dag, in de weekstrook en in de maandkalender.
function dagVak(d, lijst, { kies, gekozen = false, naam = false }) {
  const soorten = ["gepland", "geplaatst", "concept", "mislukt"].filter((s) => lijst.some((u) => u.soort === s));
  const hoofd = ["mislukt", "concept"].find((s) => soorten.includes(s)) || soorten[0];
  const uitleg = lijst.length ? soorten.map((s) => `${lijst.filter((u) => u.soort === s).length} ${UPLOAD_SOORT[s][0].toLowerCase()}`).join(", ") : "niets";
  return el("button", {
    type: "button", onclick: kies, "aria-pressed": String(gekozen), "aria-label": `${langeDag(d)}: ${uitleg}`,
    class: `dagvak${hoofd ? ` ${hoofd}` : ""}${d === dagNL() ? " vandaag" : ""}${gekozen ? " gekozen" : ""}`,
  },
    naam ? el("span", { class: "dagnaam" }, WEEKDAGEN[weekdag(d)]) : null,
    el("span", { class: "dagnr" }, String(Number(d.slice(8)))),
    el("span", { class: "dagtel" }, lijst.length ? `${lijst.length}×` : ""));
}

const legenda = () => el("div", { class: "legenda" },
  ["gepland", "geplaatst", "concept", "mislukt"].map((s) => el("span", {}, el("span", { class: `blokje ${s}`, "aria-hidden": "true" }), UPLOAD_SOORT[s][0])));

function planningScherm() {
  const alle = uploads();
  planMaand ||= dagNL().slice(0, 7);
  const eerste = `${planMaand}-01`;
  const naarMaand = (n) => {
    planMaand = plusDagen(eerste, n > 0 ? 32 : -1).slice(0, 7);
    planDag = null;
    planningScherm();
  };
  const dagen = [];
  for (let d = eerste; d.startsWith(planMaand); d = plusDagen(d, 1)) dagen.push(d);
  const van = (d) => alle.filter((u) => u.dag === d);
  const inMaand = alle.filter((u) => u.dag.startsWith(planMaand));
  const uploadDagen = [...new Set(inMaand.map((u) => u.dag))];
  const toonDagen = planDag ? [planDag] : uploadDagen;
  toon(
    el("div", { class: "maand-kop" },
      el("button", { type: "button", class: "rond", "aria-label": "Vorige maand", onclick: () => naarMaand(-1) }, "‹"),
      el("h1", {}, new Date(`${eerste}T12:00:00Z`).toLocaleDateString("nl-NL", { month: "long", year: "numeric", timeZone: "UTC" })),
      el("button", { type: "button", class: "rond", "aria-label": "Volgende maand", onclick: () => naarMaand(1) }, "›")),
    el("p", { class: "samen" }, uploadDagen.length === 1 ? "1 uploaddag deze maand" : `${uploadDagen.length} uploaddagen deze maand`),
    el("div", { class: "plan-raster" },
      el("div", { class: "paneel" },
        el("div", { class: "maand" },
          WEEKDAGEN.map((w) => el("span", { class: "weekkop" }, w)),
          Array.from({ length: weekdag(eerste) }, () => el("span", {})),
          dagen.map((d) => dagVak(d, van(d), { gekozen: planDag === d, kies: () => { planDag = planDag === d ? null : d; planningScherm(); } }))),
        legenda()),
      el("div", {},
        planDag ? el("button", { type: "button", class: "uitlog", onclick: () => { planDag = null; planningScherm(); } }, "Toon de hele maand") : null,
        toonDagen.length
          ? toonDagen.map((d) => sectie(langeDag(d), van(d).map(uploadKaart), "Op deze dag wordt niets geüpload."))
          : el("p", { class: "leeg" }, "Deze maand staat er nog niets."))),
    demo ? el("p", { class: "uitleg" }, "Voorbeeldweergave met verzonnen gegevens.") : null);
}

function tegel(kop, getalTekst, onder, href, klasse = "", onclick = null) {
  return el("a", { class: `tegel ${klasse}`, href, onclick },
    el("span", { class: "tegel-kop" }, kop),
    el("span", { class: "tegel-getal" }, getalTekst),
    el("span", { class: "tegel-sub" }, onder));
}

function overzicht(aantalWacht) {
  const alle = uploads();
  const vandaag = dagNL();
  const maandag = plusDagen(vandaag, -weekdag(vandaag));
  const week = Array.from({ length: 7 }, (_, n) => plusDagen(maandag, n));
  const gepland = alle.filter((u) => u.soort === "gepland");
  const volgende = gepland.find((u) => Date.parse(u.moment) > Date.now());
  const dezeWeek = alle.filter((u) => u.soort === "geplaatst" && week.includes(u.dag)).length;
  return el("div", { class: "overzicht" },
    el("div", { class: "tegels dash" },
      tegel("Wacht op jou", String(aantalWacht), aantalWacht ? "om te bekijken" : "alles is bekeken", "#/", "limoen-vlak",
        (e) => { e.preventDefault(); document.querySelector(".kolommen")?.scrollIntoView({ behavior: "smooth" }); }),
      tegel("Volgende upload", volgende ? korteDag(volgende.dag) : "–", volgende ? `om ${uur(volgende.moment)}` : "niets ingepland", "#/planning", "blauw-vlak"),
      tegel("Ingepland", String(gepland.length), "uploads klaar", "#/planning", "paars-vlak"),
      tegel("Deze week", String(dezeWeek), "geplaatst", "#/statistieken", "groen-vlak")),
    el("section", { class: "paneel" },
      el("h2", {}, "Deze week"),
      el("div", { class: "week" }, week.map((d) => dagVak(d, alle.filter((u) => u.dag === d), {
        naam: true, kies: () => { planDag = d; planMaand = d.slice(0, 7); location.hash = "#/planning"; },
      }))),
      legenda()));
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
    overzicht(wachtScripts.length + wachtVideos.length),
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
        melding("Verstuurd naar de server");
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
      feedbackLijst(v, speler),
      verwijderBlok(v)].filter((k) => k != null && k !== false));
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
    // Meteen laten zien dat de tik is aangekomen, en niet twee keer versturen.
    const knoppen = [...inhoud.querySelectorAll("button")];
    for (const k of knoppen) k.disabled = true;
    melding("Bezig…");
    try {
      await bewaar("scripts", "update", waarden, s.id);
      Object.assign(s, waarden);
      melding(status === "goedgekeurd" ? "Goedgekeurd. Claude gaat de video maken." : "Afgewezen. Claude krijgt je reden.");
      location.hash = "#/";
    } catch (err) {
      console.error(err);
      for (const k of knoppen) k.disabled = false;
      melding("Dat lukte niet. Probeer het opnieuw.");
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
  document.getElementById("menu").hidden = true;
  mail.focus();
}

async function uitloggen() {
  await sb.auth.signOut();
  videos = [];
  posters = {};
  inlogScherm();
}

// ---------- statistieken (TikTok en Instagram, via WoopSocial) ----------
// De bode haalt de cijfers elk uur op; WoopSocial ververst ze ongeveer één keer per dag.
const STAT_PLATFORM = { tiktok: "TikTok", instagram: "Instagram" };
const STAT_PERIODES = [[7, "7 dagen"], [30, "30 dagen"], [0, "Alles"]];
let statPeriode = 7;
let statAlles = false;
const SVG = "http://www.w3.org/2000/svg";

function svgEl(tag, attrs = {}, ...kids) {
  const n = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  for (const kid of kids.flat()) if (kid != null) n.append(kid);
  return n;
}
const getal = (n) => (n == null ? "–" : Number(n).toLocaleString("nl-NL"));
const dagNL = (d = new Date()) => new Date(d).toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" });
function plusDagen(dag, n) {
  const d = new Date(`${dag}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const korteDag = (dag) => new Date(`${dag}T12:00:00Z`).toLocaleDateString("nl-NL", { day: "numeric", month: "short", timeZone: "UTC" });
const eersteRegel = (t) => String(t || "").split(/\r?\n/)[0].trim();
// Breedte via CSSOM: de Content Security Policy staat geen style-attributen toe.
function balk(klasse, pct) {
  const b = el("span", { class: `balk ${klasse}` });
  b.style.width = `${Math.max(1, Math.min(100, pct))}%`;
  return b;
}
const platformStip = (pf) => el("span", { class: `pf-stip ${pf}`, "aria-hidden": "true" });

async function laadStatistieken() {
  if (demo) return demoStatistieken();
  const [a, p, s] = await Promise.all([
    sb.from("stat_accounts").select("*").order("dag"),
    sb.from("stat_posts").select("*").order("geplaatst", { ascending: false }),
    sb.from("stat_status").select("*").maybeSingle(),
  ]);
  if (a.error || p.error) return null; // statistieken.sql nog niet gedraaid
  return { acc: a.data, posts: p.data, status: s.data };
}

// Welke dagen horen bij de gekozen periode (en de periode ervoor, om te vergelijken).
function statBereik(st) {
  const tot = dagNL();
  if (statPeriode) return { van: plusDagen(tot, -(statPeriode - 1)), tot, dagen: statPeriode };
  const eerste = [...st.acc.filter((r) => r.weergaven).map((r) => r.dag), ...st.posts.map((p) => dagNL(p.geplaatst))].sort()[0] || tot;
  const dagen = Math.round((Date.parse(tot) - Date.parse(eerste)) / 864e5) + 1;
  return { van: eerste, tot, dagen };
}
const statPlatforms = (st) => [...new Set([...st.acc.map((a) => a.platform), ...st.posts.map((p) => p.platform)])]
  .sort((a, b) => Object.keys(STAT_PLATFORM).indexOf(a) - Object.keys(STAT_PLATFORM).indexOf(b));
const pfNaam = (pf) => STAT_PLATFORM[pf] || pf;

function perVideo(posts) {
  const g = {};
  for (const p of posts) (g[p.video_nr ? `v${p.video_nr}` : p.post_id] ||= []).push(p);
  return Object.values(g).map((lijst) => {
    const per = Object.fromEntries(lijst.map((p) => [p.platform, p]));
    return { lijst, per, eerste: lijst[0], weergaven: lijst.reduce((s, p) => s + (p.weergaven || 0), 0), likes: lijst.reduce((s, p) => s + (p.likes || 0), 0) };
  });
}
function videoNaam(p) {
  const v = p.video_nr && videos.find((x) => x.nr === p.video_nr);
  return v ? v.titel : eersteRegel(p.tekst).slice(0, 80) || "(zonder tekst)";
}

// Bovenaan: per platform volgers en weergaven, met het verschil met de periode ervoor.
function statTegels(st, { van, tot, dagen }) {
  return el("div", { class: "tegels" }, statPlatforms(st).map((pf) => {
    const rijen = st.acc.filter((r) => r.platform === pf);
    const som = (a, b) => rijen.filter((r) => r.dag >= a && r.dag <= b).reduce((s, r) => s + (r.weergaven || 0), 0);
    const nu = som(van, tot);
    const ervoor = statPeriode ? som(plusDagen(van, -dagen), plusDagen(van, -1)) : 0;
    const volgers = rijen.filter((r) => r.volgers != null);
    const volgersNu = volgers.at(-1)?.volgers ?? null;
    const volgersToen = volgers.filter((r) => r.dag < van).at(-1)?.volgers ?? volgers[0]?.volgers ?? null;
    const groei = volgersNu != null && volgersToen != null ? volgersNu - volgersToen : null;
    const pct = ervoor ? Math.round(((nu - ervoor) / ervoor) * 100) : null;
    const laatste = rijen.filter((r) => r.weergaven).at(-1)?.dag;
    return el("div", { class: "tegel" },
      el("span", { class: "tegel-kop" }, platformStip(pf), pfNaam(pf)),
      el("span", { class: "tegel-getal" }, getal(nu)),
      el("span", { class: "tegel-label" }, `weergaven${pct != null ? ` · ${pct >= 0 ? "+" : ""}${pct}% t.o.v. ervoor` : ""}`),
      el("span", { class: "tegel-sub" }, `${getal(volgersNu)} ${volgersNu === 1 ? "volger" : "volgers"}${groei ? ` (${groei > 0 ? "+" : ""}${groei})` : ""}`),
      laatste && laatste < plusDagen(tot, -2) ? el("span", { class: "tegel-sub" }, `Accountcijfers t/m ${korteDag(laatste)}`) : null);
  }));
}

// Lijngrafiek: weergaven per dag, per platform. Ontbrekende dagen zijn een gat, geen nul.
function statLijn(st, { van, tot }) {
  const pfs = statPlatforms(st);
  const dagen = [];
  for (let d = van; d <= tot; d = plusDagen(d, 1)) dagen.push(d);
  const waarde = (pf, d) => st.acc.find((r) => r.platform === pf && r.dag === d)?.weergaven ?? null;
  const reeks = Object.fromEntries(pfs.map((pf) => [pf, dagen.map((d) => waarde(pf, d))]));
  const max = Math.max(10, ...Object.values(reeks).flat().filter((v) => v != null));
  const stap = 10 ** Math.floor(Math.log10(max / 4));
  const top = Math.ceil(max / 4 / stap) * stap * 4;
  // Op de telefoon een smallere tekening, zodat de letters niet mee verkleinen.
  const smal = scherm.clientWidth < 600;
  const B = smal ? 360 : 640, H = smal ? 200 : 220, L = 38, R = 76, T = 12, O = 26;
  const x = (i) => L + (dagen.length === 1 ? (B - L - R) / 2 : (i / (dagen.length - 1)) * (B - L - R));
  const y = (v) => T + (1 - v / top) * (H - T - O);
  const kids = [];
  for (let k = 0; k <= 4; k++) {
    const v = (top / 4) * k;
    kids.push(svgEl("line", { x1: L, x2: B - R, y1: y(v), y2: y(v), class: "raster" }),
      svgEl("text", { x: L - 6, y: y(v) + 4, class: "as", "text-anchor": "end" }, getal(v)));
  }
  const labels = dagen.length <= (smal ? 4 : 8) ? dagen.map((_, i) => i) : [0, Math.round((dagen.length - 1) / 2), dagen.length - 1];
  for (const i of labels) kids.push(svgEl("text", { x: x(i), y: H - 6, class: "as", "text-anchor": "middle" }, korteDag(dagen[i])));
  const eindes = [];
  for (const pf of pfs) {
    let pad = "";
    reeks[pf].forEach((v, i) => { if (v != null) pad += `${pad && reeks[pf][i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
    kids.push(svgEl("path", { d: pad, class: `lijn ${pf}` }));
    const li = reeks[pf].findLastIndex((v) => v != null);
    if (li >= 0) {
      kids.push(svgEl("circle", { cx: x(li), cy: y(reeks[pf][li]), r: 4, class: `punt ${pf}` }));
      eindes.push({ pf, x: x(li), y: y(reeks[pf][li]) });
    }
  }
  // Namen aan het eind van de lijnen, uit elkaar als ze botsen.
  eindes.sort((a, b) => a.y - b.y);
  for (let i = 1; i < eindes.length; i++) if (eindes[i].y - eindes[i - 1].y < 14) eindes[i].y = eindes[i - 1].y + 14;
  for (const e of eindes) kids.push(svgEl("text", { x: e.x + 8, y: e.y + 4, class: "eindlabel" }, pfNaam(e.pf)));
  const kruis = svgEl("line", { y1: T, y2: H - O, class: "kruis", visibility: "hidden" });
  kids.push(kruis);
  const svg = svgEl("svg", { viewBox: `0 0 ${B} ${H}`, class: "grafiek", role: "img", "aria-label": "Weergaven per dag per platform" }, kids);
  const tip = el("div", { class: "tip", hidden: true });
  const vak = el("div", { class: "grafiek-vak" }, svg, tip);
  const wijs = (e) => {
    const r = svg.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * B;
    const i = Math.max(0, Math.min(dagen.length - 1, Math.round(((px - L) / (B - L - R)) * (dagen.length - 1))));
    kruis.setAttribute("x1", x(i)); kruis.setAttribute("x2", x(i)); kruis.setAttribute("visibility", "visible");
    tip.replaceChildren(el("strong", {}, korteDag(dagen[i])),
      ...pfs.map((pf) => el("span", {}, platformStip(pf), `${pfNaam(pf)}: ${getal(reeks[pf][i])}`)));
    tip.hidden = false;
    const links = (x(i) / B) * r.width;
    tip.style.left = `${Math.min(Math.max(links, 70), r.width - 70)}px`;
  };
  svg.addEventListener("pointermove", wijs);
  svg.addEventListener("pointerdown", wijs);
  svg.addEventListener("pointerleave", () => { tip.hidden = true; kruis.setAttribute("visibility", "hidden"); });
  const tabel = el("details", { class: "tabel-vak" }, el("summary", {}, "Toon als tabel"),
    el("table", {}, el("thead", {}, el("tr", {}, el("th", {}, "Dag"), pfs.map((pf) => el("th", {}, pfNaam(pf))))),
      el("tbody", {}, dagen.slice().reverse().map((d) => el("tr", {}, el("td", {}, korteDag(d)), pfs.map((pf) => el("td", {}, getal(waarde(pf, d)))))))));
  return el("section", { class: "sectie" },
    el("h2", {}, "Weergaven per dag"),
    el("div", { class: "legenda" }, pfs.map((pf) => el("span", {}, platformStip(pf), pfNaam(pf)))),
    vak, tabel);
}

// Top video's: totaal en per platform naast elkaar.
function statTop(st, { van, tot }) {
  const pfs = statPlatforms(st);
  const lijst = perVideo(st.posts.filter((p) => dagNL(p.geplaatst) >= van && dagNL(p.geplaatst) <= tot)).sort((a, b) => b.weergaven - a.weergaven);
  const max = Math.max(1, ...lijst.flatMap((v) => v.lijst.map((p) => p.weergaven || 0)));
  const zichtbaar = statAlles ? lijst : lijst.slice(0, 5);
  const rij = (v, i) => {
    const nr = v.eerste.video_nr;
    const kop = el("span", { class: "top-titel" }, `${i + 1}. ${videoNaam(v.eerste)}`);
    return el("li", { class: "top-rij" },
      nr && videos.some((x) => x.nr === nr) ? el("a", { href: `#/video/${nr}`, class: "top-link" }, kop) : kop,
      el("span", { class: "soort" }, [nr ? `Video ${nr}` : null, v.eerste.soort, `${getal(v.weergaven)} weergaven`, `${getal(v.likes)} likes`].filter(Boolean).join(" · ")),
      pfs.map((pf) => {
        const p = v.per[pf];
        return el("div", { class: "balk-rij" },
          el("span", { class: "balk-naam" }, pfNaam(pf)),
          el("span", { class: "balk-baan" }, p?.gemeten ? balk(pf, ((p.weergaven || 0) / max) * 100) : null),
          el("span", { class: "balk-getal" }, p ? (p.gemeten ? getal(p.weergaven) : "nog geen cijfers") : "niet geplaatst"));
      }));
  };
  return el("section", { class: "sectie" },
    el("h2", {}, "Top video's ", el("span", { class: "tel" }, String(lijst.length))),
    lijst.length ? el("ol", { class: "top" }, zichtbaar.map(rij)) : el("p", { class: "leeg" }, "In deze periode is niets geplaatst."),
    lijst.length > 5 ? el("button", { class: "uitlog", type: "button", onclick: () => { statAlles = !statAlles; route(); } }, statAlles ? "Toon top 5" : `Toon alle ${lijst.length}`) : null);
}

// Welke soort video werkt het best: gemiddelde weergaven per video.
function statSoort(st, { van, tot }) {
  const s = {};
  // Video's zonder cijfers (net geplaatst) tellen nog niet mee.
  for (const v of perVideo(st.posts.filter((p) => p.gemeten && dagNL(p.geplaatst) >= van && dagNL(p.geplaatst) <= tot))) {
    const k = v.eerste.soort || "onbekend";
    (s[k] ||= { n: 0, w: 0 }).n++;
    s[k].w += v.weergaven;
  }
  const lijst = Object.entries(s).map(([soort, x]) => ({ soort, n: x.n, gem: Math.round(x.w / x.n) })).sort((a, b) => b.gem - a.gem);
  const max = Math.max(1, ...lijst.map((x) => x.gem));
  return el("section", { class: "sectie" },
    el("h2", {}, "Per soort video"),
    lijst.length ? el("div", { class: "soorten" }, lijst.map((x) => el("div", { class: "balk-rij" },
      el("span", { class: "balk-naam" }, x.soort),
      el("span", { class: "balk-baan" }, balk("soortbalk", (x.gem / max) * 100)),
      el("span", { class: "balk-getal" }, `${getal(x.gem)} gem. · ${x.n}×`)))) : el("p", { class: "leeg" }, "Nog geen video's in deze periode."),
    el("p", { class: "uitleg" }, "Gemiddelde weergaven per video, TikTok en Instagram samen. Video's zonder cijfers tellen nog niet mee."));
}

// TikTok naast Instagram: dezelfde video's, per platform opgeteld.
function statVergelijk(st, { van, tot }) {
  const posts = st.posts.filter((p) => p.gemeten && dagNL(p.geplaatst) >= van && dagNL(p.geplaatst) <= tot);
  const pfs = statPlatforms(st);
  const som = (pf, k) => posts.filter((p) => p.platform === pf).reduce((s, p) => s + (p[k] || 0), 0);
  const n = (pf) => posts.filter((p) => p.platform === pf).length;
  const regels = [
    ["Video's", (pf) => getal(n(pf))],
    ["Weergaven", (pf) => getal(som(pf, "weergaven"))],
    ["Gem. per video", (pf) => (n(pf) ? getal(Math.round(som(pf, "weergaven") / n(pf))) : "–")],
    ["Likes", (pf) => getal(som(pf, "likes"))],
    ["Reacties", (pf) => getal(som(pf, "reacties"))],
    ["Shares", (pf) => getal(som(pf, "shares"))],
    ["Likes per 100 weergaven", (pf) => (som(pf, "weergaven") ? (som(pf, "likes") / som(pf, "weergaven") * 100).toFixed(1).replace(".", ",") : "–")],
  ];
  return el("section", { class: "sectie" },
    el("h2", {}, "TikTok vs Instagram"),
    el("table", { class: "vergelijk" },
      el("thead", {}, el("tr", {}, el("th", {}, ""), pfs.map((pf) => el("th", {}, platformStip(pf), pfNaam(pf))))),
      el("tbody", {}, regels.map(([naam, f]) => el("tr", {}, el("th", { scope: "row" }, naam), pfs.map((pf) => el("td", {}, f(pf))))))));
}

async function statistiekScherm(actueel) {
  const st = await laadStatistieken().catch(() => null);
  if (!actueel()) return;
  const terug = el("a", { class: "terug", href: "#/" }, "‹ Start");
  if (!st) {
    return toon(terug, el("h1", {}, "Statistieken"),
      el("p", { class: "leeg" }, "Nog geen statistieken. Draai eerst supabase/statistieken.sql; daarna haalt de laptop elk uur de cijfers op."));
  }
  const bereik = statBereik(st);
  const tabs = el("div", { class: "tabs", role: "group", "aria-label": "Periode" }, STAT_PERIODES.map(([d, t]) =>
    el("button", { class: `tab${statPeriode === d ? " actief" : ""}`, type: "button", "aria-pressed": String(statPeriode === d), onclick: () => { statPeriode = d; statAlles = false; route(); } }, t)));
  const s = st.status;
  toon(terug,
    el("div", { class: "stat-kop" }, el("h1", {}, "Statistieken"), tabs),
    statTegels(st, bereik),
    el("div", { class: "stat-raster" },
      statLijn(st, bereik),
      statTop(st, bereik),
      statSoort(st, bereik),
      statVergelijk(st, bereik)),
    el("p", { class: "uitleg" }, !s ? "Nog niet opgehaald."
      : st.posts.some((p) => p.gemeten && Date.now() - Date.parse(p.gemeten) < 36e5)
        ? `Live, bijgewerkt ${datum(s.opgehaald)}: de nieuwste video's elk kwartier, volgers elk uur, oudere video's twee keer per dag. Weergaven per dag komen van WoopSocial; de laatste dagen, die daar nog missen, zijn opgeteld uit de losse video's.`
        : `Opgehaald ${datum(s.opgehaald)}. WoopSocial ververst de cijfers ongeveer één keer per dag.`),
    s?.fout ? el("p", { class: "fout" }, `Laatste keer ophalen lukte niet: ${s.fout}`) : null,
    demo ? el("p", { class: "uitleg" }, "Voorbeeldweergave met verzonnen cijfers.") : null);
}

function demoStatistieken() {
  const vandaag = dagNL();
  const acc = [];
  for (let i = 20; i >= 0; i--) {
    const d = plusDagen(vandaag, -i);
    const t = i > 8 ? 0 : [1141, 998, 532, 410, 380, 620, 300, 0, 0][8 - i] ?? 0;
    if (i >= 3) acc.push({ platform: "tiktok", dag: d, weergaven: t, volgers: i > 8 ? 0 : 2 });
    acc.push({ platform: "instagram", dag: d, weergaven: i > 8 ? 0 : [127, 14, 2, 0, 0, 114, 13, 40, 22][8 - i] ?? 0, volgers: i > 2 ? null : 1 });
  }
  const p = (id, nr, soort, dagenTerug, tt, ig) => [
    { id: `${id}t`, post_id: id, platform: "tiktok", video_nr: nr, soort, tekst: "", geplaatst: new Date(Date.now() - dagenTerug * 864e5).toISOString(), weergaven: tt, likes: Math.round(tt / 50), reacties: 0, shares: 0, gemeten: tt == null ? null : new Date().toISOString() },
    { id: `${id}i`, post_id: id, platform: "instagram", video_nr: nr, soort, tekst: "", geplaatst: new Date(Date.now() - dagenTerug * 864e5).toISOString(), weergaven: ig, likes: 0, reacties: 0, shares: 0, saves: 0, gemeten: ig == null ? null : new Date().toISOString() },
  ];
  return {
    acc,
    posts: [...p("a", "17", "herkenning", 2, 196, 9), ...p("b", "12", "tip", 3, 216, 114), ...p("c", "10", "weetje", 1, 216, 19), ...p("d", "08", "peiling", 0, null, null)],
    status: { opgehaald: new Date().toISOString(), fout: null },
  };
}

// ---------- route ----------
// Alleen de laatste navigatie telt: een trager, ouder scherm (bijv. een video
// die nog laadt) mag een nieuwer scherm niet meer overschrijven.
let routeNr = 0;
async function route(blijfStaan) {
  const mijn = ++routeNr;
  const actueel = () => mijn === routeNr;
  await laadPosters();
  if (!actueel()) return;
  const h = location.hash;
  let m;
  if ((m = h.match(/^#\/video\/(\d{2,3})$/))) await videoScherm(m[1], actueel);
  else if ((m = h.match(/^#\/script\/(\d+)$/))) scriptScherm(m[1]);
  else if (h === "#/aanvragen") aanvraagScherm();
  else if (h === "#/statistieken") await statistiekScherm(actueel);
  else if (h === "#/planning") planningScherm();
  else startScherm();
  const menu = document.getElementById("menu");
  menu.hidden = false;
  for (const a of menu.querySelectorAll("a")) {
    if (a.getAttribute("href") === (h || "#/")) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  scherm.focus({ preventScroll: true });
  if (!blijfStaan) window.scrollTo(0, 0);
}

let bezigVerversen = false, nogEens = false;
// Veel wijzigingen tegelijk: één keer laden, nooit door elkaar, en je blijft staan waar je was.
async function verversStil() {
  if (bezigVerversen) { nogEens = true; return; }
  bezigVerversen = true;
  try {
    do {
      await new Promise((ok) => setTimeout(ok, 300));
      nogEens = false;
      await laadAlles().catch(() => {});
      if (!bezigMetIets()) await route(true);
    } while (nogEens);
  } finally { bezigVerversen = false; }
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
    for (const table of ["videos", "scripts", "aanvragen", "feedback", "inplanningen", "stat_status"]) {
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
  const straks = (dagen, u) => { const d = new Date(nu + dagen * 864e5); d.setHours(u, 0, 0, 0); return d.toISOString(); };
  const pl = (id, video_nr, dagen, u, status, fout = null, links = {}) => ({ id, video_nr, tijd: straks(dagen, u), status, fout, platforms: ["tiktok", "instagram"], tiktok_modus: links.tiktok ? "inbox" : "direct", caption: "", links });
  return {
    inplanningen: [pl(4, "08", 1, 18, "ingepland"), pl(3, "02", 3, 18, "ingepland"), pl(2, "12", 3, 12, "ingepland"), pl(1, "13", -4, 18, "mislukt", "Uploaden lukte niet."), pl(0, "02", -6, 18, "geplaatst", null, { tiktok: "inbox" })],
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
