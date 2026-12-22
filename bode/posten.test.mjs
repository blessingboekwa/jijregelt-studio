// node --test bode/posten.test.mjs   (nagebootste database en WoopSocial, geen internet)
import { test } from "node:test";
import assert from "node:assert/strict";
import { maakPoster } from "./posten.mjs";

const geleden = (min) => new Date(Date.now() - min * 60000).toISOString();
const over = (min) => new Date(Date.now() + min * 60000).toISOString();
const antwoord = (status, data) => ({ ok: status < 400, status, text: async () => (data === undefined ? "" : JSON.stringify(data)) });

function opzet({ rij, feedback = [], posts = [], woop = () => undefined }) {
  rij = { id: 1, video_nr: "18", versie: 1, tijd: over(120), platforms: ["tiktok"], tiktok_modus: "direct", caption: "Hoi", woop_post_id: null, fout: null, gemaakt: geleden(60), bijgewerkt: geleden(60), ...rij };
  const verzoeken = [], meldingen = [];
  const rest = async (pad, o = {}) => {
    if (pad.startsWith("feedback?")) {
      const na = decodeURIComponent(pad.match(/gemaakt=gt\.([^&]+)/)[1]);
      return feedback.filter((f) => Date.parse(f) > Date.parse(na)).map((_, id) => ({ id }));
    }
    if (pad.startsWith("videos?")) return [{ nr: "18", titel: "t", status: "goedgekeurd", versie: 1, video_pad: "x" }];
    if (o.method !== "PATCH") return pad.match(/in\.\((.*?)\)/)[1].split(",").includes(rij.status) ? [{ ...rij }] : [];
    const eis = pad.match(/&status=eq\.(\w+)/)?.[1];
    if (eis && eis !== rij.status) return [];
    Object.assign(rij, JSON.parse(o.body));
    return [rij];
  };
  const haal = async (url, o = {}) => {
    const pad = url.replace("https://api.woopsocial.com/v1", ""), wat = `${o.method || "GET"} ${pad}`;
    verzoeken.push(wat);
    const eigen = woop(wat);
    if (eigen) return eigen;
    if (pad === "/social-accounts") return antwoord(200, [{ id: "a", platform: "TIKTOK", status: "CONNECTED", projectId: "p" }]);
    if (pad === "/media/imports") return antwoord(200, { mediaId: "m" });
    if (pad === "/posts/validate") return antwoord(200, { isValid: true });
    if (wat === "POST /posts") return antwoord(200, { id: "nieuw" });
    if (pad.startsWith("/social-account-posts")) return antwoord(200, { socialAccountPosts: posts });
    if (wat.startsWith("DELETE")) return antwoord(204);
    return antwoord(200, { socialAccountPosts: [{ platform: "TIKTOK", deliveryStatus: "NOT_STARTED" }] });
  };
  const ronde = maakPoster({ cfg: { woopSleutel: "x", url: "" }, rest, api: async () => ({ signedURL: "/x" }), log: () => {}, meld: async (m) => { meldingen.push(m); return true; }, haal });
  return { rij, verzoeken, meldingen, ronde, verwijderd: () => verzoeken.some((v) => v.startsWith("DELETE")) };
}

test("feedback na inplannen haalt de post uit WoopSocial en meldt dat", async () => {
  const o = opzet({ rij: { status: "ingepland", woop_post_id: "9" }, feedback: [geleden(1)] });
  await o.ronde();
  assert.equal(o.rij.status, "geannuleerd");
  assert.ok(o.verzoeken.includes("DELETE /posts/9"));
  assert.match(o.meldingen[0].tekst, /feedback/);
  assert.match(o.rij.fout, /feedback/);
});
test("feedback van vóór het inplannen verandert niets", async () => {
  const o = opzet({ rij: { status: "ingepland", woop_post_id: "9" }, feedback: [geleden(90)] });
  await o.ronde();
  assert.equal(o.rij.status, "ingepland"); assert.ok(!o.verwijderd());
});
test("een post die al verstuurd wordt, blijft staan", async () => {
  const o = opzet({ rij: { status: "ingepland", woop_post_id: "9" }, feedback: [geleden(1)], woop: (w) => (w === "GET /posts/9" ? antwoord(200, { socialAccountPosts: [{ platform: "TIKTOK", deliveryStatus: "SENDING" }] }) : undefined) });
  await o.ronde();
  assert.equal(o.rij.status, "ingepland"); assert.ok(!o.verwijderd());
});
test("feedback voordat hij in WoopSocial staat: helemaal niet inplannen", async () => {
  const o = opzet({ rij: { status: "nieuw" }, feedback: [geleden(1)] });
  await o.ronde();
  assert.equal(o.rij.status, "geannuleerd"); assert.ok(!o.verzoeken.includes("POST /posts"));
});
test("verwijderen lukt niet: blijft op annuleren en gaat de volgende ronde weg", async () => {
  let stuk = true;
  const o = opzet({ rij: { status: "ingepland", woop_post_id: "9" }, feedback: [geleden(1)], woop: (w) => (stuk && w.startsWith("DELETE") ? antwoord(500, {}) : undefined) });
  await o.ronde(); assert.equal(o.rij.status, "annuleren");
  stuk = false;
  await o.ronde(); assert.equal(o.rij.status, "geannuleerd"); assert.match(o.meldingen[0].tekst, /feedback/);
});
test("vast op bezig, post bestaat: terug naar ingepland", async () => {
  const o = opzet({ rij: { status: "bezig" } });
  const tijd = o.rij.tijd;
  const p = opzet({ rij: { status: "bezig", tijd }, posts: [
    { postId: "fout", createdAt: geleden(20), schedule: { scheduledFor: tijd }, content: [{ text: "Iets anders" }] },
    { postId: "goed", createdAt: geleden(20), schedule: { scheduledFor: tijd }, content: [{ text: "Hoi" }] }] });
  await p.ronde();
  assert.equal(p.rij.status, "ingepland"); assert.equal(p.rij.woop_post_id, "goed");
});
test("vast op bezig, geen post: mislukt met melding", async () => {
  const o = opzet({ rij: { status: "bezig" } });
  await o.ronde();
  assert.equal(o.rij.status, "mislukt"); assert.equal(o.meldingen.length, 1);
});
test("net begonnen of WoopSocial onbereikbaar: niets veranderen", async () => {
  const a = opzet({ rij: { status: "bezig", bijgewerkt: geleden(2) } });
  await a.ronde(); assert.equal(a.rij.status, "bezig"); assert.equal(a.verzoeken.length, 0);
  const b = opzet({ rij: { status: "bezig" }, woop: () => antwoord(503, {}) });
  await b.ronde(); assert.equal(b.rij.status, "bezig");
});
test("gewoon inplannen werkt nog", async () => {
  const o = opzet({ rij: { status: "nieuw" } });
  await o.ronde();
  assert.equal(o.rij.status, "ingepland"); assert.equal(o.rij.woop_post_id, "nieuw");
});
test("onduidelijk antwoord bij plaatsen: op bezig laten; duidelijke weigering: mislukt", async () => {
  const a = opzet({ rij: { status: "nieuw" }, woop: (w) => { if (w === "POST /posts") throw new Error("fetch failed"); } });
  await a.ronde(); assert.equal(a.rij.status, "bezig");
  const b = opzet({ rij: { status: "nieuw" }, woop: (w) => (w === "POST /posts" ? antwoord(400, {}) : undefined) });
  await b.ronde(); assert.equal(b.rij.status, "mislukt");
});
