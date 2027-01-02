import { DEFAULTS, PRESETS, ENGINE_REVERB, designAll, LOW, KEYS, TEMPERAMENTS } from './model.js?v=62';
import { SLIDERS, PERSONAL, cleanSetup, presetOf, packLink, unpackLink } from './setup.js?v=1';
import { beatAt, beatLen } from './beats.js?v=1';
import { HALLS, hallInfo } from './halls.js?v=1';
import { buildGraph, applyMix, workletParams, roomBuffer, encodeWav, ensureSamples, cutTails, smpProgress, smpAfter } from './audio.js?v=68';
import { parseMidi, autoPedal, writeMidi, transposeSong } from './midi.js?v=64';
import { parseMusicXml, unzipMxl } from './xml.js?v=65';
import { express, isPlain, toPlayed, toWritten } from './express.js?v=3';
import { bachPrelude } from './demo.js?v=60';
import { PianoView } from './renderer.js?v=61';
import { KeysView } from './keys.js?v=3';
import { ScoreView } from './score.js?v=62';

const $ = (s) => document.querySelector(s);
// la versione cambia quando cambiano i default in js/model.js: le preferenze salvate con i default
// vecchi non vanno a mascherare la taratura nuova (le vecchie restano in 'physis-piano-v1'/'v3', 'pianoform-piano-v1'/'v2'/'v3'/'v4'/'v5'/'v6')
const STORE = 'pianoform-piano-v7';
const DESIGN_KEYS = ['a4', 'temper', 'persp', 'stretch', 'inharm', 'detune', 'hardness', 'sustain', 'bright', 'damper', 'phantom', 'duplex', 'polar', 'prompt', 'after', 'tuneJitter'];
const MIX_KEYS = ['soundboard', 'reverb', 'width', 'presence', 'bass', 'volume', 'loud', 'hallMix'];
const ROOM_KEYS = ['room', 'persp', 'hall', 'seat'];
const WK_KEYS = ['knock', 'pedNoise', 'relNoise', 'symp', 'velCurve', 'maxVoices', 'engine', 'damper', 'body'];
// voci che non toccano le note campionate del motore ibrido (agiscono solo sul modello fisico)
const PHYS_ONLY = new Set(['hardness', 'knock', 'relNoise', 'inharm', 'detune', 'bright', 'polar', 'prompt', 'tuneJitter', 'phantom', 'duplex']);
// nel motore ibrido cambiano solo la risonanza delle corde, non la nota
const PHYS_RES = new Set(['sustain', 'after', 'soundboard']);

let P = { ...DEFAULTS };
let velGainUser = false;   // true se l'utente ha regolato a mano l'amplificazione delle velocità
try {
  const saved = cleanSetup(JSON.parse(localStorage.getItem(STORE) || '{}'));
  // preferenze salvate prima della loudness leggera: si riparte con la loudness spenta, il resto resta
  if ((saved.prefV ?? 0) < 8) delete saved.loud;
  // riverbero dell'ibrido portato a 25%: chi aveva il vecchio default (3%) passa al nuovo
  if ((saved.prefV ?? 0) < 9 && saved.engine !== 'physical' && saved.reverb === 0.03) delete saved.reverb;
  // corpo dei bassi: chi aveva il vecchio default (500%) passa al nuovo (800%)
  if ((saved.prefV ?? 0) < 10 && saved.body === 5) delete saved.body;
  // corpo dei bassi riportato a 300%: chi aveva il default 800% passa al nuovo
  if ((saved.prefV ?? 0) < 11 && saved.body === 8) delete saved.body;
  // Expression a 100%, il punto più vicino ai pianisti veri: chi aveva il vecchio default (60%) passa al nuovo
  if ((saved.prefV ?? 0) < 12 && saved.express === 0.6) delete saved.express;
  Object.assign(P, saved, { prefV: 12 });
} catch (e) { /* storage non disponibile */ }
// un collegamento condiviso (#p=...) prevale sulle preferenze salvate: è quello che l'amico ha tarato
// (solo voci note e nei limiti dei cursori); può portare anche brano della libreria, tempo, trasposizione e sezione A-B
const urlCfg = unpackLink(location.hash);
if (urlCfg) { const c = cleanSetup(urlCfg); Object.assign(P, c); if (c.velGain != null) velGainUser = true; }
const save = () => { try { localStorage.setItem(STORE, JSON.stringify(P)); } catch (e) { /* ignora */ } };
// preferenze dell'interfaccia (non del suono): etichette dei tasti, tempo restante, sezioni aperte,
// vista (piano 3D / tastiera piatta), latenza audio, modalità aspetta, MIDI (dispositivi e canale),
// tastiera fisica corta (61/76 tasti) con spostamento d'ottava
const UI_STORE = 'pianoform-ui-v1';
function isPhone() { return matchMedia('(pointer: coarse)').matches && Math.min(innerWidth, innerHeight) < 600; }
const UI = {
  labels: matchMedia('(pointer: fine)').matches, remain: false, open: { Sound: true, Practice: true, Tracks: true },
  view: isPhone() ? 'keys' : 'piano', finish: 'lacquer',      // sul telefono i tasti del gran coda sono troppo piccoli per un dito
  lat: 'low', wait: false, midiCh: 0, midiSel: null, kb: { size: 88, shift: 0 },
  lid: 'tolto', quality: 'auto', cam: 0.4, speed: 0.55, look: 3.2, score: false, zoom: null,
  countIn: false, ramp: 0, wav: '48000-24', bpm: 120, presets: {},
};
try { Object.assign(UI, JSON.parse(localStorage.getItem(UI_STORE) || '{}')); } catch (e) { /* storage non disponibile */ }
UI.view = UI.view === 'keys' ? 'keys' : 'piano';
UI.finish = UI.finish === 'glass' ? 'glass' : 'lacquer';
UI.lat = UI.lat === 'balanced' ? 'balanced' : 'low';
UI.midiCh = Math.max(0, Math.min(16, UI.midiCh | 0));
UI.kb = { size: 88, shift: 0, ...(UI.kb || {}) };
if (![61, 76, 88].includes(UI.kb.size)) UI.kb.size = 88;
UI.kb.shift = Math.max(-2, Math.min(2, UI.kb.shift | 0));
const oneOf = (v, list) => list.includes(v) ? v : list[0];
UI.lid = oneOf(UI.lid, ['tolto', 'mezzo', 'aperto']); UI.quality = oneOf(UI.quality, ['auto', 'alta', 'media', 'bassa']);
UI.wav = oneOf(UI.wav, ['48000-24', '48000-16', '44100-24', '44100-16']); UI.ramp = oneOf(UI.ramp, [0, 2, 5, 10]);
UI.presets = Object.fromEntries(Object.entries(UI.presets || {}).slice(0, 60).map(([n, p]) => [n, cleanSetup(p)]));
for (const [k, id] of [['lid', '#lid'], ['quality', '#quality'], ['cam', '#cam'], ['speed', '#speed'], ['look', '#look'], ['wav', '#wavFmt'], ['ramp', '#ramp']]) $(id).value = UI[k];
const saveUi = () => { try { localStorage.setItem(UI_STORE, JSON.stringify(UI)); } catch (e) { /* ignora */ } };

// ---------- tastiere corte: finestra fisica e trasposizione dell'ingresso MIDI ----------
const KB_BASE = { 88: LOW, 76: 28, 61: 36 };         // nota più grave consueta: A0 / Mi1 / Do2
const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const noteName = (m) => NOTE_NAMES[m % 12] + (Math.floor(m / 12) - 1);
const kbTrans = () => UI.kb.size < KEYS ? UI.kb.shift * 12 : 0;
function kbWindow() {                                  // [nota grave, nota acuta] suonabili dai tasti fisici, o null
  const size = UI.kb.size;
  if (size >= KEYS) return null;
  const lo = KB_BASE[size] + kbTrans();
  return [Math.max(LOW, lo), Math.min(LOW + KEYS - 1, lo + size - 1)];
}

// ---------- qualità grafica automatica ----------
// Con "automatic" si parte alti (medi sui dispositivi a tocco) e si scende di un gradino se i fotogrammi arrivano
// lenti. Se scendere non serve (schermo a 30 Hz, risparmio energetico) si torna su e non se ne parla più.
const Q_STEPS = ['bassa', 'media', 'alta'];
const perf = { q: matchMedia('(pointer: coarse)').matches ? 1 : 2, n: 0, sum: 0, before: 0, done: false };
const quality = () => UI.quality === 'auto' ? Q_STEPS[perf.q] : UI.quality;
function watchFps(dt) {
  if (perf.done || UI.quality !== 'auto' || view !== pianoView || !pianoView?.setQuality) return;
  if (dt > 0.25) { perf.n = perf.sum = 0; return; }        // scheda nascosta o caricamento
  perf.sum += dt;
  if (++perf.n < 100) return;
  const ms = 1000 * perf.sum / perf.n; perf.n = perf.sum = 0;
  if (perf.before) {
    if (ms > perf.before * 0.85) { perf.q++; perf.done = true; pianoView.setQuality(quality()); }
    perf.before = 0;
  } else if (ms > 25 && perf.q > 0) { perf.before = ms; perf.q--; pianoView.setQuality(quality()); }
}

// ---------- viste: gran coda (3D, o 2D di riserva) e Tastiera piatta ----------
let cvEl = $('#piano');
const cvKeys = $('#keys');
let pianoView = null, keysView = null, view = null;
const viewMode = () => UI.view;
async function makePianoView() {
  const v = await newPianoView();
  v.speed = +$('#speed').value; v.lookahead = +$('#look').value; v.camH = +$('#cam').value;
  v.setLid?.(UI.lid); v.setFinish?.(UI.finish); v.setQuality?.(quality());
  bindPointers(cvEl);          // una sola volta: la vista piano si crea una volta sola
  return v;
}
async function newPianoView() {
  try { const { PianoView3D } = await import('./renderer3d.js?v=63'); return new PianoView3D($('#piano')); }
  catch (e) { console.warn('Vista 3D non disponibile, uso la 2D:', e); document.body.classList.add('flat');
    const c = $('#piano'), n = c.cloneNode(); c.replaceWith(n); // un canvas già WebGL non dà più il contesto 2D
    document.querySelectorAll('.pedlab').forEach(el => el.remove());
    cvEl = n;
    return new PianoView(n); }
}
function ensureKeysView() {
  if (keysView) return;
  keysView = new KeysView(cvKeys);
  keysView.setEngine(P.engine);
  keysView.lookahead = +$('#look').value;
  keysView.setZoom(keyZoom());
  bindPointers(cvKeys);
}
// su schermi stretti 88 tasti sono larghi pochi pixel: se ne mostrano meno, con la tastiera intera in miniatura sopra
const keyZoom = () => UI.zoom ?? isPhone();
async function setViewMode(mode) {
  if (mode === UI.view && view) return;
  if (mode === 'keys') ensureKeysView(); else if (!pianoView) pianoView = await makePianoView();
  UI.view = mode; saveUi();
  view = mode === 'keys' ? keysView : pianoView;
  view.setEngine(P.engine);
  syncViewUI();
  document.body.classList.toggle('keys-on', mode === 'keys');
  $('#viewMode').value = mode;
  syncViewBtn();
  view.resize();
  if (!kbLayer.hidden) placeKeyLabels();
}
// la vista scelta all'avvio: con "keys" il 3D non viene nemmeno caricato (meno GPU, meno batteria)
if (UI.view === 'keys') { ensureKeysView(); view = keysView; document.body.classList.add('keys-on'); }
else { pianoView = await makePianoView(); view = pianoView; }
view.setEngine(P.engine);
syncViewUI();
function syncViewUI() { $('#speed').closest('.ctl').hidden = UI.view === 'keys'; }   // la vista piatta usa solo il look-ahead
let G = null;              // grafo audio
let song = bachPrelude();
let songName = 'J. S. Bach — Prelude in C major, BWV 846';
let songFile = '';                 // file di provenienza (tooltip del titolo)
let songLib = null;                // file della libreria, per i collegamenti condivisi
const levels = new Float32Array(KEYS);
let voices = 0;

// spartito scorrevole (overlay sopra la scena)
const score = new ScoreView($('#score'));
let scoreShown = false;
score.onSeek = (t) => { ensureAudio(); seek(t); };
function setScore(on) {
  scoreShown = UI.score = on; saveUi();
  document.body.classList.toggle('score-on', on);
  $('#btnScore').classList.toggle('on', on); $('#btnScore').setAttribute('aria-pressed', on);
  measureScore();
}
// quanto spazio in alto occupa lo spartito: i pedali della vista tastiera gli stanno sotto
let scoreBottom = 0;
function measureScore() { scoreBottom = scoreShown ? score.cv.offsetTop + score.cv.offsetHeight : 0; }
window.addEventListener('resize', measureScore);

// ---------- stato tasti/pedali ----------
const live = new Map();               // nota -> colore
const livePed = { sustain: 0, sost: 0, una: 0 };
const pedFromCC = { 64: 'sustain', 66: 'sost', 67: 'una' };

// ---------- lettore ----------
const pl = { playing: false, rate: 1, scoreAt: 0, ctxAt: 0, ni: 0, ci: 0, pending: [], vprev: 0, floor: 0, hold: false, waitGroup: null, waitTip: false };
let loopMode = 0;                          // 0 = niente, 1 = tutto il brano, 2 = sezione A-B
const ab = { a: null, b: null };
const metro = { on: false, bpm: Math.max(40, Math.min(208, +UI.bpm || 120)), next: 0, beat: 0, gi: 0, osc: [] };
const rec = { on: false, t0: 0, evs: [] };
// modalità "aspetta": il brano si ferma sull'attacco e riparte quando suoni le note giuste
// buffer retroattivo: gli ultimi RB_SPAN secondi di esecuzione, sempre in memoria
const RB_SPAN = 300;
const RB = { evs: [] };
let rbN = 0;
function rbAdd(e) {
  const t = performance.now() / 1000;
  RB.evs.push({ ...e, t });
  while (RB.evs.length && RB.evs[0].t < t - RB_SPAN) RB.evs.shift();
  if (++rbN % 16 === 0) refreshBufInfo();
}

const ctxTime = (s) => pl.ctxAt + (s - pl.scoreAt) / pl.rate;
function scoreNow(lat = 0) {
  if (!pl.playing || !G || pl.hold) return pl.scoreAt;
  return Math.max(pl.floor, pl.scoreAt + (G.ctx.currentTime - lat - pl.ctxAt) * pl.rate);   // floor: fermi durante la battuta a vuoto
}
const latency = () => G ? (G.ctx.outputLatency || 0) + (G.ctx.baseLatency || 0) : 0;
const post = (events) => G && G.node.port.postMessage({ type: 'events', events });

function bsearch(arr, t, f) { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (f(arr[m]) < t) lo = m + 1; else hi = m; } return lo; }

// amplificazione delle velocità: alcuni file usano scale di velocità molto diverse
// (trascrizioni con mediana 36 invece di 90) e suonerebbero troppo piano
// si sente una nota se la sua traccia è accesa e se il tasto non lo sta già suonando un'altra voce
const sounds = (n) => song.tracks[n.ti].on && !(n.twin && song.tracks[n.twin.ti].on);
const velOf = (n) => Math.max(1, Math.min(127, Math.round(n.v * (P.velGain ?? 1) * (song.tracks[n.ti].gain ?? 1))));

function ccAt(cc, t) {
  let v = 0;
  for (const c of song.controls) { if (c.t > t) break; if (c.cc === cc) v = c.v; }
  return v;
}

// Un brano non comincia di colpo: dall'inizio il tempo parte LEAD secondi (veri) prima della prima nota, quindi anche sotto
// zero. Spartito e note cadenti si muovono già, e le prime note arrivano al worklet molto prima di dover suonare.
const LEAD = 2;
const startPos = () => Math.min(0, (song.notes[0]?.start ?? 0) - LEAD * pl.rate);
function seek(t, keepPlaying = pl.playing) {
  const first = keepPlaying && G ? startPos() : 0;
  t = t === 0 ? first : Math.max(first, Math.min(song.duration, t));
  if (G) {
    G.node.port.postMessage({ type: 'clear' });
    const evs = [];
    for (let m = LOW; m < LOW + KEYS; m++) if (!live.has(m)) evs.push({ t: 0, type: 'off', k: m });
    for (const cc of [64, 66, 67]) evs.push({ t: 0, type: 'cc', cc, v: Math.max(ccAt(cc, t), cc === 64 ? livePed.sustain * 127 : 0) });
    post(evs);
  }
  pl.scoreAt = pl.vprev = pl.floor = t;
  pl.ctxAt = G ? G.ctx.currentTime + 0.06 : 0;
  pl.ni = bsearch(song.notes, t, n => n.start);
  pl.ci = bsearch(song.controls, t, c => c.t);
  pl.pending = [];
  pl.hold = false; pl.waitGroup = null;
  metroReset();
  score.follow = true;
  pl.playing = keepPlaying && !!G;
  updatePlayBtn();
}

function setRate(r) {
  if (pl.playing && G) { const now = G.ctx.currentTime; pl.scoreAt = scoreNow(); pl.ctxAt = now; }
  pl.rate = r;
}

let startCue = null;          // inizio della prima nota: "Starting…" copre i silenzi iniziali lunghi
let playRun = 0, waiting = 0; // Play richiesto (istante) ma motore non ancora pronto: note cadenti non ancora disegnate

// Pronto davvero: contesto audio acceso, primo strato di campioni già nel worklet (il ping passa dopo) e worklet che risponde.
async function engineReady() {
  await ensureAudio();
  const g = G;
  if (!g) return;
  if (g.ctx.state !== 'running') await g.ctx.resume();
  await g.smpReady;
  await new Promise(r => { g.pong = r; g.node.port.postMessage({ type: 'ping' }); });
}
const cancelPlay = () => { playRun++; waiting = 0; };

// Aspetta il motore, poi parte; dall'inizio il tempo scorre da LEAD secondi prima della prima nota (vedi seek).
// Un secondo tocco su Play durante l'attesa (linea lenta) parte subito, con il modello fisico.
async function play() {
  const run = ++playRun, hurry = waiting && G;
  waiting = performance.now();
  if (!hurry) await engineReady();
  if (run !== playRun) return;                               // stop o un altro brano nel frattempo
  waiting = 0;
  if (!G) return;
  seek(pl.scoreAt >= song.duration - 0.05 ? 0 : pl.scoreAt, true);
  if (UI.countIn && !UI.wait) {                             // una battuta a vuoto, al tempo del brano
    const g = song.grid, i = g?.length ? Math.max(0, beatAt(g, Math.max(0, pl.scoreAt) + 0.05)) : -1;
    const n = i >= 0 ? g[i].of : 4, d = i >= 0 ? beatLen(g, i) / pl.rate : 60 / metro.bpm;
    if (pl.scoreAt <= 0) pl.scoreAt = pl.vprev = pl.floor = Math.min(pl.scoreAt, -n * d * pl.rate);   // dentro l'attesa iniziale, non in più
    else pl.ctxAt += n * d;
    const t0 = ctxTime(Math.max(0, pl.scoreAt));
    for (let j = 0; j < n; j++) metroTick(t0 - (n - j) * d, j === 0);
  }
  schedule();                                                // le prime note vanno al worklet adesso, non al prossimo giro del timer
}

function pause() {
  const t = scoreNow(latency());
  seek(t, false);
  if (G) cutTails(G);
}

// modalità "aspetta": congela l'orologio sull'attacco finché l'esecutore non suona
// tutte le note del gruppo (accordo = stesso inizio); le note le suoniamo noi dal vivo
function startHold(hz) {
  const N = song.notes;
  while (pl.ni < N.length && !song.tracks[N[pl.ni].ti].on) pl.ni++;   // tracce mute: si saltano
  if (pl.ni >= N.length || N[pl.ni].start >= hz) return false;
  const T = N[pl.ni].start;
  const need = new Set();
  let i = pl.ni;
  for (; i < N.length && N[i].start <= T + 0.07; i++)
    if (song.tracks[N[i].ti].on) need.add(N[i].k);
  if (!need.size) { pl.ni = i; return false; }
  pl.hold = true;
  pl.waitGroup = { need, got: new Set(), end: i, t: T };
  pl.scoreAt = T; pl.ctxAt = G.ctx.currentTime;   // fermo sull'attacco (vedi scoreNow)
  if (!pl.waitTip) { pl.waitTip = true; toast('Wait mode: play the notes pulsing on the hit line'); }
  return true;
}
function waitHit(m) {
  const w = pl.waitGroup;
  if (!w || !w.need.has(m) || w.got.has(m)) return;
  w.got.add(m);
  if (w.got.size >= w.need.size) {
    pl.ni = w.end;                      // il gruppo è stato suonato: non va riprodotto dal file
    pl.scoreAt = w.t; pl.ctxAt = G.ctx.currentTime;
    pl.hold = false; pl.waitGroup = null;
  }
}

function schedule() {
  if (!pl.playing || !G) return;
  if (pl.hold) return;                                     // tempo congelato su pl.scoreAt
  const wait = !!UI.wait;
  // a scheda nascosta i timer del browser rallentano a uno al secondo: si prepara più musica in anticipo
  const s = scoreNow(), hz = s + (wait ? 0.05 : document.hidden ? 1.6 : 0.25) * pl.rate, out = [];
  const N = song.notes, C = song.controls;
  while (pl.ni < N.length && N[pl.ni].start < hz) {
    if (wait) { if (startHold(hz)) break; continue; }
    const n = N[pl.ni++];
    if (!sounds(n)) continue;
    out.push({ t: ctxTime(n.start) + n.lag, type: 'on', k: n.k, v: velOf(n) });
    pl.pending.push({ s: n.end, k: n.k, rv: n.rv });
  }
  while (pl.ci < C.length && C[pl.ci].t < hz) {
    const c = C[pl.ci++];
    out.push({ t: ctxTime(c.t), type: 'cc', cc: c.cc, v: c.cc === 64 ? Math.max(c.v, livePed.sustain * 127) : c.v });
  }
  if (pl.pending.length) {
    const keep = [];
    for (const p of pl.pending) {
      if (p.s < hz) { if (!live.has(p.k)) out.push({ t: ctxTime(p.s), type: 'off', k: p.k, rv: p.rv }); }
      else keep.push(p);
    }
    pl.pending = keep;
  }
  if (out.length) post(out);
  const lo = loopMode === 2 ? (ab.a ?? 0) : 0, hi = loopMode === 2 ? ab.b : song.duration;
  if (hi != null && s > hi) {
    if (loopMode && UI.ramp && pl.rate < 1) setTempo(Math.min(100, Math.round(pl.rate * 100) + UI.ramp));   // ogni giro un po' più svelto
    seek(loopMode === 2 ? lo || 1e-6 : lo, loopMode > 0);     // la sezione A-B ricomincia subito, senza l'attesa d'inizio brano
  }
}
setInterval(() => { schedule(); metroRun(); }, 30);

// ---------- ingressi live ----------
const recAdd = (e) => { const t = performance.now() / 1000; if (rec.on) rec.evs.push({ ...e, t: t - rec.t0 }); rbAdd({ ...e, t }); };

// velocity dal vivo: fissa, ricalibrata sull'estensione dell'utente, o così com'è
function liveVel(v) {
  if (P.velFixed) return P.velFixed;
  if (P.velHi > P.velLo && P.velHi > 0) {
    const n = Math.max(0, Math.min(1, (v - P.velLo) / (P.velHi - P.velLo)));
    return Math.max(4, Math.round(10 + n * 117));
  }
  return v;
}
// calibrazione: "suona la nota più piano e la più forte che puoi" → P.velLo / P.velHi
let velCal = null;
function startVelCal() {
  if (velCal) return endVelCal('Calibration cancelled');
  ensureAudio();
  velCal = { stage: 1, lo: 0, hi: 0, timer: 0 };
  $('#velCal').textContent = 'Cancel';
  toast('Calibration: play your SOFTEST note');
}
function velCalStep(v) {
  clearTimeout(velCal.timer);
  if (velCal.stage === 1) {
    velCal.lo = v; velCal.stage = 2;
    toast('Now play your LOUDEST note');
    velCal.timer = setTimeout(() => endVelCal('Calibration cancelled: no loud note'), 5000);
  } else {
    velCal.hi = Math.max(velCal.hi, v);
    velCal.timer = setTimeout(() => {
      P.velLo = velCal.lo; P.velHi = Math.max(velCal.hi, velCal.lo + 8);
      save(); syncVelUI();
      endVelCal(`Velocity calibrated: your range ${velCal.lo}–${Math.max(velCal.hi, velCal.lo + 8)} now covers the full dynamics`);
    }, 1200);
  }
}
function endVelCal(msg) {
  if (!velCal) return;
  clearTimeout(velCal.timer); velCal = null;
  $('#velCal').textContent = 'Calibrate…';
  syncVelUI();
  if (msg) toast(msg);
}

function noteOn(m, v, color = '#f3d27a') {
  if (m < LOW || m >= LOW + KEYS) return;
  if (pl.hold) waitHit(m);
  if (velCal) velCalStep(v);
  live.set(m, color);
  v = liveVel(v);                        // velGain (velOf) vale solo per le note del file
  recAdd({ type: 'on', k: m, v });
  post([{ t: 0, type: 'on', k: m, v }]);
  view.flash(m - LOW, v, color, scoreNow(latency()), true);
  view.flashes[view.flashes.length - 1].live = true;
}
function noteOff(m, rv = 0) {
  if (!live.has(m)) return;
  live.delete(m);
  recAdd({ type: 'off', k: m, rv });
  post([{ t: 0, type: 'off', k: m, rv }]);
}
function pedal(name, v) {
  livePed[name] = v;
  const cc = { sustain: 64, sost: 66, una: 67 }[name];
  recAdd({ type: 'cc', cc, v: Math.round(v * 127) });
  post([{ t: 0, type: 'cc', cc, v: Math.round(v * 127) }]);
}

// tastiera del computer
const ROW1 = ['KeyZ', 'KeyS', 'KeyX', 'KeyD', 'KeyC', 'KeyV', 'KeyG', 'KeyB', 'KeyH', 'KeyN', 'KeyJ', 'KeyM', 'Comma', 'KeyL', 'Period', 'Semicolon', 'Slash'];
const ROW2 = ['KeyQ', 'Digit2', 'KeyW', 'Digit3', 'KeyE', 'KeyR', 'Digit5', 'KeyT', 'Digit6', 'KeyY', 'Digit7', 'KeyU', 'KeyI', 'Digit9', 'KeyO', 'Digit0', 'KeyP', 'BracketLeft', 'Equal', 'BracketRight'];
let octave = 48, kbVel = 84;
const held = new Map();
const KB_PED = { Space: 'sustain', ShiftLeft: 'una', ShiftRight: 'sost' }, kbPeds = new Set();
function codeToNote(code) {
  let i = ROW1.indexOf(code); if (i >= 0) return octave + i;
  i = ROW2.indexOf(code); if (i >= 0) return octave + 12 + i;
  return null;
}
// scorciatoie con Alt (Option su Mac): i tasti liberi sono pochi, il resto della tastiera suona
const ALT_KEYS = {
  ArrowLeft: () => skip(-5), ArrowRight: () => skip(5),
  ArrowUp: () => setTempo(+$('#rate').value + 5), ArrowDown: () => setTempo(+$('#rate').value - 5),
  KeyL: () => $('#btnLoop').click(), KeyA: () => $('#btnA').click(), KeyB: () => $('#btnB').click(),
  KeyM: () => $('#btnMetro').click(), KeyK: () => setLabels(!UI.labels),
  KeyS: () => setScore(!scoreShown), KeyR: () => $('#btnRec').click(), KeyH: () => help.showModal(),
};
let byKeyboard = false;      // si naviga col Tab: solo allora il focus resta sui comandi
window.addEventListener('keydown', (e) => {
  const tg = e.target;
  if (e.code === 'Tab') byKeyboard = true;
  if (!$('#splash')?.matches('.gone') && $('#splash')) return;   // non ancora entrati
  if (tg.closest?.('input, select, textarea') && tg.type !== 'range') return;
  // cursore con il focus: le frecce e Home/Fine lo muovono, non cambiano ottava né dinamica
  if (tg.type === 'range' && /^(Arrow|Home|End|Page)/.test(e.code)) return;
  // pulsanti raggiunti con Tab: Invio e Spazio li attivano e basta
  if ((e.code === 'Enter' || e.code === 'Space') && tg.closest?.('button, a, summary')) return;
  if (e.code === 'Escape' && closeMenus()) return;
  if (e.code === 'Escape' && !velCal && document.body.classList.contains('panel-open') && !tg.closest?.('dialog')) { setPanel(false); return; }
  if (velCal && e.code === 'Escape') { e.preventDefault(); endVelCal('Calibration cancelled'); return; }
  if (tg.closest?.('.pop, dialog')) { menuNav(e); return; }
  if (e.metaKey || e.ctrlKey) return;
  if (e.altKey) { const f = ALT_KEYS[e.code]; if (f) { e.preventDefault(); if (!e.repeat || e.code.startsWith('Arrow')) f(); } return; }
  if (KB_PED[e.code]) { e.preventDefault(); if (!e.repeat) { kbPeds.add(KB_PED[e.code]); pedal(KB_PED[e.code], 1); } return; }
  if (e.code === 'ArrowLeft') { octave = Math.max(24, octave - 12); buildKeyLabels(); toast(`Octave: C${octave / 12 - 1}`); return; }
  if (e.code === 'ArrowRight') { octave = Math.min(84, octave + 12); buildKeyLabels(); toast(`Octave: C${octave / 12 - 1}`); return; }
  if (e.code === 'ArrowUp') { kbVel = Math.min(127, kbVel + 10); toast(`Dynamics: ${kbVel}`); e.preventDefault(); return; }
  if (e.code === 'ArrowDown') { kbVel = Math.max(10, kbVel - 10); toast(`Dynamics: ${kbVel}`); e.preventDefault(); return; }
  if (e.code === 'Enter' && G) { pl.playing ? pause() : play(); return; }
  if (e.code === 'Escape') { stop(); return; }
  if (e.code === 'Home') { seek(0); return; }
  const m = codeToNote(e.code);
  if (m == null || e.repeat || held.has(e.code)) return;
  ensureAudio();
  held.set(e.code, m); noteOn(m, kbVel);
});
window.addEventListener('keyup', (e) => {
  if (KB_PED[e.code]) { if (kbPeds.delete(KB_PED[e.code])) pedal(KB_PED[e.code], 0); return; }
  const m = held.get(e.code);
  if (m != null) { held.delete(e.code); noteOff(m); }
});
// finestra che perde il focus: i rilasci non arrivano più, si lasciano tasti e pedali
window.addEventListener('blur', () => {
  for (const [, m] of held) noteOff(m);
  held.clear();
  for (const k of kbPeds) pedal(k, 0);
  kbPeds.clear();
});

// etichette dei tasti del computer sopra i tasti del piano (seguono l'ottava e la vista)
const KEY_CHARS = { Comma: ',', Period: '.', Semicolon: ';', Slash: '/', BracketLeft: '[', BracketRight: ']', Equal: '=' };
let keyChar = (code) => KEY_CHARS[code] ?? code.replace(/^(Key|Digit)/, '');
navigator.keyboard?.getLayoutMap?.().then((m) => {   // tastiera reale (italiana: ò al posto di ;)
  keyChar = (code) => (m.get(code) ?? KEY_CHARS[code] ?? code).toUpperCase(); buildKeyLabels();
}).catch(() => {});
const kbLayer = document.createElement('div'); kbLayer.className = 'keylabels'; kbLayer.setAttribute('aria-hidden', 'true');
$('.stage').appendChild(kbLayer);
let kbLabels = [];                // { k, el, code, pos }
function buildKeyLabels() {
  kbLayer.innerHTML = ''; kbLabels = [];
  const map = new Map();
  ROW1.slice(0, 12).forEach((c, i) => map.set(octave + i, c));
  ROW2.forEach((c, i) => map.set(octave + 12 + i, c));   // dove le due file si sovrappongono vince la seconda
  for (const [m, code] of map) {
    if (m < LOW || m >= LOW + KEYS) continue;
    const el = document.createElement('span');
    el.textContent = keyChar(code);
    if ([1, 3, 6, 8, 10].includes(m % 12)) el.className = 'b';
    kbLayer.appendChild(el); kbLabels.push({ k: m - LOW, el, code, pos: '' });
  }
}
function placeKeyLabels() {
  // larghezza a schermo di un tasto bianco (Z e X sono Do e Re): sotto 9 px le lettere non ci stanno
  const w0 = kbLabels.find(l => l.code === 'KeyZ'), w1 = kbLabels.find(l => l.code === 'KeyX');
  if (w0 && w1) {
    const a = view.keyPoint(w0.k), b = view.keyPoint(w1.k);
    const tiny = Math.hypot(b[0] - a[0], b[1] - a[1]) < 9;
    kbLayer.classList.toggle('tiny', tiny);
    if (tiny) return;
  }
  for (const l of kbLabels) {
    const [x, y] = view.keyPoint(l.k);
    const pos = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-50%)`;
    if (pos !== l.pos) { l.el.style.transform = pos; l.pos = pos; }
    l.el.classList.toggle('on', held.has(l.code));
  }
}
function setLabels(on) {
  UI.labels = on; saveUi();
  kbLayer.hidden = !on; $('#keyLabels').checked = on;
  if (on && !kbLabels.length) buildKeyLabels();
}

// mouse / touch sul canvas: un puntatore per dito, così il tocco suona accordi
// (vale per tutte le viste: lo stesso codice è legato sia al canvas del piano sia a quello della tastiera)
function bindPointers(el) {
  const ptrs = new Map();           // pointerId -> nota
  const ptrPos = (e) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  // in cattura: gira prima di OrbitControls, che altrimenti prenderebbe due dita sui tasti per una rotazione
  el.addEventListener('pointerdown', (e) => {
    if (e.button > 0) return; // destro/centrale: rotazione della vista
    ensureAudio();
    const [x, y] = ptrPos(e);
    const pk = view.hitPedal(x, y);
    if (pk) { pedal(pk, livePed[pk] > 0.5 ? 0 : 1); return; }
    if (view.hitMap?.(x, y)) { ptrs.set(e.pointerId, 'map'); view.panTo(x); try { el.setPointerCapture(e.pointerId); } catch (err) { /* già rilasciato */ } return; }
    const h = view.hitKey(x, y);
    if (!h) return;
    if (view.controls) view.controls.enabled = false;
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* puntatore già rilasciato */ }
    ptrs.set(e.pointerId, h.m); noteOn(h.m, h.vel);
  }, true);
  el.addEventListener('pointermove', (e) => {
    const [x, y] = ptrPos(e), cur = ptrs.get(e.pointerId);
    if (cur == null) { if (e.pointerType === 'mouse') el.style.cursor = view.hitKey(x, y) || view.hitPedal(x, y) || view.hitMap?.(x, y) ? 'pointer' : 'default'; return; }
    if (cur === 'map') { view.panTo(x); return; }
    const h = view.hitKey(x, y);
    if (h && h.m !== cur) { ptrs.set(e.pointerId, h.m); releasePtrNote(ptrs, cur); noteOn(h.m, h.vel); }
  });
  const ptrUp = (e) => {
    const m = ptrs.get(e.pointerId);
    if (m != null) { ptrs.delete(e.pointerId); if (m !== 'map') releasePtrNote(ptrs, m); }
    if (!ptrs.size && view.controls) view.controls.enabled = true;
  };
  el.addEventListener('pointerup', ptrUp);
  el.addEventListener('pointercancel', ptrUp);
}
// la nota si spegne solo se nessun altro dito la tiene
function releasePtrNote(ptrs, m) { if (![...ptrs.values()].includes(m)) noteOff(m); }

// Web MIDI: si scelgono i dispositivi e il canale (prima tutti gli ingressi insieme)
const midi = { acc: null, sel: new Set(), down: new Set() };
// cavo staccato o messaggio di spegnimento: nessuna nota né pedale resta appeso
function midiPanic() {
  for (const m of midi.down) noteOff(m);
  midi.down.clear();
  for (const k of Object.keys(livePed)) if (livePed[k] && !kbPeds.has(k)) pedal(k, 0);
}
// velocità di rilascio: molte tastiere non la misurano e mandano sempre lo stesso numero, che non vuol dire niente
const rvSeen = new Set();
const relVel = (v) => { if (v) rvSeen.add(v); return rvSeen.size > 2 ? v : 0; };
function onMidiMsg(ev) {
  const [st, a, b] = ev.data, ty = st & 0xf0;
  if (UI.midiCh && ((st & 15) + 1) !== UI.midiCh) return;   // filtro canale
  ensureAudio();
  const tr = kbTrans();                                     // tastiera corta: trasposizione d'ottava
  if (ty === 0x90 && b > 0) { midi.down.add(a + tr); noteOn(a + tr, b, '#7fe0c9'); }
  else if (ty === 0x80 || ty === 0x90) { midi.down.delete(a + tr); noteOff(a + tr, ty === 0x80 ? relVel(b) : 0); }
  else if (ty === 0xb0 && (a === 120 || a === 123)) midiPanic();   // all sound off / all notes off
  else if (ty === 0xb0 && pedFromCC[a]) pedal(pedFromCC[a], b / 127);
}
async function midiConnect() {
  if (!navigator.requestMIDIAccess) { toast('Web MIDI is not supported by this browser'); return; }
  try {
    const acc = await navigator.requestMIDIAccess();
    const first = !midi.acc;
    midi.acc = acc;
    if (first) acc.onstatechange = (e) => { if (e.port?.state === 'disconnected') midiPanic(); restoreMidiSel(); renderMidiDevs(); bindMidi(); };
    restoreMidiSel(); renderMidiDevs(); bindMidi();
    toast(first ? (acc.inputs.size ? 'MIDI: pick the devices and the channel in this menu' : 'No MIDI device found') : 'MIDI devices refreshed');
  } catch (err) { toast('MIDI access denied'); }
}
function restoreMidiSel() {
  const inputs = [...midi.acc.inputs.values()];
  if (UI.midiSel) {
    midi.sel = new Set(inputs.filter(i => UI.midiSel.includes(i.name)).map(i => i.id));
    if (!midi.sel.size && UI.midiSel.length) midi.sel = new Set(inputs.map(i => i.id));   // nome cambiato: tutto di nuovo
  } else if (!midi.sel.size) midi.sel = new Set(inputs.map(i => i.id));                   // prima volta: tutto, come prima
}
function saveMidiSel() { UI.midiSel = [...midi.acc.inputs.values()].filter(i => midi.sel.has(i.id)).map(i => i.name); saveUi(); }
function bindMidi() {
  for (const inp of midi.acc.inputs.values()) inp.onmidimessage = midi.sel.has(inp.id) ? onMidiMsg : null;
  $('#btnMidiIn').classList.toggle('on', [...midi.acc.inputs.values()].some(i => midi.sel.has(i.id)));
  $('#midiEmpty').hidden = midi.acc.inputs.size > 0;
}
function renderMidiDevs() {
  const box = $('#midiDevs'); box.innerHTML = '';
  for (const inp of midi.acc.inputs.values()) {
    const row = document.createElement('label'); row.className = 'mdev';
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = midi.sel.has(inp.id);
    cb.onchange = () => { if (cb.checked) midi.sel.add(inp.id); else midi.sel.delete(inp.id); saveMidiSel(); bindMidi(); };
    const sp = document.createElement('span'); sp.textContent = inp.name || inp.id;
    row.append(cb, sp); box.appendChild(row);
  }
}
$('#midiCh').innerHTML = '<option value="0">All channels (omni)</option>' +
  Array.from({ length: 16 }, (_, i) => `<option value="${i + 1}">Channel ${i + 1}</option>`).join('');
$('#midiCh').value = String(UI.midiCh);
$('#midiCh').onchange = (e) => { UI.midiCh = Math.max(0, Math.min(16, +e.target.value | 0)); saveUi(); toast(UI.midiCh ? `MIDI: receiving channel ${UI.midiCh} only` : 'MIDI: receiving all channels'); };

// ---------- audio ----------
let starting = null;
function ensureAudio() {
  if (G) { if (G.ctx.state !== 'running') G.ctx.resume(); return Promise.resolve(); }
  if (starting) return starting;
  starting = (async () => {
    // iPhone: senza questo l'interruttore del silenzioso ammutolisce anche il pianoforte
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* non supportato */ }
    const ctx = new AudioContext({ latencyHint: UI.lat === 'balanced' ? 'balanced' : 'interactive' });
    G = await buildGraph(ctx, P);
    G.node.port.onmessage = (e) => {
      if (e.data.type === 'levels') { levels.set(e.data.levels); voices = e.data.active; }
      else if (e.data.type === 'pong') G.pong?.();
    };
    pl.ctxAt = ctx.currentTime;
    $('#stat').title = `Strings sounding now · audio at ${(ctx.sampleRate / 1000).toFixed(1)} kHz · latency depends on the device (Audio latency, below)`;
  })().catch((e) => {
    console.error(e);
    G = null; starting = null;                              // si può riprovare
    toast('The audio engine could not start: update the browser, or reload the page', 8000);
  });
  return starting;
}
// cambiare latenza richiede un contesto nuovo: si ricostruisce il grafo e si riprende da dove si era
function rebuildAudio() {
  if (!G && starting) { starting.then(rebuildAudio); return; }
  if (!G) { toast(UI.lat === 'balanced' ? 'Audio latency: balanced' : 'Audio latency: low'); return; }
  const wasPlaying = pl.playing || waiting, t = Math.max(0, Math.min(scoreNow(), song.duration));
  cancelPlay();
  metroReset();
  for (const [, m] of [...held]) noteOff(m); held.clear();
  for (const m of [...live.keys()]) noteOff(m);
  pl.scoreAt = t; pl.playing = false;
  const old = G; G = null; starting = null;
  try { old.ctx.close(); } catch (e) { /* già chiuso */ }
  ensureAudio().then(() => { seek(t, false); if (wasPlaying) play(); }).catch(() => {});
  toast(UI.lat === 'balanced' ? 'Audio latency: balanced — better for streaming and weak devices' : 'Audio latency: low — best for playing');
}

let tDesign = 0, tRoom = 0, tExpress = 0;
function paramChanged(k) {
  save();
  if (k === 'autoPedal' && song) {
    const n = applyAutoPedal(song);
    applyExpression(song);
    toast(n ? `Auto sustain on (${n} events)` : 'Auto sustain off');
    seek(scoreNow(), false);   // riparte dal punto attuale con i nuovi pedali
  }
  if (k === 'express') { clearTimeout(tExpress); tExpress = setTimeout(() => { if (!reExpress() && P.express) toast('This piece already has its own dynamics: Expression leaves it as it is', 3500); }, 150); }
  if (!G) return;
  if (DESIGN_KEYS.includes(k)) {
    clearTimeout(tDesign);
    tDesign = setTimeout(() => G.node.port.postMessage({ type: 'design', design: designAll(P, G.ctx.sampleRate) }), 120);
  }
  if (MIX_KEYS.includes(k)) applyMix(G, P);
  if (WK_KEYS.includes(k)) G.node.port.postMessage({ type: 'params', params: workletParams(P) });
  if (k === 'persp' || k === 'engine') applyMix(G, P);
  if (k === 'engine' && P.engine === 'hybrid') ensureSamples(G);
  if (ROOM_KEYS.includes(k)) { clearTimeout(tRoom); tRoom = setTimeout(() => { G.room.buffer = roomBuffer(G.ctx, P); applyMix(G, P); }, 250); }
}

// ---------- esportazione MIDI dell'esecuzione registrata ----------
function toggleRec() {
  rec.on = !rec.on;
  if (rec.on) { rec.t0 = performance.now() / 1000; rec.evs = []; }        // ogni registrazione parte da zero
  const btn = $('#btnRec'), n = rec.evs.filter(e => e.type === 'on').length;
  btn.classList.toggle('on', rec.on);
  btn.setAttribute('aria-pressed', rec.on);
  btn.querySelector('span').textContent = rec.on ? 'Stop recording' : 'Record';
  refreshRecInfo();
  if (rec.on) toast('Recording: everything you play is captured');
  else if (!n) toast('Recording stopped: no notes played');
  else {
    toast(`Recorded ${n} note${n === 1 ? '' : 's'}: Export → Listen to my recording`, 4000);
    rec.name = 'My recording ' + new Date().toLocaleString('sv').slice(0, 16).replace(':', '.');
    addRecent(rec.name + '.mid', rec.name, recMidi().buffer, true).catch(() => {});   // al sicuro anche se si chiude la pagina
  }
}
const recMidi = () => writeMidi(rec.evs, { bpm: 120, name: 'Pianoform recording' });
const playRec = () => loadFile(new File([recMidi()], rec.name + '.mid'), { asIs: true, noRecent: true });
function refreshRecInfo() {
  const n = rec.on ? 0 : rec.evs.filter(e => e.type === 'on').length;
  $('#btnRecMid').disabled = $('#btnRecPlay').disabled = !n;
  $('#recInfo').textContent = rec.on ? 'recording…' : n ? `${n} note${n === 1 ? '' : 's'} recorded` : 'record something first';
}
// nome di file valido ovunque, senza perdere accenti e altri alfabeti
const fileName = (t) => t.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'pianoform';
function download(blob, name) {
  const url = URL.createObjectURL(blob), a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
const downloadMidi = (data, name) => download(new Blob([data], { type: 'audio/midi' }), name);
function exportMidi() {
  downloadMidi(recMidi(), fileName(rec.name) + '.mid');
  toast('MIDI exported');
}
// export retroattivo: tutto quello che hai suonato negli ultimi minuti, anche senza registrare
function exportRecent() {
  if (!RB.evs.length) { toast('The buffer is empty: play something first'); return; }
  const t0 = RB.evs[0].t, tEnd = RB.evs[RB.evs.length - 1].t;
  const evs = RB.evs.map(e => ({ ...e, t: e.t - t0 }));
  for (const m of live.keys()) evs.push({ t: tEnd - t0 + 0.05, type: 'off', k: m });   // note ancora tenute
  const mins = Math.max(1, Math.round((tEnd - t0) / 60));
  const data = writeMidi(evs, { bpm: 120, name: `Pianoform · last ${mins} min`.slice(0, 60) });
  downloadMidi(data, `pianoform - last ${mins} min.mid`);
  toast(`Exported ${RB.evs.length} events (${mins} min)`);
}
function refreshBufInfo() {
  const n = RB.evs.filter(e => e.type === 'on').length;
  const btn = $('#btnBufMid'); if (!btn) return;
  btn.disabled = !n;
  $('#bufInfo').textContent = n ? `${n} notes in the last ${RB_SPAN / 60} minutes` : `always on: keeps the last ${RB_SPAN / 60} minutes`;
}

// ---------- esportazione WAV ----------
let wavStop = null;
async function exportWav() {
  if (busy) return;
  busy = true;
  const btn = $('#btnExport'), [sr, bits] = UI.wav.split('-').map(Number), name = songName;
  btn.disabled = true;
  progress('wav', 'Rendering WAV', 0);
  const hall = hallInfo(P.hall, P.seat);
  const dur = song.duration / pl.rate + (hall ? Math.min(9, 1 + Math.max(...hall.t60)) : 3);   // le sale lunghe si spengono per intero
  const cancelled = new Promise((_, no) => { wavStop = () => no(null); });
  cancelled.catch(() => {});
  let stop = false;
  try {
    const off = new OfflineAudioContext(2, Math.ceil(dur * sr), sr);
    const events = [];
    for (const n of song.notes) {
      if (!sounds(n)) continue;
      events.push({ t: 0.2 + n.start / pl.rate + n.lag, type: 'on', k: n.k, v: velOf(n) }, { t: 0.2 + n.end / pl.rate, type: 'off', k: n.k, rv: n.rv });
    }
    for (const c of song.controls) events.push({ t: 0.2 + c.t / pl.rate, type: 'cc', cc: c.cc, v: c.v });
    await Promise.race([buildGraph(off, P, { events }), cancelled]);
    const step = 2;
    for (let t = step; t < dur; t += step) {
      off.suspend(t).then(() => { if (stop) return; progress('wav', 'Rendering WAV', t / dur); off.resume(); });   // annullato: resta sospeso e si libera
    }
    const buf = await Promise.race([off.startRendering(), cancelled]);
    download(encodeWav(buf, bits, name), fileName(name) + '.wav');
    toast('WAV exported');
  } catch (err) {
    stop = true;
    if (err) { console.error(err); toast('Export failed: ' + err.message, 5000); } else toast('Export cancelled');
  }
  wavStop = null; progress('wav'); btn.disabled = false; busy = false;
}

// pillola di avanzamento in basso nella scena: mostra l'ultimo lavoro in corso (campioni, export)
const tasks = new Map();
function progress(id, label, f) {
  if (f == null) tasks.delete(id); else tasks.set(id, { label, f });
  const el = $('#progress'), last = [...tasks.values()].pop();
  el.hidden = !last;
  $('#btnCancel').hidden = !tasks.has('wav');
  if (!last) return;
  el.querySelector('span').textContent = `${last.label} ${Math.round(100 * last.f)}%`;
  el.querySelector('b').style.width = `${(100 * last.f).toFixed(1)}%`;
}
let busy = false;

// ---------- caricamento ----------
// Il nome mostrato viene dai metadati (nome sequenza MIDI / titolo MusicXML) quando ci sono,
// così l'interfaccia dice il brano e non il file. Il file resta nel tooltip del titolo.
function songDisplayName(s, filename) {
  const stem = filename.replace(/\.(mid|midi|kar|rmi|xml|musicxml|mxl)$/i, '');
  const title = (s.score?.title || s.title || '').trim();
  const composer = (s.score?.composer || s.composer || '').trim();
  if (!title) return stem;
  return composer ? `${composer} — ${title}` : title;
}

async function loadFile(file, opts = {}) {
  try {
    const buf = await file.arrayBuffer();
    const head = new TextDecoder().decode(new Uint8Array(buf, 0, Math.min(300, buf.byteLength)));
    const s = head.startsWith('PK\x03\x04') ? parseMusicXml(await unzipMxl(buf))
      : /\.xml$|\.musicxml$/i.test(file.name) || head.includes('<score-partwise')
        ? parseMusicXml(new TextDecoder().decode(buf))
        : parseMidi(buf);
    if (!s.notes.length) { toast('The file contains no notes'); return; }
    if (opts.opening && (song !== opts.opening || pl.playing)) return;   // nel frattempo si suona già altro
    s.raw = s.controls.slice(); s.asIs = !!opts.asIs;      // un'esecuzione propria si risente com'è: niente pedale né guadagno aggiunti
    // Molti file usano una scala di velocità più bassa della media (trascrizioni suonate "in piano"):
    // se la mediana è bassa si amplifica, conservando le differenze relative. Ai brani interpretati il livello lo dà già express.
    if (!velGainUser && s.notes.length > 4) {
      const vs = s.notes.map((n) => n.v).sort((a, b) => a - b), med = vs[vs.length >> 1];
      const g = med < 70 && !s.asIs && !s.score?.marked && !(P.express && isPlain(s)) ? Math.round(Math.min(2.2, Math.max(1, 70 / med)) * 100) / 100 : 1;
      if (g !== P.velGain) { P.velGain = g; syncSliders(); }
      if (g > 1) toast(`Low file velocities (average ${med}): gain ×${g.toFixed(2)}`);
    }
    const added = [applyAutoPedal(s) && 'sustain pedal', applyExpression(s) && 'expression'].filter(Boolean);
    if (added.length && !opts.opening) toast(`Added ${added.join(' and ')} (Settings → Sound)`);
    song = s;
    songFile = file.name; songLib = opts.lib ?? null;
    setTranspose(0, false);
    const title = opts.title || songDisplayName(s, file.name);
    songName = opts.composer ? `${opts.composer} — ${title}` : title;
    if (!opts.opening) cancelPlay();          // Play già premuto sul brano di apertura: parte appena il motore è pronto
    pl.playing = false; seek(0, false);
    refreshSong();
    if (!opts.noRecent) addRecent(file.name, songName, buf, opts.asIs, !!songLib).catch((e) => console.warn('Recenti non salvati:', e));
    startCue = s.notes.find((n) => s.tracks[n.ti].on)?.start ?? null;
    if (!opts.opening) play();
  } catch (err) { console.error(err); toast('Cannot read the file: ' + err.message, 5000); }
}

// ---------- libreria del pubblico dominio ----------
// Catalogo compatto: c=compositori, t=titoli, f=file, p=[ci,ti,fmid,fmxl,secondi,rating×10,fonte],
// r=file sostituiti {vecchio: nuovo}, per i collegamenti già condivisi
const LIB_SRC = ['PDMX', 'Mutopia', 'AlexTech', 'DCML', 'ASAP', 'CCARH', 'NIFC'];
const LIB_DIR = './lib/', LIB_V = 13;    // LIB_V: `v` del catalogo, da alzare insieme quando cambia il catalogo
const lib = { cat: null, bytes: null, rows: [], view: [], active: -1, loading: null, q: '', fmt: '0', sort: 't' };
const libEl = $('#library'), libList = $('#libList');
const LIB_ROW_H = 46;
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const libDur = (s) => s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "";

// Il catalogo (1 MB) si scarica appena si apre la pagina e i campioni (60 MB) lo aspettano: insieme si dividono la linea.
// Si decomprime solo quando serve.
const libFetch = () => lib.bytes ??= (async () => {
  let res = await fetch(`${LIB_DIR}catalog.json.gz?v=${LIB_V}`);
  if (!res.ok) res = await fetch(`${LIB_DIR}catalog.json?v=${LIB_V}`);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return new Uint8Array(await res.arrayBuffer());
})().catch((e) => { lib.bytes = null; throw e; });
smpAfter.ready = libFetch().catch(() => { /* offline: si riprova aprendo la libreria */ });

async function libLoad() {
  if (lib.cat) return;
  if (!lib.loading) lib.loading = (async () => {
    const bytes = await libFetch();
    let text;
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
      text = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    } else text = new TextDecoder().decode(bytes);
    lib.cat = JSON.parse(text);
    lib.bytes = null;
    lib.rows = lib.cat.p.map((p, i) => {
      const hay = deaccLite(lib.cat.c[p[0]] + ' ' + lib.cat.t[p[1]]);
      return { p, i, hay };
    });
    libApply();
  })().catch((e) => { lib.loading = null; throw e; });
  return lib.loading;
}
const deaccLite = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Termini italiani → come compaiono nei titoli, quasi tutti in inglese, francese o tedesco (inizio di parola)
const LIB_IT = Object.entries({
  'notturno notturni': 'nocturn|nachtstuck',
  'valzer': 'waltz|walzer|vals',
  'preludio preludi': 'prelud|praelud|pralud',
  'marcia marce': 'march|marsch',
  'studio studi': 'etud|study|studies',
  'minuetto minuetti': 'minuet|menuet',
  'fuga fughe': 'fug',
  'invenzione invenzioni': 'inventi',
  'ninna nanna ninnananna': 'lullab|berceuse|wiegenlied|cradle',
  'polacca polacche': 'polona|polonez',
  'rapsodia rapsodie': 'rhapsod',
  'sonata sonate': 'sonat',
  'sinfonia sinfonie': 'symphon',
  'concerto concerti': 'concert|konzert',
  'danza danze': 'danc|dans|tanz',
  'canzone canzoni': 'song|chanson',
  'inno inni': 'hymn|ode\\b',
  'gioia': 'joy|freude',
  'natale natalizio natalizia natalizi natalizie': 'christmas|noel|weihnacht',
  'chiaro': 'moonlight|clair|mondschein',
  'luna': 'moon|lune|mond',
  'notte notti': 'night|nacht|nuit',
  'sogno sogni': 'dream|reverie|traum',
  'stagione stagioni': 'season|saisons',
  'primavera': 'spring|printemps|fruhling',
  'estate': 'summer',
  'autunno': 'autumn|automne|herbst',
  'inverno': 'winter|hiver',
  'quattro': 'four',
  'lago': 'lake',
  'cigno cigni': 'swan|cygne',
  'schiaccianoci': 'nutcracker|nussknacker',
  'volo': 'flight',
  'calabrone': 'bumble',
  'farfalla farfalle': 'butterfl|papillon',
  'nuziale': 'wedding|bridal|hochzeit',
  'funebre': 'funer|trauer',
  'turca turco': 'turk|turq',
  'ungherese ungheresi': 'hungar|ungar|hongr',
  'bambini bambino': 'child|kinder|enfant',
  'improvviso improvvisi': 'impromptu',
  'ballata ballate': 'ballad',
  'barcarola': 'barcarol',
  'carnevale': 'carnival|carnaval',
  'serenata serenate': 'serenad|standchen',
  'romanza romanze': 'romanc',
  'fantasia fantasie': 'fantas|fantais|phantas',
  'mazurca mazurche': 'mazur',
  'sarabanda': 'saraband',
  'gavotta gavotte': 'gavott',
  'giga': 'gigue',
  'siciliana': 'sicilien',
  'ouverture': 'overture',
  'tema': 'theme|thema',
  'variazione variazioni': 'variation',
  'patetica': 'pathet',
  'elisa': 'elise',
  'tradizionale tradizionali popolare popolari': 'tradition|folk',
  'maggiore': 'major|majeur|dur\\b',
  'minore': 'minor|mineur|moll\\b',
  'ciaikovski ciaikovskij ciajkovskij cajkovskij': 'tchaik|chaik',
  'rachmaninov': 'rachmanin',
  'haendel': 'handel',
  'musorgskij': 'mussorgsk',
}).flatMap(([it, re]) => it.split(' ').map((w) => [w, new RegExp(`\\b(?:${re})`)]));
const LIB_STOP = new Set('di del dei della delle dello degli il lo la le gli per al alla alle allo'.split(' '));
// parole cercate, ciascuna con la sua traduzione: vale la parola intera o, mentre si scrive, da 5 lettere in su
function libTokens(q) {
  const toks = deaccLite(q.trim()).split(/\s+/).filter(Boolean).map((t) =>
    ({ t, re: (LIB_IT.find(([w]) => w === t) || (t.length > 4 && LIB_IT.find(([w]) => w.startsWith(t))) || [])[1] }));
  return toks.some((k) => k.re) ? toks.filter((k) => k.re || !LIB_STOP.has(k.t)) : toks;   // «chiaro di luna»: «di» non conta
}

function libApply() {
  if (!lib.cat) return;
  const toks = libTokens(lib.q);
  const fmt = lib.fmt;
  let rows = lib.rows.filter((r) => {
    const p = r.p;
    if (fmt === '1' && p[2] < 0) return false;
    if (fmt === '2' && p[3] < 0) return false;
    return toks.every(({ t, re }) => r.hay.includes(t) || re?.test(r.hay));
  });
  const { c, t } = lib.cat;
  const cmpTitle = (a, b) => t[a.p[1]].localeCompare(t[b.p[1]]) || c[a.p[0]].localeCompare(c[b.p[0]]);
  if (lib.sort === 't') rows.sort(cmpTitle);
  else if (lib.sort === 'c') rows.sort((a, b) => !c[a.p[0]] - !c[b.p[0]] || c[a.p[0]].localeCompare(c[b.p[0]]) || cmpTitle(a, b));   // senza autore in fondo
  else if (lib.sort === 'r') rows.sort((a, b) => b.p[5] - a.p[5] || cmpTitle(a, b));
  else if (lib.sort === 'l') rows.sort((a, b) => b.p[4] - a.p[4] || cmpTitle(a, b));
  lib.view = rows;
  libList.scrollTop = 0;
  libRender();
}

function libRender() {
  const n = lib.view.length;
  $('#libCount').textContent = lib.cat ? (n === lib.rows.length ? `${lib.rows.length.toLocaleString()} pieces` : `${n.toLocaleString()} of ${lib.rows.length.toLocaleString()}`) : '';
  if (!lib.cat) { libList.innerHTML = '<div class="libempty">Loading the catalogue…</div>'; return; }
  if (!n) { libList.innerHTML = '<div class="libempty">No pieces match.</div>'; return; }
  const top = libList.scrollTop, h = libList.clientHeight;
  const start = Math.max(0, Math.floor(top / LIB_ROW_H) - 4), end = Math.min(n, start + Math.ceil(h / LIB_ROW_H) + 8);
  let html = `<div style="height:${start * LIB_ROW_H}px"></div>`;
  for (let i = start; i < end; i++) {
    const { p, i: ri } = lib.view[i];
    const meta = [];
    if (libDur(p[4])) meta.push(libDur(p[4]));
    if (p[5] >= 25) meta.push('★ ' + (p[5] / 10).toFixed(1));
    meta.push(LIB_SRC[p[6]]);
    html += `<button class="librow${ri === lib.active ? ' cur' : ''}${ri === lib.loadingRow ? ' load' : ''}" data-r="${ri}">
      <span class="lt">${esc(lib.cat.t[p[1]])}</span>
      <span class="lm">${lib.cat.c[p[0]] ? `<b>${esc(lib.cat.c[p[0]])}</b>` : ''}<span>${meta.join(' · ')}</span>
      ${p[2] >= 0 ? '<span class="lfmt">MIDI</span>' : ''}${p[3] >= 0 ? '<span class="lfmt">XML</span>' : ''}</span>
    </button>`;
  }
  html += `<div style="height:${(n - end) * LIB_ROW_H}px"></div>`;
  libList.innerHTML = html;
}

async function libPlay(ri, file = -1) {
  const row = lib.rows[ri], p = row.p;
  let fi = file < 0 ? p[2] : file;
  if (file < 0 && (lib.fmt === '2' || fi < 0)) fi = p[3];
  if (fi < 0) return;
  const fn = lib.cat.f[fi];
  lib.loadingRow = ri; libRender();
  try {
    const res = await fetch(LIB_DIR + encodeURIComponent(fn));
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const blob = await res.blob();
    lib.active = ri; lib.loadingRow = -1;
    libEl.close();
    await loadFile(new File([blob], fn), { composer: lib.cat.c[p[0]], title: lib.cat.t[p[1]], lib: fn });
  } catch (e) {
    lib.loadingRow = -1; libRender();
    toast('Cannot download the piece: ' + e.message);
  }
}

// brano di un collegamento condiviso: solo se è nel catalogo, con tempo, tonalità e sezione A-B di chi l'ha mandato
async function openShared(o) {
  try {
    await libLoad();
    const fi = lib.cat.f.indexOf(lib.cat.r?.[o.song] ?? o.song), ri = fi < 0 ? -1 : lib.cat.p.findIndex(p => p[2] === fi || p[3] === fi);
    if (ri < 0) { toast('The shared piece is not in the library any more'); return; }
    await libPlay(ri, fi);
  } catch (e) { toast('The shared piece could not be loaded: ' + e.message, 5000); }
}
function applyShared(o) {
  const fin = Number.isFinite;
  if (fin(o.tr)) setTranspose(Math.max(-12, Math.min(12, Math.round(o.tr))));
  if (fin(o.rate)) setTempo(o.rate);
  if (Array.isArray(o.ab) && fin(o.ab[0]) && fin(o.ab[1]) && o.ab[0] >= 0 && o.ab[0] < o.ab[1] && o.ab[1] <= song.duration) { [ab.a, ab.b] = o.ab.map(t => toPlayed(song, t)); loopMode = 2; seek(ab.a); refreshAB(); }
}

let libRenderQ = 0;
libList.addEventListener('scroll', () => {
  if (libRenderQ) return;
  libRenderQ = requestAnimationFrame(() => { libRenderQ = 0; libRender(); });
});
libList.addEventListener('click', (e) => {
  const b = e.target.closest('.librow');
  if (b) libPlay(+b.dataset.r);
});
let libSearchT = 0;
$('#libSearch').addEventListener('input', (e) => {
  clearTimeout(libSearchT);
  libSearchT = setTimeout(() => { lib.q = e.target.value; libApply(); }, 140);
});
$('#libFmt').onchange = (e) => { lib.fmt = e.target.value; libApply(); };
$('#libSort').onchange = (e) => { lib.sort = e.target.value; libApply(); };
async function openLibrary() {
  libEl.showModal();
  if (!lib.cat) {
    libRender();
    try { await libLoad(); } catch (e) { libList.innerHTML = '<div class="libempty">The catalogue could not be loaded (offline?).</div>'; }
  }
  $('#libSearch').focus();
}
libEl.querySelector('[data-close]').onclick = () => libEl.close();
libEl.addEventListener('click', (e) => { if (e.target === libEl) libEl.close(); });

// ---------- brani recenti (IndexedDB, solo in questo browser) ----------
const RECENT_MAX = 8, RECENT_BYTES = 6e6;
let dbP = null;
const recentDb = () => dbP || (dbP = new Promise((res, rej) => {
  const r = indexedDB.open('pianoform', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('recent', { keyPath: 'name' });
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
}));
async function recentTx(mode, fn) {
  const db = await recentDb();
  return new Promise((res, rej) => {
    const tx = db.transaction('recent', mode), req = fn(tx.objectStore('recent'));
    tx.oncomplete = () => res(req?.result); tx.onerror = () => rej(tx.error);
  });
}
async function addRecent(name, title, data, asIs = false, lib = false) {
  if (data.byteLength > RECENT_BYTES) return;
  await recentTx('readwrite', (st) => st.put({ name, title, data, asIs, lib, t: Date.now() }));
  const all = (await recentTx('readonly', (st) => st.getAll())).sort((a, b) => b.t - a.t);
  if (all.length > RECENT_MAX) await recentTx('readwrite', (st) => { for (const r of all.slice(RECENT_MAX)) st.delete(r.name); });
}
// Recenti della libreria salvati prima della pulizia dei nomi: titolo rifatto dal catalogo, una volta sola
async function fixRecent(list) {
  const old = list.filter((r) => !r.lib && /^(PDMX|Mutopia)-/.test(r.name));
  if (!old.length) return 0;
  await libLoad();
  let n = 0;
  for (const r of old) {
    const fi = lib.cat.f.indexOf(r.name), p = fi < 0 ? null : lib.cat.p.find((q) => q[2] === fi || q[3] === fi);
    if (!p) continue;
    r.title = [lib.cat.c[p[0]], lib.cat.t[p[1]]].filter(Boolean).join(' — '); r.lib = true;
    await recentTx('readwrite', (st) => st.put(r)); n++;
  }
  return n;
}
async function renderRecent() {
  let list = [];
  try { list = (await recentTx('readonly', (st) => st.getAll())).sort((a, b) => b.t - a.t); } catch (e) { /* IndexedDB non disponibile */ }
  const box = $('#recent'); box.innerHTML = '';
  for (const r of list) {
    const b = document.createElement('button'); b.className = 'mi'; b.setAttribute('role', 'menuitem');
    b.textContent = r.title;
    const sm = document.createElement('small'); sm.textContent = r.lib ? 'Library' : r.name; b.appendChild(sm);
    b.title = r.title;
    b.onclick = async () => { await ensureAudio(); loadFile(new File([r.data], r.name), { asIs: r.asIs, title: r.title, lib: r.lib ? r.name : null }); };
    box.appendChild(b);
  }
  $('#recentHead').hidden = $('#btnRecentClear').hidden = !list.length;
  fixRecent(list).then((n) => { if (n) renderRecent(); }).catch(() => {});
}
$('#btnRecentClear').onclick = () => recentTx('readwrite', (st) => st.clear()).then(() => toast('Recent list cleared')).catch(() => {});

// Interpretazione dei brani piatti (express.js). Aspetta e metronomo vogliono il tempo scritto.
const applyExpression = (s) => express(s, P.express, !UI.wait && !metro.on);
// La riapplica al brano aperto restando nello stesso punto della musica; false se il brano è già espressivo di suo.
function reExpress() {
  if (!song.plain) return false;
  const old = [scoreNow(), ab.a, ab.b].map(t => t == null || t < 0 ? t : toWritten(song, t));   // sotto zero: attesa iniziale
  applyExpression(song);
  const [t, a, b] = old.map(t => t == null || t < 0 ? t : toPlayed(song, t));
  ab.a = a; ab.b = b;
  score.setSong(song); refreshAB(); songMeta();
  seek(t);
  return true;
}

// Applica il pedale di sostenuto automatico quando il file non ne contiene i dati (sul tempo scritto: poi lo sposta express)
function applyAutoPedal(s) {
  const raw = s.raw || s.controls0 || s.controls;
  const haPedale = s.asIs || raw.some((c) => c.cc === 64);
  if (haPedale || !(P.autoPedal ?? 1) || s.notes.length < 4) { s.controls0 = raw.slice(); return 0; }
  const evs = autoPedal(s.notes.filter((n) => !n.short && !n.grace).map((n) => ({ start: n.s0, end: n.e0, k: n.k })), s.grid0 ?? s.grid);   // lo staccato non chiama il pedale
  s.controls0 = [...raw, ...evs].sort((a, b) => a.t - b.t);
  return evs.length;
}

// Titolo lungo: invece dell'ellissi il testo scorre avanti e indietro dentro la sua riga.
function fitSongTitle() {
  const el = $('#songTitle'), wrap = el.parentElement;
  el.classList.remove('scrolling');
  el.style.removeProperty('--shift');
  el.style.removeProperty('--dur');
  const over = el.scrollWidth - wrap.clientWidth;
  if (over > 2) {
    el.style.setProperty('--shift', `${-over}px`);
    el.style.setProperty('--dur', `${Math.max(7, Math.min(40, 6 + over / 22)).toFixed(1)}s`);
    el.classList.add('scrolling');
  }
}

function songMeta() {
  const notes = `${song.notes.length} note${song.notes.length === 1 ? '' : 's'}`;
  const tracks = `${song.tracks.length} track${song.tracks.length === 1 ? '' : 's'}`;
  $('#songMeta').textContent = `${notes} · ${tracks} · ${fmt(song.duration)}`;
}
function refreshSong() {
  $('#songTitle').textContent = songName;
  $('#songTitle').title = songLib ? songName : songFile || songName;   // i nomi dei file della libreria sono grezzi
  songMeta();
  requestAnimationFrame(fitSongTitle);
  $('#tDur').textContent = fmt(song.duration / pl.rate);
  score.setSong(song);
  ab.a = ab.b = null;                       // cambia il brano: la sezione A-B non ha più senso
  if (loopMode === 2) loopMode = 0;
  refreshAB();
  const box = $('#tracks'); box.innerHTML = '';
  // t.on è ciò che si sente: le tracce spuntate, o solo quelle in "solo" quando ce n'è una
  const apply = () => { const solo = song.tracks.some(t => t.solo); for (const t of song.tracks) t.on = solo ? !!t.solo : t.want; };
  song.tracks.forEach((t) => {
    t.want ??= t.on; t.gain ??= 1;
    const row = document.createElement('div'); row.className = 'track';
    row.innerHTML = `<label><input type="checkbox" ${t.want ? 'checked' : ''}><i style="background:${t.color}"></i><span></span><em>${t.count}</em></label>
      <input type="color" class="tc" value="${t.color}"><button class="solo" aria-pressed="${!!t.solo}" title="Play this track alone">S</button>
      <input type="range" min="0.2" max="1.6" step="0.05" value="${t.gain}" title="Dynamics of this track (double-click: back to 100%)">`;
    row.querySelector('span').textContent = t.name; row.querySelector('label').title = t.name;
    const [on, pick, gain] = row.querySelectorAll('input'), solo = row.querySelector('.solo');
    pick.setAttribute('aria-label', 'Colour of ' + t.name); solo.setAttribute('aria-label', 'Solo ' + t.name); gain.setAttribute('aria-label', 'Dynamics of ' + t.name);
    on.onchange = () => { t.want = on.checked; apply(); };
    pick.oninput = () => { t.color = pick.value; row.querySelector('i').style.background = t.color; };
    solo.onclick = () => { t.solo = !t.solo; solo.setAttribute('aria-pressed', t.solo); apply(); };
    gain.oninput = () => { t.gain = +gain.value; };
    gain.ondblclick = () => { gain.value = t.gain = 1; };
    box.appendChild(row);
  });
}
// trasposizione per lo studio: sposta il brano, non lo strumento; si azzera a ogni brano nuovo
function setTranspose(st, redraw = true) {
  $('#transpose').value = st;
  $('#trOut').textContent = st ? `${st > 0 ? '+' : '−'}${Math.abs(st)} semitone${Math.abs(st) === 1 ? '' : 's'}` : 'original key';
  if (!redraw || (song.transpose ?? 0) === st) return;
  const t = scoreNow();
  transposeSong(song, st);
  score.setSong(song);
  seek(t);
}

const fmt = (s) => { s = Math.max(0, s); return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
let toastT = 0;
function toast(msg, ms = 2200) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), ms); }

// ---------- interfaccia ----------
function buildPanel() {
  const root = $('#controls'); root.innerHTML = '';
  const sel = $('#preset');
  sel.onchange = () => {
    const v = sel.value, mine = v.startsWith('my:'), name = mine ? v.slice(3) : v;
    if (!v) { syncPreset(); return; }
    const keep = Object.fromEntries(PERSONAL.map(k => [k, P[k]]));     // volume, tocco e calibrazione restano dell'esecutore
    setAll({ ...DEFAULTS, ...(mine ? UI.presets[name] : PRESETS[name]), ...keep });
    toast('Preset: ' + name);
  };
  for (const [title, list] of SLIDERS) {
    const sec = document.createElement('details');
    sec.dataset.sec = title;
    sec.innerHTML = `<summary><h3>${title}</h3></summary>`;
    for (const [k, label, min, max, step, f] of list) {
      const row = document.createElement('div'); row.className = 'ctl';
      const tag = PHYS_ONLY.has(k) ? '<i class="phys" title="Physical model only: no effect on the Hybrid engine">– physical</i>'
        : PHYS_RES.has(k) ? '<i class="phys" title="Physical model; in the Hybrid engine it only changes the sympathetic string resonance">– physical*</i>' : '';
      if (tag) row.classList.add('physrow');
      row.innerHTML = `<label><span>${label}${tag}</span><output></output></label><input type="range" min="${min}" max="${max}" step="${step}" data-k="${k}" aria-label="${label}">`;
      const inp = row.querySelector('input'), out = row.querySelector('output');
      inp.value = P[k]; out.textContent = f(+P[k]);
      inp.oninput = () => { P[k] = +inp.value; if (k === 'volume') $('#vol').value = P[k]; out.textContent = f(P[k]); syncPreset(); if (k === 'velGain') velGainUser = true; paramChanged(k); };
      inp.ondblclick = () => { P[k] = DEFAULTS[k]; inp.value = P[k]; out.textContent = f(P[k]); syncPreset(); paramChanged(k); };
      row._f = f;
      sec.appendChild(row);
    }
    root.appendChild(sec);
  }
  // temperamento: un selettore in fondo alla sezione Accordatura
  const accSec = root.querySelector('[data-sec=Tuning]');
  if (accSec) {
    const row = document.createElement('div'); row.className = 'ctl';
    const ts = document.createElement('select'); ts.id = 'temper'; ts.setAttribute('aria-label', 'Temperament');
    row.innerHTML = '<label><span>Temperament</span></label>';
    ts.innerHTML = Object.entries(TEMPERAMENTS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');
    if (!(P.temper in TEMPERAMENTS)) P.temper = 'equabile';
    ts.value = P.temper;
    ts.onchange = () => { P.temper = ts.value; syncPreset(); paramChanged('temper'); toast('Temperament: ' + TEMPERAMENTS[ts.value].label); };
    row.appendChild(ts);
    accSec.appendChild(row);
  }
  // motore: campioni + risonanze fisiche, oppure solo modello fisico
  const sndSec = root.querySelector('[data-sec=Sound]');
  if (sndSec) {
    const row = document.createElement('div'); row.className = 'ctl';
    row.innerHTML = '<label><span>Sound engine</span></label>';
    const es = document.createElement('select'); es.id = 'engine'; es.setAttribute('aria-label', 'Sound engine');
    es.innerHTML = '<option value="hybrid">Hybrid (samples + physical resonance)</option><option value="physical">Physical model</option>';
    es.value = P.engine === 'physical' ? 'physical' : 'hybrid';
    es.onchange = () => {
      const old = P.engine; P.engine = es.value;
      if (P.reverb === ENGINE_REVERB[old]) { P.reverb = ENGINE_REVERB[P.engine]; syncSliders(); paramChanged('reverb'); }
      paramChanged('engine'); engineUi(); toast('Sound engine: ' + es.selectedOptions[0].text); };
    row.appendChild(es);
    const note = document.createElement('p'); note.className = 'physnote';
    note.innerHTML = '<i class="phys">physical</i> = Physical model only · <i class="phys">physical*</i> = in Hybrid it only changes the string resonance';
    row.appendChild(note);
    sndSec.querySelector('summary').after(row);
    // latenza audio: "bassa" per suonare, "bilanciata" per dispositivi deboli; cambiare ricostruisce il contesto
    const latRow = document.createElement('div'); latRow.className = 'ctl';
    latRow.innerHTML = '<label><span>Audio latency</span><output id="latOut"></output></label>' +
      '<select id="latSel" aria-label="Audio latency"><option value="low">Low (best for playing)</option><option value="balanced">Balanced (smoother, lighter on devices)</option></select>';
    sndSec.appendChild(latRow);
    $('#latSel').value = UI.lat;
    const latLabel = () => { $('#latOut').textContent = UI.lat === 'balanced' ? 'smoother' : '≈ immediate'; };
    latLabel();
    $('#latSel').onchange = (e) => { UI.lat = e.target.value === 'balanced' ? 'balanced' : 'low'; saveUi(); latLabel(); rebuildAudio(); };
    // dinamica dal vivo: preset di tocco, calibrazione sulla mano dell'esecutore, velocity fissa
    const dynRow = document.createElement('div'); dynRow.className = 'ctl dynrow';
    dynRow.innerHTML = `<label><span>Live velocity</span><output id="velOut"></output></label>
      <div class="prow">
        <button type="button" class="btn sm" id="velLight">Light</button>
        <button type="button" class="btn sm" id="velMed">Medium</button>
        <button type="button" class="btn sm" id="velHeavy">Heavy</button>
        <button type="button" class="btn sm" id="velCal">Calibrate…</button>
        <button type="button" class="btn sm" id="velCalReset" hidden>Reset calibration</button>
      </div>
      <label class="chk"><input id="velFixedChk" type="checkbox"> Fixed velocity (ignore touch)</label>
      <div class="ctl" id="velFixedRow" hidden><label><span>Velocity</span><output id="velFixedOut"></output></label><input id="velFixedV" type="range" min="16" max="127" step="1" value="96" aria-label="Fixed velocity"></div>`;
    sndSec.appendChild(dynRow);
    $('#velLight').onclick = () => setTouch(0.68);
    $('#velMed').onclick = () => setTouch(1.0);
    $('#velHeavy').onclick = () => setTouch(1.45);
    $('#velCal').onclick = startVelCal;
    $('#velCalReset').onclick = () => { P.velLo = 0; P.velHi = 0; save(); syncVelUI(); toast('Calibration cleared'); };
    $('#velFixedChk').onchange = (e) => { P.velFixed = e.target.checked ? Math.round(+$('#velFixedV').value || 96) : 0; save(); syncVelUI(); };
    $('#velFixedV').oninput = (e) => { if (P.velFixed) { P.velFixed = Math.round(+e.target.value); save(); syncVelUI(); } };
    syncVelUI();
  }
  // prospettiva d'ascolto: un selettore in testa alla sezione Sala
  const roomSec = root.querySelector('[data-sec=Room]');
  if (roomSec) {
    const row = document.createElement('div'); row.className = 'ctl';
    row.innerHTML = '<label><span>Listening position</span></label>';
    const ps = document.createElement('select'); ps.id = 'persp'; ps.setAttribute('aria-label', 'Listening position');
    ps.innerHTML = '<option value="player">Pianist (at the bench)</option><option value="hall">Audience (in the hall, ~5 m)</option>';
    ps.value = P.persp === 'hall' ? 'hall' : 'player';
    ps.onchange = () => { P.persp = ps.value; syncPreset(); paramChanged('persp'); toast('Listening position: ' + ps.selectedOptions[0].text); };
    row.appendChild(ps);
    // sala calcolata e posto d'ascolto
    const hr = document.createElement('div'), sr = document.createElement('div'); hr.className = sr.className = 'ctl';
    hr.innerHTML = '<label><span>Hall</span><output id="hallOut"></output></label><select id="hall" aria-label="Hall"><option value="">Simple room</option>' +
      Object.entries(HALLS).map(([id, h]) => `<option value="${id}">${h.name}</option>`).join('') + '</select>';
    sr.innerHTML = '<label><span>Seat</span><output id="seatOut"></output></label><select id="seat" aria-label="Seat"></select>';
    roomSec.querySelector('summary').after(hr, sr, row);
    $('#hall').onchange = (e) => { P.hall = e.target.value; syncPreset(); hallUi(); paramChanged('hall'); toast('Hall: ' + e.target.selectedOptions[0].text); };
    $('#seat').onchange = (e) => { P.seat = +e.target.value; syncPreset(); hallUi(); paramChanged('seat'); toast('Seat: ' + e.target.selectedOptions[0].text); };
    hallUi();
  }
  // sezioni a fisarmonica: lo stato aperto/chiuso resta tra una visita e l'altra
  for (const d of document.querySelectorAll('.pbody details[data-sec]')) {
    d.open = !!UI.open[d.dataset.sec];
    d.ontoggle = () => { UI.open[d.dataset.sec] = d.open; saveUi(); };
  }
  engineUi();
  syncPreset();
  for (const row of document.querySelectorAll('.ctl')) {      // ogni etichetta al suo comando
    const c = row.querySelector(':scope > input, :scope > select'), l = row.querySelector(':scope > label');
    if (c && l) { c.id ||= 'p-' + c.dataset.k; l.htmlFor = c.id; }
  }
}
// con una sala calcolata spariscono i comandi della sala semplice, e viceversa
// elenco dei preset (dell'app e dell'utente) e voce che corrisponde alla configurazione corrente
function syncPreset() {
  const sel = $('#preset'), mine = Object.keys(UI.presets), cur = presetOf(P, UI.presets);
  const opt = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; return o; };
  if (sel.dataset.mine !== mine.join('|') || !sel.options.length) {
    sel.dataset.mine = mine.join('|');
    sel.replaceChildren(opt('', '— custom —'), ...Object.keys(PRESETS).map(n => opt(n, n)));
    if (mine.length) { const g = document.createElement('optgroup'); g.label = 'My presets'; g.append(...mine.map(n => opt('my:' + n, n))); sel.append(g); }
  }
  sel.value = cur;
  $('#btnDel').hidden = !cur.startsWith('my:');
}
function hallUi() {
  const I = hallInfo(P.hall, P.seat), sel = $('#seat'); if (!sel) return;
  $('#hall').value = I ? P.hall : '';
  sel.innerHTML = I ? I.h.seats.map((s, i) => `<option value="${i}">${s[0]}</option>`).join('') : '';
  if (I) sel.value = P.seat;
  $('#hallOut').textContent = I ? I.t60[3].toFixed(1) + ' s' : '';
  $('#seatOut').textContent = I ? I.r.toFixed(0) + ' m' : '';
  const show = (el, on) => { const row = el?.closest('.ctl'); if (row) row.hidden = !on; };
  show(sel, I); show($('#controls [data-k=hallMix]'), I);
  for (const q of ['#persp', '#controls [data-k=reverb]', '#controls [data-k=room]', '#controls [data-k=width]']) show($(q), !I);
}
// sostituisce l'intera configurazione (preset, reset, confronto A/B) e la applica al motore
function setAll(np) {
  const oldAuto = P.autoPedal ?? 1, oldEx = P.express;
  P = { ...np, prefV: P.prefV };
  syncSliders();
  for (const k of [...DESIGN_KEYS, ...MIX_KEYS, ...WK_KEYS, ...ROOM_KEYS]) paramChanged(k);
  if ((P.autoPedal ?? 1) !== oldAuto) paramChanged('autoPedal');
  if (P.express !== oldEx) paramChanged('express');
  syncPreset();
}
function syncSliders() {
  document.querySelectorAll('#controls .ctl').forEach(row => {
    const inp = row.querySelector('input'), out = row.querySelector('output');
    if (!inp || !out || !inp.dataset.k) return;   // righe speciali (temperamento, latenza, dinamica) senza cursore
    inp.value = P[inp.dataset.k]; out.textContent = row._f(+P[inp.dataset.k]);
  });
  const ts = $('#temper'); if (ts) ts.value = P.temper in TEMPERAMENTS ? P.temper : 'equabile';
  const ps = $('#persp'); if (ps) ps.value = P.persp === 'hall' ? 'hall' : 'player';
  hallUi();
  const es = $('#engine'); if (es) es.value = P.engine === 'physical' ? 'physical' : 'hybrid';
  $('#loud').checked = !!P.loud; $('#vol').value = P.volume;
  syncPreset();
  syncVelUI();
  engineUi();
}
// preset di tocco: la curva di velocity, che agisce sia sul martelletto sia sugli strati dei campioni
function setTouch(g) {
  P.velCurve = g; syncPreset();
  syncSliders(); paramChanged('velCurve');
  toast(`Touch: ${g < 1 ? 'light' : g > 1 ? 'heavy' : 'medium'} (${g.toFixed(2)})`);
}
function syncVelUI() {
  const cal = P.velHi > P.velLo && P.velHi > 0;
  const near = (a) => Math.abs((P.velCurve ?? 1) - a) < 0.03;
  $('#velLight')?.classList.toggle('on', near(0.68));
  $('#velMed')?.classList.toggle('on', near(1.0));
  $('#velHeavy')?.classList.toggle('on', near(1.45));
  const out = $('#velOut'); if (out) out.textContent = velCal ? 'calibrating…' : cal ? `calibrated ${P.velLo}–${P.velHi}` : 'raw';
  const rst = $('#velCalReset'); if (rst) rst.hidden = !cal;
  const fx = $('#velFixedChk'); if (fx) fx.checked = !!P.velFixed;
  const row = $('#velFixedRow'); if (row) row.hidden = !P.velFixed;
  if (P.velFixed) { const s = $('#velFixedV'), o = $('#velFixedOut'); if (s) s.value = Math.max(16, Math.min(127, P.velFixed)); if (o) o.textContent = P.velFixed; }
}
// col motore ibrido le voci solo fisiche restano regolabili ma attenuate
function engineUi() {
  $('#controls')?.classList.toggle('hybrid', P.engine !== 'physical');
  pianoView?.setEngine(P.engine); keysView?.setEngine(P.engine);
}

function updatePlayBtn() { $('#btnPlay').classList.toggle('playing', pl.playing); $('#btnPlay').title = pl.playing ? 'Pause (Enter)' : 'Play (Enter)'; wakeSync(); }

// schermo sempre acceso mentre il brano suona
let wake = null, wakeBusy = false;
async function wakeSync() {
  if (!navigator.wakeLock || wakeBusy) return;
  const want = pl.playing && document.visibilityState === 'visible';
  if (want === !!wake) return;
  wakeBusy = true;
  try {
    if (want) { wake = await navigator.wakeLock.request('screen'); wake.onrelease = () => { wake = null; }; }
    else { const w = wake; wake = null; await w.release(); }
  } catch (e) { /* negato (batteria scarica, pagina non attiva) */ }
  wakeBusy = false;
  if (want !== (pl.playing && document.visibilityState === 'visible')) wakeSync();
}
document.addEventListener('visibilitychange', () => {
  wakeSync();
  if (!document.hidden && pl.playing && G && G.ctx.state !== 'running') G.ctx.resume();   // telefonata o blocco schermo
});

$('#btnPlay').onclick = async () => { await ensureAudio(); pl.playing ? pause() : play(); };
function stop() { cancelPlay(); seek(0, false); if (G) cutTails(G); }
const skip = async (d) => { await ensureAudio(); seek(scoreNow(latency()) + d); };
$('#btnStop').onclick = stop;
$('#btnStart').onclick = () => seek(0);
$('#btnBack').onclick = () => skip(-5);
$('#btnFwd').onclick = () => skip(5);
// loop a tre stati: spento → tutto il brano → sezione A-B (se definita)
function refreshAB() {
  $('#btnLoop').classList.toggle('on', loopMode > 0);
  $('#btnLoop').setAttribute('aria-pressed', loopMode > 0);
  $('#btnA').classList.toggle('on', ab.a != null);
  $('#btnB').classList.toggle('on', ab.b != null);
  $('#btnA').title = ab.a == null ? 'Set point A (loop from here)' : 'A: ' + fmt(ab.a) + ' (click to move)';
  $('#btnB').title = ab.b == null ? 'Set point B (loop up to here)' : 'B: ' + fmt(ab.b) + ' (click to move)';
  // segni A/B e sezione sulla barra di avanzamento
  const d = song.duration || 1, fa = ab.a != null ? ab.a / d : 0, fb = ab.b != null ? ab.b / d : 0;
  $('#markA').hidden = ab.a == null; $('#markA').style.setProperty('--x', fa);
  $('#markB').hidden = ab.b == null; $('#markB').style.setProperty('--x', fb);
  const band = $('.abband');
  band.hidden = ab.a == null || ab.b == null;
  band.style.setProperty('--a', fa); band.style.setProperty('--b', fb);
  band.style.opacity = loopMode === 2 ? 1 : 0.45;
}
$('#btnLoop').onclick = () => {
  const modes = ab.a != null && ab.b != null ? [0, 1, 2] : [0, 1];
  loopMode = modes[(modes.indexOf(loopMode) + 1) % modes.length];
  refreshAB();
  toast(loopMode === 0 ? 'Loop off' : loopMode === 1 ? 'Looping the whole piece' : `Looping section: ${fmt(ab.a)} – ${fmt(ab.b)}`);
};
$('#btnA').onclick = () => { const t = Math.max(0, scoreNow(latency())); ab.a = t; if (ab.b != null && ab.b <= ab.a) ab.b = null; if (loopMode === 2 && ab.b == null) loopMode = 1; seek(t, pl.playing); refreshAB(); toast(`Point A: ${fmt(t)}`); };
$('#btnB').onclick = () => {
  const t = scoreNow(latency());
  if (ab.a == null || t <= ab.a) { toast('Point B: set A first, then stop later'); return; }
  ab.b = t; loopMode = 2; refreshAB(); toast(`Looping A–B section: ${fmt(ab.a)} – ${fmt(t)}`);
};
// Metronomo: mentre il brano suona segue le sue battute (accento sul primo movimento), altrimenti va ai bpm scelti.
// I colpi si preparano in anticipo; quelli non ancora suonati si annullano a ogni salto o pausa.
function metroTick(t, accent) {
  const ctx = G.ctx, o = ctx.createOscillator(), g = ctx.createGain();
  o.type = 'triangle'; o.frequency.value = accent ? 1568 : 1046;
  g.gain.setValueAtTime(accent ? 0.14 : 0.09, t);
  g.gain.exponentialRampToValueAtTime(0.0008, t + 0.038);
  o.connect(g); g.connect(G.master);
  o.start(t); o.stop(t + 0.05);
  metro.osc.push([t, o]);
}
function metroReset() {
  const now = G ? G.ctx.currentTime : 0;
  for (const [t, o] of metro.osc) if (t > now + 0.005) { try { o.disconnect(); } catch (e) { /* già finito */ } }
  metro.osc = [];
  metro.next = 0;
  metro.gi = song.grid ? bsearch(song.grid, pl.scoreAt - 0.03, b => b.t) : 0;
}
const metroSynced = () => pl.playing && !!song.grid?.length;
function metroRun() {
  if (!metro.on || !G || G.ctx.state !== 'running') return;
  const now = G.ctx.currentTime, end = now + (document.hidden ? 1.6 : 0.3);
  metro.osc = metro.osc.filter(([t]) => t > now - 0.1);
  if (metroSynced()) {
    if (pl.hold) return;
    for (const g = song.grid; metro.gi < g.length && ctxTime(g[metro.gi].t) < end; metro.gi++) {
      const t = ctxTime(g[metro.gi].t);
      if (t > now - 0.02) metroTick(Math.max(now, t), g[metro.gi].beat === 0);
    }
    return;
  }
  if (metro.next < now) { metro.next = now + 0.05; metro.beat = 0; }
  for (; metro.next < end; metro.next += 60 / metro.bpm) metroTick(metro.next, metro.beat++ % 4 === 0);
}
$('#btnMetro').onclick = async () => {
  metro.on = !metro.on; metro.next = 0; metro.beat = 0;
  $('#btnMetro').classList.toggle('on', metro.on);
  $('#btnMetro').setAttribute('aria-pressed', metro.on);
  $('.tp').classList.toggle('metro', metro.on);
  if (metro.on) await ensureAudio(); else metroReset();
  reExpress();
  toast(!metro.on ? 'Metronome off' : song.grid ? 'Metronome: follows the bars of the piece' : `Metronome: ${metro.bpm} bpm, accent on beat 1`);
};
$('#metroBpm').value = metro.bpm;
$('#metroBpm').oninput = (e) => { metro.bpm = UI.bpm = Math.max(40, Math.min(208, +e.target.value || 120)); saveUi(); };
$('#metroBpm').onchange = (e) => { e.target.value = metro.bpm; };
// modalità aspetta: il brano trattiene l'attacco finché non suoni le note giuste
function refreshWait() {
  const b = $('#btnWait');
  b.classList.toggle('on', !!UI.wait);
  b.setAttribute('aria-pressed', !!UI.wait);
  b.title = UI.wait ? 'Wait: the piece stops until you play the right notes' : 'Wait for my notes (learn mode)';
}
$('#btnWait').onclick = () => {
  UI.wait = !UI.wait; saveUi();
  if (!UI.wait && pl.hold) { pl.hold = false; pl.ctxAt = G ? G.ctx.currentTime : 0; }   // riparte subito
  if (UI.wait) pl.waitTip = false;
  reExpress();
  refreshWait();
  toast(UI.wait ? 'Wait mode: the piece stops and waits for your notes' : 'Wait mode off');
};
$('#btnRec').onclick = () => { ensureAudio(); toggleRec(); };
$('#btnRecMid').onclick = exportMidi;
$('#btnRecPlay').onclick = playRec;
$('#btnCancel').onclick = () => wavStop?.();
$('#wavFmt').onchange = (e) => { UI.wav = e.target.value; saveUi(); };
$('#btnBufMid').onclick = exportRecent;
$('#btnScore').onclick = () => setScore(!scoreShown);
$('#btnLink').onclick = async () => {
  const o = {};
  for (const k of [...DESIGN_KEYS, ...MIX_KEYS, ...WK_KEYS, 'velGain', 'autoPedal', 'express', 'room', 'hall', 'seat', 'velFixed', 'velLo', 'velHi']) if (P[k] !== DEFAULTS[k]) o[k] = P[k];
  if (songLib) {                                            // il brano si condivide solo se è della libreria
    o.song = songLib;
    if (song.transpose) o.tr = song.transpose;
    if (pl.rate !== 1) o.rate = Math.round(pl.rate * 100);
    if (ab.a != null && ab.b != null) o.ab = [ab.a, ab.b].map(t => +toWritten(song, t).toFixed(2));   // tempo scritto: non dipende da Expression
  }
  const p = packLink(o);
  history.replaceState(null, '', location.pathname + location.search + '#p=' + p);
  try { await navigator.clipboard.writeText(location.href); toast(songLib ? 'Link copied: sound and piece' : 'Link copied: it contains the sound'); }
  catch { toast('Link is in the address bar: share it from there'); }
};
$('#btnLibrary').onclick = openLibrary;
$('#btnOpen').onclick = () => $('#file').click();
$('#file').onchange = (e) => { const f = e.target.files[0]; if (f) loadFile(f); e.target.value = ''; };
$('#btnMidiScan').onclick = midiConnect;
$('#btnExport').onclick = exportWav;
// pannello chiuso = fuori anche dalla navigazione col Tab
function setPanel(on) {
  document.body.classList.toggle('panel-open', on);
  $('.panel').inert = !on;
  $('#btnPanel').setAttribute('aria-expanded', on);
  if (byKeyboard) (on ? $('#btnClose') : $('#btnPanel')).focus();
}
$('#btnPanel').onclick = () => setPanel(!document.body.classList.contains('panel-open'));
$('#btnClose').onclick = () => setPanel(false);
setPanel(false);
$('#btnMore').onclick = () => { const on = $('.bar').classList.toggle('more'); $('#btnMore').setAttribute('aria-expanded', on); view.resize(); };

// usati col mouse o col dito, menu a scelta e caselle rendono subito la tastiera al pianoforte
document.addEventListener('pointerdown', () => { byKeyboard = false; }, true);
document.addEventListener('change', (e) => { if (!byKeyboard && e.target.matches('select, input:not([type=text], [type=search])')) e.target.blur(); });
// il clic del mouse non lascia il focus sui pulsanti: Spazio e Invio restano pedale e play
document.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });

// menu a tendina dell'header
function closeMenus() {
  let n = 0;
  for (const m of document.querySelectorAll('.menu')) {
    const pop = m.querySelector('.pop');
    if (!pop.hidden) { pop.hidden = true; m.firstElementChild.setAttribute('aria-expanded', 'false'); n++; }
  }
  return n > 0;
}
for (const m of document.querySelectorAll('.menu')) {
  const b = m.firstElementChild, pop = m.querySelector('.pop');
  b.onclick = async (e) => {
    const open = pop.hidden;
    closeMenus();
    if (!open) return;
    if (m.id === 'menuOpen') await renderRecent();
    if (m.id === 'menuMidi' && midi.acc) { renderMidiDevs(); $('#midiEmpty').hidden = midi.acc.inputs.size > 0; }
    pop.hidden = false; b.setAttribute('aria-expanded', 'true');
    // dentro lo schermo: su telefono il menu può stare a sinistra
    pop.style.left = pop.style.right = '';
    const r = pop.getBoundingClientRect();
    if (r.left < 8) { pop.style.left = '0'; pop.style.right = 'auto'; }
    else if (r.right > innerWidth - 8) { pop.style.right = '0'; pop.style.left = 'auto'; }
    if (e.detail === 0) pop.querySelector('.mi:not([disabled])')?.focus();   // aperto da tastiera
  };
  pop.addEventListener('click', (e) => {
    if (!e.target.closest('.mi:not([disabled])')) return;
    const kb = pop.contains(document.activeElement);   // scelto da tastiera: il focus torna al pulsante del menu
    closeMenus();
    if (kb) b.focus();
  });
}
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.menu')) closeMenus(); });
// frecce dentro un menu aperto da tastiera
function menuNav(e) {
  const pop = e.target.closest('.pop');
  if (!pop || !/^Arrow(Up|Down)$/.test(e.code)) return;
  e.preventDefault();
  const items = [...pop.querySelectorAll('.mi:not([disabled])')], i = items.indexOf(e.target);
  items[(i + (e.code === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
}

// aiuto in una finestra a parte
const help = $('#help');
$('#btnHelp').onclick = () => help.showModal();
help.querySelector('[data-close]').onclick = () => help.close();
help.addEventListener('click', (e) => { if (e.target === help) help.close(); });   // clic sullo sfondo

// schermo intero
if (document.fullscreenEnabled) {
  $('#btnFull').hidden = false;
  $('#btnFull').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen().catch(() => {});
  document.addEventListener('fullscreenchange', () => {
    const on = !!document.fullscreenElement;
    document.body.classList.toggle('full', on);
    $('#btnFull').title = on ? 'Exit full screen' : 'Full screen';
  });
}

// tempo di riproduzione
function setTempo(pct) {
  pct = Math.max(25, Math.min(200, Math.round(pct)));
  $('#rate').value = pct; $('#rateOut').textContent = pct + '%';
  setRate(pct / 100);
  toast(`Tempo: ${pct}%`);
}

// tempo totale ↔ tempo restante
$('#tDur').onclick = () => { UI.remain = !UI.remain; saveUi(); $('#tDur').title = UI.remain ? 'Show total time' : 'Show remaining time'; };

// etichette dei tasti
$('#keyLabels').onchange = (e) => setLabels(e.target.checked);

// preset dell'utente
$('#btnSave').onclick = () => { const f = $('#saveForm'); f.hidden = !f.hidden; if (!f.hidden) $('#saveName').focus(); };
$('#saveForm').onsubmit = (e) => {
  e.preventDefault();
  const n = $('#saveName').value.trim();
  if (!n) return;
  UI.presets[n] = Object.fromEntries(Object.entries(P).filter(([k, v]) => !PERSONAL.includes(k) && v !== DEFAULTS[k]));
  saveUi(); $('#saveForm').hidden = true; $('#saveName').value = ''; $('#saveName').blur();
  syncPreset(); $('#preset').value = 'my:' + n; $('#btnDel').hidden = false;
  toast(`Preset saved: ${n}`);
};
$('#btnDel').onclick = () => {
  const n = $('#preset').value.slice(3), old = UI.presets[n];
  if (!old) return;
  delete UI.presets[n]; saveUi(); syncPreset();
  toast(`Preset deleted: ${n}`);
};

// due configurazioni da confrontare: ⇄ passa dall'una all'altra (la seconda nasce copia della prima)
let Palt = null, slot = 'A';
$('#btnSwap').onclick = () => {
  const cur = P, first = !Palt;
  setAll({ ...(Palt || cur), volume: cur.volume });
  Palt = cur; slot = slot === 'A' ? 'B' : 'A';
  $('#slot').textContent = 'Setup ' + slot;
  toast(first ? 'Setup B: a copy of A. Change it, then ⇄ to compare' : `Setup ${slot}`);
};
$('#btnReset').onclick = () => {
  setAll({ ...DEFAULTS, volume: P.volume });
  velGainUser = false;
  toast('All settings back to default');
};
const seekEl = $('#seek');
let seeking = false;
seekEl.oninput = () => { seeking = true; $('#tNow').textContent = fmt(+seekEl.value * song.duration / pl.rate); };
seekEl.onchange = () => { seeking = false; seek(+seekEl.value * song.duration); };
$('#vol').value = P.volume;
$('#vol').oninput = () => { P.volume = +$('#vol').value; paramChanged('volume'); const row = $('#controls [data-k=volume]'); row.value = P.volume; row.closest('.ctl').querySelector('output').textContent = Math.round(P.volume * 100) + '%'; };
$('#vol').ondblclick = () => { $('#vol').value = DEFAULTS.volume; $('#vol').oninput(); };
$('#loud').checked = !!P.loud;
$('#loud').onchange = (e) => { P.loud = e.target.checked ? 1 : 0; paramChanged('loud'); };
$('#rate').ondblclick = () => setTempo(100);
$('#rate').oninput = (e) => { setRate(+e.target.value / 100); $('#rateOut').textContent = e.target.value + '%'; $('#tDur').textContent = fmt(song.duration / pl.rate); };
$('#speed').oninput = (e) => { UI.speed = +e.target.value; saveUi(); for (const v of [pianoView, keysView]) if (v) v.speed = UI.speed; };
$('#cam').oninput = (e) => { UI.cam = view.camH = +e.target.value; saveUi(); view.layout(); };
$('#look').oninput = (e) => { UI.look = +e.target.value; saveUi(); for (const v of [pianoView, keysView]) if (v) v.lookahead = UI.look; };
$('#lid').onchange = (e) => { UI.lid = e.target.value; saveUi(); pianoView?.setLid?.(UI.lid); };
$('#finish').value = UI.finish;
$('#finish').onchange = (e) => { UI.finish = e.target.value; saveUi(); pianoView?.setFinish?.(UI.finish); };
$('#quality').onchange = (e) => { UI.quality = e.target.value; saveUi(); perf.done = false; perf.before = perf.n = perf.sum = 0; pianoView?.setQuality?.(quality()); };
// vista: gran coda (3D/2D) o tastiera piatta (leggera sulla GPU); tastiera fisica corta 61/76
$('#viewMode').value = UI.view;
$('#viewMode').onchange = (e) => setViewMode(e.target.value);
$('#btnView').onclick = () => setViewMode(UI.view === 'keys' ? 'piano' : 'keys');
$('#btnZoom').onclick = () => { UI.zoom = !keyZoom(); saveUi(); keysView.setZoom(UI.zoom); syncViewBtn(); };
// studio
$('#transpose').oninput = (e) => setTranspose(+e.target.value);
$('#transpose').ondblclick = () => setTranspose(0);
$('#ramp').onchange = (e) => { UI.ramp = +e.target.value; saveUi(); };
$('#countIn').checked = !!UI.countIn;
$('#countIn').onchange = (e) => { UI.countIn = e.target.checked; saveUi(); };
function syncViewBtn() {
  const b = $('#btnView'), keys = UI.view === 'keys';
  b.classList.toggle('on', keys); b.setAttribute('aria-pressed', keys);
  b.title = keys ? 'Grand piano view' : '2D keyboard view';
  const z = $('#btnZoom'), on = !!keyZoom();
  z.classList.toggle('on', on); z.setAttribute('aria-pressed', on); z.title = on ? 'Show all 88 keys' : 'Larger keys';
}
syncViewBtn();
$('#kbSize').value = String(UI.kb.size);
$('#kbSize').onchange = (e) => { UI.kb.size = +e.target.value; UI.kb.shift = 0; saveUi(); refreshKb(); };
$('#kbShift').oninput = (e) => { UI.kb.shift = +e.target.value; saveUi(); refreshKb(); };
function refreshKb() {
  const w = kbWindow();
  $('#kbShiftRow').hidden = !w;
  $('#kbShift').value = UI.kb.shift;
  $('#kbShiftOut').textContent = w ? `${noteName(w[0])}–${noteName(w[1])}` : 'all 88 keys';
  const hint = $('#kbHint');
  if (hint) hint.textContent = w ? `Keys outside ${noteName(w[0])}–${noteName(w[1])} are dimmed; the MIDI keyboard is transposed by ${UI.kb.shift > 0 ? '+' : ''}${UI.kb.shift} octave${UI.kb.shift === 1 || UI.kb.shift === -1 ? '' : 's'}.` : 'Full 88-key range: no highlight, no transposition.';
}
refreshKb();

window.addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('drag'); });
window.addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('drag'); });
window.addEventListener('drop', (e) => {
  e.preventDefault(); document.body.classList.remove('drag');
  const f = [...e.dataTransfer.files].find(f => /\.(mid|midi|kar|rmi|xml|musicxml|mxl)$/i.test(f.name));
  if (f) loadFile(f);
});

const behind = [...$('#app').children].filter(el => el.id !== 'splash' && !el.matches('dialog, .panel'));
for (const el of behind) el.inert = true;                  // dietro l'ingresso niente è raggiungibile
$('#enter').onclick = async () => {
  const sp = $('#splash');
  sp.classList.add('busy');
  await ensureAudio();
  if (!G) { sp.classList.remove('busy'); $('.sp-in p').textContent = 'This browser could not start the audio engine. Update it (Chrome, Edge, Firefox or Safari 16 and later) and try again.'; return; }
  for (const el of behind) el.inert = false;
  sp.classList.add('gone');
  setTimeout(() => sp.remove(), 900);
  if (typeof urlCfg?.song === 'string') { await openShared(urlCfg); applyShared(urlCfg); }
};

// ---------- spettro ----------
const spec = $('#spectrum'), sg = spec.getContext('2d');
let fbuf = null;
function drawSpectrum() {
  if (!G || !document.body.classList.contains('panel-open')) return;
  const w = spec.clientWidth, h = spec.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
  if (spec.width !== w * dpr) { spec.width = w * dpr; spec.height = h * dpr; }
  sg.setTransform(dpr, 0, 0, dpr, 0, 0);
  const an = G.analyser; fbuf = fbuf || new Float32Array(an.frequencyBinCount);
  an.getFloatFrequencyData(fbuf);
  sg.clearRect(0, 0, w, h);
  const nyq = G.ctx.sampleRate / 2, bars = 96;
  const gr = sg.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, '#6b4f1d'); gr.addColorStop(1, '#f4d58d');
  sg.fillStyle = gr;
  for (let i = 0; i < bars; i++) {
    const f0 = 30 * Math.pow(16000 / 30, i / bars), f1 = 30 * Math.pow(16000 / 30, (i + 1) / bars);
    const b0 = Math.floor(f0 / nyq * fbuf.length), b1 = Math.max(b0 + 1, Math.floor(f1 / nyq * fbuf.length));
    let m = -140; for (let b = b0; b < b1; b++) m = Math.max(m, fbuf[b]);
    const v = Math.max(0, (m + 100) / 80);
    sg.fillRect(i * w / bars + 0.5, h - v * h, w / bars - 1, v * h);
  }
}

// ---------- ciclo di disegno ----------
const keys = new Uint8Array(KEYS), keyColor = new Array(KEYS), dampOpen = new Float32Array(KEYS);
let pedLast = '';
let last = performance.now();
// a strumento fermo si ridisegna 3 volte al secondo invece di 60: niente ventole né batteria sprecate
let awake = last, drawn = 0;
for (const ev of ['pointerdown', 'pointermove', 'wheel', 'touchmove', 'keydown', 'keyup', 'input', 'change', 'click', 'resize', 'fullscreenchange'])
  window.addEventListener(ev, () => { awake = performance.now(); }, { capture: true, passive: true });
function smooth(e0, e1, x) { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }
function frame(now) {
  const dt = (now - last) / 1000; last = now;
  const t = scoreNow(latency());
  if (scoreShown) score.draw(t, pl.playing);
  // note della partitura attive al tempo visivo
  keys.fill(0); keyColor.fill(null);
  const N = song.notes;
  const idle = !pl.playing && pl.scoreAt === 0;   // fermo all'inizio (avvio o stop): niente note del brano
  let i = bsearch(N, t - song.maxDur, n => n.start);
  for (; !idle && i < N.length && N[i].start <= t; i++) {
    const n = N[i];
    if (n.end > t && song.tracks[n.ti].on) { keys[n.k - LOW] = 1; keyColor[n.k - LOW] = song.tracks[n.ti].color; }
  }
  // lampi d'attacco
  if (pl.playing && t > pl.vprev) {
    let j = bsearch(N, pl.vprev, n => n.start);
    for (; j < N.length && N[j].start <= t; j++) if (song.tracks[N[j].ti].on) view.flash(N[j].k - LOW, N[j].v, song.tracks[N[j].ti].color, N[j].start);
  }
  pl.vprev = t;
  for (const [m, c] of live) { keys[m - LOW] = 1; keyColor[m - LOW] = c; }
  const ped = pl.playing || pl.scoreAt > 0
    ? { sustain: Math.max(livePed.sustain, ccAtFast(64, t) / 127), sost: Math.max(livePed.sost, ccAtFast(66, t) / 127), una: Math.max(livePed.una, ccAtFast(67, t) / 127) }
    : { ...livePed };
  const sostSet = ped.sost > 0.5;
  for (let k = 0; k < KEYS; k++) {
    const hasD = k + LOW <= 88;
    dampOpen[k] = !hasD ? 0 : (keys[k] || (sostSet && keys[k])) ? 1 : smooth(0.22, 0.72, ped.sustain);
  }
  // i lampi live usano il tempo visivo corrente
  for (const f of view.flashes) if (f.live) { f.t = t; f.live = false; }
  // tempo del brano fermo (stop, pausa, aspetta): i lampi devono comunque spegnersi
  if (!pl.playing || pl.hold) for (const f of view.flashes) f.t -= dt;
  const pedOn = [ped.sustain > 0.5, ped.sost > 0.5, ped.una > 0.5].map(Number).join('');
  if (pedOn !== pedLast) {
    pedLast = pedOn;
    const spie = document.querySelectorAll('#pedState i');
    spie.forEach((el, i) => el.classList.toggle('on', pedOn[i] === '1'));
  }
  if (startCue != null && pl.playing && t >= startCue) startCue = null;
  $('#starting').hidden = !(waiting ? now - waiting > 150 : pl.playing && startCue != null && startCue - t > LEAD * pl.rate + 0.1);
  if (pl.playing || live.size || voices || view.flashes.length || keysView?.roll.length) awake = now;
  const calm = now - awake > 2500;
  if (calm) perf.n = perf.sum = 0; else watchFps(dt);
  if (!calm || now - drawn > 330) { drawn = now; view.draw({
    now: t, dt, song: waiting && pl.scoreAt <= 0 || idle ? null : song, keys, keyColor, levels, dampOpen, pedals: ped,
    wait: pl.hold && pl.waitGroup ? pl.waitGroup.need : null,   // note attese in modalità aspetta
    playing: pl.playing, top: scoreBottom,
    win: kbWindow(),                                            // estensione fisica di una tastiera corta
  }); }
  if (!kbLayer.hidden) placeKeyLabels();
  if (!seeking) {
    seekEl.value = song.duration ? Math.max(0, t) / song.duration : 0;
    seekEl.style.setProperty('--p', `${(seekEl.value * 100).toFixed(2)}%`);
    setText($('#tNow'), fmt(Math.max(0, t) / pl.rate));
  }
  setText($('#tDur'), UI.remain ? '−' + fmt((song.duration - Math.max(0, Math.min(t, song.duration))) / pl.rate) : fmt(song.duration / pl.rate));
  const bi = song.grid && t > 0 ? beatAt(song.grid, t + 0.02) : -1;
  setText($('#barNow'), bi >= 0 ? `${song.grid[bi].bar}.${song.grid[bi].beat + 1}` : '');
  if (metro.on) {                                            // agganciato al brano: il campo mostra il suo tempo
    const el = $('#metroBpm'), sync = metroSynced();
    el.disabled = sync;
    if (document.activeElement !== el) { const v = String(sync ? Math.round(60 * pl.rate / beatLen(song.grid, Math.max(0, bi))) : metro.bpm); if (el.value !== v) el.value = v; }
  }
  setText($('#voices'), `${voices} voice${voices === 1 ? '' : 's'}`);
  setText($('#lat'), G ? `${Math.round(latency() * 1000)} ms` : '—');
  // caricamento dei campioni del motore ibrido
  if (smpProgress.total) {
    if (smpProgress.done < smpProgress.total) progress('smp', 'Loading piano samples', smpProgress.done / smpProgress.total);
    else { smpProgress.total = 0; progress('smp'); }
  } else if (tasks.has('smp')) progress('smp');
  if (smpProgress.failed) { smpProgress.failed = false; toast('Piano samples not loaded: playing with the physical model. Check the connection and reload', 6000); }
  drawSpectrum();
  requestAnimationFrame(frame);
}
const setText = (el, s) => { if (el.textContent !== s) el.textContent = s; };
// pedali della partitura: ricerca binaria per tipo
let ccIdx = null, ccFrom = null;
function ccAtFast(cc, t) {
  if (ccFrom !== song.controls) { ccFrom = song.controls; ccIdx = { 64: [], 66: [], 67: [] }; for (const c of song.controls) ccIdx[c.cc].push(c); }
  const a = ccIdx[cc]; const i = bsearch(a, t + 1e-9, c => c.t) - 1;
  return i >= 0 ? a[i].v : 0;
}

window.addEventListener('resize', () => { view.resize(); fitSongTitle(); });
buildPanel();
refreshSong();
refreshWait();
refreshBufInfo();
setLabels(UI.labels);
if (UI.remain) $('#tDur').title = 'Show total time';
if (urlCfg) { syncSliders(); toast('Setup loaded from shared link'); }
setScore(!!UI.score);
// app installata: i file .mid e MusicXML aperti dal sistema arrivano qui
window.launchQueue?.setConsumer?.(async (p) => { const f = await p.files?.[0]?.getFile(); if (f) { await $('#enter')?.onclick(); loadFile(f); } });
// PWA: installabile e utilizzabile offline (solo su origine sicura)
if ('serviceWorker' in navigator && isSecureContext) {
  // Il top-level await sopra (vista 3D) può far scattare 'load' prima di questo punto.
  const reg = () => navigator.serviceWorker.register('./sw.js').catch(() => {});
  if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg);
}
document.fonts?.ready.then(() => { view.resize(); fitSongTitle(); });
view.resize();
requestAnimationFrame(frame);
updatePlayBtn();
// Brano di apertura: la Grande valse brillante di Chopin (demo/CREDITS.txt). Se non arriva resta il preludio, generato dal codice.
if (typeof urlCfg?.song !== 'string') {
  const prelude = song, name = 'grande-valse-brillante.mxl';
  fetch(`./demo/${name}?v=1`).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); })
    .then(b => loadFile(new File([b], name), { opening: prelude, noRecent: true }))
    .catch(e => console.warn('Brano di apertura non disponibile', e));
}
