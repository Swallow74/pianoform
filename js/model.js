// Progetto fisico delle corde: dalla fisica (inarmonicità, tempi di decadimento,
// impedenza, martelletto) ai coefficienti dei filtri della guida d'onda.
// Riferimenti: Chaigne & Askenfelt 1994 (martelletto non lineare), Bank 2000/2003
// (modello a guide d'onda), Välimäki et al. (filtri di perdita), Van Duyne & Smith 1994
// (dispersione con cascata di allpass), Weinreich 1977 (accoppiamento al ponticello).

export const LOW = 21, HIGH = 108, KEYS = 88;

// Temperamenti storici: centesimi per classe di altezza in fila a C (C = 0), intorno al
// circolo delle quinte C-G-D-A-E-B-F#-C#-G#-Eb-Bb-F. Valori da Barbour via
// leware.net/temper/cents.htm; nei temperamenti aperti il tasto nero prende il lato
// piatto del circolo (Eb, non D#). Differenza dalla scala equabile = cents[pc] - 100·pc.
export const TEMPERAMENTS = {
  equabile:     { label: 'Equal (modern)', cents: [0, 100, 200, 300, 400, 500, 600, 700, 800, 900, 1000, 1100] },
  pytagorica:   { label: 'Pythagorean',         cents: [0, 114, 204, 294, 408, 498, 612, 702, 816, 906, 996, 1110] },
  mesotonica:   { label: 'Quarter-comma meantone (Aaron)', cents: [0, 75.5, 193, 310.5, 386, 503.5, 579, 696.5, 772, 889.5, 1007, 1082.5] },
  werckmeister: { label: 'Werckmeister III',   cents: [0, 90, 192, 294, 390, 498, 588, 696, 792, 888, 996, 1092] },
  kirnberger:   { label: 'Kirnberger III',     cents: [0, 90, 193, 294, 386, 498, 590, 696.5, 792, 889.5, 996, 1088] },
  vallotti:     { label: 'Vallotti',           cents: [0, 94, 196, 298, 392, 502, 592, 698, 796, 894, 1000, 1090] },
};

export const DEFAULTS = {
  engine: 'hybrid',          // 'hybrid': campioni Salamander + risonanze fisiche; 'physical': solo modello
  temper: 'equabile',
  persp: 'player', // prospettiva d'ascolto: 'player' (dalla panca) o 'hall' (in sala, a ~5 m)
  a4: 440,        // diapason
  stretch: 0.8,   // accordatura "stirata" (curva di Railsback)
  inharm: 1.0,    // scala dell'inarmonicità B
  detune: 1.0,    // scordatura dell'unisono (cent)
  hardness: 1.35, // durezza del feltro: attacco piu' decisivo, corpo sui 3-5 kHz
  sustain: 1.0,   // durata della risonanza
  bright: 1.0,    // durata delle armoniche alte
  damper: 1.0,    // efficacia degli smorzatori
  symp: 1.0,      // risonanza simpatica
  phantom: 1.0,   // parziali longitudinali ("fantasma")
  duplex: 1.0,    // risonanza duplex / aliquote
  polar: 1.9,     // seconda polarizzazione (coda lunga)
  prompt: 0.45,   // durata del primo decadimento (suono "pronto", attacco che spicca)
  after: 1.5,     // durata della coda (aftersound)
  noLp: true,     // niente passa-basso sugli acuti: tarato sui campioni Iowa (microfono lontano), li rendeva nasali e opachi
  tuneJitter: 0.5, // errore di accordatura per nota (cent): fa "cantare" gli accordi
  knock: 0,       // rumore meccanico: spento di default
  pedNoise: 0,    // rumore del meccanismo del pedale: spento di default (0 = silenzio)
  relNoise: 0,    // rumore di rilascio del tasto (molla + feltro): spento di default
  velCurve: 1.0,  // curva di dinamica
  velFixed: 0,    // 1..127: ignora il tocco e suona sempre a questa velocity (0 = spento)
  velLo: 0,       // calibrazione "suona il più piano e il più forte": i due estremi rilevati (0 = mai calibrata)
  velHi: 0,
  body: 3.0,      // motore ibrido: corpo dei bassi: corda fisica sotto i 180 Hz fino al Do♯2, poi mensola sul campione, nulla dal Mi♭3;
                  // fondamentale di Re♭2: −33 dB senza, −10 a 2, −4 a 4 (video −1); 3 scelto all'ascolto
  velGain: 1.0,   // amplificazione delle velocità del file (moltiplicatore)
  express: 1,     // interpretazione dei brani piatti (express.js): 0 = come sono scritti, 1 = il più vicino ai pianisti
  autoPedal: 1,   // pedale di sostenuto automatico quando il file non ne contiene i dati
  soundboard: 0.85,
  reverb: 0.25,   // default del motore ibrido (scelto all'ascolto); il fisico ha il suo, vedi ENGINE_REVERB
  room: 1.6,
  hall: '',       // sala calcolata (halls.js: concert, salon, chapel, cistern); '' = la sala semplice di sempre
  seat: 1,        // posto d'ascolto nella sala calcolata (0 = accanto al piano … 3 = il più lontano)
  hallMix: 1,     // 1 = rapporto fisico tra suono diretto e riflesso
  width: 6,       // ampiezza stereo nel corpo (dB), 120-1500 Hz
  bass: 0,       // peso dei bassi (dB, mensola a 90 Hz): 0 = naturale; ~24 = media 50-100 Hz del video "simulazione fisica" (fondamentali piene)
  presence: 0,    // presenza a 4 kHz (dB): spenta, alzarla rende udibile un crepitio d'attacco
  volume: 1.0,
  prefV: 12,       // versione delle preferenze salvate (migrazioni in main.js)
  loud: 0,        // compressione "loudness" leggera: alza i pianissimo (0 = spenta)
  maxVoices: 56,
};

// riverbero di default per motore: cambiando motore si passa all'altro valore solo se l'utente non l'ha toccato
// (fisico: appena un'aria di sala, suono vicino e a fuoco, tarato a orecchio)
export const ENGINE_REVERB = { hybrid: 0.25, physical: 0.03 };

export const PRESETS = {
  'Concert grand': {},
  'Intimate studio': { hardness: 0.7, bright: 0.8, reverb: 0.14, room: 1.2, knock: 0.35, symp: 0.35 },
  'Baroque hall': { persp: 'hall', hardness: 1.25, reverb: 0.42, room: 4.2, sustain: 1.15, symp: 0.7 },
  'Period piano': { a4: 430, hardness: 0.6, inharm: 0.7, detune: 2.2, sustain: 0.75, bright: 0.7, stretch: 0.4, phantom: 0.6, duplex: 0.4, polar: 1.3 },
  'Honky-tonk': { detune: 9, hardness: 1.6, bright: 1.3, reverb: 0.12, room: 1.0, damper: 0.8, phantom: 1.6, duplex: 1.8 },
};

// ---------- tabelle fisiche (indice = nota MIDI) ----------
// Tabelle calibrate sui campioni Iowa MIS (Steinway, pp/mf/ff) con lo stesso analizzatore
// applicato al modello: inarmonicità, decadimento a due stadi, brillantezza d'attacco, livelli.
const T_B = [[21, 3.1e-4], [30, 2.6e-4], [36, 2.9e-4], [40, 2.7e-4], [43, 1.5e-4], [46, 1.3e-4], [50, 1.25e-4], [55, 1.75e-4], [60, 2.6e-4], [64, 3.9e-4], [69, 5.9e-4], [72, 7.5e-4], [78, 1.5e-3], [81, 1.9e-3], [84, 2.4e-3], [96, 7.0e-3], [108, 1.8e-2]];
// T60 del primo stadio (fase comune, energia ceduta al ponticello) e della coda
const T_TE = [[21, 12], [27, 9], [33, 7.5], [39, 5.5], [45, 4.6], [51, 3.6], [57, 2.8], [60, 2.2], [66, 1.8], [72, 1.5], [84, 1.2], [96, 0.9], [108, 0.55]];
const T_TL = [[21, 45], [33, 40], [45, 30], [57, 22], [63, 17], [69, 13], [75, 8.5], [81, 6.5], [87, 5.5], [93, 3.9], [99, 2.7], [105, 1.6], [108, 1.3]];
const T_TH = [[21, 1.6], [45, 1.3], [60, 1.05], [72, 0.85], [84, 0.6], [96, 0.42], [108, 0.28]];
const T_TD = [[21, 0.55], [40, 0.32], [60, 0.17], [88, 0.08]];
const T_MH = [[21, 0.0062], [36, 0.0049], [60, 0.0030], [84, 0.0022], [96, 0.0016], [108, 0.0011]];
const T_P = [[21, 2.3], [60, 2.5], [84, 2.75], [108, 3.0]];
const T_K = [[21, 7.0e8], [36, 1.4e9], [48, 2.6e9], [60, 4.0e9], [72, 1.1e10], [84, 3.5e10], [96, 6.0e11], [108, 1.0e13]];
const T_ALPHA = [[21, 1.0e-5], [60, 7e-6], [108, 4e-6]]; // isteresi del feltro (Stulov / Hunt-Crossley)
const T_Z = [[21, 11], [33, 7], [45, 4.4], [52, 3.0], [60, 2.1], [84, 1.75], [108, 1.5]];
const T_G = [[21, 0.3], [33, 0.36], [45, 0.6], [57, 0.95], [60, 1], [72, 1.3], [84, 1.8], [96, 2.6], [108, 4.0]];
const T_BETA = [[21, 0.122], [60, 0.115], [84, 0.092], [108, 0.06]];
// rapporto frequenza longitudinale / trasversale (Bank & Sujbert 2005; Conklin 1999)
const T_LONG = [[21, 18], [40, 15.5], [60, 13], [76, 11.5]];
// negli acuti il feltro resta a contatto più a lungo di un periodo: le armoniche 2-4 dell'attacco
// sono molto deboli (Iowa mf/ff: -20..-50 dB). Passa-basso di 2° ordine (Q 0.5) a lp·f0,
// guadagno unitario sulla fondamentale; rapporti tarati sui campioni (errore medio 12 -> 5.5 dB).
const T_LP = [[64, 30], [68, 8], [72, 1.8], [78, 1.3], [84, 1.2], [90, 1.0], [96, 0.7], [108, 0.6]];

function interp(t, x, log = false) {
  if (x <= t[0][0]) return t[0][1];
  for (let i = 1; i < t.length; i++) {
    if (x <= t[i][0]) {
      const [x0, y0] = t[i - 1], [x1, y1] = t[i], u = (x - x0) / (x1 - x0);
      return log ? Math.exp(Math.log(y0) + u * (Math.log(y1) - Math.log(y0))) : y0 + u * (y1 - y0);
    }
  }
  return t[t.length - 1][1];
}

// Curva di Railsback semplificata (cent): bassi calanti, acuti crescenti.
function railsback(m) {
  return m < 60 ? -14 * ((60 - m) / 39) ** 2 : 28 * ((m - 60) / 48) ** 2;
}

function rnd(m, s) { // pseudo-casuale deterministico per nota/corda
  const x = Math.sin(m * 12.9898 + s * 78.233) * 43758.5453;
  return x - Math.floor(x) - 0.5;
}

// ---------- ritardi di fase dei filtri ----------
// allpass del primo ordine (a + z^-1)/(1 + a z^-1)
function tauAP(w, a) {
  const s = Math.sin(w), c = Math.cos(w);
  const ph = Math.atan2(-s, a + c) - Math.atan2(-a * s, 1 + a * c);
  return -ph / w;
}
// filtro di perdita b0/(1 + a1 z^-1)
function tauLoss(w, a1) { return Math.atan2(-a1 * Math.sin(w), 1 + a1 * Math.cos(w)) / w; }

// Accorda la corda: intero N + Thiran frazionario tali che la prima parziale cada su f1.
function tune(fs, f1, apA, M, a1) {
  const w1 = 2 * Math.PI * f1 / fs;
  const D = fs / f1 - M * tauAP(w1, apA) - tauLoss(w1, a1);
  const N = Math.floor(D - 0.5);
  if (N < 4) return null;
  let d = D - N;
  for (let i = 0; i < 6; i++) {
    const th = (1 - d) / (1 + d);
    d += (D - N) - tauAP(w1, th);
  }
  return { N, thA: (1 - d) / (1 + d) };
}

function loopTau(w, N, thA, apA, M, a1) {
  return N + tauAP(w, thA) + M * tauAP(w, apA) + tauLoss(w, a1);
}

// Cerca il coefficiente di dispersione che meglio riproduce le parziali inarmoniche.
function designDispersion(fs, f1, B, M, a1) {
  if (M === 0) return 0;
  const F = f1 / Math.sqrt(1 + B);
  const ks = [];
  for (let k = 1; k <= 16; k++) {
    const fk = k * F * Math.sqrt(1 + B * k * k);
    if (fk > Math.min(0.45 * fs, 7000)) break;
    ks.push([k, 2 * Math.PI * fk / fs]);
  }
  if (ks.length < 2) return 0;
  const cost = (a) => {
    const t = tune(fs, f1, a, M, a1);
    if (!t) return Infinity;
    let e = 0;
    for (const [k, wt] of ks) {
      let w = wt;
      for (let i = 0; i < 4; i++) w = 2 * Math.PI * k / loopTau(w, t.N, t.thA, a, M, a1);
      const c = 1200 * Math.log2(w / wt);
      e += c * c / (k * Math.sqrt(k));
    }
    return e;
  };
  let best = 0, bc = cost(0);
  for (let a = -0.025; a > -0.96; a -= 0.025) {
    const c = cost(a);
    if (c < bc) { bc = c; best = a; }
  }
  // rifinitura a sezione aurea
  let lo = Math.max(-0.97, best - 0.025), hi = Math.min(0, best + 0.025);
  const g = 0.618034;
  for (let i = 0; i < 18; i++) {
    const x1 = hi - g * (hi - lo), x2 = lo + g * (hi - lo);
    if (cost(x1) < cost(x2)) hi = x2; else lo = x1;
  }
  const a = (lo + hi) / 2;
  return cost(a) <= bc ? a : best;
}

// Filtro di perdita: guadagni per giro G0 (a f0) e G1 (a fh) dai tempi T60.
function designLoss(fs, f0, T0, Th) {
  const G0 = 10 ** (-3 / (T0 * f0));
  const fh = Math.min(0.42 * fs, Math.max(4000, 3 * f0));
  const G1 = 10 ** (-3 / (Math.min(Th, T0 * 0.95) * f0));
  const r2 = (G1 / G0) ** 2;
  const w0 = 2 * Math.PI * f0 / fs, wh = 2 * Math.PI * fh / fs;
  const c0 = Math.cos(w0), ch = Math.cos(wh);
  const A = r2 - 1, Bq = 2 * (r2 * ch - c0);
  let a1 = 0;
  if (A < -1e-12) {
    const disc = Math.sqrt(Math.max(0, Bq * Bq - 4 * A * A));
    const r1 = (-Bq + disc) / (2 * A), r2b = (-Bq - disc) / (2 * A);
    a1 = Math.abs(r1) < 1 ? r1 : r2b;
    a1 = Math.max(-0.999, Math.min(0, a1));
  }
  // guadagno in continua b0/(1+a1) < 1: altrimenti il modo a 0 Hz dell'anello cresce (code lunghe, acuti)
  const b0 = Math.min(G0 * Math.hypot(1 + a1 * c0, a1 * Math.sin(w0)), 0.99995 * (1 + a1));
  return { b0, a1 };
}

function apCount(m) {
  return m <= 36 ? 10 : m <= 52 ? 8 : m <= 64 ? 6 : m <= 76 ? 4 : m <= 90 ? 3 : 2;
}

export function noteFreq(m, P) {
  const t = TEMPERAMENTS[P.temper] || TEMPERAMENTS.equabile;
  const pc = ((m % 12) + 12) % 12;           // 0 = Do: i temperamenti sono ancorati a C
  return P.a4 * 2 ** ((m - 69) / 12 + (t.cents[pc] - 100 * pc + railsback(m) * P.stretch) / 1200);
}

export function designNote(m, P, fs) {
  const f0 = noteFreq(m, P);
  // motore ibrido: i campioni sono già accordati (con il loro stretch) dall'accordatore; si applicano solo
  // temperamento, diapason e lo scarto dello stretch rispetto al default
  const smpCents = 1200 * Math.log2(f0 / (440 * 2 ** ((m - 69) / 12))) - railsback(m) * DEFAULTS.stretch;
  const n = m < 29 ? 1 : m < 41 ? 2 : 3;
  const B = interp(T_B, m, true) * P.inharm;
  const Te = interp(T_TE, m, true) * P.sustain * (P.prompt ?? 1);
  const Tl = Math.max(Te * 1.05, interp(T_TL, m, true) * P.sustain * (P.after ?? 1));
  const Th = interp(T_TH, m) * P.bright * P.sustain;
  // corde singole: perdita intrinseca pari al primo stadio "medio"; multiple: alla coda
  const Ts = n === 1 ? Math.sqrt(Te * Tl) : Tl;
  let M = apCount(m);
  const base = designLoss(fs, f0, Ts, Th);
  let apA = designDispersion(fs, f0, B, M, base.a1);
  if (apA === 0) M = 0;

  // unisono: scordatura di qualche decimo di cent, come dopo un'accordatura da concerto
  const pattern = n === 1 ? [0] : n === 2 ? [-0.25, 0.25] : [-0.35, 0.05, 0.3];
  const beta = interp(T_BETA, m);
  const mk = (f, T, Thh) => {
    const loss = designLoss(fs, f, T, Thh);
    let t = tune(fs, f, apA, M, loss.a1);
    if (!t) { M = 0; apA = 0; t = tune(fs, f, 0, 0, loss.a1); }
    const L = fs / f;
    const k1 = Math.min(t.N - 2, Math.max(1, Math.round((1 - beta) * L / 2)));
    const k2 = Math.min(t.N - 1, Math.max(k1 + 1, k1 + Math.round(beta * L)));
    return { N: t.N, thA: t.thA, b0: loss.b0, a1: loss.a1, k1, k2 };
  };
  const strings = [];
  const nj = rnd(m, 101) * 2 * (P.tuneJitter ?? 0);
  for (let s = 0; s < n; s++) {
    const cents = (pattern[s] + rnd(m, s) * 0.3) * P.detune + nj;
    strings.push(mk(f0 * 2 ** (cents / 1200), Ts * (1 + rnd(m, s + 7) * 0.1), Th));
  }
  // seconda polarizzazione (orizzontale): accoppiata debolmente al ponticello,
  // decade con la coda lunga e produce l'"aftersound"
  const pol = mk(f0 * 2 ** ((0.12 + rnd(m, 11) * 0.2) * Math.max(0.3, P.detune) / 1200 + nj / 1200), Tl * 1.15, Th * 1.1);
  // accoppiamento al ponticello: la fase comune perde energia verso la tavola (primo stadio)
  const Tc = 1 / Math.max(1e-6, 1 / Te - 1 / Tl);
  const couple = n > 1 ? (1 - 10 ** (-3 / (Tc * f0))) / n : 0;
  const Td = interp(T_TD, Math.min(m, 88)) / Math.max(0.05, P.damper);
  const Z = interp(T_Z, m, true);
  // dalla panca la tastiera si apre da sinistra (bassi) a destra (acuti); in sala l'immagine è più stretta
  const pan = ((m - 64.5) / 44) * (P.persp === 'hall' ? 0.55 : 0.85);
  // parziali "fantasma" (vibrazione longitudinale eccitata dalla modulazione di tensione)
  const fL = f0 * interp(T_LONG, m);
  const long = m <= 80 && fL < 0.4 * fs ? {
    f: [fL, 2 * fL].filter(f => f < 0.45 * fs),
    g: 0.09 * (P.phantom ?? 1) * (m <= 40 ? 1 : Math.max(0, 1 - (m - 40) / 45)),
  } : null;
  // duplex / aliquote: segmenti di corda oltre il ponticello, liberi di risuonare (acuti)
  const duplex = m >= 52 && m <= 100 ? { f: f0 * (m < 76 ? 3 : 2) * 2 ** (rnd(m, 21) * 0.3 / 12), T: 0.6, g: 0.0015 * (P.duplex ?? 1) } : null;
  return {
    m, f0, smpCents, B, M, apA, strings, pol, couple, polI: 0.9 * (P.polar ?? 1),
    gd: 10 ** (-3 / (Td * f0)),
    hasDamper: m <= 88,
    mh: interp(T_MH, m), p: interp(T_P, m), K: interp(T_K, m, true) * P.hardness, Z,
    alpha: interp(T_ALPHA, m, true),
    gain: Z * 0.03 * interp(T_G, m),
    gl: Math.cos((pan + 1) * Math.PI / 4), gr: Math.sin((pan + 1) * Math.PI / 4),
    long, duplex,
    // bus di registro per le tre risposte della tavola (bassi / medi / acuti), dissolvenze a potenza costante
    lp: (() => { if (P.noLp) return 0; const r = interp(T_LP, Math.max(64, m)); return r < 30 && r * f0 < 0.45 * fs ? r * f0 : 0; })(),
    rb: (() => { const u = (x, a, b) => Math.min(1, Math.max(0, (x - a) / (b - a)));
      const x1 = u(m, 40, 52), x2 = u(m, 64, 76);
      return [Math.cos(x1 * Math.PI / 2), Math.sin(x1 * Math.PI / 2) * Math.cos(x2 * Math.PI / 2), Math.sin(x2 * Math.PI / 2)]; })(),
    // risonatore simpatico (pettine accordato sulla nota)
    sympD: fs / f0 - 0.5,
    sympG: 10 ** (-3 / (Tl * 0.6 * f0)),
    sympGd: 10 ** (-3 / (0.08 * f0)),
  };
}

export function designAll(P, fs) {
  const out = [];
  for (let m = LOW; m <= HIGH; m++) out.push(designNote(m, P, fs));
  return out;
}
