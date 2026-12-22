// Een programma draaien en bij een time-out alles stoppen wat erbij hoort.
// Alleen het eerste programma stoppen is niet genoeg: bash start npx, npx start
// node en node start een browser. Die liepen anders door en konden een video
// veranderen terwijl de klus al als mislukt gemeld was.
import { execFile, spawn } from "node:child_process";

const BASH = "C:\\Program Files\\Git\\usr\\bin\\bash.exe";
let teller = 0;
const vraag = (bestand, args) => new Promise((ok) => execFile(bestand, args, { windowsHide: true, timeout: 20000, maxBuffer: 16 * 1024 * 1024, encoding: "utf8" }, (err, uit) => ok(err ? "" : uit)));

// Alle afstammelingen van een proces. Windows alleen is niet genoeg: Git Bash vervangt
// zichzelf soms door een nieuw proces (bij npx zelfs twee keer) en dan is de ouder weg.
// Daarom krijgt elk programma een label mee (KLUS_LABEL) dat zijn kinderen erven; de
// bash-processen met dat label tellen ook als beginpunt.
const MET_LABEL = 'for p in /proc/[0-9]*; do if grep -qa "KLUS_LABEL=$1" "$p/environ" 2>/dev/null; then cat "$p/winpid"; echo; fi; done';
async function afstammelingen(wortel, label) {
  const vraagWindows = () => vraag("powershell", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId) $($_.CreationDate.Ticks)\" }"]);
  let [win, gelabeld] = await Promise.all([
    vraagWindows(),
    vraag(BASH, ["-c", `PATH=/usr/bin; ${MET_LABEL}`, "zoek", label]),
  ]);
  if (!win) win = await vraagWindows(); // net wakker uit slaapstand kan dit traag zijn
  const start = new Map(), banden = [];
  const rijen = win.split(/\r?\n/).map((r) => r.trim().split(" ")).filter((r) => r.length === 3);
  for (const [pid, , tijd] of rijen) start.set(Number(pid), BigInt(tijd));
  for (const [pid, ouder] of rijen) {
    // Nummers worden hergebruikt: een kind is nooit ouder dan zijn ouder.
    const [k, o] = [start.get(Number(pid)), start.get(Number(ouder))];
    if (o !== undefined && k >= o) banden.push([Number(ouder), Number(pid)]);
  }
  const gevonden = new Set([wortel, ...gelabeld.split(/\s+/).filter(Boolean).map(Number)]);
  for (let vorige = 0; vorige !== gevonden.size;) {
    vorige = gevonden.size;
    for (const [o, k] of banden) if (gevonden.has(o)) gevonden.add(k);
  }
  gevonden.delete(process.pid); // nooit onszelf
  return [...gevonden].filter((pid) => pid > 4 && (!start.size || start.has(pid) || pid === wortel));
}

// Zonder label: alles wat klusjesman `pid` gestart heeft.
export async function stopBoom(pid, label = `${pid}-`) {
  if (process.platform !== "win32") { try { process.kill(pid, "SIGKILL"); } catch { /* al weg */ } return; }
  // Eerst iedereen opzoeken, dan pas stoppen: daarna zijn de banden weg.
  const alle = await afstammelingen(pid, label);
  await vraag("taskkill", ["/F", "/T", ...alle.flatMap((p) => ["/PID", String(p)])]);
}

// Geeft { stdout, stderr } terug. Fouten hebben .stdout, .stderr en .code of .verlopen.
export function draaiProces(bestand, args, { cwd, env, minuten = 15, invoer } = {}) {
  return new Promise((ok, fout) => {
    const label = `${process.pid}-${++teller}-`;
    const p = spawn(bestand, args, { cwd, env: { ...(env || process.env), KLUS_LABEL: label }, windowsHide: true });
    let stdout = "", stderr = "", verlopen = false, klaar = false;
    p.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
    p.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
    const af = (err) => {
      if (klaar) return;
      klaar = true;
      clearTimeout(klok);
      if (err) fout(Object.assign(err, { stdout, stderr, verlopen })); else ok({ stdout, stderr });
    };
    const teLang = () => new Error(`Duurde langer dan ${minuten} minuten en is gestopt.`);
    const klok = setTimeout(async () => {
      verlopen = true;
      await stopBoom(p.pid, label); // pas verder als alles gestopt is
      setTimeout(() => af(teLang()), 500);
    }, minuten * 60000);
    p.on("error", af);
    p.on("close", (code) => {
      if (verlopen) return af(teLang());
      af(code === 0 ? null : Object.assign(new Error(`Stopte met code ${code}.`), { code }));
    });
    p.stdin.on("error", () => { /* programma was al gestopt */ });
    p.stdin.end(invoer);
  });
}
