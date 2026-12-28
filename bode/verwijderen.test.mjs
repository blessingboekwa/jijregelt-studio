// node --test bode/verwijderen.test.mjs   (tijdelijke mappen en een nagemaakte database; geen internet)
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { maakVerwijderaar } from "./verwijderen.mjs";

function opzet(t, rijen) {
  const out = mkdtempSync(join(tmpdir(), "jrt-weg-")), verzoeken = [];
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const zet = (pad) => { mkdirSync(dirname(join(out, pad)), { recursive: true }); writeFileSync(join(out, pad), "nep"); return join(out, pad); };
  const api = async (pad, o) => { verzoeken.push(`${o.method} ${pad} ${o.body}`); return pad.includes("/list/") ? [{ name: "v1.mp4" }, { name: "v1.png" }] : []; };
  const rest = async (pad, o) => {
    if (!o) return rijen;
    verzoeken.push(`${o.method} ${pad}`);
    return null;
  };
  return { out, zet, verzoeken, rest, verwijder: maakVerwijderaar({ out, api, rest, log: () => {}, droog: false }) };
}

test("wist alleen de gevraagde video en geeft het nummer terug", async (t) => {
  const o = opzet(t, [{ nr: "02", titel: "Brief", klaar: null }, { nr: "../x", titel: "raar", klaar: null }]);
  const weg = [o.zet("videos/02 - Brief.mp4"), o.zet("stills/02/frame-0.png"), o.zet("werkbestanden/02-brief/render-ruw.mp4")];
  const blijft = [o.zet("videos/03 - DUO.mp4"), o.zet("videos/020 - Ander.mp4"), o.zet("werkbestanden/02-brief/notitie.txt"), o.zet("werkbestanden/03-duo/render-ruw.mp4")];
  assert.ok((await o.verwijder()).has("02"));
  for (const p of weg) assert.ok(!existsSync(p), p);
  for (const p of blijft) assert.ok(existsSync(p), p);
  assert.ok(o.verzoeken.some((v) => v.startsWith("DELETE /storage/v1/object/videos") && v.includes("02/v1.mp4")));
  assert.ok(o.verzoeken.includes("DELETE videos?nr=eq.02"));
  assert.ok(o.verzoeken.includes("PATCH verwijderd?nr=eq.02"));
  assert.ok(!o.verzoeken.some((v) => v.includes("../x")));
});

test("tijdens een klus niets wissen; al afgehandeld niet nog eens", async (t) => {
  const o = opzet(t, [{ nr: "02", titel: "Brief", klaar: null }]);
  const p = o.zet("videos/02 - Brief.mp4");
  assert.ok((await o.verwijder({ bezig: true })).has("02"));
  assert.ok(existsSync(p));
  const k = opzet(t, [{ nr: "02", titel: "Brief", klaar: "2026-12-28T10:00:00Z" }]);
  const q = k.zet("videos/02 - Brief.mp4");
  await k.verwijder();
  assert.ok(existsSync(q));
});

test("tabel staat nog niet in de database: er gebeurt niets", async () => {
  const verwijder = maakVerwijderaar({ out: tmpdir(), api: async () => [], rest: async () => { throw new Error("GET /rest/v1/verwijderd: 404 PGRST205"); }, log: () => {}, droog: false });
  assert.equal((await verwijder()).size, 0);
});
