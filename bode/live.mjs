// Live cijfers van TikTok en Instagram via Composio (elke 15 minuten). Alleen lezen:
// dit bestand post, plant of verwijdert nooit iets.
//
// WoopSocial (statistieken.mjs) blijft de bron voor de cijfers per dag en voor de
// koppeling met de studio. Dit bestand werkt daarbovenop de cijfers per video en
// het aantal volgers bij met wat TikTok en Instagram nu zelf laten zien.
// Een post wordt herkend aan zijn link (TikTok-video-id of Instagram-shortcode).

const COMPOSIO = "https://backend.composio.dev/api/v3";
const TZ = "Europe/Amsterdam";
const dagNL = (d = new Date()) => new Date(d).toLocaleDateString("sv-SE", { timeZone: TZ });
const eersteRegel = (t) => String(t || "").split(/\r?\n/)[0].trim();

// Sleutel van een post uit zijn link: "tiktok:7721691177149304103" of "instagram:DhNL-HIQ4ra".
export function postSleutel(url) {
  const s = String(url || "");
  let m = s.match(/tiktok\.com\/.*\/video\/(\d+)/);
  if (m) return `tiktok:${m[1]}`;
  m = s.match(/instagram\.com\/(?:reel|p|tv)\/([A-Za-z0-9_-]+)/);
  return m ? `instagram:${m[1]}` : null;
}

// Zoek een veld ergens in een antwoord (de vorm verschilt per tool en versie).
function zoek(obj, sleutel, diepte = 0) {
  if (!obj || typeof obj !== "object" || diepte > 6) return undefined;
  if (sleutel in obj) return obj[sleutel];
  for (const v of Object.values(obj)) {
    const r = zoek(v, sleutel, diepte + 1);
    if (r !== undefined) return r;
  }
  return undefined;
}

export function maakLive({ cfg, rest, log, droog, soortVan = () => null }) {
  async function composio(pad, opties = {}) {
    const r = await fetch(COMPOSIO + pad, {
      ...opties,
      headers: { "x-api-key": cfg.composioSleutel, "Content-Type": "application/json", ...(opties.headers || {}) },
    });
    const tekst = await r.text();
    if (!r.ok) throw new Error(`Composio ${opties.method || "GET"} ${pad.split("?")[0]}: ${r.status} ${tekst.slice(0, 200)}`);
    return tekst ? JSON.parse(tekst) : null;
  }
  async function voer(slug, account, args) {
    const r = await composio(`/tools/execute/${slug}`, {
      method: "POST",
      body: JSON.stringify({ connected_account_id: account.id, user_id: account.user_id, arguments: args }),
    });
    if (r?.successful === false) throw new Error(`${slug}: ${String(r.error || "mislukt").slice(0, 200)}`);
    return r?.data;
  }
  async function accounts() {
    const r = await composio("/connected_accounts?toolkit_slugs=tiktok,instagram&statuses=ACTIVE&limit=50");
    const lijst = r?.items || r?.data || [];
    const kies = (slug) => lijst.find((a) => (a.toolkit?.slug || a.toolkit_slug || a.appName || "").toLowerCase() === slug);
    return { tiktok: kies("tiktok"), instagram: kies("instagram") };
  }

  async function tiktok(account) {
    const videos = [];
    let cursor;
    for (let pagina = 0; pagina < 10; pagina++) {
      const d = await voer("TIKTOK_LIST_VIDEOS", account, { max_count: 20, ...(cursor ? { cursor } : {}) });
      const lijst = zoek(d, "videos") || [];
      videos.push(...lijst);
      cursor = zoek(d, "cursor");
      const oud = lijst.at(-1)?.create_time && lijst.at(-1).create_time * 1000 < Date.now() - 365 * 864e5;
      if (!zoek(d, "has_more") || !cursor || oud || !lijst.length) break;
    }
    const stats = await voer("TIKTOK_GET_USER_STATS", account, { fields: ["follower_count"] }).catch(() => null);
    return {
      volgers: zoek(stats, "follower_count") ?? null,
      posts: videos.map((v) => ({
        sleutel: `tiktok:${v.id}`, platform: "tiktok", id_extern: String(v.id),
        url: v.share_url ? v.share_url.split("?")[0] : `https://www.tiktok.com/video/${v.id}`,
        tekst: v.video_description || v.title || "", geplaatst: v.create_time ? new Date(v.create_time * 1000).toISOString() : null,
        weergaven: v.view_count ?? null, likes: v.like_count ?? null, reacties: v.comment_count ?? null, shares: v.share_count ?? null, saves: null,
      })),
    };
  }

  async function instagram(account) {
    const velden = "id,caption,permalink,timestamp,media_product_type,like_count,comments_count,insights.metric(views,saved,shares)";
    const media = [];
    let after;
    for (let pagina = 0; pagina < 5; pagina++) {
      const d = await voer("INSTAGRAM_GET_IG_USER_MEDIA", account, { ig_user_id: "me", limit: 50, fields: velden, ...(after ? { after } : {}) });
      const lijst = Array.isArray(d?.data) ? d.data : zoek(d, "data") || [];
      media.push(...lijst);
      after = d?.paging?.next ? d?.paging?.cursors?.after : null;
      if (!after || !lijst.length) break;
    }
    const info = await voer("INSTAGRAM_GET_USER_INFO", account, { ig_user_id: "me", fields: "followers_count" }).catch(() => null);
    const metriek = (m, naam) => m.insights?.data?.find((x) => x.name === naam)?.values?.[0]?.value ?? null;
    return {
      volgers: zoek(info, "followers_count") ?? null,
      posts: media.map((m) => ({
        sleutel: postSleutel(m.permalink), platform: "instagram", id_extern: String(m.id),
        url: m.permalink, tekst: m.caption || "", geplaatst: m.timestamp ? new Date(m.timestamp).toISOString() : null,
        weergaven: metriek(m, "views"), likes: m.like_count ?? null, reacties: m.comments_count ?? null, shares: metriek(m, "shares"), saves: metriek(m, "saved"),
      })).filter((p) => p.sleutel),
    };
  }

  async function haalLive() {
    if (!cfg.composioSleutel) throw new Error("COMPOSIO_API_KEY ontbreekt in bode/.env.");
    const acc = await accounts();
    if (!acc.tiktok && !acc.instagram) throw new Error("Geen actieve TikTok- of Instagram-koppeling in Composio voor deze sleutel.");
    const nu = new Date().toISOString();
    const vandaag = dagNL();
    const delen = [];
    const fouten = [];
    for (const [pf, f] of [["tiktok", tiktok], ["instagram", instagram]]) {
      if (!acc[pf]) continue;
      try {
        delen.push({ pf, ...(await f(acc[pf])) });
      } catch (err) {
        fouten.push(`${pf}: ${err.message}`);
      }
    }

    // Bestaande posts (van WoopSocial) herkennen aan hun link.
    const bestaand = (await rest("stat_posts?select=id,url,video_nr,soort")) || [];
    const perSleutel = Object.fromEntries(bestaand.map((b) => [postSleutel(b.url), b]).filter(([k]) => k));
    const vids = (await rest("videos?select=nr,caption")) || [];
    const videoVanCaption = Object.fromEntries(vids.filter((v) => eersteRegel(v.caption)).map((v) => [eersteRegel(v.caption), v.nr]));

    const rijen = [];
    for (const deel of delen) {
      for (const p of deel.posts) {
        if (!p.geplaatst) continue;
        const b = perSleutel[p.sleutel];
        const nr = b?.video_nr || videoVanCaption[eersteRegel(p.tekst)] || null;
        rijen.push({
          id: b?.id || `${p.platform === "tiktok" ? "tt" : "ig"}_${p.id_extern}`,
          post_id: b ? undefined : `${p.platform}_${p.id_extern}`,
          platform: p.platform, video_nr: nr, soort: b?.soort || soortVan(nr),
          tekst: p.tekst.slice(0, 2200), url: p.url, geplaatst: p.geplaatst,
          weergaven: p.weergaven, likes: p.likes, reacties: p.reacties, shares: p.shares, saves: p.saves,
          gemeten: nu, opgehaald: nu,
        });
      }
    }
    // Bestaande rijen: alleen de cijfers bijwerken. Nieuwe rijen (niet via WoopSocial geplaatst): toevoegen.
    const nieuw = rijen.filter((r) => r.post_id !== undefined);
    const oud = rijen.filter((r) => r.post_id === undefined).map(({ post_id, ...r }) => r);
    const upsert = (tabel, lijst) =>
      lijst.length && !droog
        ? rest(tabel, { method: "POST", headers: { "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" }, body: JSON.stringify(lijst) })
        : null;
    for (const r of oud) {
      if (droog) continue;
      const { id, platform, ...velden } = r;
      await rest(`stat_posts?id=eq.${encodeURIComponent(id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(velden) });
    }
    await upsert("stat_posts", nieuw);
    await upsert("stat_posts_dag", rijen.map((r) => ({ id: r.id, dag: vandaag, weergaven: r.weergaven, likes: r.likes, reacties: r.reacties, shares: r.shares, saves: r.saves })));

    // Volgers van vandaag: alleen die kolom bijwerken, de rest van de dag laten staan.
    const volgers = delen.filter((d) => d.volgers != null).map((d) => ({ platform: d.pf, dag: vandaag, volgers: d.volgers }));
    await upsert("stat_accounts", volgers);
    await upsert("stat_status", [{ id: 1, opgehaald: nu, fout: fouten.join(" ").slice(0, 300) || null }]);

    log(`${droog ? "(droog) " : ""}Live opgehaald: ${delen.map((d) => `${d.pf} ${d.posts.length} posts${d.volgers != null ? `, ${d.volgers} volgers` : ""}`).join("; ") || "niets"}${nieuw.length ? ` (${nieuw.length} nieuw)` : ""}${fouten.length ? `. Fouten: ${fouten.join(" ")}` : ""}.`);
    if (fouten.length && !delen.length) throw new Error(fouten.join(" "));
    return { posts: rijen.length, nieuw: nieuw.length };
  }

  return { haalLive };
}
