// node --test bode/backup.test.mjs   (gebruikt alleen tijdelijke mappen, geen internet)
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { maakBackup } from "./backup.mjs";
import { maakMaker } from "./maken.mjs";

const IGNORE = "/out/*\n!/out/rapporten/\n!/out/werkbestanden/\n/out/werkbestanden/*\n!/out/werkbestanden/studio/\n";

function opzet(t) {
  const basis = mkdtempSync(join(tmpdir(), "backup-test-"));
  t.after(() => rmSync(basis, { recursive: true, force: true }));
  const videos = join(basis, "videos"), ver = join(basis, "ver.git"), map = join(basis, "bode");
  for (const m of [map, join(videos, "out/rapporten"), join(videos, "out/videos"), join(videos, "out/werkbestanden/studio"), join(videos, "src/shared")]) mkdirSync(m, { recursive: true });
  const g = (...a) => execFileSync("git", a, { cwd: videos, encoding: "utf8", stdio: "pipe" }).trim();
  execFileSync("git", ["init", "-q", "--bare", ver]);
  g("init", "-q", "-b", "main"); g("config", "user.email", "test@example.invalid"); g("config", "user.name", "test");
  writeFileSync(join(videos, ".gitignore"), IGNORE);
  writeFileSync(join(videos, "src/shared/a.txt"), "a");
  g("add", "."); g("commit", "-qm", "begin"); g("remote", "add", "origin", ver);
  const meldingen = [], klok = { nu: Date.parse("2026-12-22T10:00:00Z") };
  let online = true;
  const ronde = maakBackup({ videos, map, log: () => {}, nu: () => klok.nu, meld: async (m) => { if (!online) throw new Error("offline"); meldingen.push(m); return true; } });
  return { videos, ver, map, g, meldingen, klok, ronde, zetOnline: (v) => { online = v; },
    gelijk: () => g("rev-parse", "main") === g("ls-remote", "origin", "refs/heads/main").split("\t")[0] };
}

// Elke test heeft een eigen tijdelijke map, dus ze kunnen tegelijk.
describe("back-up", { concurrency: true }, () => {

test("legt alleen captions en scripts vast en pusht, één keer per dag", async (t) => {
  const o = opzet(t);
  writeFileSync(join(o.videos, "out/rapporten/captions.md"), "x");
  writeFileSync(join(o.videos, "out/werkbestanden/studio/script.json"), "{}");
  writeFileSync(join(o.videos, "out/videos/a.mp4"), "x");
  writeFileSync(join(o.videos, "src/shared/a.txt"), "eigen werk");
  assert.equal(await o.ronde(), "gelukt");
  assert.ok(o.gelijk());
  const inGit = o.g("ls-files");
  assert.match(inGit, /captions\.md/); assert.match(inGit, /script\.json/); assert.doesNotMatch(inGit, /mp4/);
  assert.match(o.g("status", "--porcelain"), /src\/shared\/a\.txt/); // eigen werk niet meegenomen
  assert.ok(!existsSync(join(o.map, "klus.lock")));
  assert.equal(await o.ronde(), "al gedaan");
});

test("pusht ook commits van de klusjesman als er verder niets nieuw is", async (t) => {
  const o = opzet(t);
  writeFileSync(join(o.videos, "out/rapporten/c.md"), "x");
  writeFileSync(join(o.videos, "out/werkbestanden/studio/s.json"), "{}");
  await o.ronde();
  o.g("commit", "-q", "--allow-empty", "-m", "feat: video");
  o.klok.nu += 24 * 3600e3;
  assert.equal(await o.ronde(), "gelukt");
  assert.ok(o.gelijk());
});

test("wacht als er een klus draait en laat dat slot staan", async (t) => {
  const o = opzet(t);
  writeFileSync(join(o.map, "klus.lock"), "123");
  assert.equal(await o.ronde(), "slot bezet");
  assert.ok(existsSync(join(o.map, "klus.lock")));
});

test("mislukt: elk uur opnieuw, één melding per dag, ook na internetuitval", async (t) => {
  const o = opzet(t);
  writeFileSync(join(o.videos, "out/rapporten/c.md"), "x");
  writeFileSync(join(o.videos, "out/werkbestanden/studio/s.json"), "{}");
  o.g("remote", "set-url", "origin", join(o.map, "bestaat-niet"));
  o.zetOnline(false);
  assert.equal(await o.ronde(), "mislukt");
  assert.equal(o.meldingen.length, 0);
  o.zetOnline(true); o.klok.nu += 60e3;
  assert.equal(await o.ronde(), "wacht");
  assert.equal(o.meldingen.length, 1);
  o.klok.nu += 3600e3;
  assert.equal(await o.ronde(), "mislukt");
  assert.equal(o.meldingen.length, 1);
  o.g("remote", "set-url", "origin", o.ver); o.klok.nu += 3600e3;
  assert.equal(await o.ronde(), "gelukt");
  assert.ok(o.gelijk());
});

test("klusjesman wacht niet op captions, wel op ander werk", async (t) => {
  const o = opzet(t);
  const maker = maakMaker({ VIDEOS: o.videos, WERK: "", log: () => {}, droog: true });
  writeFileSync(join(o.videos, "out/rapporten/c.md"), "x");
  writeFileSync(join(o.videos, "out/werkbestanden/studio/s.json"), "{}");
  assert.deepEqual(await maker.vrijeWerkmap([]), []);
  writeFileSync(join(o.videos, "src/shared/a.txt"), "anders");
  assert.deepEqual(await maker.vrijeWerkmap([]), ["src/shared/a.txt"]);
});

});
