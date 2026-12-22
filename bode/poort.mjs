// Hulpje van processen.mjs: wacht tot dit proces in zijn bak zit en start dan pas het
// echte programma. Zo zit alles wat dat programma start gegarandeerd ook in de bak.
import { spawn } from "node:child_process";
process.once("message", () => {
  process.disconnect();
  const [bestand, ...args] = process.argv.slice(2);
  const p = spawn(bestand, args, { stdio: "inherit", windowsHide: true });
  p.on("error", (err) => { console.error(err.message); process.exitCode = 127; });
  p.on("exit", (code) => { process.exitCode = code ?? 1; });
});
