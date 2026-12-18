# Hermes-taak (zonder AI): start de klusjesman van Jij regelt 't studio.
# De klusjesman pakt hooguit één klus (aanvraag -> script, script -> video,
# feedback -> nieuwe versie) en meldt zelf via de studio-app. Hij wordt los
# gestart: een video maken kan langer duren dan deze taak mag lopen.
# Er draait er nooit meer dan één tegelijk (klus.lock); de bode start hem ook,
# als reserve wanneer Hermes uit staat.
# Lege uitvoer = stille tik: Hermes stuurt alleen iets bij een fout.
import subprocess, sys
NODE = r"C:\Program Files\nodejs\node.exe"
MAP = r"C:\Users\b.boekwa\Apps\jijregelt-studio\bode"
try:
    subprocess.Popen([NODE, MAP + r"\klus.mjs"], cwd=MAP, stdin=subprocess.DEVNULL,
                     stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                     creationflags=subprocess.DETACHED_PROCESS | subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW)
except Exception as e:
    print(f"Klusjesman starten lukte niet: {e}")
    sys.exit(1)
