# AGENTS.md — Pianoform

Pianoforte a coda simulato nel browser: PWA statica (HTML, moduli ES, AudioWorklet), nessun backend. In locale si lavora sui sorgenti senza build; solo il deploy passa da una build di produzione (sotto). Struttura e taratura in `README.md`.

## Fine di ogni sessione di modifiche: test, commit, push, deploy (automatici)

Autorizzazione permanente dell'utente: a fine di **ogni** sessione che modifica l'app, prima della risposta finale, esegui **senza chiedere**, in quest'ordine:

1. **Test**: `npm test`. Se fallisce, fermati e riporta: niente commit né deploy.
2. **Commit**: solo i file toccati nella sessione (mai `git add -A` alla cieca), messaggio breve in italiano. **Il repo è pubblico**: niente segreti, niente brani o spartiti protetti da copyright, niente output pesanti (`test/out/` è ignorato).
3. **Push**: `git push` (remote `origin` = `Swallow74/pianoform`). Mai `--force`, mai `--no-verify`; se il push fallisce o richiede un merge, non risolverlo da solo: riporta.
4. **Deploy**: `./deploy-alextech.sh`. Deve chiudere con `Deploy OK`; altrimenti riporta l'errore.

Sessioni di sola lettura/analisi: niente commit né deploy.

## Deploy su alextech.ai

```sh
./deploy-alextech.sh            # → https://www.alextech.ai/strumenti/pianoform/
./deploy-alextech.sh --dry-run  # mostra cosa cambierebbe, non carica nulla
```

- **Codice minificato online, sorgenti pubblici** (AGPL, dal 2026-12-23) (dal 2026-11-30): lo script lancia prima `node scripts/build.mjs` (esbuild, devDependency: `npm i` se manca `node_modules`), che scrive `dist/` (ignorata da git): `js/main.js` con tutti i moduli accorpati, `js/renderer3d.js` e `js/piano-worklet.js`, minificati, **senza sourcemap**, con banner di copyright; `js/vendor/` copiata com'è (three e addon restano esterni via importmap); `index.html` e `sw.js` copiati con i `?v=` di questi tre file e la costante `CACHE` resi hash del contenuto. Online non va mai `js/` dei sorgenti, né `engine.js`. Un nuovo modulo importato da `main.js` entra da solo nel bundle; un nuovo file caricato per URL (worklet, `new URL(...)`) va aggiunto alla build. Se cambia la grafia di un `import` dinamico o del worklet, verificare che `build.mjs` trovi ancora il suo `?v=` (altrimenti si ferma con errore).
- rsync via SSH (host `alextech`, già configurato in `~/.ssh/config`) verso `home/strumenti/pianoform/` su Aruba. Carica solo la whitelist `ITEMS` dello script (`dist/index.html`, manifest, `dist/sw.js`, `css`, `dist/js`, `fonts`, `icons`, `ir`, `samples`); `--delete` agisce solo dentro quella cartella. Poi verifica che pagina, sw, worklet, font e un campione rispondano 200.
- **Nuovo file o cartella che serve all'app nel browser** → aggiungerlo a `ITEMS` nello script, altrimenti non arriva sul server. Test, script, README e `.opencode/` restano locali di proposito.
- Il primo caricamento porta ~75 MB di campioni; i successivi solo i file cambiati.
- Se lo script dice che SSH non risponde (uscita muta, nessun errore): socket ControlMaster rimasto indietro, `rm -f /tmp/ssh-cm-*` e riprova. Su macOS `timeout` non esiste.
- La scheda nella pagina Strumenti e la voce in sitemap stanno nel repo alextech (`/Volumes/Kingstone/Progetti/siti-web/alextech`, `strumenti.php`, `sitemap-0.php`): toccarle solo se cambiano nome, descrizione o URL dell'app. Il codice dell'app non va mai copiato in alextech.

## Vincoli dal sito ospite

- **Header e footer sono quelli di alextech.ai**, inseriti dal server (`includes/app-shell.php` nel repo alextech): qui non vanno copiati né aggiunti link "torna al sito". L'app sta tutta in `#app`, alto quanto la finestra meno l'header (`--at-header`, 0 a schermo intero e assente in locale). Pannelli e splash sono `absolute` dentro `#app`, non `fixed`.
- Il service worker cancella solo le cache `pianoform-*`: quelle del sito stanno sulla stessa origine.

- **CSP di alextech.ai**: `default-src 'self'`, `font-src 'self'`, `connect-src 'self'`. Niente CDN (font, script, librerie): tutto locale, come `fonts/` e `js/vendor/`. Una risorsa esterna funziona in locale ma si rompe online.
- **Cache**: JS/CSS hanno `max-age` di 1 giorno. Online i `?v=` di `main.js`, `renderer3d.js`, `piano-worklet.js` e la `CACHE` del service worker sono hash calcolati dalla build: per il JS non serve più toccare nulla. **A mano restano i CSS**: modificando `css/style.css` incrementa il suo `?v=N` (in `index.html` e in `CORE` di `sw.js`) e la costante `CACHE` di `sw.js`. I `?v=` dei sorgenti in `js/` servono solo in locale.
- **Campioni, risposte, font e brani** stanno nella cache `pianoform-media-1`, che sopravvive agli aggiornamenti e non viene mai ricontrollata: se cambia il *contenuto* di un file già pubblicato, cambiarne il `?v=` (o il nome) oppure il numero di `MEDIA` in `sw.js`. Per i campioni: `?v=` in `smpFetch` (`js/audio.js`) e in `isStale` (`sw.js`), che cancella quelli vecchi dai dispositivi.
- **Catalogo della libreria** (`lib/catalog.json` + `.gz`, fuori da git): se cambiano titoli o autori, alzare insieme `v` nel JSON e `LIB_V` in `js/main.js`. Mai rinominare i file (`f`): i collegamenti condivisi li usano; se un file va sostituito, nome nuovo in `f` e `r: {vecchio: nuovo}` nel catalogo (la cache MEDIA non riscarica un nome già visto). Fonti (`p[6]`): 0 PDMX, 1 Mutopia, 2 AlexTech (57 trascrizioni OCR dagli spartiti, 2026-12-30), 3 DCML, 4 ASAP, 5 CCARH (Haydn, Joplin, Scarlatti di craigsapp), 6 NIFC (prime edizioni di Chopin), aggiunte il 2026-12-31. **3, 4 e 5 sono CC BY-NC-SA 4.0: niente pubblicità né uso commerciale dell'app finché restano in libreria**; fonte nuova = voce in `LIB_SRC` + sezione in `lib/LICENSES.txt`. Non ridistribuibili, da non aggiungere: Clavicembalo ben temperato di Humdrum e gli altri repository craigsapp senza licenza. Originale prima della pulizia dei nomi: `midi/catalog-2026-12-01.json`; prima dell'integrazione v7: `midi/catalog-2026-12-31-v6.json`, file sostituiti in `midi/sostituiti/`. Brani forse protetti: tolti da `lib/` e conservati in `midi/copyrighted/` (elenco dell'ultima rimozione: `rimossi-2026-12-25.json`); non rimetterli online. Canti nazisti tolti (non per copyright): `midi/rimossi-altro/`, idem.
- **Metadati v10-v11 (2026-12-31)**: `p[4]` è la durata reale (ultima nota, con tutti i cambi di tempo), misurata sui file con il parser dell'app (dal 2027-01-01, v13, ritornelli dei MusicXML compresi: `v13.mjs` e `v13.py`); per i brani nuovi va calcolata allo stesso modo, mai presa dalle schede PDMX (sbagliate in 2 casi su 3). Autore ignoto = stringa vuota, mai nomi inventati; «Traditional (unattributed)» = melodia popolare senza conferma. Script e regole: `/Volumes/Kingstone/Programmi/ai-audio/copisteria/pianoform-2026-12-31/` (`v9.py`, `cura.py`, `mano.py`, `fam.py`).
- **Ritornelli nei MusicXML** (`playOrder`, 2027-01-01): confrontati con i MIDI della libreria. I MIDI esportati da MuseScore non fanno testo in due casi: senza segno d'inizio tornano all'inizio del brano (A A B A B), e con più parti ripetono i D.C. una volta per parte.
- Un nuovo modulo in `js/` importato da `main.js` va aggiunto a `CORE` di `sw.js` e alla lista dei moduli tolti dal precache in `scripts/build.mjs`.
- Il service worker ha scope `/strumenti/pianoform/` (percorsi relativi `./`): mantenere tutti i percorsi relativi, mai assoluti.

## Verifica nel browser

Locale: `./serve.sh` (http://127.0.0.1:8765/). L'audio parte solo dopo il clic su "Open the lid" (`#enter`). Finita la verifica chiudi sempre il browser di test: `pkill -f "Chrome for Testing"; pkill -f "ms-playwright"; pkill -f "chrome-headless-shell"` (mai il Chrome normale dell'utente).

## Audio → MIDI

Quando serve convertire audio in MIDI usa **dettato**: https://github.com/kobimusic/dettato (già installato in `/Volumes/Kingstone/Programmi/ai-audio/dettato`, fuori dal progetto: venv uv con `.venv/bin/dettato in.mp3 -o out --device cpu`; non va in `ITEMS` né nel deploy). Audio da YouTube: `uvx "yt-dlp[default]" --js-runtimes node --remote-components ejs:github -x --audio-format mp3` (lo yt-dlp di sistema può fallire). MIDI → WAV: `fluidsynth -ni -F out.wav -r 44100 MuseScore_General.sf2 in.mid` (soundfont nella stessa cartella).
