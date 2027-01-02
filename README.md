# Pianoform

Pianoforte a coda simulato nel browser, con due motori (Regolazioni → Sound engine):

- **Ibrido** (default): ogni nota è un campione dell'Accurate-Salamander (Salamander Grand
  Piano rimasterizzato: note riaccordate, livelli uniformi, rumori rimossi), accordato
  dal modello (temperamenti, diapason, stretch); smorzatori, mezzo pedale e risonanza
  simpatica sono calcolati dalle corde fisiche, eccitate dai campioni. Otto strati di
  velocità; livello e brillantezza sono interpolati tra gli strati (filtro a mensola
  tarato sui campioni), le note ribattute ruotano tra due o tre strati, mai lo stesso due volte di fila, e variano di poco
  intonazione e livello. Fino al Do♯2 sotto i campioni suona anche la corda fisica, filtrata sotto
  180 Hz ("Bass body", default 300%): lì i campioni Salamander hanno fondamentali deboli e da soli i bassi suonano
  come note medie. Dal Re2 la fondamentale nel campione c'è, e la corda, a livello pari e con un'altra fase per ogni strato di
  velocità, la cancellava: il corpo viene da una mensola a 180 Hz sul campione stesso (+5 dB, nulla dal Mi♭3). Dopo 1 s il corpo cala con un T60 aggiuntivo di 30 s, altrimenti con il pedale
  la corda (coda di 40 s) restava da sola come rombo dopo la fine del campione. L'allargamento stereo agisce solo sul modello fisico (sui campioni, già stereo,
  porterebbe l'immagine in controfase). Sei registrazioni (Fa♯3, La3, La4, Do5, La6, Re♯7) hanno i due microfoni quasi in
  controfase e in mono perdevano fino a 8 dB: il canale destro si capovolge al caricamento (`SMP_FLIP` in `js/audio.js`).
  La fisica copre poi quello che un campione non può sapere (vedi "Taratura dell'ibrido"): ribattute che si sommano alla
  corda che vibra già, alone dopo il rilascio, risonanza col pedale, una corda, velocità di rilascio, carattere dei singoli tasti.
- **Modello fisico**: corde a guida d'onda digitale con martelletto non lineare,
  dispersione, accoppiamento al ponticello, tavola armonica **misurata** e sala a
  convoluzione, senza campioni.

## Taratura dell'ibrido

Regola: la corda fisica non suona mai sopra le armoniche che il campione ha già (si cancellano); modifica il campione o suona
dove il campione tace. Costanti in testa a `js/piano-worklet.js`, scelte misurando registrazioni vere (nel repo ci sono solo
i numeri ricavati, nessun loro file):

| Effetto | Riferimento | Vero | Prima | Ora |
|---|---|---|---|---|
| Alone col pedale, fuori dalle armoniche della nota (Mi3-Fa4, 0,3-1 / 1-2 / 2-3,5 / 3,5-5 s) | Osiris Piano (CC0), note con e senza pedale | −25 −33 −39 −43 dB | −36 −40 −44 −46 | −25 −30 −37 −43 |
| Coda dopo il rilascio (0,2-0,4 / 0,4-0,8 / 0,8-1,6 s, tasto tenuto 1 s) | Salamander V3 "harm" (CC BY 3.0); Maestro CF-3 | −50 −61 −72 dB | −45 −73 −112 | −40 −54 −71 |
| Differenza tra due tasti vicini (prime 16 armoniche) | University of Iowa, ogni tasto registrato | 8,0 dB | 1,0 nello stesso campione | 3,1 |
| Vibrazione che resta dopo un secondo colpo | modello fisico (martelletto e corda) | 100% | 0% in 0,1 s | 100%, al massimo 3 suoni per tasto |
| Una corda | modello fisico (due corde su tre, feltro più morbido) | | solo −2,5 dB | anche −3,5 dB sugli acuti e coda più lunga |

La velocità di rilascio (0x80) conta solo se nel file o sulla tastiera assume almeno tre valori diversi: quasi tutti i programmi
scrivono un numero fisso.

## Avvio

```sh
./serve.sh          # http://127.0.0.1:8765/
./serve.sh 9000     # altra porta
```

Serve un server statico (non `file://`): AudioWorklet, moduli ES e `fetch` non
funzionano su file locale, e il contesto Web Audio richiede un'origine sicura.

## Deploy su alextech.ai

```sh
./deploy-alextech.sh            # https://www.alextech.ai/strumenti/pianoform/
./deploy-alextech.sh --dry-run  # mostra cosa cambierebbe
```

Prima esegue `node scripts/build.mjs`: il codice va online minificato e senza sourcemap
(`dist/`, ignorata da git), i sorgenti di `js/` restano in locale. Poi carica via rsync (host SSH `alextech`) solo i file dell'app in una cartella dedicata
sul server e verifica che pagina, worklet e campioni rispondano 200. La scheda
nella pagina Strumenti del sito sta nel repo alextech (`strumenti.php`).
I font sono locali (`fonts/`, OFL): la CSP di alextech.ai non ammette CDN.

## Struttura

| file | cosa fa |
|---|---|
| `js/model.js` | progetto fisico delle corde: tempi di decadimento, inarmonicità, perdita in funzione della frequenza, scordatura, temperamenti storici, parametri di default e preset |
| `js/piano-worklet.js` | motore audio (AudioWorklet): corde, martelletto, smorzatori, pedali, risonanza simpatica, rumori di rilascio, limitatore, allargamento stereo |
| `js/audio.js` | grafo: corde → tre tavole misurate + diretto → sala → master → limitatore |
| `js/halls.js` | quattro sale calcolate × quattro posti (Settings → Room → Hall): sorgenti immagine per le prime riflessioni, coda dalla teoria statistica (Eyring, Barron); rapporto diretto/riverbero dato dal calcolo. Default: la sala semplice di `audio.js` |
| `js/midi.js` | parser MIDI (formato 0/1/2), normalizzazione delle velocità e scrittore SMF per l'export delle esecuzioni |
| `js/xml.js` | parser MusicXML (score-partwise 3.x/4.0) con mini-tokenizzatore autonomo: spartiti con ritornelli, finali e rimandi (D.C., D.S., Coda, Fine) svolti, righi, accordi, legature, tempi, dinamiche e forcelle, sforzati, accenti, staccato, acciaccature e corone |
| `js/score.js` | spartito scorrevole: `engrave()` decide righi, alterazioni (valide fino alla stanghetta), accordi e travature; `ScoreView` disegna chiavi, armatura, battute e note attive in colore; clic = vai lì |
| `js/beats.js` | griglia delle battute (`song.grid`: istante, battuta, movimento), da MIDI metrici e MusicXML; usata da spartito, metronomo, battuta a vuoto e contatore |
| `js/express.js` | interpretazione dei brani piatti ("Expression"): melodia, frasi, dinamica, articolazione, tempo. Le note tengono i valori scritti (`s0`, `e0`, `v0`) accanto a quelli suonati (`start`, `end`, `v`, `lag`) |
| `js/setup.js` | cursori del suono con i loro limiti, pulizia delle configurazioni salvate o ricevute, preset, collegamento condivisibile |
| `js/renderer3d.js` | vista 3D three.js: cassa in lacca nera o vetro (Regolazioni → View → Finish), telaio in ghisa con fori e barre, caviglie, corde cilindriche deformate nel vertex shader (vibrazione e impulso che le percorre), onde sulla tavola, smorzatori, tasti e pedali 3D, ombre, riflessi da studio, bloom; tasto destro ruota, rotella avvicina, doppio clic ripristina |
| `js/renderer.js` | vista 2D su canvas, usata solo se WebGL non è disponibile |
| `js/keys.js` | vista "Tastiera" (Regolazioni → View): 88 tasti piatti a tutta larghezza su canvas 2D, niente WebGL — le note in arrivo scendono sui tasti (impara), quelle suonate salgono come un piano-roll colorato per velocity, pannello con l'ultima velocity e i pedali cliccabili |
| `js/engine.js` | il motore come libreria: `Pianoform.create(ctx)` per usarlo in altri progetti |
| `js/vendor/` | three.js r170 e addon (licenza MIT in `THREE-LICENSE`), parser SMF midi-file 1.2.4 (MIT in `MIDI-FILE-LICENSE`, due ritocchi marcati `[Pianoform]`), locali: nessun CDN |
| `js/main.js` | interfaccia, riproduzione, registrazione, metronomo, sezione A-B, export WAV/MIDI, collegamento condivisibile, pannello Regolazioni |
| `sw.js` + `manifest.webmanifest` + `icons/` | PWA: installabile e utilizzabile offline. Due cache: codice (nuova a ogni versione) e `pianoform-media-1` (campioni, risposte, font, brani), che resta tra gli aggiornamenti |
| `ir/` | risposte all'impulso della tavola armonica (misurate) + `CREDITS.txt` |
| `demo/` | brano di apertura + `CREDITS.txt`; se cambia, cambiarne il `?v=` in `js/main.js` e `sw.js` |
| `samples/` | campioni del motore ibrido (Accurate-Salamander: 240 FLAC fino a 8 s, più 128 code `…t.flac` a un quarto della frequenza per le note fino a Fa♯4; 75 MB) + `CREDITS.txt` |
| `test/` | test headless: `npm test` (parser MIDI/XML, battute, trasposizione, spartito, WAV, configurazioni, motore, sale, temperamenti) |

## Taratura

Il suono è stato tarato misurando l'esecuzione di riferimento (`Arabesque n. 1`,
Debussy) e confrontandola, spettro per spettro, con l'output del motore.
I valori di default sono quelli che minimizzano lo scarto:

| grandezza | video di riferimento | Pianoform |
|---|---|---|
| correlazione L/R, banda 250 Hz–1 kHz | 0,23 | 0,35 |
| laterale/medio, stessa banda | −2,0 dB | −3,1 dB |
| corpo a 4 kHz (rel. al totale) | −30,8 dB | −32,3 dB |
| centroide spettrale degli accordi | 523 Hz | 539 Hz |
| loudness integrata | −14,8 LUFS | −15,2 LUFS |
| coda T20 | 1,75 s | 1,25 s |

## Pedali

I tre pedali sono cliccabili sul pianoforte e funzionano anche da tastiera:

| pedale | MIDI | effetto | tasto |
|---|---|---|---|
| forte | CC 64 | sostenuto (tutti gli smorzatori si alzano) | `spazio` |
| tonale | CC 66 | sostenuto selettivo: restano sospese solo le note già premute | `shift` destro |
| una corda | CC 67 | pedale d'esercizio: il martelletto è più morbido e colpiscono 2 corde su 3 | `shift` sinistro |

Nelle esecuzioni registrate i pedali si muovono come nel brano originale: in un
Debussy, per esempio, si usa solo il sostenuto.

**Sostenuto automatico**: molti MIDI non contengono i dati del pedale (è il caso di
`Arabesque1_Mutopia.mid` e `Gymnopedie No.1.mid`), e senza sustain il brano suona
secco e scollegato. In quel caso il pedale viene ricavato dall'armonia (`autoPedal` in
`js/midi.js`): si alza subito dopo l'attacco quando cambia il basso o le note si
impasterebbero, e torna giù 0,2 s dopo; scale veloci e pause restano senza pedale.
Si disattiva dal cursore "Sostenuto automatico" (Regolazioni → Suono); sui file che hanno già i dati del
pedale non viene mai applicato.

## Interpretazione

Quasi tutta la libreria è scritta a velocità unica e a tempo di metronomo. **Expression** (Regolazioni → Sound, default
100%) dà a questi brani, e solo a questi, quello che ci metterebbe un pianista. `js/express.js`, nell'ordine:

1. **Analisi**: la melodia è la nota più acuta di ogni attacco, se non riempie sotto una nota tenuta; le frasi si tagliano
   dove la melodia respira (nota lunga, pausa, inizio di battuta) cercando lunghezze regolari.
2. **Dinamica**: arco della frase, melodia sopra il resto e più forte dove sale, accompagnamento che cresce verso l'acuto,
   accordi pieni più forti, tempi forti appena segnati. Si somma alle dinamiche scritte, che si stringono attorno al
   mezzoforte (pendenza 0,45): vedi "Livelli e tocco".
   Una frase già sentita (stesse note nella melodia) non torna identica: le note cambiano di 3-4 punti, il livello resta.
   Su 19 passaggi ripetuti di Vienna 4x22 i pianisti fanno così (2-6 punti per nota) e non suonano la ripresa più piano.
3. **Articolazione**: melodia legata (30 ms di sovrapposizione nelle note lente, tasto lasciato poco prima della successiva
   sotto 0,3 s), note ribattute staccate, respiro a fine frase. Staccato e pause scritti restano.
4. **Tempo**: la frase scorre al centro e rallenta alla fine, l'ultima nota prima di ogni battuta si fa aspettare un
   po', il brano rallenta sulle ultime due battute; note, pedale e
   battute si spostano insieme. In un accordo la melodia parte per prima, il resto la segue di 5-15 ms.

Un brano è "piatto" se ha le battute e se quasi ogni nota ha la velocità della precedente nella sua traccia: esecuzioni
registrate e registrazioni proprie restano intatte. Se il file cambia già tempo spesso, il punto 4 si salta; si salta anche
in modalità Aspetta e col metronomo. Niente numeri casuali: stesso brano, stessa esecuzione, anche nell'export WAV.
Lo spartito si impagina sempre sui valori scritti.

**Taratura.** Le ampiezze di dinamica, tempo e pedale sono ricavate dalle misure sul
[Vienna 4x22 Piano Corpus](https://github.com/CPJKU/vienna4x22) (W. Goebl, CC BY 4.0): quattro brani, 22 pianisti ciascuno,
ogni nota suonata abbinata a quella scritta. Nel repo entrano solo i numeri ricavati, non i dati. Per rifare il confronto:
`node --import ./test/register.mjs scripts/compare-vienna.mjs <cartella vienna4x22>`. Somiglianza alla media dei 22 (tra
parentesi quella di un singolo pianista): dinamica 0,75 (0,87), tempo 0,49 (0,88); accordo sul pedale 74% (74%). Prima della
taratura: 0,57, 0,32 e 46%. Il 100% è l'intensità più vicina alle esecuzioni vere: la dinamica dista in media 10,4 punti di
velocità da ciascun pianista (tra loro distano 9,9; senza Expression 14,1; al 60% 11,2). Oltre il 120% ci si riallontana.
La variazione delle riprese (2027-01-01) aggiunge circa 0,1 punti di distanza.

**Livelli e tocco** (2027-01-02). Vienna 4x22 non ha quasi passi veloci né grandi contrasti scritti, quindi queste due regole
vengono da MAESTRO v3 (Google, CC BY-NC-SA 4.0; anche qui solo i numeri). 33 brani della libreria abbinati nota per nota a 77
esecuzioni, velocità media della melodia e distacco dal resto:

| scritto | pianisti | prima | ora |
|---|---|---|---|
| pp (1-35) | 63, +12 | 28, +5 | 52, +14 |
| p (35-48) | 64, +10 | 45, +8 | 59, +13 |
| mf (60-72) | 70, +12 | 70, +12 | 70, +12 |
| f (88-100) | 77, +11 | 102, +15 | 84, +10 |
| ff (100-127) | 80, +11 | 105, +15 | 93, +11 |

Distanza media dai pianisti: da 20,0 a 13,7 punti. La pendenza vera è 0,26; 0,45 lascia più contrasto tra piano e forte.
Prima un piano cadeva sugli strati più scuri dei campioni e le note medio-alte suonavano piatte e impastate.
Tocco, su 300 esecuzioni: il tasto si lascia 9 ms prima della nota successiva a 90 ms di intervallo, 29 a 150.

## Suonare

- **Vista Tastiera** (Regolazioni → View → Keyboard): pianoforte piatto a tutta larghezza,
  niente 3D: pesa molto meno sulla GPU (meno glitch audio e meno batteria su tablet e
  portatili). Le note del brano scendono verso i tasti, la scia di ciò che suoni sale come
  un piano-roll colorato per velocity; in alto a destra velocity dell'ultima nota e pedali. Sul telefono è la
  vista di partenza, con tasti ingranditi: la tastiera in miniatura si trascina.
- **Latenza**: Regolazioni → Audio latency (bassa / bilanciata, è il `latencyHint` del
  contesto); i millisecondi reali sono in cima alle regolazioni. Cambiare valore ricostruisce
  il grafo senza ricaricare i campioni.
- **Velocity dal vivo**: Calibrate (suona il tuo pianissimo e il tuo fortissimo: l'intervallo
  viene steso su tutta la dinamica), curve Light/Medium/Heavy e velocity fissa.
- **MIDI**: il menu "MIDI keyboard" sceglie i dispositivi e il canale (uno solo o tutti).
- **Aspetta** (clessidra): il brano si ferma a ogni attacco e riparte quando suoni le note
  giuste; l'accordo si sblocca quando le hai suonate tutte.
- **Registrazione retroattiva**: gli ultimi 5 minuti di esecuzione live restano sempre in
  memoria; Export → "Save what I just played" li scrive in .mid senza premere Record.
- **Tastiere corte** (61/76 tasti, Regolazioni → View): l'estensione fisica è evidenziata
  nella vista Tastiera e l'ingresso MIDI è trasposto d'ottava con lo stesso spostamento.

## Note

- **Velocità**: molti MIDI usano scale di velocità più basse della media. Al
  caricamento, se la mediana è sotto 70, il motore compensa da solo (cursore
  "Velocità del file" in Regolazioni → Suono).
- **Rumore del pedale**: spento di default (`pedNoise` = 0); si riaccende dal
  cursore "Rumore del pedale". Il **rilascio dei tasti** (scatto della molla e
  stridio del feltro sulla corda viva) è attivo: cursore "Rumore di rilascio".
- **Note lunghe**: fino a Fa♯4 ogni campione prosegue oltre gli 8 s con una coda a bassa risoluzione (~70 MB in memoria),
  caricata dopo i campioni; con meno di 4 GB di memoria dichiarata non si carica e le note finiscono a 8 s.
- **Export WAV**: usa lo stesso grafo della riproduzione, via `OfflineAudioContext`; 44,1 o 48 kHz, 24 bit
  oppure 16 bit con dither triangolare.
- **Grafica automatica**: con "Graphics quality → automatic" la qualità scende se i fotogrammi sono lenti; a
  strumento fermo la scena si ridisegna 3 volte al secondo.

## Inizio di un brano

Play aspetta che il motore sia pronto (campioni già nel worklet, che risponde a un `ping`), poi il tempo parte 2 secondi
prima della prima nota: spartito e note cadenti si muovono già e le prime note arrivano al worklet in anticipo. Un brano che
comincia già con 2 secondi di silenzio non ne aggiunge altri; la battuta a vuoto sta dentro l'attesa. Vale dall'inizio del
brano, non quando si riprende a metà né nei giri della sezione A-B. Su linea lenta un secondo tocco su Play parte subito, con il
modello fisico.

**Campioni a strati**: si suona appena arriva il primo strato di velocità (il medio, 7 MB); gli altri sette e le code si
scaricano in sottofondo, uno alla volta, dal più utile (`SMP_ORDER` in `js/audio.js`). Finché ne manca uno, il worklet usa il più
vicino già arrivato e lo riporta al livello e alla brillantezza giusti: con uno strato solo lo scarto dal pianoforte completo è
al massimo 0,5 dB di livello e 0,6 dB per ottava di timbro, tra velocità 35 e 120. A 20 Mbit/s la prima nota
campionata arriva dopo 3 s invece di 28. Uno strato che non si scarica viene ritentato ogni 5 s; l'export WAV li aspetta tutti.

## Studiare

- **Spartito**: pulsante "Score"; chiavi, armatura, stanghette e travature da MusicXML e dai MIDI
  a tempo (le esecuzioni libere mostrano solo le note). Clic = vai al punto, trascina o rotella =
  scorri; dopo 4 s torna a seguire la musica.
- **Ritornelli** (MusicXML): `playOrder` in `js/xml.js` mette le battute nell'ordine in cui si suonano, e spartito, contatore e
  durata seguono quell'ordine. Senza segno d'inizio si riparte dalla fine del ritornello precedente; dopo un D.C. o un D.S. i
  ritornelli non si ripetono e si prende l'ultimo finale. Alla ripresa tornano tempo, tonalità e dinamica scritti in quel punto.
- **Sezione A-B**: A segna l'inizio, B la fine e mette in ripetizione; il pulsante
  loop alterna spento → tutto il brano → A-B. "Speed up at every loop" alza il tempo a ogni giro fino al 100%.
- **Trasposizione** (±12 semitoni) del brano, armatura compresa; si azzera al brano successivo.
- **Metronomo**: mentre il brano suona segue le sue battute, altrimenti 40–208 bpm. Battuta a vuoto opzionale.
- **Mani**: ogni traccia ha solo (S) e un cursore per la dinamica.
- **Registra**: ogni ripresa finisce in Open → Recent e si riascolta com'è stata suonata; Export la salva in .mid.
- **Copia link**: suono e, per i brani della libreria, anche brano, tempo, tonalità e sezione A-B,
  nell'indirizzo `#p=…`. I valori ricevuti sono limitati ai campi e agli estremi dei cursori.

## Temperamenti

Oltre all'equabile, `noteFreq` applica tabelle di centesimi per classe di altezza
ancorate a Do (valori da Barbour): pitagorica, mesotonica ¼ di comma (Aaron),
Werckmeister III, Kirnberger III, Vallotti. Si scelgono in Regolazioni → Accordatura:
con i preset "Sala barocca" o "Pianoforte d'epoca" le terze delle tonalità vicine diventano
pure e le tonalità lontane cambiano colore.

## Usarlo come libreria

```js
import { Pianoform } from './js/engine.js';
const p = await Pianoform.create(new AudioContext());
p.noteOn(60, 96); p.pedal(64, 127);
await p.setParams({ temper: 'werckmeister', a4: 430 });
```

## Sviluppo

```sh
npm test                  # node --test: parser, round-trip MIDI, motore
./serve.sh                # poi: installabile come PWA (sw.js pre-cacha tutto)
```

## Licenza

Copyright (C) 2026 Alessandro Del Rosso. Il codice di Pianoform è distribuito con licenza
**GNU AGPL 3.0 o successiva** (`LICENSE`).

Restano con la propria licenza i materiali di terzi: `js/vendor/` (MIT), `fonts/`,
`samples/` e `ir/` (CC BY, vedi `CREDITS.txt`), la libreria `lib/` (`lib/LICENSES.txt`).
Il brano di apertura (`demo/`, Chopin, Grande valse brillante op. 18) viene da PDMX, con i ritornelli e due trilli scritti per esteso
(i trilli il parser MusicXML non li svolge); se non si scarica resta il preludio di Bach generato da `js/demo.js`. Il brano di prova in `test/` (Bach, BWV 772) viene da PDMX (CC0). I font Cormorant Garamond e Inter
sono sotto SIL Open Font License 1.1. La libreria `lib/` non è nel repository per dimensioni.

## Crediti

Le risposte all'impulso della tavola armonica derivano dal dataset di Niko Plath
(Universität Hamburg), licenza CC BY 4.0 — vedi `ir/CREDITS.txt` per i dettagli
di stima, trattamento e correzioni.

I campioni del motore ibrido sono dell'Accurate-Salamander Grand Piano V6.3a di Chisato
Yamauchi (CC BY 4.0), rimasterizzazione del Salamander Grand Piano V3 di Alexander Holm
(Yamaha C5, CC BY 3.0) — vedi `samples/CREDITS.txt`.

## Riferimenti

Chaigne & Askenfelt 1994 (martelletto non lineare) · Bank 2000/2003 (modello a
guida d'onda) · Välimäki et al. (filtri di perdita) · Van Duyne & Smith 1994
(dispersione) · Weinreich 1977 (accoppiamento al ponticello).
