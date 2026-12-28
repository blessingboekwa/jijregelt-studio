// Statistieken van TikTok en Instagram, via WoopSocial. Alleen lezen: dit bestand
// post, plant of verwijdert nooit iets.
//
// - haalOp()        cijfers ophalen bij WoopSocial en in Supabase zetten (de bode doet dit elk uur)
// - overzicht(n)    kort overzicht van de laatste n dagen (voor Hermes: --statistieken)
// - dagrapport()    video's die gisteren online kwamen, met hun eerste cijfers (--rapport dag)
// - weekrapport()   samenvatting van de afgelopen 7 dagen (--rapport week)
//
// WoopSocial verzamelt de cijfers ongeveer één keer per dag. De weergaven per dag lopen
// daar een paar dagen achter (bij TikTok soms vijf). De dagen die nog missen, vult
// vulDagenAan() met wat de losse video's er die dag bij kregen.

import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { EIGEN_ID, postSleutel } from "./live.mjs";

const WOOP = "https://api.woopsocial.com/v1";
const NAAM = { tiktok: "TikTok", instagram: "Instagram", youtube: "YouTube" };
const METRIEK = { followers: "volgers", views: "weergaven", likes: "likes", comments: "reacties", shares: "shares", saves: "saves" };
const TELLERS = ["weergaven", "likes", "reacties", "shares", "saves"];
const ICOON = { tiktok: "🎵", instagram: "📸", youtube: "▶️" };
const VOLGORDE = ["tiktok", "instagram", "youtube"];
const PLEK = ["🥇", "🥈", "🥉", "4️⃣", "5️⃣", "6️⃣", "7️⃣", "8️⃣", "9️⃣", "🔟"];
// Lange titels afkappen op een heel woord, zodat ze op één regel blijven.
const kort = (t, max = 60) => (t.length <= max ? t : `${t.slice(0, max + 1).replace(/\s+\S*$/, "")}…`);

const TZ = "Europe/Amsterdam";
// Datum als JJJJ-MM-DD in Nederlandse tijd.
export const dagNL = (d = new Date()) => new Date(d).toLocaleDateString("sv-SE", { timeZone: TZ });
const plusDagen = (dag, n) => {
  const d = new Date(`${dag}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const getal = (n) => (n == null ? "–" : Number(n).toLocaleString("nl-NL"));
const korteDag = (dag) => new Date(`${dag}T12:00:00Z`).toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const tijdNL = (iso) => new Date(iso).toLocaleString("nl-NL", { timeZone: TZ, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const verschil = (nu, toen) => {
  if (!toen) return "";
  const p = Math.round(((nu - toen) / toen) * 100);
  return ` (${p >= 0 ? "+" : ""}${p}% t.o.v. de periode ervoor)`;
};
const eersteRegel = (t) => String(t || "").split(/\r?\n/)[0].trim();
const platformVan = (p) => String(p || "").toLowerCase();

// Soort uit de mapnaam in het videoproject (bijv. "12-wist-je-dat-ov-stopzetten"),
// voor oudere video's die nog geen script in de studio hadden.
const MAP_SOORT = [[/^wist-je-dat|^weetje/, "weetje"], [/^tip/, "tip"], [/^herkenning/, "herkenning"], [/^bouwupdate/, "bouwupdate"], [/^peiling|^vraag/, "peiling"]];
function soortenUitMappen(out) {
  const map = resolve(out, "../src/videos");
  if (!existsSync(map)) return {};
  const r = {};
  for (const naam of readdirSync(map)) {
    const m = naam.match(/^(\d{2,3})-(.+)$/);
    if (m) r[m[1]] = (MAP_SOORT.find(([re]) => re.test(m[2])) || [null, "anders"])[1];
  }
  return r;
}
// Weergaven per dag uit de losse video's, voor de dagen na `na` tot en met `tot`. Elke video telt met
// wat er sinds de vorige meting bij kwam. De eerste meting telt op de dag van plaatsen; is die dag al
// bekend (op of voor `na`), dan is het alleen de beginstand.
export function groeiPerDag(posts, metingen, na, tot) {
  const dagen = {};
  for (let d = plusDagen(na, 1); d <= tot; d = plusDagen(d, 1)) dagen[d] = 0;
  for (const p of posts) {
    let vorige = null;
    for (const m of metingen.filter((x) => x.id === p.id && x.weergaven != null).sort((a, b) => (a.dag < b.dag ? -1 : 1))) {
      const dag = vorige === null ? dagNL(p.geplaatst) : m.dag;
      if (dag in dagen) dagen[dag] += Math.max(0, m.weergaven - (vorige ?? 0));
      vorige = Math.max(vorige ?? 0, m.weergaven);
    }
  }
  return dagen;
}
const meervoud = (n, een, meer) => `${getal(n)} ${n === 1 ? een : meer}`;

export function maakStatistieken({ cfg, rest, log, droog }) {
  async function woop(pad) {
    const r = await fetch(WOOP + pad, { headers: { Authorization: `Bearer ${cfg.woopSleutel}` } });
    const tekst = await r.text();
    if (!r.ok) throw new Error(`WoopSocial GET ${pad.split("?")[0]}: ${r.status} ${tekst.slice(0, 200)}`);
    return tekst ? JSON.parse(tekst) : null;
  }
  const upsert = (tabel, rijen) =>
    rijen.length && !droog
      ? rest(tabel, { method: "POST", headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(rijen) })
      : null;

  // ---------- ophalen ----------
  async function haalOp() {
    if (!cfg.woopSleutel) throw new Error("WOOPSOCIAL_API_KEY ontbreekt in bode/.env.");
    const vandaag = dagNL();
    const accounts = (await woop("/social-accounts")).filter((a) => a.status === "CONNECTED");

    // Per account per dag (laatste 35 dagen).
    const accountRijen = [];
    for (const a of accounts) {
      const data = await woop(`/social-accounts/${a.id}/analytics?startDate=${plusDagen(vandaag, -34)}&endDate=${vandaag}`);
      const perDag = {};
      for (const [sleutel, kolom] of Object.entries(METRIEK)) {
        for (const p of data?.metrics?.[sleutel]?.points || []) {
          (perDag[p.date] ||= { platform: platformVan(a.platform), dag: p.date, volgers: null, weergaven: null, likes: null, reacties: null, shares: null, saves: null })[kolom] = p.value;
        }
      }
      accountRijen.push(...Object.values(perDag));
    }

    // Per post (laatste 365 dagen), met paginering.
    const posts = [];
    let cursor = "";
    do {
      const data = await woop(`/social-account-posts/analytics?startDate=${plusDagen(vandaag, -365)}&endDate=${vandaag}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      posts.push(...(data.socialAccountPosts || []));
      cursor = data.nextCursor || "";
    } while (cursor);

    // Koppelen aan de studio: inplanning (WoopSocial-post) -> video -> soort uit het script.
    const inpl = (await rest("inplanningen?select=video_nr,woop_post_id&woop_post_id=not.is.null").catch(() => [])) || [];
    const vids = (await rest("videos?select=nr,caption")) || [];
    const scr = (await rest("scripts?select=nr,soort&nr=not.is.null&soort=not.is.null&order=id").catch(() => [])) || [];
    const videoVanPost = Object.fromEntries(inpl.map((i) => [i.woop_post_id, i.video_nr]));
    const videoVanCaption = Object.fromEntries(vids.filter((v) => eersteRegel(v.caption)).map((v) => [eersteRegel(v.caption), v.nr]));
    const soortVanVideo = { ...(cfg.out ? soortenUitMappen(cfg.out) : {}), ...Object.fromEntries(scr.map((s) => [s.nr, s.soort])) };

    // Live (live.mjs) kent een nieuwe post soms eerder dan WoopSocial en heeft hem dan al toegevoegd met
    // een eigen id. Zelfde link is zelfde post: die rij gebruiken, anders telt de video dubbel.
    const inDb = (await rest("stat_posts?select=id,url,video_nr,soort,gemeten,weergaven,likes,reacties,shares,saves").catch(() => [])) || [];
    const nuInDb = Object.fromEntries(inDb.map((r) => [r.id, r]));
    const liveRij = Object.fromEntries(inDb.filter((r) => EIGEN_ID.test(r.id)).map((r) => [postSleutel(r.url), r.id]).filter(([k]) => k));

    const nu = new Date().toISOString();
    const postRijen = posts.map((p) => {
      // Is de video verwijderd uit de studio, dan houdt de post de koppeling die hij al had.
      const oud = nuInDb[p.socialAccountPostId] || nuInDb[liveRij[postSleutel(p.externalPostUrl)]];
      const nr = videoVanPost[p.postId] || videoVanCaption[eersteRegel(p.text)] || oud?.video_nr || null;
      const m = p.metrics || {};
      return {
        id: nuInDb[p.socialAccountPostId] ? p.socialAccountPostId : liveRij[postSleutel(p.externalPostUrl)] || p.socialAccountPostId, post_id: p.postId, platform: platformVan(p.platform),
        video_nr: nr, soort: (nr && (soortVanVideo[nr] || (oud?.video_nr === nr && oud.soort))) || null,
        tekst: String(p.text || "").slice(0, 2200), url: p.externalPostUrl || null,
        geplaatst: p.deliveryCompletedAt,
        weergaven: m.views ?? null, likes: m.likes ?? null, reacties: m.comments ?? null, shares: m.shares ?? null, saves: m.saves ?? null,
        gemeten: p.metricsCollectedAt || null, opgehaald: nu,
      };
    }).filter((r) => r.geplaatst);
    // Live cijfers (Composio, live.mjs) zijn vaak verser dan die van WoopSocial: niet overschrijven.
    const live = new Set();
    for (const r of postRijen) {
      const db = nuInDb[r.id];
      if (db?.gemeten && (!r.gemeten || db.gemeten > r.gemeten)) {
        for (const k of [...TELLERS, "gemeten"]) r[k] = db[k];
        live.add(r.id);
      }
    }
    const dagRijen = postRijen.filter((r) => r.gemeten && !live.has(r.id)).map((r) => ({ id: r.id, dag: dagNL(r.gemeten), ...Object.fromEntries(TELLERS.map((k) => [k, r[k]])) }));
    // Volgers: een live meting van vandaag of een bekende waarde niet vervangen door "onbekend".
    const volgersInDb = Object.fromEntries(((await rest(`stat_accounts?select=platform,dag,volgers&dag=gte.${plusDagen(vandaag, -34)}&volgers=not.is.null`).catch(() => [])) || []).map((r) => [`${r.platform}|${r.dag}`, r.volgers]));
    for (const r of accountRijen) {
      const db = volgersInDb[`${r.platform}|${r.dag}`];
      if (db != null && (r.volgers == null || r.dag === vandaag)) r.volgers = db;
    }

    await upsert("stat_accounts", accountRijen);
    await upsert("stat_posts", postRijen);
    await upsert("stat_posts_dag", dagRijen);
    await voegDubbeleSamen();
    await vulDagenAan();
    await upsert("stat_status", [{ id: 1, opgehaald: nu, fout: null }]);
    log(`${droog ? "(droog) " : ""}Statistieken opgehaald: ${accounts.length} accounts, ${accountRijen.length} dagen, ${postRijen.length} posts (${postRijen.filter((r) => r.video_nr).length} gekoppeld aan een video).`);
    return { accounts: accounts.length, dagen: accountRijen.length, posts: postRijen.length };
  }

  // Staat een post er toch dubbel in (zelfde link), dan gaan de cijfers samen in de rij van WoopSocial.
  // Alleen rijen die live.mjs zelf had toegevoegd, verdwijnen.
  async function voegDubbeleSamen() {
    if (droog) return;
    const groepen = {};
    for (const r of (await rest("stat_posts?select=*")) || []) if (postSleutel(r.url)) (groepen[postSleutel(r.url)] ||= []).push(r);
    for (const groep of Object.values(groepen)) {
      const blijft = groep.find((r) => !EIGEN_ID.test(r.id));
      for (const weg of blijft ? groep.filter((r) => EIGEN_ID.test(r.id)) : []) {
        if (weg.gemeten && (!blijft.gemeten || weg.gemeten > blijft.gemeten)) {
          for (const k of [...TELLERS, "gemeten"]) blijft[k] = weg[k];
          await rest(`stat_posts?id=eq.${encodeURIComponent(blijft.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries([...TELLERS, "gemeten"].map((k) => [k, weg[k]]))) });
        }
        const dagen = {};
        for (const r of (await rest(`stat_posts_dag?select=*&id=in.(${blijft.id},${weg.id})`)) || []) {
          const d = (dagen[r.dag] ||= { id: blijft.id, dag: r.dag });
          for (const k of TELLERS) d[k] = d[k] == null ? r[k] : Math.max(d[k], r[k] ?? 0);
        }
        await upsert("stat_posts_dag", Object.values(dagen));
        await rest(`stat_posts?id=eq.${encodeURIComponent(weg.id)}`, { method: "DELETE" });
        log(`Dubbele post samengevoegd: ${blijft.platform} video ${blijft.video_nr || "?"}.`);
      }
    }
  }

  // Alle rijen van een tabel, ook boven de 1000 die Supabase per keer geeft.
  async function alleRijen(pad) {
    const uit = [];
    for (let van = 0; ; van += 1000) {
      const deel = (await rest(`${pad}&limit=1000&offset=${van}`)) || [];
      uit.push(...deel);
      if (deel.length < 1000) return uit;
    }
  }

  // De dagen die WoopSocial nog niet heeft, aanvullen uit de losse video's. Alleen dagen van WoopSocial
  // hebben likes; daaraan is te zien tot wanneer die loopt. Een nul aan het eind is meestal nog niet
  // geteld en geldt dus niet. Komt WoopSocial later met de dag, dan vervangt dat cijfer dit.
  async function vulDagenAan() {
    const vandaag = dagNL();
    const acc = (await rest(`stat_accounts?select=platform,dag,weergaven,likes&dag=gte.${plusDagen(vandaag, -34)}&order=dag`)) || [];
    const posts = await alleRijen("stat_posts?select=id,platform,geplaatst&order=id");
    const bekendTot = Object.fromEntries([...new Set(posts.map((p) => p.platform))].map((pf) =>
      [pf, acc.filter((a) => a.platform === pf && a.likes != null && a.weergaven).at(-1)?.dag || plusDagen(vandaag, -35)]));
    const eerste = Object.values(bekendTot).sort()[0];
    if (!eerste) return;
    const metingen = await alleRijen(`stat_posts_dag?select=id,dag,weergaven&dag=gte.${plusDagen(eerste, -7)}&order=dag,id`);
    await upsert("stat_accounts", Object.entries(bekendTot).flatMap(([platform, na]) =>
      Object.entries(groeiPerDag(posts.filter((p) => p.platform === platform), metingen, na, vandaag)).map(([dag, weergaven]) => ({ platform, dag, weergaven }))));
  }

  async function bewaarFout(err) {
    if (droog) return;
    await rest("stat_status?id=eq.1", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fout: err.message.slice(0, 300) }) }).catch(() => {});
  }

  // ---------- lezen voor de rapporten ----------
  async function lees() {
    const [acc, posts, vids, status] = await Promise.all([
      rest("stat_accounts?select=*&order=dag"),
      rest("stat_posts?select=*&order=geplaatst.desc"),
      rest("videos?select=nr,titel"),
      rest("stat_status?select=*"),
    ]);
    const titel = Object.fromEntries(vids.map((v) => [v.nr, v.titel]));
    return { acc, posts, titel, status: status[0] || null };
  }
  const naamVan = (p, titel) => (p.video_nr && titel[p.video_nr] ? `${p.video_nr} ${titel[p.video_nr]}` : eersteRegel(p.tekst).slice(0, 70) || "(zonder tekst)");
  const platforms = (acc, posts) => [...new Set([...acc.map((a) => a.platform), ...posts.map((p) => p.platform)])].sort();

  // Per platform: weergaven in [van, tot] en de periode ervoor, laatste volgers, laatste dag met cijfers.
  function accountCijfers(acc, platform, van, tot, dagen) {
    const rijen = acc.filter((a) => a.platform === platform);
    const som = (a, b) => rijen.filter((r) => r.dag >= a && r.dag <= b).reduce((s, r) => s + (r.weergaven || 0), 0);
    const metVolgers = rijen.filter((r) => r.volgers != null);
    const volgersNu = metVolgers.at(-1)?.volgers ?? null;
    const volgersToen = metVolgers.filter((r) => r.dag < van).at(-1)?.volgers ?? metVolgers[0]?.volgers ?? null;
    const laatsteDag = rijen.filter((r) => r.weergaven != null).at(-1)?.dag || null;
    return { weergaven: som(van, tot), ervoor: som(plusDagen(van, -dagen), plusDagen(van, -1)), volgersNu, volgersGroei: volgersNu != null && volgersToen != null ? volgersNu - volgersToen : null, laatsteDag };
  }
  // Dezelfde video op meerdere platforms samenvoegen.
  function perVideo(posts) {
    const groepen = {};
    for (const p of posts) (groepen[p.video_nr ? `v${p.video_nr}` : p.post_id] ||= []).push(p);
    return Object.values(groepen).map((g) => ({ posts: g, eerste: g[0], weergaven: g.reduce((s, p) => s + (p.weergaven || 0), 0) }));
  }
  function perSoort(posts) {
    const s = {};
    for (const v of perVideo(posts.filter((p) => p.gemeten))) {
      const k = v.eerste.soort || "onbekend";
      (s[k] ||= { aantal: 0, weergaven: 0 }).aantal++;
      s[k].weergaven += v.weergaven;
    }
    return Object.entries(s).map(([soort, x]) => ({ soort, aantal: x.aantal, gem: Math.round(x.weergaven / x.aantal) })).sort((a, b) => b.gem - a.gem);
  }
  const voet = (status) => (status
    ? `Cijfers opgehaald ${tijdNL(status.opgehaald)}. ${cfg.composioSleutel ? "De nieuwste video's zijn live (elk kwartier), volgers elk uur. Weergaven per dag komen van WoopSocial; de laatste dagen, die daar nog missen, zijn opgeteld uit de losse video's." : "WoopSocial ververst ongeveer één keer per dag."}`
    : "Nog geen cijfers opgehaald.");

  function blokPeriode({ acc, posts, titel }, van, tot, dagen) {
    const regels = [];
    for (const pf of platforms(acc, posts)) {
      const c = accountCijfers(acc, pf, van, tot, dagen);
      regels.push(`${NAAM[pf] || pf}: ${getal(c.weergaven)} weergaven${verschil(c.weergaven, c.ervoor)}, ${c.volgersNu == null ? "volgers onbekend" : meervoud(c.volgersNu, "volger", "volgers")}${c.volgersGroei ? ` (${c.volgersGroei > 0 ? "+" : ""}${c.volgersGroei})` : ""}${c.laatsteDag && c.laatsteDag < plusDagen(tot, -1) ? `. Accountcijfers t/m ${korteDag(c.laatsteDag)}` : ""}.`);
    }
    const inPeriode = posts.filter((p) => dagNL(p.geplaatst) >= van && dagNL(p.geplaatst) <= tot);
    const videos = perVideo(inPeriode).sort((a, b) => b.weergaven - a.weergaven);
    regels.push("", `${videos.length} video${videos.length === 1 ? "" : "'s"} geplaatst.`);
    if (videos.length) {
      regels.push("Top 3:");
      videos.slice(0, 3).forEach((v, i) => regels.push(`${i + 1}. ${naamVan(v.eerste, titel)}: ${getal(v.weergaven)} (${v.posts.map((p) => `${NAAM[p.platform] || p.platform} ${getal(p.weergaven)}`).join(", ")})`));
      const soorten = perSoort(inPeriode).filter((s) => s.soort !== "onbekend");
      if (soorten.length) regels.push("", `Beste soort: ${soorten[0].soort} (gemiddeld ${getal(soorten[0].gem)} weergaven per video).`);
      const pp = {};
      for (const p of inPeriode.filter((x) => x.gemeten)) (pp[p.platform] ||= []).push(p.weergaven || 0);
      regels.push(`Gemiddeld per video: ${Object.entries(pp).map(([pf, l]) => `${NAAM[pf] || pf} ${getal(Math.round(l.reduce((a, b) => a + b, 0) / l.length))}`).join(", ")}.`);
    }
    return regels;
  }

  async function overzicht(dagen = 7) {
    const d = await lees();
    const tot = dagNL();
    const van = plusDagen(tot, -(dagen - 1));
    return [`Statistieken laatste ${dagen} dagen (${korteDag(van)} t/m ${korteDag(tot)})`, "", ...blokPeriode(d, van, tot, dagen), "", voet(d.status)].join("\n");
  }

  // ---------- dag- en weekrapport: kort en met emoticons, goed leesbaar in Telegram ----------
  function videoRegels(v, i, titel) {
    const gemeten = v.posts.filter((p) => p.gemeten);
    const som = (k) => gemeten.reduce((s, p) => s + (p[k] || 0), 0);
    const c = [...v.posts].sort((a, b) => VOLGORDE.indexOf(a.platform) - VOLGORDE.indexOf(b.platform))
      .map((p) => `${ICOON[p.platform] || NAAM[p.platform] || p.platform} ${p.gemeten ? getal(p.weergaven) : "–"}`);
    if (gemeten.length) c.push(`❤️ ${getal(som("likes"))}`);
    // Reacties, shares en bewaard alleen als het er meer dan 0 zijn.
    for (const [icoon, k] of [["💬", "reacties"], ["🔁", "shares"], ["🔖", "saves"]]) if (som(k)) c.push(`${icoon} ${getal(som(k))}`);
    return [`${PLEK[i] || "▫️"} ${kort(naamVan(v.eerste, titel).replace(/^\d{2,3} /, ""))}`, `     ${c.join("   ")}`, ""];
  }
  // Alleen iets over het ophalen zeggen als de cijfers oud zijn.
  function oudeCijfers(status) {
    if (!status?.opgehaald) return ["⚠️ Nog geen cijfers opgehaald."];
    return Date.now() - new Date(status.opgehaald) > 3 * 3600e3 ? [`⚠️ Let op: deze cijfers zijn van ${tijdNL(status.opgehaald)}.`] : [];
  }

  async function dagrapport() {
    const d = await lees();
    const gisteren = plusDagen(dagNL(), -1);
    const videos = perVideo(d.posts.filter((p) => dagNL(p.geplaatst) === gisteren)).sort((a, b) => b.weergaven - a.weergaven);
    const datum = new Date(`${gisteren}T12:00:00Z`).toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
    const regels = [`📊 Dagrapport ${datum}`, ""];

    // Bovenaan: alle video's samen gisteren (weergaven op accountniveau).
    const gist = platforms(d.acc, d.posts)
      .map((pf) => ({ pf, n: d.acc.find((a) => a.platform === pf && a.dag === gisteren)?.weergaven }))
      .filter((x) => x.n != null).sort((a, b) => b.n - a.n);
    if (gist.length) {
      regels.push(`👀 Gisteren ${getal(gist.reduce((s, x) => s + x.n, 0))} keer bekeken`);
      for (const x of gist) regels.push(`${ICOON[x.pf] || "▫️"} ${NAAM[x.pf] || x.pf}: ${getal(x.n)}`);
      regels.push("");
    }

    if (!videos.length) regels.push("😴 Gisteren is er niets geplaatst.", "");
    else regels.push("🏆 Je video's (totaal tot nu toe)", "");
    videos.forEach((v, i) => regels.push(...videoRegels(v, i, d.titel)));

    const [eerste, tweede] = gist;
    if (tweede && eerste.n >= 100 && eerste.n >= 2 * tweede.n) regels.push(`💡 ${NAAM[eerste.pf] || eerste.pf} loopt nu veel beter dan ${NAAM[tweede.pf] || tweede.pf}.`);
    regels.push(...oudeCijfers(d.status));
    return regels.join("\n").trim();
  }

  async function weekrapport() {
    const d = await lees();
    const tot = plusDagen(dagNL(), -1);
    const van = plusDagen(tot, -6);
    const dm = (dag) => new Date(`${dag}T12:00:00Z`).toLocaleDateString("nl-NL", { day: "numeric", month: "short", timeZone: "UTC" });
    const regels = [`📊 Weekrapport ${dm(van)} t/m ${dm(tot)}`, ""];
    const trend = (nu, ervoor) => (!ervoor || nu === ervoor ? "" : ` ${nu > ervoor ? "📈" : "📉"} ${nu > ervoor ? "+" : ""}${Math.round(((nu - ervoor) / ervoor) * 100)}%`);

    const cijfers = platforms(d.acc, d.posts).map((pf) => ({ pf, ...accountCijfers(d.acc, pf, van, tot, 7) })).sort((a, b) => b.weergaven - a.weergaven);
    const som = (k) => cijfers.reduce((s, c) => s + c[k], 0);
    regels.push(`👀 ${getal(som("weergaven"))} keer bekeken${trend(som("weergaven"), som("ervoor"))}`);
    for (const c of cijfers) {
      const volgers = c.volgersNu == null ? "" : `   👥 ${meervoud(c.volgersNu, "volger", "volgers")}${c.volgersGroei ? ` (${c.volgersGroei > 0 ? "+" : ""}${c.volgersGroei})` : ""}`;
      regels.push(`${ICOON[c.pf] || "▫️"} ${NAAM[c.pf] || c.pf}: ${getal(c.weergaven)}${volgers}`);
      if (c.laatsteDag && c.laatsteDag < plusDagen(tot, -1)) regels.push(`     ⚠️ cijfers t/m ${korteDag(c.laatsteDag)}`);
    }

    const inPeriode = d.posts.filter((p) => dagNL(p.geplaatst) >= van && dagNL(p.geplaatst) <= tot);
    const videos = perVideo(inPeriode).sort((a, b) => b.weergaven - a.weergaven);
    regels.push("", videos.length ? `🎬 ${meervoud(videos.length, "video", "video's")} geplaatst` : "😴 Deze week is er niets geplaatst.", "");
    if (videos.length) {
      regels.push(videos.length > 3 ? "🏆 Top 3" : "🏆 Je video's", "");
      videos.slice(0, 3).forEach((v, i) => regels.push(...videoRegels(v, i, d.titel)));
      const beste = perSoort(inPeriode).find((s) => s.soort !== "onbekend");
      if (beste) regels.push(`💡 Beste soort: ${beste.soort} (gemiddeld ${getal(beste.gem)} keer bekeken)`);
    }
    regels.push(...oudeCijfers(d.status));
    return regels.join("\n").trim();
  }

  // Soort per videonummer (script in de studio, anders de mapnaam), voor live.mjs.
  async function soortKaart() {
    const scr = (await rest("scripts?select=nr,soort&nr=not.is.null&soort=not.is.null&order=id").catch(() => [])) || [];
    return { ...(cfg.out ? soortenUitMappen(cfg.out) : {}), ...Object.fromEntries(scr.map((s) => [s.nr, s.soort])) };
  }

  return { haalOp, vulDagenAan, bewaarFout, overzicht, dagrapport, weekrapport, soortKaart };
}
