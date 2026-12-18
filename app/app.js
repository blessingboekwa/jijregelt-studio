"use strict";
// Jij regelt 't studio, fase 1: inloggen met een code uit je mail,
// video's bekijken en goedkeuren. Geen bibliotheken behalve supabase-js.

const cfg = window.STUDIO || {};
const ingesteld = cfg.supabaseUrl && !cfg.supabaseUrl.includes("JOUW-");
const demo = !ingesteld && ["localhost", "127.0.0.1"].includes(location.hostname);
const sb = ingesteld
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
const LINK_GELDIG = 3600; // seconden dat een video- of stilllink werkt

let videos = [];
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
function datum(iso) {
  return new Date(iso).toLocaleString("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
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
async function laadVideos() {
  if (demo) {
    videos = demoVideos();
    return;
  }
  const { data, error } = await sb.from("videos").select("*").order("nr", { ascending: false });
  if (error) throw error;
  videos = data;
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

async function zetStatus(v, status) {
  const goedgekeurd_op = status === "goedgekeurd" ? new Date().toISOString() : null;
  if (!demo) {
    const { error } = await sb.from("videos").update({ status, goedgekeurd_op }).eq("nr", v.nr);
    if (error) throw error;
  }
  Object.assign(v, { status, goedgekeurd_op });
}

// ---------- schermen ----------
function kaart(v) {
  const poster = posters[v.nr];
  return el("a", { class: "kaart", href: `#/video/${v.nr}` },
    poster ? el("img", { src: poster, alt: "" }) : el("div", { class: "geen" }),
    el("div", { class: "tekst" },
      el("span", { class: "soort" }, `Video ${v.nr}${v.versie > 1 ? ` · versie ${v.versie}` : ""} · ${duur(v.duur_s)}`),
      el("span", { class: "titel" }, v.titel),
      el("span", { class: `chip ${v.status}` }, STATUS[v.status] || v.status)));
}

function sectie(titel, lijst, leeg) {
  return el("section", { class: "sectie" },
    el("h2", {}, titel, " ", el("span", { class: "tel" }, String(lijst.length))),
    lijst.length ? lijst.map(kaart) : el("p", { class: "leeg" }, leeg));
}

function startScherm() {
  const wacht = videos.filter((v) => v.status === "wacht" || v.status === "aangepast");
  const goed = videos.filter((v) => v.status === "goedgekeurd");
  const online = videos.filter((v) => v.status === "online");
  const breed = matchMedia("(min-width: 900px)").matches;
  toon(
    el("div", { class: "kolommen" },
      sectie("Wacht op jou", wacht, "Niets te doen. Alles is bekeken."),
      el("details", { class: "dicht", open: breed }, el("summary", {}, `Goedgekeurd (${goed.length})`),
        sectie("Goedgekeurd", goed, "Nog niets goedgekeurd.")),
      el("details", { class: "dicht", open: breed }, el("summary", {}, `Online (${online.length})`),
        sectie("Online", online, "Nog niets gemarkeerd als online."))),
    demo ? el("p", { class: "uitleg" }, "Voorbeeldweergave: nog niet gekoppeld aan Supabase.") : null,
    !demo ? el("button", { class: "uitlog", type: "button", onclick: uitloggen }, "Uitloggen") : null,
  );
}

async function videoScherm(nr) {
  const v = videos.find((x) => x.nr === nr);
  if (!v) return toon(el("a", { class: "terug", href: "#/" }, "‹ Start"), el("p", { class: "leeg" }, "Deze video bestaat niet (meer)."));

  const speler = el("video", { controls: true, playsinline: true, preload: "metadata", poster: posters[v.nr] || null });
  if (!demo && v.video_pad) {
    const { data } = await sb.storage.from("videos").createSignedUrl(v.video_pad, LINK_GELDIG);
    if (data) speler.src = data.signedUrl;
  }

  const acties = el("div", { class: "rechts" });
  const teken = () => {
    const knoppen = [];
    if (v.status === "wacht" || v.status === "aangepast") {
      knoppen.push(el("button", { class: "knop", type: "button", onclick: (e) => wijzig(e, "goedgekeurd", "Goedgekeurd") }, "Goedkeuren"));
    } else if (v.status === "goedgekeurd") {
      knoppen.push(
        el("div", { class: "goed" }, el("b", {}, "Goedgekeurd"), el("br"), v.goedgekeurd_op ? `Op ${datum(v.goedgekeurd_op)}.` : ""),
        el("p", { class: "uitleg" }, "Posten komt in fase 3. Tot die tijd post je zelf."),
        el("button", { class: "knop rand", type: "button", onclick: (e) => wijzig(e, "wacht", "Terug naar wachten") }, "Toch niet, terug naar wachten"));
    } else if (v.status === "online") {
      knoppen.push(el("p", { class: "uitleg" }, "Deze video staat online en blijft zoals hij is."));
    }
    acties.replaceChildren(
      el("span", { class: "soort" }, `Video ${v.nr}${v.versie > 1 ? ` · versie ${v.versie}` : ""} · ${duur(v.duur_s)}`),
      el("h1", {}, v.titel),
      el("span", { class: `chip ${v.status}` }, STATUS[v.status] || v.status),
      v.caption ? el("div", { class: "blok" }, el("span", { class: "label" }, "Caption"), v.caption) : null,
      ...knoppen);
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

function inlogScherm(stap = "mail", mail = "") {
  const fout = el("p", { class: "fout", role: "alert" });
  if (stap === "mail") {
    const veld = el("input", { id: "mail", type: "email", autocomplete: "email", inputmode: "email", required: true, value: mail });
    const knop = el("button", { class: "knop", type: "submit" }, "Stuur code");
    const form = el("form", { class: "inlog", onsubmit: async (e) => {
      e.preventDefault();
      knop.disabled = true;
      const { error } = await sb.auth.signInWithOtp({ email: veld.value.trim(), options: { shouldCreateUser: false } });
      if (error) {
        // Zelfde tekst bij onbekend adres: zo verraadt de app niet welke adressen bestaan.
        fout.textContent = error.status === 429 ? "Even wachten, er is net een code gestuurd." : "Er ging iets mis. Klopt het adres?";
        knop.disabled = false;
        return;
      }
      inlogScherm("code", veld.value.trim());
    } }, el("h1", {}, "Inloggen"), el("label", { for: "mail" }, "Je mailadres"), veld, knop, fout);
    toon(form);
    veld.focus();
  } else {
    const veld = el("input", { id: "code", class: "code", type: "text", inputmode: "numeric", autocomplete: "one-time-code", pattern: "[0-9]*", maxlength: "8", required: true });
    const knop = el("button", { class: "knop", type: "submit" }, "Inloggen");
    const form = el("form", { class: "inlog", onsubmit: async (e) => {
      e.preventDefault();
      knop.disabled = true;
      const { error } = await sb.auth.verifyOtp({ email: mail, token: veld.value.trim(), type: "email" });
      if (error) {
        fout.textContent = "Deze code klopt niet of is verlopen.";
        knop.disabled = false;
        return;
      }
      start();
    } },
      el("h1", {}, "Vul de code in"),
      el("label", { for: "code" }, "We hebben een code gemaild. Vul hem hier in."),
      veld, knop, fout,
      el("button", { class: "uitlog", type: "button", onclick: () => inlogScherm("mail", mail) }, "Ander adres of nieuwe code"));
    toon(form);
    veld.focus();
  }
}

async function uitloggen() {
  await sb.auth.signOut();
  videos = [];
  posters = {};
  inlogScherm();
}

// ---------- route ----------
async function route() {
  await laadPosters();
  const m = location.hash.match(/^#\/video\/(\d{2,3})$/);
  if (m) await videoScherm(m[1]);
  else startScherm();
  scherm.focus({ preventScroll: true });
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
    await laadVideos();
  } catch (err) {
    console.error(err);
    return toon(el("p", { class: "leeg" }, "Kon de video's niet laden. Heeft dit account toegang?"),
      el("button", { class: "uitlog", type: "button", onclick: uitloggen }, "Uitloggen"));
  }
  laadLaptop();
  await route();
  if (!demo && !start.live) {
    start.live = true;
    sb.channel("videos").on("postgres_changes", { event: "*", schema: "public", table: "videos" }, async () => {
      const speler = document.querySelector("video");
      if (speler && !speler.paused) return; // niet storen tijdens kijken
      await laadVideos();
      if (!location.hash.startsWith("#/video/")) startScherm();
    }).subscribe();
  }
}

window.addEventListener("hashchange", () => videos.length && route());
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible" || (!demo && !videos.length)) return;
  laadLaptop();
  await laadVideos().catch(() => {});
  if (!location.hash.startsWith("#/video/")) startScherm();
});
if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js");
start();

// ---------- voorbeeldgegevens (alleen lokaal, zonder Supabase) ----------
function demoVideos() {
  const r = (nr, titel, status, duur_s, caption = "", versie = 1) => ({ nr, titel, status, duur_s, caption, versie, goedgekeurd_op: status === "goedgekeurd" ? new Date().toISOString() : null });
  return [
    r("17", "Volwassen worden is vier tabbladen open.", "wacht", 21.4, "Volwassen worden is vier tabbladen open.\n#18worden #volwassenworden"),
    r("13", "POV: je moet zelf de huisarts bellen.", "aangepast", 19.2, "", 2),
    r("08", "Zorgtoeslag over 2025? Je kunt hem nog aanvragen.", "goedgekeurd", 25.3, "Zorgtoeslag over 2025? Je kunt hem nog aanvragen.\nDat kan tot en met 31 december. Het gaat niet vanzelf."),
    r("02", "Je eerste brief van de Belastingdienst", "online", 22.0),
  ];
}
