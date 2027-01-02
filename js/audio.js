// Grafo audio: corde (worklet) -> tavola armonica (modi) -> sala (riverbero) -> limitatore.
import { designAll } from './model.js?v=62';
import { hallIR, hallInfo } from './halls.js?v=1';

const WORKLET = new URL('./piano-worklet.js?v=62', import.meta.url);

// Risposta all'impulso della tavola armonica: somma di modi smorzati con densità
// crescente in frequenza (Suzuki 1986; Conklin), irradiazione debole sotto 80 Hz.
export function soundboardIR(ctx, secs = 0.4) {
  const fs = ctx.sampleRate, n = Math.round(secs * fs);
  const buf = ctx.createBuffer(2, n, fs);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let seed = 1234 + ch * 777;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const modes = 900; // modi densi: risposta liscia, senza risonanze metalliche
    for (let m = 0; m < modes; m++) {
      const u = (m + rnd()) / modes;
      const f = 48 * Math.pow(9000 / 48, Math.pow(u, 0.75));
      const t60 = Math.min(0.38, Math.max(0.018, 0.32 * Math.pow(160 / f, 0.55)));
      const lowCut = f < 90 ? (f / 90) ** 2 : 1;
      const amp = lowCut / (1 + (f / 2400) ** 2.2) * (0.7 + 0.6 * rnd()) / Math.sqrt(f / 100 + 1);
      const ph = rnd() * 6.283, w = 2 * Math.PI * f / fs, dec = Math.exp(-6.9 / (t60 * fs));
      const len = Math.min(n, Math.round(t60 * fs * 1.2));
      // oscillatore ricorsivo (più veloce di sin())
      let a = amp, c2 = 2 * Math.cos(w), y1 = Math.sin(ph - w), y2 = Math.sin(ph - 2 * w);
      for (let i = 0; i < len; i++) {
        const y = c2 * y1 - y2; y2 = y1; y1 = y;
        d[i] += y * a; a *= dec;
      }
    }
    d[0] += 0.6;
    normalize(d, 1.0);
  }
  return buf;
}

// Sala da concerto (24 × 16 × 10 m): prime riflessioni con il metodo delle sorgenti
// immagine (Allen & Berkley 1979), calcolate per due orecchie distanziate (ITD naturale);
// coda diffusa divisa in 4 bande con T60 diverso (assorbimento dell'aria e delle pareti).
// persp 'player': orecchie alla panca, 1,4 m dal centro della tavola: le prime riflessioni delle pareti
// pesano poco rispetto al suono diretto; 'hall': ascoltatore in sala a ~5 m.
export function roomIR(ctx, secs = 2.6, persp = 'player') {
  const fs = ctx.sampleRate, n = Math.round((secs * 1.25 + 0.1) * fs);
  const buf = ctx.createBuffer(2, n, fs);
  const Lx = 24, Ly = 16, Lz = 10, src = [8, 6, 1.1], refl = 0.82, c = 343;
  const W = +(globalThis.PIANOFORM_EARS || 0.3); // coppia distanziata (AB): riflessioni decorrelate, sala più profonda
  const ears = persp === 'hall' ? [[11.5 - W, 9.5, 1.3], [11.5 + W, 9.5, 1.3]] : [[7.91, 4.6, 1.25], [8.09, 4.6, 1.25]];
  const dist0 = Math.hypot(ears[0][0] - src[0], ears[0][1] - src[1], ears[0][2] - src[2]);
  let seed = 4242;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const bandT = [1.2, 0.9, 0.55, 0.28].map(k => k * secs); // coda scura: gli acuti si spengono presto
  const cuts = [300, 1500, 5000].map(f => 1 - Math.exp(-2 * Math.PI * f / fs));
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch), e = ears[ch];
    // riflessioni fino al terzo ordine
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) for (let k = -2; k <= 2; k++) {
      const order = Math.abs(i) + Math.abs(j) + Math.abs(k);
      if (order === 0 || order > 3) continue;
      const ix = i % 2 === 0 ? i * Lx + src[0] : (i + 1) * Lx - src[0];
      const iy = j % 2 === 0 ? j * Ly + src[1] : (j + 1) * Ly - src[1];
      const iz = k % 2 === 0 ? k * Lz + src[2] : (k + 1) * Lz - src[2];
      const r = Math.hypot(ix - e[0], iy - e[1], iz - e[2]);
      const t = (r - dist0) / c + 0.004;
      const pos = t * fs, i0 = Math.floor(pos), fr = pos - i0;
      if (i0 + 1 >= n) continue;
      // ombra della testa: l'orecchio opposto alla riflessione riceve meno alte frequenze (qui: meno livello)
      const side = Math.sign(ix - e[0]) * (ch ? 1 : -1);
      const g = refl ** order * (dist0 / r) * (side > 0 ? 1 : 0.7) * 0.9;
      d[i0] += g * (1 - fr); d[i0 + 1] += g * fr;
    }
    // coda diffusa: rumore diviso in bande complementari, ciascuna col suo decadimento
    const pre = Math.round(0.022 * fs);
    let l1 = 0, l2 = 0, l3 = 0;
    for (let i = pre; i < n; i++) {
      const t = (i - pre) / fs, x = rnd();
      l1 += cuts[0] * (x - l1); const r1 = x - l1;
      l2 += cuts[1] * (r1 - l2); const r2 = r1 - l2;
      l3 += cuts[2] * (r2 - l3); const b4 = r2 - l3;
      const env = Math.min(1, t / 0.06) ** 2;
      d[i] += 0.11 * env * (l1 * Math.exp(-6.9 * t / bandT[0]) + l2 * Math.exp(-6.9 * t / bandT[1]) +
        l3 * Math.exp(-6.9 * t / bandT[2]) + b4 * Math.exp(-6.9 * t / bandT[3]));
    }
    normalize(d, 0.7);
  }
  return buf;
}

// Risposta della sala scelta: quella calcolata (halls.js) oppure la sala semplice.
export function roomBuffer(ctx, P) {
  if (!hallInfo(P.hall, P.seat)) return roomIR(ctx, P.room, P.persp);
  const ch = hallIR(ctx.sampleRate, P.hall, P.seat), buf = ctx.createBuffer(2, ch[0].length, ctx.sampleRate);
  ch.forEach((d, i) => buf.copyToChannel(d, i));
  return buf;
}

function normalize(d, target) {
  let e = 0;
  for (let i = 0; i < d.length; i++) e += d[i] * d[i];
  const g = target / Math.sqrt(e || 1);
  for (let i = 0; i < d.length; i++) d[i] *= g;
}

// Costruisce il grafo su un contesto (realtime o offline).
export async function buildGraph(ctx, P, extra = {}) {
  await ctx.audioWorklet.addModule(WORKLET);
  const design = extra.design || designAll(P, ctx.sampleRate);
  const boards = await loadBoards(ctx);
  // export offline: i campioni entrano nel costruttore, così le prime note non partono senza
  const samples = extra.events && P.engine === 'hybrid' ? await sampleData(ctx) : null;
  if (samples) samples.tails = await tailsOrNull();
  const node = new AudioWorkletNode(ctx, 'pianoform-piano', {
    numberOfInputs: 0, numberOfOutputs: 3, outputChannelCount: [2, 3, 2],
    processorOptions: { design, params: workletParams(P), events: extra.events || [], samples },
  });
  const sbGain = new GainNode(ctx), direct = new GainNode(ctx);
  let sb;
  if (boards) {
    // tre risposte binaurali misurate (bassi / medi / acuti), ciascuna alimentata dal suo registro
    const split = new ChannelSplitterNode(ctx, { numberOfOutputs: 3 });
    node.connect(split, 1);
    // ogni registro ha la sua posizione nello stereo (dalla panca: bassi a sinistra, acuti a destra)
    sb = boards.map((b, i) => { const c = new ConvolverNode(ctx, { disableNormalization: true }); c.buffer = b; split.connect(c, i); c._pan = new StereoPannerNode(ctx); c.connect(c._pan).connect(sbGain); return c; });
  } else {
    sb = new ConvolverNode(ctx, { disableNormalization: true });
    sb.buffer = soundboardIR(ctx);
    node.connect(sb, 0).connect(sbGain);
  }
  const bus = new GainNode(ctx);
  const room = new ConvolverNode(ctx, { disableNormalization: true });
  room.buffer = extra.roomIR || roomBuffer(ctx, P);
  const wet = new GainNode(ctx), dry = new GainNode(ctx), master = new GainNode(ctx), gate = new GainNode(ctx);
  const width = new AudioWorkletNode(ctx, 'pianoform-width', {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
  });
  // peso dei bassi: sotto ~90 Hz suonano solo le fondamentali dei tasti gravi, una mensola globale agisce solo su quelle
  const bass = new BiquadFilterNode(ctx, { type: 'lowshelf', frequency: 90, gain: P.bass ?? 0 });
  const presence = new BiquadFilterNode(ctx, { type: 'peaking', frequency: 4000, Q: 1.0, gain: P.presence ?? 0 });
  const comp = new AudioWorkletNode(ctx, 'pianoform-limiter', {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit',
  });
  // compressione "loudness": alza i pianissimo per casse economiche (spenta = rapporto 1, trasparente)
  const loud = new DynamicsCompressorNode(ctx, { threshold: 0, knee: 0, ratio: 1, attack: 0.005, release: 0.25 });
  const analyser = new AnalyserNode(ctx, { fftSize: 4096, smoothingTimeConstant: 0.75 });
  // le IR misurate hanno una risonanza a ~62 Hz (+20 dB, uguale nei tre registri: stanza o supporto della misura,
  // non la tavola): senza questo taglio i bassi rimbombano come in una vasca; −16 dB però li svuotava
  // (ottava dei 62 Hz 10 dB sotto il video di riferimento "simulazione fisica"): −8 dB
  if (boards) sbGain.connect(new BiquadFilterNode(ctx, { type: 'peaking', frequency: 63, Q: 3, gain: -8 })).connect(bus);
  else sbGain.connect(bus);
  node.connect(direct, 0).connect(bus);
  // campioni (motore ibrido): contengono già tavola e microfoni, vanno dritti al bus
  const smp = new GainNode(ctx);
  node.connect(smp, 2).connect(bus);
  // solo filtro subsonico: il corpo nei bassi è dato dalla risposta della tavola
  const rad = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 28, Q: Math.SQRT1_2 });
  bus.connect(rad).connect(bass);
  bass.connect(dry).connect(master);
  // sale calcolate: da lontano il piano è stretto, una parte del diretto passa in mono (altrimenti a zero)
  const far = new GainNode(ctx, { gain: 0, channelCount: 1, channelCountMode: 'explicit' });
  bass.connect(far).connect(master);
  // coda scura: sopra ~1 kHz la sala assorbe, i medi non si impastano
  const tone = new BiquadFilterNode(ctx, { type: 'lowpass', frequency: 1000, Q: 0.5 });
  bass.connect(room).connect(tone).connect(wet).connect(master);
  master.connect(gate).connect(width).connect(presence).connect(loud).connect(comp).connect(analyser).connect(ctx.destination);
  const g = { ctx, node, sb, sbGain, direct, smp, room, tone, wet, dry, far, master, gate, width, presence, bass, loud, analyser, design };
  applyMix(g, P);
  if (samples) g.smpReady = Promise.resolve();
  else if (P.engine === 'hybrid') ensureSamples(g);
  return g;
}

// Risposte della tavola armonica misurate (dataset Plath, Univ. Amburgo, CC BY 4.0: vedi ir/CREDITS.txt)
const BOARD_FILES = ['bass', 'mid', 'treble'].map(n => new URL(`../ir/sb-${n}.wav?v=6`, import.meta.url));
let boardData = null;
async function loadBoards(ctx) {
  try {
    boardData = boardData || await Promise.all(BOARD_FILES.map(u => fetch(u).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })));
    const bufs = await Promise.all(boardData.map(d => ctx.decodeAudioData(d.slice(0))));
    for (const b of bufs) { // energia unitaria per canale: guadagno medio ~1, come la tavola sintetica
      for (let c = 0; c < b.numberOfChannels; c++) normalize(b.getChannelData(c), 1);
    }
    return bufs;
  } catch (e) { console.warn('Tavola armonica misurata non disponibile, uso quella sintetica', e); return null; }
}

export function workletParams(P) {
  return { hardness: 1, knock: P.knock, pedNoise: P.pedNoise ?? 0, relNoise: P.relNoise ?? 0, symp: P.symp, velCurve: P.velCurve, maxVoices: P.maxVoices, engine: P.engine, damper: P.damper, body: P.body ?? 3 };
}

// Campioni del motore ibrido: Accurate-Salamander Grand Piano V6.3a (Chisato Yamauchi, CC BY 4.0),
// rimasterizzazione del Salamander Grand Piano V3 (Alexander Holm, CC BY 3.0): campioni riaccordati
// (frequenza di campionamento del file) e a livello uniforme tra gli strati; la dinamica la dà la velocità
// (amp_veltrack 98,5% come nell'sfz). Una nota ogni terza minore da La0 a Do8, 8 strati (v2…v16).
const SMP_KEYS = Array.from({ length: 30 }, (_, i) => 21 + 3 * i), SMP_LAYERS = [2, 4, 6, 8, 10, 12, 14, 16];
const SMP_NOMS = [30, 40, 50, 62, 76, 92, 108, 124];
// misurati sui campioni (primi 0,5 s / 0,3 s), resi monotòni: livello RMS (dB) e brillantezza (dB sopra fc
// rispetto a sotto) per nota e strato. Servono a sfumare livello e timbro tra uno strato e il successivo.
const SMP_LV = [
  [-15.8, -15.9, -16, -16, -16, -16, -16, -16.1],
  [-16, -16.2, -16.3, -16.3, -16.4, -16.5, -16.6, -16.6],
  [-16.7, -16.9, -16.9, -16.9, -16.9, -17, -16.9, -16.9],
  [-17.7, -17.9, -17.9, -17.8, -17.9, -17.9, -17.8, -17.7],
  [-17.5, -17.6, -17.5, -17.5, -17.6, -17.5, -17.4, -17.3],
  [-17.8, -17.7, -17.7, -17.7, -17.7, -17.7, -17.7, -17.6],
  [-16.8, -16.8, -17, -17, -17.2, -17.3, -17.4, -17.7],
  [-17.3, -17.7, -17.8, -17.7, -17.9, -17.8, -17.8, -17.8],
  [-15.9, -16, -16.2, -16.3, -16.3, -16.4, -16.5, -16.6],
  [-15.8, -15.9, -15.9, -15.9, -16, -16.1, -16.2, -16.2],
  [-15.7, -15.9, -15.9, -15.9, -16, -16, -16, -16],
  [-20, -19.7, -19.6, -19.5, -19.5, -19.5, -19.5, -19.5],
  [-20.4, -20.3, -20.4, -20.3, -20.2, -20.2, -20, -19.9],
  [-17.8, -17.8, -17.8, -17.8, -17.7, -17.8, -17.8, -17.7],
  [-16, -16.3, -16.3, -16.3, -16.4, -16.4, -16.4, -16.4],
  [-16, -16, -16.1, -16.1, -16.1, -16, -16, -16],
  [-19.2, -19.1, -19.2, -19.2, -19.1, -19.2, -19.3, -19.4],
  [-24, -23.8, -23.9, -23.6, -23.5, -23.5, -23.5, -23.4],
  [-19.3, -19.5, -19.5, -19.5, -19.4, -19.4, -19.3, -19.3],
  [-18.9, -18.8, -18.9, -18.9, -18.9, -18.9, -18.9, -18.9],
  [-18, -18, -18.1, -18, -18.1, -18, -18.1, -18.1],
  [-19.8, -19.9, -20, -20, -20.4, -20.4, -20.5, -20.3],
  [-22.8, -22.7, -22.7, -22.5, -22.5, -22.6, -22.6, -22.6],
  [-21.8, -21.9, -22, -22, -22.1, -22.3, -22.2, -22.1],
  [-27, -27.1, -27.1, -27, -26.8, -27, -26.9, -26.9],
  [-26.1, -26.2, -26, -26, -26.1, -26.1, -26.3, -26.5],
  [-30.6, -30.7, -30.9, -31.2, -31.3, -31.4, -31.4, -31.5],
  [-32.2, -32.3, -32.2, -32.3, -32.3, -32.2, -32.3, -32.3],
  [-32.1, -31.5, -31.4, -31.4, -31.2, -31.1, -31, -31],
  [-35.8, -35.8, -35.8, -36, -36.5, -36.6, -36.9, -36.9]];
const SMP_BR = [
  [-54, -42.3, -33.3, -28.4, -26.1, -23, -19.9, -17],
  [-54.2, -41.3, -37.3, -34, -30.6, -27.3, -23.7, -21.3],
  [-48.3, -33, -29.3, -26.4, -24.2, -22.1, -19.6, -16.9],
  [-54.8, -36.2, -31.4, -27.4, -25.5, -22.7, -20, -17.3],
  [-49.7, -33, -28.9, -26.4, -24.5, -22, -19.6, -16.9],
  [-48.2, -33.8, -29.7, -26.2, -24, -21.1, -19.1, -16.2],
  [-45.2, -30.3, -26.2, -23.6, -22.3, -20.4, -18.5, -16.2],
  [-44.7, -31.8, -28.5, -26.3, -24, -21.8, -19.3, -17.5],
  [-41.3, -28, -24, -21.1, -18.6, -16.9, -15, -13.6],
  [-43.5, -31.1, -27.2, -24.2, -21.6, -19.8, -17.9, -16.7],
  [-39.6, -30.5, -26.2, -24.3, -22.7, -21.9, -19.7, -18.1],
  [-36.1, -25.7, -22.6, -19.1, -17.5, -16.2, -14.9, -13.9],
  [-33.4, -21.6, -18.7, -15.9, -13.9, -12.3, -12.1, -10.1],
  [-30.1, -22, -19.9, -18.4, -17.4, -16.3, -15.5, -14],
  [-34.8, -19.5, -17.8, -16.4, -15.9, -15.3, -14.8, -14.8],
  [-44.6, -29.4, -23.4, -21.5, -20.4, -19.4, -19.1, -18.7],
  [-34, -28, -23.8, -22.3, -20.8, -19.6, -18.9, -18],
  [-39.5, -29.1, -24.4, -21.5, -19.8, -18.1, -15.9, -14.8],
  [-44.4, -32.2, -27.6, -25.2, -22.8, -21, -21, -18.4],
  [-47, -35.4, -32.8, -30.8, -27.9, -25.5, -24, -21.7],
  [-56.1, -54.3, -48.4, -44.3, -42, -40.2, -37.5, -34.1],
  [-55.4, -48.5, -46.1, -41.3, -39.3, -36.6, -32.8, -28.8],
  [-52.5, -49.5, -45.3, -42.1, -39.3, -38.9, -36.1, -34.9],
  [-59.6, -59.6, -56.1, -52.9, -49.5, -43.9, -41.2, -39.1],
  [-55.6, -55.6, -55.6, -52.5, -47.2, -42.1, -39, -37.7],
  [-59, -59, -59, -59, -59, -59, -57.7, -53.5],
  [-58.2, -58.2, -58.2, -58.2, -58.2, -58.2, -54.9, -54.4],
  [-51.3, -51.3, -51.3, -51.3, -51.3, -51.3, -51.3, -48.1],
  [-57.3, -57.3, -57.3, -57.3, -57.3, -57.3, -54.7, -51.4],
  [-55.5, -55.5, -55.5, -55.5, -55.5, -55.2, -51.4, -47.5]];
// correzioni per tasto dall'sfz Accurate-Salamander: accordatura (cent) e volume medio (dB)
const SMP_TUNE = [0, 2, 0, 0, 0, -2, 0, -2, 0, 0, -2, -1, 0, -1, -1, 0, 0, 0, 0, 1, 0, 0, 0, -1, 0, 0, -1, 0, 1, 1, 0, 1, 1, 0, 1, -2, 0, -1, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 0, -1, 0, 0, 0, 0, 0, 0, 0, 1, -1, 0, 1, -1, 0, 2, 0, 0, 2, 0, 0, 2, -1, 0, 1, 0, 0, 2, -2, 0, 4, -2, 0, 1, -4, 0, 1, -4, 0];
const SMP_KDB = [0, 0.07, -0.09, 0, 0.11, -0.06, 0, 0.1, -0.04, 0, 0.03, -0.04, 0, 0.1, -0.19, 0, 0.2, -0.14, 0, 0.17, -0.13, 0, 0.14, -0.12, 0, 0.11, -0.12, 0, 0.12, -0.15, 0, 0.14, -0.14, 0, 0.14, -0.14, 0, 0.1, -0.19, 0, 0.2, -0.2, 0, 0.21, -0.18, 0, 0.14, -0.21, 0, 0.21, -0.18, 0, 0.15, -0.13, 0, 0.06, -0.09, 0, 0.01, 0.04, 0, -0.11, 0.09, 0, -0.23, 0.17, 0, -0.29, 0.28, 0, -0.4, 0.39, 0, -0.42, 0.42, 0, -0.43, 0.41, 0, -0.46, 0.46, 0, -0.47, 0.43, 0, -0.54, 0.51, 0];
const SMP_FC = [1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 1500, 1760, 2093, 2489, 2960, 3520, 4186, 4978, 5920, 7040, 8000, 8000, 8000, 8000, 8000];
// Registrazioni con i due microfoni quasi in controfase: in mono (telefoni) perdevano da 4 a 9 dB. Il canale destro si capovolge
// al caricamento (campione e coda): stesso livello in stereo, da 0,7 a 2,3 dB di perdita in mono, come le altre note.
const SMP_FLIP = new Set([54, 57, 69, 72, 93, 99]);
// Si suona appena c'è il primo strato (medio, ~7 MB su 60); gli altri arrivano in sottofondo, dal più utile, e finché ne
// manca uno il worklet usa il più vicino già caricato. Indici in SMP_LAYERS.
const SMP_ORDER = [4, 6, 2, 5, 3, 7, 1, 0];
// in memoria restano solo i FLAC compressi (~60 MB): il PCM Int16 (~310 MB) viene trasferito al worklet
// senza copie sul thread principale. Cambio di latenza e WAV lo ridecodificano
const smpRaw = [];   // per strato: le promesse dei suoi 30 file
// avanzamento del caricamento (un passo per file): lo legge l'interfaccia
export const smpProgress = { done: 0, total: 0 };
// cosa deve scaricarsi prima dei campioni, che altrimenti si prendono la linea (al massimo 5 s di attesa)
export const smpAfter = { ready: null };
const smpTables = () => ({ noms: SMP_NOMS, lv: SMP_LV, br: SMP_BR, fc: SMP_FC, tune: SMP_TUNE, kdb: SMP_KDB, data: SMP_KEYS.map(() => new Array(SMP_LAYERS.length).fill(null)) });
const smpFetch = (n, priority = 'auto') => fetch(new URL(`../samples/${n}.flac?v=4`, import.meta.url), { priority }).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); });
const layerRaw = (l) => smpRaw[l] ??= SMP_KEYS.map(c => {
  const p = smpFetch(`${c}v${SMP_LAYERS[l]}`, l === SMP_ORDER[0] ? 'auto' : 'low');
  p.catch(() => { smpRaw[l] = null; });   // al prossimo tentativo si riscarica
  return p;
});
// uno alla volta: la decodifica in float32 è pesante, si tiene solo l'int16
async function layerPcm(ctx, l, count) {
  const out = [];
  for (const [i, p] of layerRaw(l).entries()) {
    out.push(toInt16(await ctx.decodeAudioData((await p).slice(0)), SMP_FLIP.has(SMP_KEYS[i])));
    if (count) smpProgress.done++;
  }
  return out;
}
// tutti gli strati, per l'export; se uno non si scarica bastano gli altri, null se non ce n'è nessuno
async function sampleData(ctx) {
  const S = smpTables();
  let n = 0;
  Object.assign(smpProgress, { done: 0, total: SMP_KEYS.length * SMP_LAYERS.length });
  for (const l of SMP_ORDER) {
    const pcm = await layerPcm(ctx, l, true).catch(e => { console.warn(`Strato ${SMP_LAYERS[l]} non disponibile`, e); });
    if (pcm) { pcm.forEach((d, i) => { S.data[i][l] = d; }); n++; }
  }
  smpProgress.total = 0;
  return n ? S : null;
}
function toInt16(b, flip) {
  const L = b.getChannelData(0), R = b.numberOfChannels > 1 ? b.getChannelData(1) : L, o = new Int16Array(L.length * 2), g = flip ? -32767 : 32767;
  for (let i = 0; i < L.length; i++) { o[2 * i] = Math.max(-32767, Math.min(32767, L[i] * 32767)); o[2 * i + 1] = Math.max(-32767, Math.min(32767, R[i] * g)); }
  return o;
}
// Code delle note fino a Fa#4 (<nota>v<strato>t.flac): da 7,2 s allo spegnimento, a un quarto della frequenza perché
// lì sopra i 5 kHz non resta nulla (~70 MB in memoria invece di 260). La dissolvenza d'ingresso è complementare a quella
// con cui finisce il campione. Ogni file si decodifica alla sua frequenza, letta dall'intestazione FLAC: nessun ricampionamento.
const TAIL_NOTES = 16;
let tailRaw = null;
async function tailData() {
  if ((navigator.deviceMemory ?? 8) < 4) return null;   // telefoni con poca memoria: le note finiscono a 8 s
  tailRaw = tailRaw || await Promise.all(SMP_KEYS.slice(0, TAIL_NOTES).flatMap(c => SMP_LAYERS.map(l => smpFetch(`${c}v${l}t`))));
  const ctxs = {}, out = [];
  for (const [i, raw] of tailRaw.entries()) {
    const h = new Uint8Array(raw, 18, 3), r = h[0] << 12 | h[1] << 4 | h[2] >> 4;
    ctxs[r] = ctxs[r] || new OfflineAudioContext(2, 1, r);
    out.push({ d: toInt16(await ctxs[r].decodeAudioData(raw.slice(0)), SMP_FLIP.has(SMP_KEYS[i / SMP_LAYERS.length | 0])), r });
  }
  return SMP_KEYS.slice(0, TAIL_NOTES).map((_, i) => out.slice(i * SMP_LAYERS.length, (i + 1) * SMP_LAYERS.length));
}
const tailsOrNull = () => tailData().catch(e => { console.warn('Code dei campioni non disponibili: le note gravi finiscono a 8 s', e); return null; });
// g.smpReady si risolve con il primo strato: da lì si suona con i campioni
export function ensureSamples(g) {
  if (!g.smpReady) g.smpReady = firstLayer(g).then(() => { otherLayers(g); })
    .catch(e => { console.warn('Campioni non disponibili: resta il modello fisico', e); g.smpReady = null; smpProgress.total = 0; smpProgress.failed = true; });
  return g.smpReady;
}
const sendLayer = (g, l, pcm) => g.node.port.postMessage({ type: 'layer', l, pcm }, pcm.map(a => a.buffer));
async function firstLayer(g) {
  const l = SMP_ORDER[0];
  Object.assign(smpProgress, { done: 0, total: SMP_KEYS.length });
  if (!smpRaw[l]) await Promise.race([smpAfter.ready, new Promise(r => setTimeout(r, 5000))]);
  const pcm = await layerPcm(g.ctx, l, true);
  g.node.port.postMessage({ type: 'samples', ...smpTables() });
  sendLayer(g, l, pcm);
}
async function otherLayers(g) {
  const todo = SMP_ORDER.slice(1);
  for (let miss = 0; todo.length && miss < 10 && g.ctx.state !== 'closed';) {
    try { sendLayer(g, todo[0], await layerPcm(g.ctx, todo[0])); todo.shift(); }
    catch (e) { miss++; console.warn(`Strato ${SMP_LAYERS[todo[0]]} non disponibile, riprovo`, e); await new Promise(r => setTimeout(r, 5000)); }
  }
  if (g.ctx.state === 'closed') return;
  const t = await tailsOrNull();
  if (t) g.node.port.postMessage({ type: 'tails', tails: t }, t.flat().map(q => q.d.buffer));
}

// Pausa/stop: taglio netto. Il worklet azzera corde e risonanze; le code della tavola e della sala stanno
// nei convolutori, che si svuotano riassegnando la risposta, mentre una porta chiude l'uscita per 40 ms.
export function cutTails(g) {
  const gt = g.gate.gain, t = g.ctx.currentTime;
  gt.cancelScheduledValues(t); gt.setValueAtTime(gt.value, t); gt.linearRampToValueAtTime(0, t + 0.01);
  g.node.port.postMessage({ type: 'silence' });
  setTimeout(() => {
    for (const c of [g.room, ...[g.sb].flat()]) { const b = c.buffer; c.buffer = null; c.buffer = b; }
    const t2 = g.ctx.currentTime;
    gt.cancelScheduledValues(t2); gt.setValueAtTime(0, t2); gt.linearRampToValueAtTime(1, t2 + 0.01);
  }, 40);
}

export function applyMix(g, P) {
  const t = g.ctx.currentTime;
  g.sbGain.gain.setTargetAtTime(1.1 * P.soundboard, t, 0.03);
  g.direct.gain.setTargetAtTime(0.5 * (1 - P.soundboard) + 0.12, t, 0.03);
  // sala calcolata: diretto e riflesso nel rapporto fisico, a potenza totale costante; l'assorbimento degli
  // acuti è già nella risposta, quindi niente passa-basso sulla coda
  const H = hallInfo(P.hall, P.seat), a = P.hallMix ?? 1;
  const dry = H ? 1 / Math.sqrt(1 + H.energy * a * a) : 1 - P.reverb * 0.35, near = H ? Math.max(0.35, H.width) : 1;
  g.wet.gain.setTargetAtTime(H ? dry * a : P.reverb * 1.4, t, 0.03);
  g.dry.gain.setTargetAtTime(dry * near, t, 0.03);
  g.far.gain.setTargetAtTime(dry * (1 - near), t, 0.03);
  g.tone.frequency.setTargetAtTime(H ? 20000 : 1000, t, 0.03);
  // allargamento solo sul modello fisico (corde quasi mono): i campioni sono già una coppia stereo spaziata,
  // alzare il laterale li porta in controfase (correlazione L/R −0,64 nei bassi a 6 dB)
  g.width.parameters.get('amount').setTargetAtTime(P.engine === 'physical' && !H ? (P.width ?? 6) : 0, t, 0.03);
  g.presence.gain.setTargetAtTime(P.presence ?? 0, t, 0.03);
  g.bass.gain.setTargetAtTime(P.bass ?? 0, t, 0.03);
  const on = !!P.loud; // leggera (2:1 da -30 dB, ginocchio largo): alza i pianissimo senza appiattire i forte
  g.loud.threshold.setTargetAtTime(on ? -30 : 0, t, 0.03);
  g.loud.knee.setTargetAtTime(on ? 24 : 0, t, 0.03);
  g.loud.ratio.setTargetAtTime(on ? 2 : 1, t, 0.03);
  if (Array.isArray(g.sb)) g.sb.forEach((c, i) => c._pan?.pan.setTargetAtTime([-1, 0, 1][i] * (P.persp === 'hall' ? 0.1 : 0.3), t, 0.03));
  g.master.gain.setTargetAtTime(P.volume * 1.05, t, 0.03); // livello medio pari al riferimento: il limitatore resta di sicurezza
}

// WAV PCM a 16 o 24 bit, con titolo e programma nei metadati. A 16 bit si aggiunge il dither triangolare: senza, le code
// che si spengono finiscono in un gracchio invece che nel silenzio.
export function encodeWav(buf, bits = 16, title = '') {
  const n = buf.length, ch = buf.numberOfChannels, fs = buf.sampleRate, B = bits / 8, size = n * ch * B;
  const info = [['ISFT', 'Pianoform'], ...(title ? [['INAM', title]] : [])].map(([id, s]) => {
    const b = [...new TextEncoder().encode(s), 0]; if (b.length & 1) b.push(0);
    return [id, b];
  });
  const list = 4 + info.reduce((a, [, b]) => a + 8 + b.length, 0), pad = size & 1;
  const out = new DataView(new ArrayBuffer(44 + 8 + list + size + pad));
  const w = (o, s) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); out.setUint32(4, out.byteLength - 8, true); w(8, 'WAVEfmt ');
  out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, fs, true); out.setUint32(28, fs * ch * B, true); out.setUint16(32, ch * B, true); out.setUint16(34, bits, true);
  let o = 36;
  w(o, 'LIST'); out.setUint32(o + 4, list, true); w(o + 8, 'INFO'); o += 12;
  for (const [id, b] of info) { w(o, id); out.setUint32(o + 4, b.length, true); b.forEach((v, i) => out.setUint8(o + 8 + i, v)); o += 8 + b.length; }
  w(o, 'data'); out.setUint32(o + 4, size, true); o += 8;
  const data = [...Array(ch)].map((_, c) => buf.getChannelData(c)), top = 2 ** (bits - 1) - 1;
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++, o += B) {
    const x = data[c][i], d = bits === 16 && x ? Math.random() - Math.random() : 0;
    const v = Math.max(-top - 1, Math.min(top, Math.round(x * top + d)));
    if (B === 2) out.setInt16(o, v, true); else { out.setUint16(o, v & 0xffff, true); out.setInt8(o + 2, v >> 16); }
  }
  return new Blob([out], { type: 'audio/wav' });
}
