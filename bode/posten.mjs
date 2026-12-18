// Posten via WoopSocial (fase 3). De bode roept planRonde() elke ronde aan.
//
// - nieuw      -> video uit de studio-opslag naar WoopSocial, post inplannen -> ingepland
// - annuleren  -> post uit WoopSocial halen (kan alleen zolang hij niet verstuurd wordt) -> geannuleerd
// - ingepland  -> nakijken: geplaatst? dan video op Online en melden; mislukt? melden
//
// Beveiligingen: alleen goedgekeurde video's met de goedgekeurde versie; nooit iets
// met een video die al online staat; nooit twee keer (de database staat maar één
// lopende inplanning per video toe, en de bode pakt een rij met een voorwaardelijke
// update voordat hij iets doet). Geen AI-label (besluit Blessing, 18 dec 2026).

const WOOP = "https://api.woopsocial.com/v1";
const PLATFORM = { tiktok: "TIKTOK", instagram: "INSTAGRAM" };
const NAAM = { tiktok: "TikTok", instagram: "Instagram" };

export function maakPoster({ cfg, rest, api, log, meld, droog }) {
  async function woop(pad, opties = {}) {
    const r = await fetch(WOOP + pad, {
      ...opties,
      headers: { Authorization: `Bearer ${cfg.woopSleutel}`, "Content-Type": "application/json", ...(opties.headers || {}) },
    });
    const tekst = await r.text();
    if (!r.ok) {
      const fout = new Error(`WoopSocial ${opties.method || "GET"} ${pad}: ${r.status} ${tekst.slice(0, 300)}`);
      fout.status = r.status;
      throw fout;
    }
    return tekst ? JSON.parse(tekst) : null;
  }

  let accounts = null;
  async function accountVoor(platform) {
    accounts ||= await woop("/social-accounts");
    const a = accounts.find((x) => x.platform === PLATFORM[platform] && x.status === "CONNECTED");
    if (!a) throw new Error(`Geen gekoppeld ${NAAM[platform]}-account in WoopSocial.`);
    return a;
  }

  const zet = (id, velden, voorwaarde = "") =>
    rest(`inplanningen?id=eq.${id}${voorwaarde}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ ...velden, bijgewerkt: new Date().toISOString() }),
    });

  const wanneer = (iso) =>
    new Date(iso).toLocaleString("nl-NL", { timeZone: "Europe/Amsterdam", weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

  function doelen(rij, account) {
    return rij.platforms.map((p) => {
      const a = account[p];
      if (p === "instagram") return { platform: "INSTAGRAM", socialAccountId: a.id, postType: "REEL", isAiGeneratedContent: false };
      const basis = {
        platform: "TIKTOK", socialAccountId: a.id, postType: "VIDEO", isAiGeneratedContent: false,
        allowComment: true, allowDuet: false, allowStitch: false, isYourBrand: false, isBrandedContent: false, autoAddMusic: false,
      };
      return rij.tiktok_modus === "inbox"
        ? { ...basis, postMode: "MEDIA_UPLOAD" }
        : { ...basis, postMode: "DIRECT_POST", privacyLevel: "PUBLIC_TO_EVERYONE" };
    });
  }

  // ---------- nieuw: inplannen ----------
  async function plan(rij) {
    // Eerst de rij pakken, zodat hij nooit twee keer wordt opgepakt.
    const gepakt = await zet(rij.id, { status: "bezig" }, "&status=eq.nieuw");
    if (!gepakt?.length) return;
    let postId = null; // gezet zodra WoopSocial de post heeft: daarna nooit meer "mislukt"
    try {
      const [v] = await rest(`videos?nr=eq.${rij.video_nr}&select=nr,titel,status,versie,video_pad`);
      if (!v) throw new Error("Video bestaat niet meer.");
      if (v.status === "online") throw new Error("Video staat al online. Niet opnieuw geplaatst.");
      if (v.status !== "goedgekeurd") throw new Error("Video is niet meer goedgekeurd.");
      if (v.versie !== rij.versie) throw new Error(`Er is een nieuwe versie (v${v.versie}). Keur die eerst goed en plan opnieuw in.`);
      if (new Date(rij.tijd) < new Date(Date.now() + 2 * 60000)) throw new Error("Het tijdstip is al voorbij (stond de laptop uit?). Plan opnieuw in.");
      const account = {};
      for (const p of rij.platforms) account[p] = await accountVoor(p);

      // Video rechtstreeks uit de studio-opslag laten ophalen: precies de goedgekeurde versie.
      const link = await api(`/storage/v1/object/sign/videos/${v.video_pad}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 3600 }),
      });
      const url = `${cfg.url}/storage/v1${link.signedURL}`;
      const { mediaId } = await woop("/media/imports", { method: "POST", body: JSON.stringify({ projectId: account[rij.platforms[0]].projectId, url }) });

      const post = {
        content: [{ text: rij.caption, media: [{ type: "MEDIA_LIBRARY", mediaId }] }],
        schedule: { type: "SCHEDULE_FOR_LATER", scheduledFor: new Date(rij.tijd).toISOString() },
        socialAccounts: doelen(rij, account),
        autoDeleteMediaAfterPublish: true,
      };
      const check = await woop("/posts/validate", { method: "POST", body: JSON.stringify(post) });
      if (!check.isValid) throw new Error(check.errors.map((e) => e.message).join(" "));
      postId = (await woop("/posts", { method: "POST", body: JSON.stringify(post) })).id;
      await zet(rij.id, { status: "ingepland", woop_post_id: postId, fout: null });
      log(`Video ${rij.video_nr} ingepland op ${rij.platforms.join(" en ")} voor ${rij.tijd} (WoopSocial ${postId}).`);
    } catch (err) {
      if (postId) {
        // De post staat al in WoopSocial. Blijf op "ingepland", anders kan hij opnieuw worden ingepland.
        log(`Video ${rij.video_nr}: post ${postId} staat in WoopSocial, maar bijwerken lukte niet: ${err.message}`);
        await zet(rij.id, { status: "ingepland", woop_post_id: postId }).catch((e) => log(`Kon post-id niet bewaren: ${e.message}`));
        return;
      }
      log(`Inplannen van video ${rij.video_nr} mislukt: ${err.message}`);
      await zet(rij.id, { status: "mislukt", fout: err.message.slice(0, 500) });
      await meld({ titel: `Inplannen van video ${rij.video_nr} lukte niet`, tekst: err.message.slice(0, 180), pad: `#/video/${rij.video_nr}` });
      return;
    }
    await meld({
      titel: `Video ${rij.video_nr} ingepland`,
      tekst: `${rij.platforms.map((p) => NAAM[p]).join(" en ")}, ${wanneer(rij.tijd)}.`,
      pad: `#/video/${rij.video_nr}`,
    }).catch((e) => log(`Melding lukte niet: ${e.message}`));
  }

  // ---------- annuleren ----------
  async function annuleer(rij) {
    try {
      if (rij.woop_post_id) await woop(`/posts/${rij.woop_post_id}`, { method: "DELETE" });
      await zet(rij.id, { status: "geannuleerd" }, "&status=eq.annuleren");
      log(`Inplanning van video ${rij.video_nr} geannuleerd.`);
      await meld({ titel: `Video ${rij.video_nr} niet meer ingepland`, tekst: "Hij is uit de planning gehaald.", pad: `#/video/${rij.video_nr}` });
    } catch (err) {
      if (err.status === 409) {
        // Wordt al verstuurd: niet meer te stoppen. Gewoon laten nakijken.
        await zet(rij.id, { status: "ingepland", fout: "Annuleren kon niet meer: de video werd al geplaatst." }, "&status=eq.annuleren");
        await meld({ titel: `Video ${rij.video_nr} kon niet meer geannuleerd worden`, tekst: "Hij werd al geplaatst.", pad: `#/video/${rij.video_nr}` });
      } else if (err.status === 404) {
        await zet(rij.id, { status: "geannuleerd" }, "&status=eq.annuleren");
      } else log(`Annuleren van video ${rij.video_nr} lukte niet: ${err.message}`);
    }
  }

  // ---------- nakijken ----------
  async function kijkNa(rij) {
    if (!rij.woop_post_id) return;
    const post = await woop(`/posts/${rij.woop_post_id}`);
    const delen = post.socialAccountPosts || [];
    if (delen.some((d) => d.deliveryStatus === "NOT_STARTED" || d.deliveryStatus === "SENDING")) return;
    const links = {};
    const fouten = [];
    for (const d of delen) {
      const p = d.platform === "TIKTOK" ? "tiktok" : "instagram";
      if (d.deliveryStatus === "PUBLISHED") links[p] = d.externalPostUrl || (p === "tiktok" && rij.tiktok_modus === "inbox" ? "inbox" : "");
      else fouten.push(`${NAAM[p]}: ${d.errorMessage || "onbekende fout"}`);
    }
    const geplaatst = Object.keys(links).length > 0;
    if (geplaatst) {
      // Ook bij een gedeeltelijke mislukking: op Online, zodat hij nooit dubbel geplaatst wordt.
      await rest(`videos?nr=eq.${rij.video_nr}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "online", bijgewerkt: new Date().toISOString() }),
      });
    }
    await zet(rij.id, { status: fouten.length ? "mislukt" : "geplaatst", links, fout: fouten.join(" ") || null }, "&status=eq.ingepland");
    log(`Video ${rij.video_nr}: ${geplaatst ? `geplaatst (${Object.keys(links).join(", ")})` : "niet geplaatst"}${fouten.length ? `; fouten: ${fouten.join(" ")}` : ""}`);
    const inbox = links.tiktok === "inbox";
    await meld({
      titel: fouten.length ? `Video ${rij.video_nr}: niet alles geplaatst`
        : inbox ? `Video ${rij.video_nr} staat klaar in je TikTok-inbox` : `Video ${rij.video_nr} staat online`,
      tekst: [
        geplaatst ? `Gelukt: ${Object.keys(links).map((p) => NAAM[p]).join(" en ")}.` : "",
        inbox ? "TikTok: open je TikTok-inbox, plak de caption en plaats hem." : "",
        fouten.join(" "),
      ].filter(Boolean).join(" ").slice(0, 220),
      pad: `#/video/${rij.video_nr}`,
    });
  }

  return async function planRonde() {
    if (!cfg.woopSleutel) return;
    const rijen = await rest("inplanningen?status=in.(nieuw,annuleren,ingepland)&select=*&order=id").catch((err) => {
      if (/PGRST205|42P01|404/.test(err.message)) return null; // fase 3 nog niet in de database
      throw err;
    });
    if (!rijen) return;
    if (droog) {
      for (const r of rijen) log(`(droog) Inplanning ${r.id}: video ${r.video_nr}, ${r.status}, ${r.platforms.join("+")}, ${r.tijd}`);
      return;
    }
    accounts = null;
    for (const r of rijen) {
      try {
        if (r.status === "nieuw") await plan(r);
        else if (r.status === "annuleren") await annuleer(r);
        else await kijkNa(r);
      } catch (err) {
        log(`Inplanning ${r.id} (video ${r.video_nr}): ${err.message}`);
      }
    }
  };
}
