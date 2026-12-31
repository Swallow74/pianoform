#!/bin/bash
# Deploy di Pianoform su alextech.ai, nella sezione Strumenti:
#   https://www.alextech.ai/strumenti/pianoform/
# Carica solo i file dell'app (niente .git, test, script, README) in una
# cartella dedicata sul server: --delete agisce solo lì dentro.
#
#   ./deploy-alextech.sh            # deploy
#   ./deploy-alextech.sh --dry-run  # mostra cosa cambierebbe
set -euo pipefail
cd "$(dirname "$0")"

SSH_HOST="alextech"
REMOTE_DIR="/web/htdocs/www.alextech.ai/home/strumenti/pianoform"
URL="https://www.alextech.ai/strumenti/pianoform/"

DRY=""
[ "${1:-}" = "--dry-run" ] && DRY="--dry-run"

# Build di produzione: codice minificato in dist/ (scripts/build.mjs). Online va dist/js;
# i sorgenti sono pubblici su GitHub (AGPL): dopo ogni deploy il repo deve essere aggiornato.
node scripts/build.mjs

# File e cartelle dell'app (whitelist: tutto il resto resta in locale).
# rsync di dist/js e dist/index.html crea js/ e index.html nella cartella remota.
ITEMS=(dist/index.html manifest.webmanifest dist/sw.js css dist/js fonts icons ir samples demo lib)
for f in "${ITEMS[@]}"; do [ -e "$f" ] || { echo "Manca $f" >&2; exit 1; }; done

# SSH muto con rc≠0 = socket ControlMaster rimasto indietro (vedi AGENTS.md di alextech).
if [ "$(ssh -o LogLevel=ERROR "$SSH_HOST" echo SSH_OK 2>/dev/null)" != "SSH_OK" ]; then
  echo "SSH verso $SSH_HOST non risponde. Socket stale? rm -f /tmp/ssh-cm-* e riprova." >&2
  exit 1
fi

ssh -o LogLevel=ERROR "$SSH_HOST" "mkdir -p '$REMOTE_DIR'"

rsync -rlptvz --delete-after $DRY \
  --exclude='.DS_Store' \
  "${ITEMS[@]}" "$SSH_HOST:$REMOTE_DIR/"

[ -n "$DRY" ] && exit 0

# Verifica: pagina, service worker, worklet e un campione devono rispondere 200.
fail=0
for p in "" sw.js js/piano-worklet.js fonts/inter.woff2 "lib/catalog.json.gz" "samples/$(ls samples | grep -m1 '\.flac$')"; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$URL$p")
  echo "$code  $URL$p"
  [ "$code" = "200" ] || fail=1
done
[ $fail -eq 0 ] && echo "Deploy OK: $URL" || { echo "Deploy con errori" >&2; exit 1; }
