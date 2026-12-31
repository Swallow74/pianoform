// Parser Standard MIDI File (formato 0/1/2) -> note e pedali in secondi.

import parseMidiFile from './vendor/midi-file.js';
import { gridOf, isMetric } from './beats.js?v=1';

export const TRACK_COLORS = ['#e8b14c', '#5fc4d6', '#e5738a', '#9b8cf2', '#7fd18b', '#f08a4b', '#d9d27a', '#6aa0f7'];

// midi-file decodifica i testi byte per byte (latin1): se i byte sono UTF-8 valido si rileggono come tale
const utf8 = (s) => { try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(s, (c) => c.charCodeAt(0))); } catch { return s; } };

export function parseMidi(buffer) {
  const b = new Uint8Array(buffer);
  const id = (p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
  const u32 = (p) => (b[p] << 24 | b[p + 1] << 16 | b[p + 2] << 8 | b[p + 3]) >>> 0;

  // RIFF-RMID: l'SMF è incapsulato, si parte dal suo header
  let p = 0;
  while (p < b.length - 8 && id(p) !== 'MThd') p++;
  if (id(p) !== 'MThd') throw new Error('Invalid MIDI file');
  // midi-file rifiuta i chunk sconosciuti (ammessi dallo standard): si tengono header e MTrk
  const parts = [b.slice(p, p + 8 + u32(p + 4))];
  for (p += 8 + u32(p + 4); p <= b.length - 8; p += 8 + u32(p + 4))
    if (id(p) === 'MTrk') parts.push(b.subarray(p, p + 8 + u32(p + 4)));
  parts[0][10] = (parts.length - 1) >> 8; parts[0][11] = (parts.length - 1) & 255;
  const smf = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
  parts.reduce((o, x) => (smf.set(x, o), o + x.length), 0);

  let mf;
  try { mf = parseMidiFile(smf); } catch (e) { throw new Error(`Invalid MIDI file: ${e}`); }
  const { format } = mf.header, div = smf[12] << 8 | smf[13];

  const evs = []; // {tick, ord, tr, kind, ...}
  const names = [], sigs = [];
  const txt = (s) => utf8(s).trim() || null;
  let title = null, copyright = null;
  let ord = 0;
  mf.tracks.forEach((track, t) => {
    let tick = 0;
    for (const e of track) {
      tick += e.deltaTime;
      // file troncati: midi-file legge oltre la fine e lascia campi undefined
      if ((e.type === 'noteOn' || e.type === 'noteOff') && e.velocity !== undefined)
        evs.push({ tick, ord: ord++, tr: t, ch: e.channel, kind: e.type === 'noteOn' ? 'on' : 'off', k: e.noteNumber, v: e.velocity });
      else if (e.type === 'controller' && e.value !== undefined)
        evs.push({ tick, ord: ord++, tr: t, ch: e.channel, kind: 'cc', cc: e.controllerType, v: e.value });
      else if (e.type === 'setTempo' && e.microsecondsPerBeat > 0) evs.push({ tick, ord: ord++, kind: 'tempo', us: e.microsecondsPerBeat });
      else if (e.type === 'timeSignature' && e.numerator > 0 && e.denominator > 0) sigs.push({ tick, num: e.numerator, den: e.denominator });
      else if (e.type === 'keySignature' && Math.abs(e.key) <= 7) evs.push({ tick, ord: ord++, kind: 'key', fifths: e.key });
      else if (e.type === 'trackName' || e.type === 'instrumentName') {
        if (!names[t]) names[t] = txt(e.text);
        if (e.type === 'trackName' && t === 0 && title == null) title = txt(e.text); // nome della sequenza
      } else if (e.type === 'copyrightNotice' && copyright == null) copyright = txt(e.text);
      else if (e.type === 'endOfTrack') break;
    }
  });

  evs.sort((a, c) => a.tick - c.tick || (a.kind === 'tempo' ? -1 : 0) - (c.kind === 'tempo' ? -1 : 0) || a.ord - c.ord);

  // tempo map -> secondi
  const smpte = div & 0x8000;
  const tps = smpte ? (256 - (div >> 8)) * (div & 0xff) : 0;
  let us = 500000, lastTick = 0, sec = 0;
  const notes = [], controls = [], keys = [], open = new Map(), map = [{ tick: 0, sec: 0, us }], onTicks = [];
  const used = new Set();
  for (const e of evs) {
    sec += smpte ? (e.tick - lastTick) / tps : (e.tick - lastTick) * us / 1e6 / div;
    lastTick = e.tick;
    if (e.kind === 'tempo') { us = e.us; map.push({ tick: e.tick, sec, us }); continue; }
    if (e.kind === 'key') { keys.push({ t: sec, fifths: e.fifths }); continue; }
    if (e.ch === 9) continue; // batteria
    if (e.kind === 'cc') {
      if (e.cc === 64 || e.cc === 66 || e.cc === 67) controls.push({ t: sec, cc: e.cc, v: e.v });
      continue;
    }
    let k = e.k;
    while (k < 21) k += 12;
    while (k > 108) k -= 12;
    const key = e.tr * 2048 + e.ch * 128 + k;
    const prev = open.get(key);
    if (prev) { prev.end = Math.max(prev.start + 0.03, sec); open.delete(key); if (e.kind === 'off' && e.v) prev.rv = e.v; }
    if (e.kind === 'on') {
      const n = { k, v: e.v, start: sec, end: sec + 0.5, tr: e.tr, ch: e.ch };
      notes.push(n); open.set(key, n); used.add(e.tr); onTicks.push(e.tick);
    }
  }
  for (const n of open.values()) n.end = Math.max(n.start + 0.3, sec);
  // velocità di rilascio: vale solo se varia; quasi tutti i programmi scrivono un numero fisso (64, 0, 127)
  if (new Set(notes.map(n => n.rv).filter(Boolean)).size < 3) for (const n of notes) delete n.rv;
  const song = finalize(notes, controls, [...used].sort((a, c) => a - c).map(t => ({ id: t, name: names[t] || `Track ${t + 1}` })), format, keys);
  song.title = title;            // meta 0x03 della traccia 0: il nome del brano, quando c'è
  song.copyright = copyright;    // meta 0x02
  if (!smpte && isMetric(onTicks, div)) song.grid = midiGrid(sigs, map, div, lastTick);
  return song;
}

// battute dai cambi di metro (4/4 finché il file non dice altro)
function midiGrid(sigs, map, div, endTick) {
  const secAt = (q) => {
    const tick = q * div;
    let lo = 0, hi = map.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (map[m].tick <= tick) lo = m + 1; else hi = m; }
    const p = map[Math.max(0, lo - 1)];
    return p.sec + (tick - p.tick) * p.us / 1e6 / div;
  };
  sigs.sort((a, b) => a.tick - b.tick);
  const bars = [];
  let num = 4, den = 4, tick = 0, i = 0;
  while (tick < endTick && bars.length < 20000) {
    while (i < sigs.length && sigs[i].tick <= tick + 1) ({ num, den } = sigs[i++]);
    const full = Math.max(1, num * 4 / den * div);
    const len = i < sigs.length ? Math.min(full, sigs[i].tick - tick) : full;   // il cambio di metro apre una battuta
    bars.push({ q: tick / div, len: len / div, num, den, no: bars.length + 1 });
    tick += len;
  }
  return gridOf(bars, secAt);
}

// Armatura (numero di quinte, bemolli negativi) che lascia meno durata fuori dalla scala.
function detectFifths(notes) {
  const w = new Array(12).fill(0);
  for (const n of notes) w[n.k % 12] += Math.min(1, n.end - n.start);   // le note lunghissime non decidono da sole
  let best = 0, top = -1;
  for (const f of [0, 1, -1, 2, -2, 3, -3, 4, -4, 5, -5, 6]) {          // a parità vince l'armatura più semplice
    let s = 0;
    for (let i = -1; i < 6; i++) s += w[((f + i) * 7 + 84) % 12];
    if (s > top + 1e-9) { top = s; best = f; }
  }
  return best;
}

// Do maggiore è anche ciò che molti programmi scrivono senza saperlo: da solo non fa testo
const keySigs = (notes, keys = []) => keys.some(k => k.fifths) ? keys : [{ t: 0, fifths: detectFifths(notes) }];

// Grafia delle note sulla linea delle quinte (… Si♭ Fa Do Sol … Fa♯ …): tra le enarmoniche vince la più
// vicina al centro, che è in parte l'armatura e in parte il contesto locale (così Sol♯ in Mi7 ma La♭ in Fa minore).
// Scrive n.alt (-2…2); le note che ce l'hanno già (MusicXML) restano come sono. Note ordinate per inizio.
export function spell(notes, keys = []) {
  keys = keySigs(notes, keys);
  const at = (n) => n.s0 ?? n.start;                                     // sul tempo scritto, come le armature
  const near = (k, c) => { const q = 7 * (k % 12); return q + 12 * Math.round((c - q) / 12); };
  let ki = 0;
  const centre = notes.map((n) => {
    while (ki + 1 < keys.length && keys[ki + 1].t <= at(n) + 0.01) ki++;
    return keys[ki].fifths + 2.2;
  });
  const first = notes.map((n, i) => near(n.k, centre[i]));
  let a = 0, b = 0, sum = 0;                                            // finestra: da 1,5 s prima a 1 s dopo
  notes.forEach((n, i) => {
    while (b < notes.length && at(notes[b]) <= at(n) + 1) sum += first[b++];
    while (at(notes[a]) < at(n) - 1.5) sum -= first[a++];
    if (n.alt !== undefined) return;
    const around = b - a > 1 ? (sum - first[i]) / (b - a - 1) : centre[i];   // le altre note, non sé stessa
    n.alt = Math.floor((near(n.k, 0.2 * centre[i] + 0.8 * around) + 1) / 7);
  });
}

// Un tasto fa una cosa sola per volta. Ribattuto prima del rilascio: la nota precedente si chiude. Suonato da due voci
// insieme (unisono): un colpo solo, tenuto quanto la più lunga; la seconda nota rimanda alla prima con `twin`.
export function oneKey(notes) {
  const last = new Map();                                  // tasto → note che lo tengono giù (più d'una solo negli unisoni)
  for (const n of notes) {
    const held = last.get(n.k);
    n.twin = null;
    if (held && n.start - held[0].start < 0.02) {
      n.twin = held[0]; held.push(n);
      const end = Math.max(...held.map(h => h.end));
      for (const h of held) h.end = end;
      continue;
    }
    if (held) for (const h of held) if (h.end > n.start - 0.004) h.end = Math.max(h.start + 0.02, n.start - 0.004);
    last.set(n.k, [n]);
  }
}

export function finalize(notes, controls, tracks, format = 1, keys) {
  notes.sort((a, c) => a.start - c.start || a.k - c.k);
  oneKey(notes);
  keys = keySigs(notes, keys);
  spell(notes, keys);
  controls.sort((a, c) => a.t - c.t);
  const idx = new Map(tracks.map((t, i) => [t.id, i]));
  tracks.forEach((t, i) => { t.color = TRACK_COLORS[i % TRACK_COLORS.length]; t.on = true; t.count = 0; });
  let maxDur = 0, duration = 0;
  for (const n of notes) {
    const t = tracks[idx.get(n.tr)];
    n.ti = idx.get(n.tr); t.count++;
    n.s0 = n.start; n.e0 = n.end; n.v0 = n.v; n.lag = 0;   // valori scritti: express.js cambia quelli suonati
    maxDur = Math.max(maxDur, n.end - n.start);
    duration = Math.max(duration, n.end);
  }
  for (const c of controls) duration = Math.max(duration, c.t);
  return { notes, controls, tracks, maxDur, duration: duration + 1.5, format, keys };
}

// Trasposizione per lo studio: sposta le note di `st` semitoni rispetto all'originale (non si accumula), piega di
// un'ottava ciò che esce dalla tastiera e riscrive alterazioni e armatura. Con 0 torna tutto com'era.
export function transposeSong(song, st) {
  const keys = song.keys0 || (song.keys0 = song.keys);
  for (const n of song.notes) {
    if (n.k0 === undefined) { n.k0 = n.k; n.alt0 = n.alt; }
    n.k = n.k0 + st;
    while (n.k < 21) n.k += 12;
    while (n.k > 108) n.k -= 12;
    n.alt = st ? undefined : n.alt0;
  }
  song.keys = st ? keys.map(k => ({ t: k.t, fifths: ((k.fifths + 7 * st + 6) % 12 + 12) % 12 - 6 })) : keys;
  if (st) spell(song.notes, song.keys);
  song.transpose = st;
}

// Scrittore SMF (formato 1): traccia 0 = tempo, traccia 1 = esecuzione.
// events: [{t, type:'on'|'off'|'cc', k?, cc?, v}], t in secondi.
export function writeMidi(events, { bpm = 120, name = 'Pianoform' } = {}) {
  const tpq = 480;
  const tk = (t) => Math.max(0, Math.round(t * bpm / 60 * tpq));
  const vlq = (v) => { const out = [v & 0x7f]; v >>= 7; while (v) { out.unshift((v & 0x7f) | 0x80); v >>= 7; } return out; };
  const meta = (dt, type, data) => [...vlq(dt), 0xff, type, ...vlq(data.length), ...data];
  const ev = (dt, st, d1, d2 = null) => d2 == null ? [...vlq(dt), st, d1] : [...vlq(dt), st, d1 & 0x7f, Math.max(0, Math.min(127, d2))];
  const us = Math.round(60e6 / bpm);
  const t0 = [...meta(0, 0x51, [us >> 16 & 255, us >> 8 & 255, us & 255]), ...meta(0, 0x2f, [])];
  const seq = events.slice().sort((a, c) => tk(a.t) - tk(c.t) || (a.type === 'off' ? -1 : 0) - (c.type === 'off' ? -1 : 0));
  const t1 = [...meta(0, 0x03, [...name].map(c => c.charCodeAt(0) & 0x7f)), ...ev(0, 0xc0, 0)];
  let last = 0;
  for (const e of seq) {
    const t = tk(e.t), dt = t - last; last = t;
    if (e.type === 'on') t1.push(...ev(dt, 0x90, e.k, e.v));
    else if (e.type === 'off') t1.push(...ev(dt, 0x80, e.k, e.rv || 64));
    else if (e.type === 'cc') t1.push(...ev(dt, 0xb0, e.cc, e.v));
  }
  t1.push(...meta(0, 0x2f, []));
  const chunk = (bytes) => {
    const n = bytes.length, out = new Uint8Array(8 + n);
    out.set([0x4d, 0x54, 0x72, 0x6b, n >> 24 & 255, n >> 16 & 255, n >> 8 & 255, n & 255]);
    out.set(bytes, 8);
    return out;
  };
  const head = new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, 2, tpq >> 8, tpq & 255]);
  const a = chunk(t0), b = chunk(t1);
  const out = new Uint8Array(head.length + a.length + b.length);
  out.set(head); out.set(a, head.length); out.set(b, head.length + a.length);
  return out;
}

// Pedale di sostenuto automatico: molti MIDI (soprattutto di Internet) non contengono
// i dati del pedale, e senza sustain il brano suona "secco" e scollegato.
// Lo si ricava dall'armonia: si divide il brano in tratti che possono risuonare insieme (programmazione dinamica: ogni
// cambio costa, meno se cambia il basso o se cade su un movimento; costano anche i semitoni e i toni che si
// impastano, di più in basso). Al cambio il pedale sale appena dopo l'attacco e torna giù circa 0,2 s dopo, come
// misurato sui pianisti (scripts/compare-vienna.mjs). I tratti troppo brevi, cioè le scale, restano senza pedale.
// notes: [{ start, end, k }]; grid (facoltativa): i movimenti, vedi beats.js.
export function autoPedal(notes, grid) {
  const UP = 0.02, GAP = 0.2, DRY = 0.3, LONG = 5, TAIL = 0.14;
  const groups = [];
  for (const n of notes.filter(n => n.end > n.start).sort((a, b) => a.start - b.start || a.k - b.k)) {
    const g = groups[groups.length - 1];
    if (g && n.start - g.t < 0.03) g.notes.push(n); else groups.push({ t: n.start, notes: [n] });
  }
  if (!groups.length) return [];
  let end = 0, bass = Infinity, b = 0;
  for (const g of groups) {
    const low = g.notes[0].k;
    g.rest = g.t - end > 0.05; g.before = end;                               // silenzio prima di questo attacco
    for (const n of g.notes) end = Math.max(end, n.end);
    const isBass = low <= bass + 5;
    g.bass = isBass && low < 60 && low % 12 !== bass % 12;
    if (isBass || g.rest) bass = low; else bass += 0.5;                      // un basso lontano nel tempo si dimentica
    g.beat = 0;
    if (grid?.length) {
      while (b + 1 < grid.length && grid[b + 1].t <= g.t + 0.02) b++;
      if (Math.abs(grid[b].t - g.t) < 0.03) g.beat = grid[b].beat ? 0.4 : 0.8;
    }
  }
  // stridore tra una nota nuova e una che ormai solo il pedale terrebbe
  const clash = (n, h) => {
    const d = Math.abs(n.k - h.k);
    return d < 1 || d > 2 || h.end > n.start + 0.03 ? 0 : (d === 1 ? 1 : 0.5) * Math.max(0.15, Math.min(1, (84 - Math.min(n.k, h.k)) / 24));
  };
  const m = groups.length, best = new Float64Array(m + 1).fill(Infinity), from = new Int32Array(m + 1);
  best[0] = 0;
  for (let i = 0; i < m; i++) {
    const first = groups[i], held = [];
    const enter = best[i] + (i && !first.rest ? Math.max(0.1, 1.8 - (first.bass ? 1.5 : 0) - first.beat) : 0);
    let blur = 0;
    for (let j = i; j < m && blur < 12; j++) {
      const g = groups[j];
      if (j > i && (g.rest || g.t - first.t > LONG)) break;
      if (j > i && g.bass) blur += 0.8;
      for (const n of g.notes) for (const h of held) blur += clash(n, h);
      held.push(...g.notes);
      const cost = enter + blur + ((groups[j + 1]?.t ?? end) - first.t < DRY ? 0.5 : 0);
      if (cost < best[j + 1]) { best[j + 1] = cost; from[j + 1] = i; }
    }
  }
  const evs = [];
  let down = false;
  const put = (t, v) => { evs.push({ t: Math.max(0, t), cc: 64, v, auto: true }); down = v > 0; };
  const starts = [];
  for (let j = m; j > 0; j = from[j]) starts.unshift(from[j]);
  starts.forEach((i, s) => {
    const g = groups[i], len = (groups[starts[s + 1]]?.t ?? end) - g.t;
    if (down) put(g.rest ? Math.min(g.before + TAIL, g.t - 0.03) : g.t + UP, 0);
    if (len < DRY) return;
    // si riabbassa finché il basso è ancora sotto le dita
    put(g.rest || !i ? g.t - 0.015 : g.t + Math.max(UP + 0.01, Math.min(UP + GAP, 0.6 * (g.notes[0].end - g.t), 0.5 * len)), 127);
  });
  if (down) put(end + TAIL, 0);
  return evs;
}
