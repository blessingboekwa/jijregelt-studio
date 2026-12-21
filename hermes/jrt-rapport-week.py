# Hermes-taak (zonder AI): weekrapport met de statistieken van TikTok en Instagram.
# Haalt eerst de nieuwste cijfers op bij WoopSocial (alleen lezen) en drukt het rapport af;
# Hermes stuurt die uitvoer naar Telegram. Er wordt nooit iets gepost of gewijzigd.
import subprocess, sys
sys.stdout.reconfigure(encoding="utf-8")  # Nederlandse tekens goed naar Telegram
NODE = r"C:\Program Files\nodejs\node.exe"
MAP = r"C:\Users\b.boekwa\Apps\jijregelt-studio\bode"
try:
    r = subprocess.run([NODE, MAP + r"\bode.mjs", "--rapport", "week", "--vernieuw"], cwd=MAP,
                       capture_output=True, text=True, encoding="utf-8", timeout=300,
                       creationflags=subprocess.CREATE_NO_WINDOW)
except Exception as e:
    print(f"Weekrapport maken lukte niet: {e}")
    sys.exit(1)
# Alleen het rapport doorsturen, niet de logregels van het ophalen.
regels = [l for l in r.stdout.splitlines() if not l[:4].isdigit()]
print("\n".join(regels).strip() or f"Weekrapport maken lukte niet: {r.stderr.strip()[-300:]}")
sys.exit(0 if r.returncode == 0 else 1)
