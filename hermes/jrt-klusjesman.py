# Hermes-taak (zonder AI): start de klusjesman van Jij regelt 't studio.
# De klusjesman pakt hooguit één klus (aanvraag -> script) en meldt zelf
# via de studio-app. Er draait er nooit meer dan één tegelijk (klus.lock);
# de bode start hem ook, als reserve wanneer Hermes uit staat.
# Lege uitvoer = stille tik: Hermes stuurt alleen iets bij een fout.
import subprocess, sys
NODE = r"C:\Program Files\nodejs\node.exe"
KLUS = r"C:\Users\b.boekwa\Apps\jijregelt-studio\bode\klus.mjs"
r = subprocess.run([NODE, KLUS], cwd=r"C:\Users\b.boekwa\Apps\jijregelt-studio\bode",
                   capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=40 * 60)
if r.returncode != 0:
    print(f"Klusjesman stopte met code {r.returncode}: {(r.stderr or r.stdout)[-300:]}")
    sys.exit(1)
