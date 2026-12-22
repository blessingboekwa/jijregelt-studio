// Live cijfers van TikTok en Instagram via Composio Connect (elke 15 minuten). Alleen lezen:
// dit bestand post, plant of verwijdert nooit iets.
//
// WoopSocial (statistieken.mjs) blijft de bron voor de cijfers per dag en voor de
// koppeling met de studio. Dit bestand werkt daarbovenop de cijfers per video en
// het aantal volgers bij met wat TikTok en Instagram nu zelf laten zien.
// Een post wordt herkend aan zijn link (TikTok-video-id of Instagram-shortcode).

const MCP = "https://connect.composio.dev/mcp";
const TZ = "Europe/Amsterdam";
const dagNL = (d = new Date()) => new Date(d).toLocaleDateString("sv-SE", { timeZone: TZ });
const eersteRegel = (t) => String(t || "").split(/\r?\n/)[0].trim();
const schoon = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

// Welke studio-video hoort bij deze tekst? Eerst de eerste regel van de caption
// (TikTok plakt regels aan elkaar, dus: begint de tekst ermee), anders de titel.
function videoVoorTekst(tekst, vids) {
  const t = schoon(tekst);
  for (const v of vids) {
    const c = schoon(eersteRegel(v.caption));
    if (c.length >= 15 && t.startsWith(c)) return v.nr;
  }
  for (const v of vids) {
    const ti = schoon(v.titel);
    if (ti.length >= 15 && t.includes(ti)) return v.nr;
  }
  return null;
}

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
  // Composio Connect spreekt MCP (JSON-RPC over HTTP). De sleutel (ck_...) hoort bij het
  // Connect-account waarin TikTok en Instagram gekoppeld zijn.
  let sessie = null;
  let volgnr = 0;
  async function rpc(method, params, melding = false) {
    const koppen = { "x-consumer-api-key": cfg.composioSleutel, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    if (sessie) koppen["mcp-session-id"] = sessie;
    const r = await fetch(MCP, {
      method: "POST", headers: koppen,
      body: JSON.stringify(melding ? { jsonrpc: "2.0", method, params } : { jsonrpc: "2.0", id: ++volgnr, method, params }),
    });
    sessie = r.headers.get("mcp-session-id") || sessie;
    const tekst = await r.text();
    if (!r.ok) throw new Error(`Composio ${method}: ${r.status} ${tekst.replaceAll(cfg.composioSleutel, "<sleutel>").slice(0, 200)}`);
    if (melding) return null;
    const data = (r.headers.get("content-type") || "").includes("event-stream")
      ? tekst.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5)).pop()
      : tekst;
    const j = JSON.parse(data);
    if (j.error) throw new Error(`Composio ${method}: ${j.error.message || "fout"}`);
    return j.result;
  }
  async function verbind() {
    sessie = null;
    await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "jrt-studio-bode", version: "1" } });
    await rpc("notifications/initialized", {}, true);
  }
  // Eén Composio-tool uitvoeren; geeft het data-deel van het antwoord terug.
  async function voer(slug, _account, args) {
    const res = await rpc("tools/call", {
      name: "COMPOSIO_MULTI_EXECUTE_TOOL",
      arguments: { tools: [{ tool_slug: slug, arguments: args }], sync_response_to_workbench: false, thought: "Statistieken lezen voor de studio" },
    });
    const tekst = res?.content?.find((c) => c.type === "text")?.text || "{}";
    const antwoord = JSON.parse(tekst)?.data?.results?.[0]?.response;
    if (!antwoord || antwoord.successful === false) throw new Error(`${slug}: ${String(antwoord?.error || tekst).slice(0, 200)}`);
    return antwoord.data;
  }
  async function accounts() {
    await verbind();
    return { tiktok: { naam: "tiktok" }, instagram: { naam: "instagram" } };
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
    const vids = (await rest("videos?select=nr,titel,caption")) || [];

    const rijen = [];
    for (const deel of delen) {
      for (const p of deel.posts) {
        if (!p.geplaatst) continue;
        const b = perSleutel[p.sleutel];
        const nr = b?.video_nr || videoVoorTekst(p.tekst, vids);
        const eigen = !b || /^(tt|ig)_/.test(b.id); // niet via WoopSocial geplaatst
        rijen.push({
          id: b?.id || `${p.platform === "tiktok" ? "tt" : "ig"}_${p.id_extern}`,
          // Zelfde video op TikTok en Instagram samen laten tellen: via het videonummer, anders de begintekst.
          post_id: eigen ? (nr ? `video_${nr}` : `tekst_${schoon(p.tekst).slice(0, 40)}`) : undefined,
          nieuw: !b,
          platform: p.platform, video_nr: nr, soort: b?.soort || soortVan(nr),
          tekst: p.tekst.slice(0, 2200), url: p.url, geplaatst: p.geplaatst,
          weergaven: p.weergaven, likes: p.likes, reacties: p.reacties, shares: p.shares, saves: p.saves,
          gemeten: nu, opgehaald: nu,
        });
      }
    }
    // Bestaande rijen: alleen de cijfers bijwerken. Nieuwe rijen (niet via WoopSocial geplaatst): toevoegen.
    const nieuw = rijen.filter((r) => r.nieuw).map(({ nieuw: _, ...r }) => r);
    const oud = rijen.filter((r) => !r.nieuw).map(({ nieuw: _, post_id, ...r }) => (post_id === undefined ? r : { ...r, post_id }));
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
