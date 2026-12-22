// Live cijfers van TikTok en Instagram via Composio Connect (elk kwartier). Alleen lezen:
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
const NAAM = { tiktok: "TikTok", instagram: "Instagram" };
// Composio stuurt een lang antwoord (boven ongeveer 35.000 tekens, bij TikTok 14 video's) alleen
// ingekort terug. Daarom kleine pagina's. Gratis mogen er 10.000 verzoeken per maand, dus elk kwartier
// alleen de nieuwste video's, elk uur de volgers en twee keer per dag alle video's (oude groeien
// nauwelijks). Ook met 100 video's en een laptop die altijd aanstaat, blijft dat rond de 8.000.
const PER_PAGINA = { tiktok: 10, instagram: 20 };
const ALLES_ELKE = 12 * 60 * 60 * 1000;
const VOLGERS_ELKE = 60 * 60 * 1000;
// In hetzelfde Composio-account staan ook de muziekaccounts van Blessing (Visualizer studio). Deze studio
// leest alleen haar eigen accounts, herkend aan de naam. Niet gevonden is een fout, nooit een ander account.
const EIGEN_NAAM = /^jijregelt/;
// Posts die dit bestand zelf toevoegt (WoopSocial kende ze nog niet) krijgen een id met tt_ of ig_.
export const EIGEN_ID = /^(tt|ig)_/;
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
  async function voer(slug, account, args) {
    const res = await rpc("tools/call", {
      name: "COMPOSIO_MULTI_EXECUTE_TOOL",
      arguments: { tools: [{ tool_slug: slug, arguments: args, account }], sync_response_to_workbench: false, thought: "Statistieken lezen voor de studio" },
    });
    const tekst = res?.content?.find((c) => c.type === "text")?.text || "{}";
    const uitslag = JSON.parse(tekst)?.data?.results?.[0];
    const antwoord = uitslag?.response;
    if (!antwoord || antwoord.successful === false) throw new Error(`${slug}: ${String(antwoord?.error || uitslag?.error || tekst).slice(0, 200)}`);
    if (antwoord.data === undefined && antwoord.data_preview !== undefined) throw Object.assign(new Error(`${slug}: het antwoord was te lang en kwam ingekort terug`), { ingekort: true });
    return antwoord.data;
  }
  // Eén pagina ophalen. Kwam die ingekort terug, dan opnieuw met de helft.
  async function haalPagina(slug, account, per, maakArgs) {
    for (;;) {
      try {
        return { d: await voer(slug, account, maakArgs(per)), per };
      } catch (err) {
        if (!err.ingekort || per <= 1) throw err;
        per = Math.ceil(per / 2);
      }
    }
  }
  // Welke accounts zijn van deze studio? Twee keer per dag opnieuw kijken, en na een fout.
  let eigen = null;
  let eigenOp = 0;
  async function accounts() {
    await verbind();
    if (eigen && Date.now() - eigenOp < ALLES_ELKE) return eigen;
    const res = await rpc("tools/call", {
      name: "COMPOSIO_MANAGE_CONNECTIONS",
      arguments: { toolkits: Object.keys(NAAM).map((name) => ({ name, action: "list" })) },
    });
    const lijst = JSON.parse(res?.content?.find((c) => c.type === "text")?.text || "{}")?.data?.results || {};
    const isEigen = (a) => ["username", "display_name"].some((k) => EIGEN_NAAM.test(schoon(zoek(a.user_info, k)).replaceAll(" ", "")));
    eigen = Object.fromEntries(Object.keys(NAAM).map((pf) => [pf, (lijst[pf]?.accounts || []).find((a) => a.status === "active" && isEigen(a))?.id || null]));
    eigenOp = Date.now();
    return eigen;
  }

  async function tiktok(account, alles, metVolgers) {
    const videos = [];
    let cursor;
    let per = PER_PAGINA.tiktok;
    for (let pagina = 0; pagina < 50; pagina++) {
      let d;
      ({ d, per } = await haalPagina("TIKTOK_LIST_VIDEOS", account, per, (n) => ({ max_count: n, ...(cursor ? { cursor } : {}) })));
      const lijst = zoek(d, "videos") || [];
      videos.push(...lijst);
      cursor = zoek(d, "cursor");
      const oud = lijst.at(-1)?.create_time && lijst.at(-1).create_time * 1000 < Date.now() - 365 * 864e5;
      if (!alles || !zoek(d, "has_more") || !cursor || oud || !lijst.length) break;
    }
    const stats = metVolgers ? await voer("TIKTOK_GET_USER_STATS", account, { fields: ["follower_count"] }).catch(() => null) : null;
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

  async function instagram(account, alles, metVolgers) {
    const velden = "id,caption,permalink,timestamp,media_product_type,like_count,comments_count,insights.metric(views,saved,shares)";
    const media = [];
    let after;
    let per = PER_PAGINA.instagram;
    for (let pagina = 0; pagina < 30; pagina++) {
      let d;
      ({ d, per } = await haalPagina("INSTAGRAM_GET_IG_USER_MEDIA", account, per, (n) => ({ ig_user_id: "me", limit: n, fields: velden, ...(after ? { after } : {}) })));
      const lijst = Array.isArray(d?.data) ? d.data : zoek(d, "data") || [];
      media.push(...lijst);
      after = d?.paging?.next ? d?.paging?.cursors?.after : null;
      if (!alles || !after || !lijst.length) break;
    }
    const info = metVolgers ? await voer("INSTAGRAM_GET_USER_INFO", account, { ig_user_id: "me", fields: "followers_count" }).catch(() => null) : null;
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

  // Per platform: wanneer voor het laatst alle video's en de volgers zijn opgehaald.
  const allesOp = {};
  const volgersOp = {};
  async function haalLive() {
    if (!cfg.composioSleutel) throw new Error("COMPOSIO_API_KEY ontbreekt in bode/.env.");
    const acc = await accounts();
    const nu = new Date().toISOString();
    const vandaag = dagNL();
    const delen = [];
    const fouten = [];
    for (const [pf, f] of [["tiktok", tiktok], ["instagram", instagram]]) {
      if (!acc[pf]) {
        fouten.push(`Het ${NAAM[pf]}-account van Jij regelt 't is niet gevonden in Composio.`);
        eigen = null;
        continue;
      }
      const alles = Date.now() - (allesOp[pf] || 0) >= ALLES_ELKE;
      try {
        const deel = await f(acc[pf], alles, Date.now() - (volgersOp[pf] || 0) >= VOLGERS_ELKE);
        delen.push({ pf, ...deel });
        if (alles && deel.posts.length) allesOp[pf] = Date.now();
        if (deel.volgers != null) volgersOp[pf] = Date.now();
      } catch (err) {
        fouten.push(`${pf}: ${err.message}`);
        eigen = null;
      }
    }

    // Bestaande posts herkennen aan hun link. Staat een post er dubbel in, dan telt de rij van WoopSocial.
    const bestaand = (await rest("stat_posts?select=id,post_id,platform,url,video_nr,soort,geplaatst,gemeten")) || [];
    const perSleutel = Object.fromEntries([...bestaand].sort((a, b) => EIGEN_ID.test(b.id) - EIGEN_ID.test(a.id)).map((b) => [postSleutel(b.url), b]).filter(([k]) => k));
    // WoopSocial weet de link soms pas later: dan zelfde video, zelfde platform en rond dezelfde tijd geplaatst.
    const zonderLink = bestaand.filter((b) => !postSleutel(b.url));
    // Een lege lijst terwijl er wel video's zijn, is een storing en geen nul.
    for (const d of delen) if (!d.posts.length && bestaand.some((b) => b.platform === d.pf && b.gemeten)) fouten.push(`${NAAM[d.pf]} gaf een lege lijst met video's terug.`);
    const vids = (await rest("videos?select=nr,titel,caption")) || [];

    const rijen = [];
    for (const deel of delen) {
      for (const p of deel.posts) {
        if (!p.geplaatst) continue;
        const gok = videoVoorTekst(p.tekst, vids);
        const b = perSleutel[p.sleutel] || (gok && zonderLink.find((x) => x.platform === p.platform && x.video_nr === gok && Math.abs(Date.parse(x.geplaatst) - Date.parse(p.geplaatst)) < 3 * 36e5)) || null;
        const nr = b?.video_nr || gok;
        const eigen = !b || /^(video|tekst)_/.test(b.post_id || ""); // (nog) niet bekend bij WoopSocial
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
