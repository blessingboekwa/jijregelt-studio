// node --test bode/klus.test.mjs   (tijdelijke mappen en nepprogramma's; geen internet, geen stem)
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { draaiProces } from "./processen.mjs";
import { maakSlot } from "./slot.mjs";
import { doeEerste, isStoring, magNu, naFout } from "./rij.mjs";
import { maakMaker } from "./maken.mjs";

const wacht = (ms) => new Promise((r) => setTimeout(r, ms));
const BASH = "C:\\Program Files\\Git\\bin\\bash.exe";
const map = (t) => { const m = mkdtempSync(join(tmpdir(), "klus-test-")).replaceAll("\\", "/"); t.after(() => rmSync(m, { recursive: true, force: true, maxRetries: 5 })); return m; };

describe("klusjesman", { concurrency: true }, () => {
  for (const [naam, opdracht] of [
    ["script met npx (zoals een render)", (m) => `bash "${m}/script.sh"`],
    ["alleen npx (bash vervangt zichzelf)", (m) => `npx -c 'node "${m}/kind.mjs" "${m}/uit.txt"'`],
    ["programma met pijp", (m) => `node "${m}/kind.mjs" "${m}/uit.txt" | tail -3`],
  ]) test(`time-out stopt alles: ${naam}`, async (t) => {
    const m = map(t);
    writeFileSync(`${m}/kind.mjs`, `import { appendFileSync } from "node:fs"; setInterval(() => appendFileSync(process.argv[2], "x"), 100); setTimeout(() => process.exit(), 40000);`);
    writeFileSync(`${m}/script.sh`, `npx -c 'node "${m}/kind.mjs" "${m}/uit.txt"' | tail -3\necho klaar\n`);
    await assert.rejects(draaiProces(BASH, ["-c", opdracht(m)], { minuten: 10 / 60 }), /langer dan/);
    const grootte = statSync(`${m}/uit.txt`).size;
    assert.ok(grootte > 0, "het programma heeft echt gelopen");
    await wacht(1500);
    assert.equal(statSync(`${m}/uit.txt`).size, grootte, "er loopt niets door");
  });

  test("valt de klusjesman zelf weg, dan stopt ook alles wat hij gestart had", async (t) => {
    const m = map(t);
    writeFileSync(`${m}/kind.mjs`, `import { appendFileSync } from "node:fs"; setInterval(() => appendFileSync(process.argv[2], "x"), 100); setTimeout(() => process.exit(), 40000);`);
    writeFileSync(`${m}/klus.mjs`, `import { draaiProces } from ${JSON.stringify(new URL("./processen.mjs", import.meta.url).href)}; await draaiProces(${JSON.stringify(BASH)}, ["-c", \`npx -c 'node "${m}/kind.mjs" "${m}/uit.txt"'\`]);`);
    const p = spawn(process.execPath, [`${m}/klus.mjs`], { stdio: "ignore" });
    for (let i = 0; i < 300 && !existsSync(`${m}/uit.txt`); i++) await wacht(100);
    p.kill();
    await wacht(3000);
    const grootte = statSync(`${m}/uit.txt`).size;
    await wacht(1500);
    assert.equal(statSync(`${m}/uit.txt`).size, grootte);
  });

  test("als los programma: resultaat komt terug en het sluit daarna vanzelf", async (t) => {
    const m = map(t);
    writeFileSync(`${m}/los.mjs`, `import { draaiProces } from ${JSON.stringify(new URL("./processen.mjs", import.meta.url).href)};
      const node = process.execPath; for (let i = 0; i < 3; i++) console.log((await draaiProces(node, ["-p", "'goed' + " + i])).stdout.trim());
      await draaiProces(node, ["-e", "process.exit(4)"]).catch((e) => console.log("code", e.code));
      await draaiProces(node, ["-e", "setInterval(()=>{},9)"], { minuten: 0.02 }).catch((e) => console.log("verlopen", e.verlopen));`);
    const uit = execFileSync(process.execPath, [`${m}/los.mjs`], { encoding: "utf8", timeout: 40000 });
    assert.deepEqual(uit.trim().split(/\r?\n/), ["goed0", "goed1", "goed2", "code 4", "verlopen true"]);
  });

  test("gewone uitvoer, invoer en fouten komen goed door", async () => {
    assert.equal((await draaiProces(process.execPath, ["-e", "process.stdin.pipe(process.stdout)"], { invoer: "één" })).stdout, "één");
    await assert.rejects(draaiProces(process.execPath, ["-e", "console.error('stuk');process.exit(3)"]), (e) => e.code === 3 && /stuk/.test(e.stderr));
    await assert.rejects(draaiProces("bestaat-niet-xyz", []));
  });

  test("slot: levende klus houdt zijn slot, ook als het na slaapstand oud lijkt", async (t) => {
    const pad = join(map(t), "klus.lock");
    const oud = () => utimesSync(pad, new Date(Date.now() - 18 * 3600e3), new Date(Date.now() - 18 * 3600e3));
    let gestopt = 0;
    const basis = { pad, log: () => {}, isLevend: () => true, opdracht: async () => "node klus.mjs", stop: async () => { gestopt++; }, bedenktijd: 400 };
    const a = maakSlot({ ...basis, pid: 11, tik: 100 }), b = maakSlot({ ...basis, pid: 22 });
    assert.equal(await a.pak(), true);
    assert.equal(await b.pak(), false);
    oud(); // laptop sliep; a wordt wakker en ververst
    assert.equal(await b.pak(), false);
    assert.equal(gestopt, 0);
    b.geef(); assert.ok(existsSync(pad), "niet het slot van een ander weghalen");
    a.geef(); assert.ok(!existsSync(pad));
  });

  test("slot: hangende klus wordt gestopt, dode klus opgeruimd, bode met rust gelaten", async (t) => {
    const pad = join(map(t), "klus.lock");
    const zet = (pid) => { writeFileSync(pad, String(pid)); utimesSync(pad, new Date(0), new Date(0)); };
    const gestopt = [];
    const maak = (extra) => maakSlot({ pad, log: () => {}, pid: 33, bedenktijd: 50, isLevend: () => true, stop: async (p) => gestopt.push(p), ...extra });
    for (const [wat, levend, verwacht, stops] of [["node klus.mjs", true, true, [44]], ["", false, true, []], ["node bode.mjs", true, false, []], ["excel.exe", true, true, []]]) {
      zet(44); gestopt.length = 0;
      const s = maak({ isLevend: () => levend, opdracht: async () => wat });
      assert.equal(await s.pak(), verwacht, wat); assert.deepEqual(gestopt, stops, wat);
      if (verwacht) assert.equal(readFileSync(pad, "utf8"), "33");
      s.geef(); rmSync(pad, { force: true });
    }
  });

  test("slot: van acht starters tegelijk wint er precies één", async (t) => {
    const m = map(t), pad = `${m}/klus.lock`;
    writeFileSync(pad, "999999"); // eigenaar bestaat niet meer
    writeFileSync(`${m}/s.mjs`, `import { maakSlot } from ${JSON.stringify(new URL("./slot.mjs", import.meta.url).href)}; const s = maakSlot({ pad: ${JSON.stringify(pad)}, log() {} }); await new Promise(r => setTimeout(r, Number(process.argv[2]) - Date.now())); const w = await s.pak(); console.log(w ? "win" : "nee"); setTimeout(() => process.exit(), 2500);`);
    const start = String(Date.now() + 3000);
    const uit = await Promise.all(Array.from({ length: 8 }, () => new Promise((ok) => { let d = ""; const p = spawn(process.execPath, [`${m}/s.mjs`, start]); p.stdout.on("data", (x) => (d += x)); p.on("close", () => ok(d.trim())); })));
    assert.equal(uit.filter((x) => x === "win").length, 1, uit.join());
  });

  test("rij: wachtende klus wordt overgeslagen, orde blijft", async () => {
    const gedaan = [];
    const rij = [["a", "wacht"], ["b", undefined], ["c", undefined]].map(([sleutel, r]) => ({ sleutel, doe: async () => { gedaan.push(sleutel); return r; } }));
    assert.equal((await doeEerste(async (over) => rij.find((k) => !over.has(k.sleutel)))).sleutel, "b");
    assert.deepEqual(gedaan, ["a", "b"]);
    assert.equal(await doeEerste(async (over) => (over.has("a") ? null : rij[0])), null);
  });

  test("storing telt niet als poging, echte fouten wel", () => {
    assert.ok(isStoring("fetch failed")); assert.ok(isStoring("getaddrinfo ENOTFOUND x")); assert.ok(!isStoring("De code klopt niet"));
    const s = { mislukt: {} };
    assert.equal(naFout(s, "k", true, 1000), "storing");
    assert.equal(s.mislukt.k, undefined);
    assert.equal(magNu(s, "k", 2000), false); assert.equal(magNu(s, "k", 1000 + 10 * 60000), true);
    assert.equal(naFout(s, "k", false), "opnieuw"); assert.equal(naFout(s, "k", false), "gestopt"); assert.equal(magNu(s, "k"), false);
    const eindeloos = {}; let r; for (let i = 0; i < 4; i++) r = naFout(eindeloos, "k", true);
    assert.equal(r, "opnieuw"); // na drie storingen toch meetellen
    assert.equal(naFout(eindeloos, "k", true), "gestopt"); // dus nooit meer dan vijf keer
  });

  test("half werk: aanmelding in Root.tsx gaat mee, eigen werk in Root.tsx niet", async (t) => {
    const m = map(t), echt = new URL("../../tiktok-videos/", import.meta.url);
    for (const d of ["src/videos", "scripts/templates"]) mkdirSync(join(m, d), { recursive: true });
    for (const f of ["src/Root.tsx", "scripts/new-video.mjs", "scripts/templates/Video.tsx.template"]) writeFileSync(join(m, f), readFileSync(new URL(f, echt)));
    const g = (...a) => execFileSync("git", a, { cwd: m, encoding: "utf8", stdio: "pipe" });
    g("init", "-q"); g("config", "user.email", "t@example.invalid"); g("config", "user.name", "t"); g("add", "."); g("commit", "-qm", "b");
    const maker = maakMaker({ VIDEOS: m, WERK: "", log: () => {}, droog: false });
    execFileSync(process.execPath, ["scripts/new-video.mjs", "99-test-video"], { cwd: m, stdio: "pipe" });
    assert.deepEqual(await maker.bewaarHalfWerk(await maker.vrijeWerkmap([])), []);
    assert.equal(g("status", "--porcelain"), "");
    writeFileSync(join(m, "src/Root.tsx"), readFileSync(join(m, "src/Root.tsx"), "utf8") + "// eigen werk\n");
    assert.deepEqual(await maker.bewaarHalfWerk(await maker.vrijeWerkmap([])), ["src/Root.tsx"]);
  });

  test("afronden: mislukt geluid geeft een fout en laat de oude video staan", async (t) => {
    const m = map(t);
    for (const d of ["scripts", "bin", "out/videos"]) mkdirSync(join(m, d), { recursive: true });
    // Vast PATH van het script vervangen door nepprogramma's; de rest is het echte script.
    const script = readFileSync(new URL("../../tiktok-videos/scripts/finish-video.sh", import.meta.url), "utf8").replace(/^export PATH=.*$/m, 'export PATH="$PWD/bin:$PATH"');
    writeFileSync(join(m, "scripts/finish-video.sh"), script);
    writeFileSync(join(m, "scripts/stills.sh"), "exit 0\n");
    writeFileSync(join(m, "scripts/muziek.sh"), "cp \"$2\" \"$3\"\n");
    for (const p of ["npx", "ffprobe", "python"]) writeFileSync(join(m, "bin", p), "#!/bin/bash\nexit 0\n");
    writeFileSync(join(m, "bin/ffmpeg"), "#!/bin/bash\necho '    I: -14 LUFS' >&2\n");
    writeFileSync(join(m, "bin/npm"), "#!/bin/bash\nif [ -e stuk ]; then echo half > \"$5.loudnorm.tmp.mp4\"; exit 1; fi\necho nieuw > \"$5\"\n");
    writeFileSync(join(m, "out/videos/99 - Oud.mp4"), "oud");
    writeFileSync(join(m, "stuk"), "");
    const draai = () => draaiProces(BASH, ["scripts/finish-video.sh", "99-test", "Nieuw"], { cwd: m, minuten: 1 });
    await assert.rejects(draai());
    assert.deepEqual(readdirSync(join(m, "out/videos")), ["99 - Oud.mp4"]);
    rmSync(join(m, "stuk"));
    await draai();
    assert.deepEqual(readdirSync(join(m, "out/videos")), ["99 - Nieuw.mp4"]);
  });
});
