// Een programma draaien en bij een time-out alles stoppen wat erbij hoort.
// Alleen het eerste programma stoppen is niet genoeg: bash start npx, npx start
// node en node start een browser. Die liepen anders door en konden een video
// veranderen terwijl de klus al als mislukt gemeld was. Zoeken op ouder en kind
// werkt niet betrouwbaar (Git Bash verbreekt de band), dus gebruiken we een
// "bak" van Windows zelf (job object): wat erin start, blijft erin, en Windows
// stopt de hele bak in één keer. Stopt de klusjesman zelf, dan stopt de bak ook.
import { execFile, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const POORT = fileURLToPath(new URL("./poort.mjs", import.meta.url));
const BEHEER = `$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Threading;
public static class Bak {
  [DllImport("kernel32", SetLastError=true)] static extern IntPtr CreateJobObject(IntPtr a, string n);
  [DllImport("kernel32", SetLastError=true)] static extern bool SetInformationJobObject(IntPtr j, int c, IntPtr i, int l);
  [DllImport("kernel32", SetLastError=true)] static extern bool QueryInformationJobObject(IntPtr j, int c, IntPtr i, int l, IntPtr r);
  [DllImport("kernel32", SetLastError=true)] static extern bool AssignProcessToJobObject(IntPtr j, IntPtr p);
  [DllImport("kernel32", SetLastError=true)] static extern bool TerminateJobObject(IntPtr j, uint c);
  [DllImport("kernel32", SetLastError=true)] static extern IntPtr OpenProcess(uint r, bool e, int p);
  [DllImport("kernel32")] static extern bool CloseHandle(IntPtr h);
  static Dictionary<string, IntPtr> bakken = new Dictionary<string, IntPtr>();
  static string Maak(string id, int pid) {
    IntPtr j = CreateJobObject(IntPtr.Zero, null), b = Marshal.AllocHGlobal(144);
    for (int i = 0; i < 144; i++) Marshal.WriteByte(b, i, 0);
    Marshal.WriteInt32(b, 16, 0x2000); // stop alles als de bak dichtgaat
    bool ok = SetInformationJobObject(j, 9, b, 144); Marshal.FreeHGlobal(b);
    IntPtr p = OpenProcess(0x0101, false, pid);
    ok = ok && p != IntPtr.Zero && AssignProcessToJobObject(j, p);
    int fout = Marshal.GetLastWin32Error(); if (p != IntPtr.Zero) CloseHandle(p);
    if (!ok) { CloseHandle(j); return "fout " + fout; }
    bakken[id] = j; return "ok";
  }
  static string Stop(string id) {
    IntPtr j; if (!bakken.TryGetValue(id, out j)) return "ok";
    TerminateJobObject(j, 1); IntPtr b = Marshal.AllocHGlobal(48); int over = 1;
    for (int i = 0; i < 200 && over > 0; i++) { if (QueryInformationJobObject(j, 1, b, 48, IntPtr.Zero)) over = Marshal.ReadInt32(b, 40); if (over > 0) Thread.Sleep(50); }
    Marshal.FreeHGlobal(b); CloseHandle(j); bakken.Remove(id); return over == 0 ? "ok" : "fout: nog " + over;
  }
  public static string Doe(string r) { string[] d = r.Split(' '); return d[1] + " " + (d[0] == "maak" ? Maak(d[1], int.Parse(d[2])) : Stop(d[1])); }
}
'@
[Console]::Out.WriteLine('0 ok')
while ($null -ne ($r = [Console]::In.ReadLine())) { [Console]::Out.WriteLine([Bak]::Doe($r)) }`;

// Eén beheerder per klusjesman, pas gestart als hij nodig is. Sluit de klusjesman,
// dan sluit de invoer, stopt de beheerder en ruimt Windows alle bakken op.
let beheerder = null;
let teller = 0;
function haalBeheerder() {
  if (beheerder) return beheerder;
  const p = spawn("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(BEHEER, "utf16le").toString("base64")], { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  const wachters = new Map();
  let rest = "", dood = false;
  const weg = () => { dood = true; beheerder = null; for (const w of wachters.values()) w("fout: beheerder gestopt"); wachters.clear(); };
  p.on("error", weg); p.on("exit", weg); p.stdin.on("error", () => {});
  p.stdout.setEncoding("utf8").on("data", (d) => {
    rest += d;
    for (let i; (i = rest.indexOf("\n")) >= 0; rest = rest.slice(i + 1)) {
      const [id, ...uit] = rest.slice(0, i).trim().split(" ");
      wachters.get(id)?.(uit.join(" ")); wachters.delete(id);
    }
  });
  const antwoord = (id) => new Promise((ok) => (dood ? ok("fout: beheerder gestopt") : wachters.set(id, ok)));
  const klaar = antwoord("0");
  p.unref(); p.stdin.unref?.(); p.stdout.unref?.();
  beheerder = { vraag: async (wat, id, pid = "") => {
    const start = await klaar;
    if (start !== "ok") return start;
    const a = antwoord(String(id)); if (!dood) p.stdin.write(`${wat} ${id} ${pid}\n`); return a;
  } };
  return beheerder;
}

// Eén proces en zijn directe kinderen stoppen (voor een klusjesman die hangt: zijn
// beheerder merkt dat en stopt de rest).
export const stopBoom = (pid) => new Promise((ok) => execFile("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: 60000 }, () => ok()));

// Geeft { stdout, stderr } terug. Fouten hebben .stdout, .stderr en .code of .verlopen.
export async function draaiProces(bestand, args, { cwd, env, minuten = 15, invoer } = {}) {
  const id = ++teller;
  const bak = haalBeheerder();
  const p = spawn(process.execPath, [POORT, bestand, ...args], { cwd, env, windowsHide: true, stdio: ["pipe", "pipe", "pipe", "ipc"] });
  const houvast = setInterval(() => {}, 60000); // houdt ons wakker terwijl we op de beheerder wachten
  try {
    return await new Promise((ok, fout) => {
      let stdout = "", stderr = "", verlopen = false;
      const mis = (err) => fout(Object.assign(err, { stdout, stderr, verlopen }));
      p.stdout.setEncoding("utf8").on("data", (d) => (stdout += d));
      p.stderr.setEncoding("utf8").on("data", (d) => (stderr += d));
      p.stdin.on("error", () => { /* programma was al gestopt */ });
      p.on("error", mis);
      let klok;
      p.on("close", (code) => {
        clearTimeout(klok);
        if (verlopen) return; // de time-out hieronder meldt het, pas als alles stil is
        if (code === 0) ok({ stdout, stderr }); else mis(Object.assign(new Error(`Stopte met code ${code}.`), { code }));
      });
      bak.vraag("maak", id, p.pid).then((r) => {
        // Zonder bak niet starten: dan zou stoppen niet zeker zijn.
        if (r !== "ok") { p.kill(); return mis(new Error(`Kon het programma niet veilig starten (${r}).`)); }
        klok = setTimeout(async () => {
          verlopen = true;
          const s = await bak.vraag("stop", id);
          mis(new Error(`Duurde langer dan ${minuten} minuten en is gestopt${s === "ok" ? "" : ` (${s})`}.`));
        }, minuten * 60000);
        p.send("start", () => {});
        p.stdin.end(invoer);
      });
    });
  } finally {
    await bak.vraag("stop", id); // ook na een gewoon einde: niets laten slingeren
    clearInterval(houvast); // pas nu: anders stopt de klusjesman voordat het resultaat terug is
  }
}
