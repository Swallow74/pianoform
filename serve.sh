#!/bin/sh
# Avvia il server statico locale di Pianoform.
# Necessario: AudioWorklet, fetch delle IR e moduli ES non funzionano su file://
# (e il contesto Web Audio richiede un origine sicura: http://localhost va bene).
cd "$(dirname "$0")" || exit 1
PORT="${1:-8765}"
echo "Pianoform  →  http://127.0.0.1:${PORT}/"
exec python3 -m http.server "$PORT" --bind 127.0.0.1
