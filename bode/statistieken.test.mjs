// Tests voor de cijfers: live.mjs (Composio) en statistieken.mjs (WoopSocial), zonder netwerk en zonder
// echte database. Draaien: node --test bode/statistieken.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { maakStatistieken, groeiPerDag } from "./statistieken.mjs";
import { maakLive } from "./live.mjs";

const NU = Date.parse("2026-12-22T18:00:00Z");
const TELLERS = ["weergaven", "likes", "reacties", "shares", "saves"];
const KOLOMMEN = {
  stat_accounts: ["platform", "dag", "volgers", ...TELLERS, "opgehaald"],
  stat_posts: ["id", "post_id", "platform", "video_nr", "soort", "tekst", "url", "geplaatst", ...TELLERS, "gemeten", "opgehaald"],
  stat_posts_dag: ["id", "dag", ...TELLERS],
  stat_status: ["id", "opgehaald", "fout"],
};
const SLEUTEL = { stat_accounts: ["platform", "dag"], stat_posts: ["id"], stat_posts_dag: ["id", "dag"], stat_status: ["id"] };

// Kleine nagebouwde database die zich gedraagt als Supabase: onbekende kolommen geven een fout,
// samenvoegen raakt alleen de meegestuurde kolommen en een verwijderde post neemt zijn dagen mee.
function nepDb(begin = {}) {
  const db = { stat_accounts: [], stat_posts: [], stat_posts_dag: [], stat_status: [{ id: 1, fout: null }], videos: [], scripts: [], inplanningen: [], ...begin };
  const rest = async (pad, o = {}) => {
    const [tabel, vraag = ""] = pad.split("?");
    const q = [...new URLSearchParams(vraag)];
    const v = Object.fromEntries(q);
    const goed = (k) => assert.ok(!KOLOMMEN[tabel] || KOLOMMEN[tabel].includes(k), `kolom ${k} bestaat niet in ${tabel}`);
    const past = (r) => q.filter(([k]) => !["select", "order", "limit", "offset"].includes(k)).every(([k, w]) => {
      goed(k);
      if (w === "not.is.null") return r[k] != null;
      if (w.startsWith("eq.")) return String(r[k]) === w.slice(3);
      if (w.startsWith("gte.")) return r[k] >= w.slice(4);
      if (w.startsWith("in.(")) return w.slice(4, -1).split(",").includes(String(r[k]));
      throw new Error(`filter niet nagebouwd: ${k}=${w}`);
    });
    if (!o.method) {
      let uit = db[tabel].filter(past);
      for (const s of (v.order || "").split(",").filter(Boolean).reverse()) {
        const [k, richting] = s.split(".");
        uit = [...uit].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (richting === "desc" ? -1 : 1));
      }
      const van = Number(v.offset || 0);
      uit = uit.slice(van, van + Math.min(1000, Number(v.limit || 1000)));
      if (!v.select || v.select === "*") return structuredClone(uit);
      const velden = v.select.split(",");
      velden.forEach(goed);
      return uit.map((r) => Object.fromEntries(velden.map((k) => [k, r[k] ?? null])));
    }
    if (o.method === "DELETE") {
      const weg = db[tabel].filter(past);
      db[tabel] = db[tabel].filter((r) => !weg.includes(r));
      if (tabel === "stat_posts") db.stat_posts_dag = db.stat_posts_dag.filter((d) => !weg.some((r) => r.id === d.id));
      return null;
    }
    const body = JSON.parse(o.body);
    if (o.method === "PATCH") {
      Object.keys(body).forEach(goed);
      db[tabel].filter(past).forEach((r) => Object.assign(r, body));
      return null;
    }
    const kolommen = JSON.stringify(Object.keys(body[0]).sort());
    for (const rij of body) {
      Object.keys(rij).forEach(goed);
      assert.equal(JSON.stringify(Object.keys(rij).sort()), kolommen, "Supabase wil in één keer overal dezelfde kolommen");
      const oud = db[tabel].find((r) => SLEUTEL[tabel].every((k) => r[k] === rij[k]));
      if (oud) Object.assign(oud, rij);
      else db[tabel].push({ ...rij });
    }
    return null;
  };
  return { db, rest };
}

// TikTok-video zoals Composio hem geeft (met alle lange links erbij ongeveer 2600 tekens).
const video = (i, weergaven, uurTerug, tekst = `Video nummer ${i} met een eigen begin`, vulling = 2300) => ({
  id: String(7700000000000000000n + BigInt(i)), create_time: Math.floor((NU - uurTerug * 36e5) / 1000), video_description: tekst,
  share_url: `https://www.tiktok.com/@jijregelthet/video/${7700000000000000000n + BigInt(i)}?utm_campaign=x`,
  view_count: weergaven, like_count: 1, comment_count: 0, share_count: 0, embed_html: "x".repeat(vulling),
});
const link = (i) => `https://www.tiktok.com/@jijregelthet/video/${7700000000000000000n + BigInt(i)}`;

// Nagebouwd internet: Composio (kort lange antwoorden in, net als het echte) en WoopSocial.
function nepNet(t, { videos = [], media = [], woopPosts = [], woopDagen = {} } = {}) {
  const stand = { videos, media, woopPosts, woopDagen, vragen: [], gebruikt: new Set(), gekoppeld: {
    tiktok: [{ id: "tiktok_muziek", alias: "muziek", status: "active", is_default: true, user_info: { data: { user: { display_name: "Blessing Boekwa" } } } }, { id: "tiktok_jrt", status: "active", user_info: { data: { user: { display_name: "Jij Regel ‘t" } } } }],
    instagram: [{ id: "instagram_muziek", alias: "muziek", status: "active", is_default: true, user_info: { username: "blessing.boekwa" } }, { id: "instagram_jrt", status: "active", user_info: { username: "jijregelthet" } }],
  } };
  const echt = globalThis.fetch;
  t.after(() => { globalThis.fetch = echt; });
  const json = (o) => ({ ok: true, status: 200, headers: new Headers({ "content-type": "application/json" }), text: async () => JSON.stringify(o) });
  globalThis.fetch = async (url, o = {}) => {
    const u = new URL(url);
    if (u.host === "api.woopsocial.com") {
      if (u.pathname === "/v1/social-accounts") return json([{ id: "a1", platform: "TIKTOK", status: "CONNECTED" }]);
      if (u.pathname.endsWith("/a1/analytics")) return json({ metrics: { views: { points: Object.entries(stand.woopDagen).map(([date, value]) => ({ date, value })) }, likes: { points: Object.keys(stand.woopDagen).map((date) => ({ date, value: 0 })) } } });
      return json({ socialAccountPosts: stand.woopPosts });
    }
    assert.equal(u.host, "connect.composio.dev");
    const b = JSON.parse(o.body);
    if (b.method !== "tools/call") return json({ result: {} });
    if (b.params.name === "COMPOSIO_MANAGE_CONNECTIONS") {
      assert.ok(b.params.arguments.toolkits.every((x) => x.action === "list"), "alleen kijken, nooit koppelen of verwijderen");
      const results = Object.fromEntries(b.params.arguments.toolkits.map(({ name }) => [name, { accounts: stand.gekoppeld[name] }]));
      return json({ result: { content: [{ type: "text", text: JSON.stringify({ successful: true, data: { results } }) }] } });
    }
    const { tool_slug: slug, arguments: a, account } = b.params.arguments.tools[0];
    stand.gebruikt.add(account);
    stand.vragen.push([slug, a]);
    let data;
    if (slug === "TIKTOK_LIST_VIDEOS") {
      const rest = stand.videos.filter((v) => !a.cursor || v.create_time * 1000 < a.cursor);
      const deel = rest.slice(0, a.max_count);
      data = { data: { videos: deel, has_more: rest.length > deel.length, cursor: deel.at(-1)?.create_time * 1000 || 0 }, error: { code: "ok" } };
    } else if (slug === "TIKTOK_GET_USER_STATS") data = { data: { user: { follower_count: 2 } } };
    else if (slug === "INSTAGRAM_GET_USER_INFO") data = { followers_count: 1 };
    else {
      const van = Number(a.after || 0);
      data = { data: stand.media.slice(van, van + a.limit), paging: stand.media.length > van + a.limit ? { next: "ja", cursors: { after: String(van + a.limit) } } : {} };
    }
    const kort = JSON.stringify(data).length > 35000;
    const response = kort ? { successful: true, data_preview: { data: { videos: [stand.videos[0], "...13 more items"] } }, structure_info: {} } : { successful: true, data };
    return json({ result: { content: [{ type: "text", text: JSON.stringify({ successful: true, data: { results: [{ response }] } }) }] } });
  };
  return stand;
}
function opzet(t, net, begin) {
  t.mock.timers.enable({ apis: ["Date"], now: NU });
  const stand = nepNet(t, net), logs = [];
  const { db, rest } = nepDb(begin);
  const cfg = { woopSleutel: "w", composioSleutel: "c", out: null }, log = (m) => logs.push(m);
  return { stand, db, logs, stats: maakStatistieken({ cfg, rest, log }), live: maakLive({ cfg, rest, log }) };
}
const tiktok = (db) => db.stat_posts.filter((p) => p.platform === "tiktok");
const lijsten = (stand) => stand.vragen.filter(([s]) => s === "TIKTOK_LIST_VIDEOS").map(([, a]) => a.max_count);
const dagen = (db, van, tot = "2026-12-22") => Object.fromEntries(db.stat_accounts.filter((a) => a.platform === "tiktok" && a.dag >= van && a.dag <= tot).sort((a, b) => (a.dag < b.dag ? -1 : 1)).map((a) => [a.dag, a.weergaven]));

test("meer dan 13 TikTok-video's komen allemaal binnen, in kleine pagina's", async (t) => {
  const { stand, db, live } = opzet(t, { videos: Array.from({ length: 34 }, (_, i) => video(i, 100 + i, 1 + i * 5)) });
  await live.haalLive();
  assert.equal(tiktok(db).length, 34);
  assert.equal(tiktok(db).find((p) => p.url === link(33)).weergaven, 133);
  assert.deepEqual(lijsten(stand), [10, 10, 10, 10]);
  assert.equal(db.stat_status[0].fout, null);
});

test("alleen de eigen accounts, ook als de muziekaccounts het standaardaccount zijn", async (t) => {
  const { stand, live } = opzet(t, { videos: [video(1, 10, 5)] });
  await live.haalLive();
  assert.deepEqual([...stand.gebruikt].sort(), ["instagram_jrt", "tiktok_jrt"]);
});

test("is het eigen account weg, dan een fout en geen cijfers van de muziek", async (t) => {
  const { stand, db, live } = opzet(t, { videos: [video(1, 10, 5)] });
  stand.gekoppeld.tiktok.pop();
  await live.haalLive();
  assert.equal(tiktok(db).length, 0);
  assert.match(db.stat_status[0].fout, /TikTok-account van Jij regelt 't is niet gevonden/);
  stand.gekoppeld.instagram.pop();
  await assert.rejects(live.haalLive(), /niet gevonden/);
  assert.ok(!stand.gebruikt.has("tiktok_muziek") && !stand.gebruikt.has("instagram_muziek"));
});

test("komt een antwoord toch ingekort terug, dan met een kleinere pagina opnieuw", async (t) => {
  const { stand, db, live } = opzet(t, { videos: Array.from({ length: 12 }, (_, i) => video(i, 50, 1 + i, undefined, 6000)) });
  await live.haalLive();
  assert.equal(tiktok(db).length, 12);
  assert.deepEqual(lijsten(stand), [10, 5, 5, 5]);
});

test("elk kwartier de nieuwste video's, elk uur de volgers, na 12 uur weer alles", async (t) => {
  const { stand, live } = opzet(t, { videos: Array.from({ length: 25 }, (_, i) => video(i, 10, 1 + i)) });
  const volgers = () => stand.vragen.filter(([s]) => s === "TIKTOK_GET_USER_STATS").length;
  const na = async (minuten) => { t.mock.timers.setTime(NU + minuten * 6e4); await live.haalLive(); return [lijsten(stand).length, volgers()]; };
  assert.deepEqual(await na(0), [3, 1]);
  assert.deepEqual(await na(15), [4, 1]);
  assert.deepEqual(await na(61), [5, 2]);
  assert.deepEqual(await na(721), [8, 3]);
});

test("een lege lijst terwijl er wel video's zijn, is een storing en geen nul", async (t) => {
  const { stand, db, live, logs } = opzet(t, { videos: [video(1, 182, 5)] });
  await live.haalLive();
  stand.videos = [];
  await live.haalLive();
  assert.match(db.stat_status[0].fout, /TikTok gaf een lege lijst/);
  assert.match(logs.at(-1), /Fouten: TikTok gaf een lege lijst/);
  assert.equal(tiktok(db)[0].weergaven, 182);
});

const woopPost = (i, uurTerug, url = link(i)) => ({ socialAccountPostId: `90${i}`, postId: `80${i}`, platform: "TIKTOK", text: `Video nummer ${i} met een eigen begin\n#18worden`, externalPostUrl: url, deliveryCompletedAt: new Date(NU - uurTerug * 36e5).toISOString(), metrics: {} });
const VIDS = [{ nr: "18", titel: "Mentale klachten", caption: "Video nummer 1 met een eigen begin\n#18worden" }];

test("kent live een post eerder dan WoopSocial, dan blijft het één rij", async (t) => {
  const { db, live, stats } = opzet(t, { videos: [video(1, 31, 5)], woopPosts: [woopPost(1, 5)] }, { videos: VIDS });
  await live.haalLive(); await stats.haalOp(); await live.haalLive(); await stats.haalOp();
  assert.equal(tiktok(db).length, 1);
  assert.deepEqual([tiktok(db)[0].video_nr, tiktok(db)[0].post_id, tiktok(db)[0].weergaven], ["18", "801", 31]);
});

test("weet WoopSocial de link nog niet, dan herkent live de post aan video en tijd", async (t) => {
  const { stand, db, live, stats } = opzet(t, { videos: [video(1, 31, 5)], woopPosts: [woopPost(1, 5, null)] }, { videos: VIDS });
  await stats.haalOp(); await live.haalLive();
  stand.woopPosts = [woopPost(1, 5)]; await stats.haalOp();
  assert.equal(tiktok(db).length, 1);
  assert.deepEqual([tiktok(db)[0].id, tiktok(db)[0].url, tiktok(db)[0].weergaven], ["901", link(1), 31]);
});

test("een post die er al dubbel in staat, wordt samengevoegd met de nieuwste cijfers", async (t) => {
  const rij = (id, post_id, weergaven, gemeten) => ({ id, post_id, platform: "tiktok", video_nr: "18", soort: "weetje", tekst: "Video nummer 1", url: link(1), geplaatst: "2026-12-21T11:02:00Z", weergaven, likes: 1, reacties: 0, shares: 0, saves: null, gemeten, opgehaald: gemeten });
  const { db, stats, logs } = opzet(t, { woopPosts: [woopPost(1, 31)] }, {
    videos: VIDS,
    stat_posts: [rij("901", "801", 120, "2026-12-21T15:21:00Z"), rij("tt_7700000000000000001", "video_18", 182, "2026-12-22T17:00:00Z"), { ...rij("tt_5", "video_05", 40, "2026-12-22T17:00:00Z"), url: link(5) }],
    stat_posts_dag: [{ id: "901", dag: "2026-12-21", weergaven: 120 }, { id: "tt_7700000000000000001", dag: "2026-12-21", weergaven: 90 }, { id: "tt_7700000000000000001", dag: "2026-12-22", weergaven: 182 }],
  });
  await stats.haalOp();
  assert.deepEqual(tiktok(db).map((p) => [p.id, p.weergaven]), [["901", 182], ["tt_5", 40]], "alleen de dubbele rij verdwijnt");
  assert.deepEqual(db.stat_posts_dag.filter((d) => d.id === "901").map((d) => [d.dag, d.weergaven]), [["2026-12-21", 120], ["2026-12-22", 182]]);
  assert.equal(logs.filter((l) => /Dubbele post/.test(l)).length, 1);
});

test("weergaven per dag: eerste meting op de dag van plaatsen, daarna de groei", () => {
  const p = (id, geplaatst) => ({ id, geplaatst });
  const m = (id, dag, weergaven) => ({ id, dag, weergaven });
  assert.deepEqual(groeiPerDag(
    [p("oud", "2026-12-13T08:00:00Z"), p("a", "2026-12-18T21:21:00Z"), p("b", "2026-12-20T17:02:00Z"), p("nieuw", "2026-12-22T15:31:00Z")],
    [m("oud", "2026-12-22", 555), m("a", "2026-12-20", 216), m("a", "2026-12-22", 219), m("b", "2026-12-22", 211), m("b", "2026-12-21", 205), m("nieuw", "2026-12-22", null)],
    "2026-12-17", "2026-12-22"),
  { "2026-12-18": 216, "2026-12-19": 0, "2026-12-20": 205, "2026-12-21": 0, "2026-12-22": 9 });
  assert.deepEqual(groeiPerDag([p("a", "2026-12-21T10:00:00Z")], [m("a", "2026-12-21", 50), m("a", "2026-12-22", 48)], "2026-12-20", "2026-12-22"), { "2026-12-21": 50, "2026-12-22": 0 }, "minder weergaven telt niet als min");
});

test("dagen die WoopSocial nog niet heeft, komen uit de video's; komt de dag later wel, dan telt die", async (t) => {
  const { stand, db, live, stats } = opzet(t, {
    videos: [video(3, 187, 10), video(2, 211, 48), video(1, 555, 24 * 9)],
    woopDagen: { "2026-12-13": 1141, "2026-12-16": 1, "2026-12-17": 0 },
  });
  await stats.haalOp(); await live.haalLive(); await stats.vulDagenAan();
  assert.deepEqual(dagen(db, "2026-12-13"), { "2026-12-13": 1141, "2026-12-16": 1, "2026-12-17": 0, "2026-12-18": 0, "2026-12-19": 0, "2026-12-20": 211, "2026-12-21": 0, "2026-12-22": 187 });
  assert.equal(db.stat_accounts.find((a) => a.platform === "tiktok" && a.dag === "2026-12-22").volgers, 2, "het aantal volgers blijft staan");
  assert.match(await stats.overzicht(7), /TikTok: 399 weergaven/);
  // Twee dagen later heeft WoopSocial ook de 18e tot en met de 20e.
  t.mock.timers.setTime(NU + 48 * 36e5);
  stand.woopDagen = { ...stand.woopDagen, "2026-12-18": 0, "2026-12-19": 0, "2026-12-20": 230 };
  stand.videos = [video(3, 260, 10), video(2, 215, 48), video(1, 555, 24 * 9)];
  await stats.haalOp(); await live.haalLive(); await stats.vulDagenAan();
  assert.deepEqual(dagen(db, "2026-12-20", "2026-12-24"), { "2026-12-20": 230, "2026-12-21": 0, "2026-12-22": 187, "2026-12-23": 0, "2026-12-24": 77 });
});
