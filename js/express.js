// Interpretazione ("Expression"): dà fraseggio, equilibrio tra melodia e accompagnamento, articolazione e
// respiro ai brani che ne sono privi, cioè scritti a velocità e tempo meccanici. Nessun caso: stesso brano,
// stessa esecuzione, dal vivo e nell'export WAV.
// Le note tengono i valori scritti in s0, e0, v0 (li mette finalize); qui si calcolano quelli suonati
// (start, end, v, lag). Battute e pedali si spostano insieme alle note: song.grid0 → grid, controls0 → controls.
import { beatAt, beatLen } from './beats.js?v=1';
import { oneKey } from './midi.js?v=64';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1] || 0; };

// ampiezze al 100%: tempo (frazioni della durata) e dinamica (punti di velocità)
const T = { arch: 0.07, breath: 0.09, bar: 0.12 };
const V = { arc: 10, high: 4, busy: 1, metre: 2, sing: 6, climb: 1.2, end: 2, under: -14, reg: 8, bass: 7, chord: 3.5, again: 6, mid: 64, range: 0.45, parts: 0.8 };
// rumore ripetibile tra −1 e 1: dipende solo dai due numeri
const noise = (a, b) => { const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return 2 * (x - Math.floor(x)) - 1; };

// ---------- tempo scritto ↔ tempo suonato ----------
function interp(xs, ys, x) {
  const n = xs.length - 1;
  if (x <= xs[0]) return ys[0] + x - xs[0];
  if (x >= xs[n]) return ys[n] + x - xs[n];
  let lo = 0, hi = n;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (xs[m] <= x) lo = m; else hi = m; }
  return ys[lo] + (x - xs[lo]) * (ys[hi] - ys[lo]) / (xs[hi] - xs[lo]);
}
export const toPlayed = (song, t) => song.warp ? interp(song.warp.written, song.warp.played, t) : t;
export const toWritten = (song, t) => song.warp ? interp(song.warp.played, song.warp.written, t) : t;

// Un brano è "piatto" se ha le battute (un'esecuzione registrata a tempo libero non le ha) e se in ogni traccia
// una nota ha quasi sempre la velocità della precedente: vale anche per chi ha solo i gradini di p e f.
export function isPlain(song) {
  if (song.asIs || !((song.grid0 ?? song.grid)?.length > 3) || song.notes.length < 8) return false;
  const last = new Map();
  let same = 0, all = 0;
  for (const n of song.notes) {
    if (last.has(n.ti)) { all++; if (last.get(n.ti) === n.v0) same++; }
    last.set(n.ti, n.v0);
  }
  return same > all * 0.5;
}

// ---------- analisi (sul tempo scritto) ----------
// Attacchi simultanei e, in ciascuno, la nota della melodia: la più acuta, se non sta sotto una melodia ancora
// tenuta e se non è l'accompagnamento che riempie tra due note del canto.
function findMelody(N, grid) {
  const groups = [], mel = [];
  let last = null, mean = 0;
  for (let i = 0; i < N.length;) {
    let j = i;
    while (j < N.length && N[j].s0 - N[i].s0 < 0.012) j++;
    const notes = N.slice(i, j).filter(n => !n.grace), t = N[i].s0;
    i = j;
    if (!notes.length) continue;
    const top = notes.reduce((a, b) => b.k > a.k ? b : a), g = Math.max(0, beatAt(grid, t + 0.02));
    const under = last && last.k > top.k && last.e0 > t + 0.03;
    const filler = last && top.k < mean - 8 && t - last.s0 < beatLen(grid, g) * grid[g].of;
    const melody = under || filler ? null : top;
    if (melody) { mean = last ? 0.7 * mean + 0.3 * top.k : top.k; last = top; mel.push(top); }
    groups.push({ t, notes, melody });
  }
  return { groups, mel };
}

// Frasi: si taglia la melodia dove respira (nota lunga, pausa, inizio di battuta) cercando lunghezze regolari.
// Restituisce [{ from, to, end, str }]: indici in mel, istante d'inizio della frase dopo, forza dello stacco.
function findPhrases(mel, grid, endT) {
  const n = mel.length, beat = median(grid.slice(1).map((b, i) => b.t - grid[i].t)) || 0.5;
  let L = 4 * beat * grid[grid.length >> 1].of;                          // quattro battute, se durano il giusto
  while (L < 4.5) L *= 2;
  while (L > 13) L /= 2;
  const ioi = mel.map((m, i) => i ? m.s0 - mel[i - 1].s0 : 0), usual = median(ioi.slice(1)) || beat;
  const str = mel.map((m, i) => {
    if (!i) return 0;
    const g = beatAt(grid, m.s0 + 0.02), down = g >= 0 && !grid[g].beat && m.s0 - grid[g].t < 0.03;
    return 0.5 * clamp(Math.log2(ioi[i] / usual), 0, 2) + 0.6 * clamp((m.s0 - mel[i - 1].e0) / beat, 0, 1) + (down ? 0.25 : 0);
  });
  const best = [0], from = [0];
  for (let j = 1; j <= n; j++) {
    const t = j < n ? mel[j].s0 : endT;
    best[j] = -Infinity;
    for (let i = j - 1; i >= 0; i--) {
      const len = (t - mel[i].s0) / L;
      if (len > 1.8 && i < j - 1) break;
      const c = best[i] + (j < n ? str[j] : 0) - (len < 1 ? 3 : 1.5) * (len - 1) ** 2;      // una nota isolata non è una frase
      if (c > best[j]) { best[j] = c; from[j] = i; }
    }
  }
  const out = [];
  for (let j = n; j > 0; j = from[j]) out.unshift({ from: from[j], to: j - 1, end: j < n ? mel[j].s0 : endT, str: j < n ? Math.min(1, str[j]) : 1 });
  return out;
}

// ---------- tempo ----------
// Tre gesti, con le ampiezze misurate su 22 pianisti (scripts/compare-vienna.mjs): la frase scorre al centro e si
// allarga ai due capi, gli ultimi due movimenti respirano, la nota che porta alla battuta nuova si fa aspettare.
// Il brano rallenta sulle ultime due battute; a parte questo la durata resta quella scritta.
// Se il file cambia già tempo spesso, non si tocca.
function makeWarp(grid, groups, phrases, mel, a) {
  const lens = grid.map((_, i) => beatLen(grid, i)), last = grid.length - 1;
  let moves = 0;
  for (let i = 1; i <= last; i++) if (Math.abs(lens[i] / lens[i - 1] - 1) > 0.01) moves++;
  if (moves > lens.length * 0.1) return null;
  const f = lens.map(() => 1);
  for (const p of phrases) {
    const t0 = mel[p.from].s0, i1 = beatAt(grid, p.end - 0.03);
    for (let i = Math.max(0, beatAt(grid, t0 + 0.02)); i <= i1; i++) f[i] = 1 - T.arch * a * Math.sin(Math.PI * clamp((grid[i].t + lens[i] / 2 - t0) / (p.end - t0), 0, 1));
    for (let i = Math.max(0, i1 - 1); i <= i1; i++) f[i] += a * T.breath * (0.3 + 0.7 * p.str);
  }
  // nodi: i movimenti e, prima di ogni battuta, l'ultimo attacco
  const knots = [];
  let g = 0;
  grid.forEach((b, i) => {
    const end = i < last ? grid[i + 1].t : b.t + lens[i];
    if (end - b.t < 1e-4) return;
    knots.push({ t: b.t, d: end - b.t, i, f: f[i] });
    if (i === last || grid[i + 1].beat) return;
    while (g + 1 < groups.length && groups[g + 1].t < end - 0.02) g++;
    const t = groups[g].t, k = knots[knots.length - 1];
    if (t > end - 0.03 || t < b.t - 0.02) return;                          // nessun attacco in quel movimento
    if (t > b.t + 0.02) { k.d = t - b.t; knots.push({ t, d: end - t, i, f: f[i] }); }
    knots[knots.length - 1].f += a * T.bar;
  });
  const k = knots.reduce((s, n) => s + n.d, 0) / knots.reduce((s, n) => s + n.d * n.f, 0);
  const fin = Math.max(0, beatAt(grid, mel[mel.length - 1].s0 + 0.02)), span = Math.min(fin, 2 * grid[fin].of);
  const written = [], played = [];
  let t = grid[0].t;
  for (const n of knots) {
    written.push(n.t); played.push(t);
    const close = n.i < fin - span ? 0 : 1 + 0.35 * a * Math.min(1, span ? (n.i - fin + span) / span : 1) ** 2;
    t += n.d * Math.max(n.f, close) * k;
  }
  const e = knots[knots.length - 1];
  written.push(e.t + e.d); played.push(t);
  return { written, played };
}

// ---------- applicazione ----------
// amount 0…1; timing = false lascia il tempo scritto (modalità aspetta, metronomo). Si può richiamare quante volte
// si vuole: riparte sempre dai valori scritti. Restituisce true se il brano è stato interpretato.
export function express(song, amount, timing = true) {
  const N = song.notes, a = clamp(amount || 0, 0, 1);
  const grid0 = song.grid0 ??= song.grid, controls0 = song.controls0 ??= song.controls;
  song.plain ??= isPlain(song);
  const on = song.plain && a > 0;
  song.warp = null;
  for (const n of N) { n.start = n.s0; n.end = n.e0; n.v = n.v0; n.lag = 0; }
  if (on) {
    const { groups, mel } = findMelody(N, grid0);   // mai vuota: il primo attacco è sempre melodia
    const phrases = findPhrases(mel, grid0, Math.max(...N.slice(-20).map(n => n.e0)));
    dynamics(groups, phrases, mel, grid0, a);
    articulate(N, phrases, mel, a);
    if (timing) {
      song.warp = makeWarp(grid0, groups, phrases, mel, a);
      for (const { notes, melody } of groups) {                          // la melodia parte per prima, il resto la segue di pochi millesimi
        if (!melody) continue;
        const rest = notes.filter(n => n.k !== melody.k).sort((x, y) => y.k - x.k);
        rest.forEach((n, i) => { n.lag = Math.min(a * (0.008 + 0.014 * (i + 1) / rest.length), 0.3 * (n.end - n.start)); });
      }
    }
  }
  if (song.warp) for (const n of N) { n.start = toPlayed(song, n.start); n.end = toPlayed(song, n.end); }
  if (on) oneKey(N);
  let maxDur = 0;
  for (const n of N) maxDur = Math.max(maxDur, n.end - n.start);
  song.maxDur = maxDur;
  song.duration0 ??= song.duration;
  song.duration = toPlayed(song, song.duration0);
  song.grid = song.warp ? grid0.map(b => ({ ...b, t: toPlayed(song, b.t) })) : grid0;
  song.controls = song.warp ? controls0.map(c => ({ ...c, t: toPlayed(song, c.t) })) : controls0;
  return on;
}

// Arco della frase, melodia sopra il resto e più forte dove sale, accompagnamento che cresce verso l'acuto, accordi
// pieni più forti, tempi forti appena segnati; le frasi più acute e più fitte stanno un gradino sopra le altre.
// Pesi ricavati dai 22 pianisti di Vienna 4x22 con una regressione provata ogni volta sul brano escluso.
// I livelli scritti si stringono attorno a V.mid: dal pianissimo al fortissimo i pianisti portano la melodia da 63 a 80, non da 28
// a 127 (33 brani della libreria contro 77 esecuzioni di MAESTRO; pendenza mediana 0,26, qui 0,45 per tenere il contrasto).
// Suonato alla lettera, un piano cade sugli strati più scuri dei campioni e la melodia affonda nell'accompagnamento; perciò anche
// il distacco tra le parti (V.parts) non si riduce più quando si suona piano.
// Una frase già sentita non torna identica: le note cambiano di 3-4 punti, un terzo della variazione è comune a melodia
// e accompagnamento e scorre da un attacco all'altro. Il livello resta quello: i pianisti non suonano la ripresa più piano.
function dynamics(groups, phrases, mel, grid, a) {
  const avg = (l) => l.reduce((s, n) => s + n.v0, 0) / (l.length || 1);
  const sung = new Set(mel), others = groups.flatMap(g => g.notes.filter(n => !sung.has(n)));
  const balance = others.length ? clamp(1 - (avg(mel) - avg(others)) / 17, 0, 1) : 1;      // se il file ha già le mani bilanciate non si raddoppia
  const mid = phrases.map(p => { const l = mel.slice(p.from, p.to + 1); return l.reduce((s, n) => s + n.k, 0) / l.length; });
  const ends = new Set(phrases.map(p => mel[p.to]));
  const z = (l) => { const m = l.reduce((s, x) => s + x, 0) / l.length, d = Math.sqrt(l.reduce((s, x) => s + (x - m) ** 2, 0) / l.length); return l.map(x => clamp((x - m) / (d || 1), -1.5, 1.5)); };
  const high = z(mid), busy = z(phrases.map(p => (p.to - p.from + 1) / (p.end - mel[p.from].s0 || 1)));
  const size = (g) => Math.min(3, Math.log2(g.notes.length)), full = groups.reduce((s, g) => s + size(g), 0) / groups.length;
  const heard = new Set(), again = phrases.map(p => {
    const key = mel.slice(p.from, p.to + 1).map(n => n.k).join();
    return heard.has(key) || !heard.add(key);
  });
  let q = 0, drift = 0;
  groups.forEach((g, i) => {
    const { t, notes, melody } = g;
    while (q + 1 < phrases.length && phrases[q].end <= t + 0.012) q++;
    const p = phrases[q], t0 = mel[p.from].s0, x = clamp((t - t0) / (p.end - t0 || 1), 0, 1);
    const arc = V.high * high[q] + V.busy * busy[q] + V.arc * (Math.sin(Math.PI / 2 * (x < 0.62 ? x / 0.62 : (1 - x) / 0.38)) - 0.6);
    const b = beatAt(grid, t + 0.02), onBeat = b >= 0 && t - grid[b].t < 0.03;
    const metre = (!onBeat ? -0.6 : !grid[b].beat ? 1 : grid[b].of === 4 && grid[b].beat === 2 ? 0.5 : 0) * V.metre;
    const low = notes.reduce((m, n) => n.k < m.k ? n : m);
    drift = again[q] ? 0.7 * drift + 0.5 * noise(i, -1) : 0;
    for (const n of notes) {
      const part = n.k === melody?.k ? V.sing * balance + clamp((n.k - mid[q]) * V.climb, -11, 11) - (ends.has(melody) ? V.end : 0)
        : balance * (clamp(V.under + V.reg * (n.k - 60) / 12, -24, -5) + (n === low && n.k < 52 ? V.bass : 0));
      const vary = again[q] ? V.again * (drift + noise(i, n.k)) : 0;
      const v = V.mid + V.range * (n.v0 - V.mid);
      n.v = Math.round(clamp(n.v0 + a * (v - n.v0 + (arc + metre + part + vary + V.chord * (size(g) - full)) * V.parts), 8, 127));
    }
  });
}

// Melodia legata, note ribattute staccate quel tanto che serve, respiro alla fine della frase. Lo staccato scritto resta.
// Il legato dipende dalla velocità: le note lunghe si sovrappongono di 30 ms, sotto 0,3 s il dito lascia il tasto prima della
// successiva (300 esecuzioni di MAESTRO: −9 ms a 90 ms di intervallo, −29 a 150). Con 30 ms fissi i passi veloci si impastavano.
function articulate(N, phrases, mel, a) {
  const ends = new Set(phrases.map(p => p.to));
  mel.forEach((n, i) => {
    const next = mel[i + 1], ioi = next ? next.s0 - n.s0 : 0;
    if (!next || n.short || next.s0 - n.e0 > 0.15 * ioi) return;         // pausa vera: si rispetta
    if (ends.has(i)) n.end -= a * Math.min(0.12, 0.15 * (n.e0 - n.s0));
    else if (next.k !== n.k && n.e0 < next.s0 + 0.03) n.end += a * (next.s0 + clamp(0.2 * (ioi - 0.3), -0.1 * ioi, 0.03) - n.e0);
  });
  const prev = new Map();
  for (const n of N) {
    const p = prev.get(n.k);
    if (p && !p.short && !p.grace && n.s0 - p.e0 < 0.02) p.end = Math.min(p.end, p.e0 - a * Math.min(0.08, 0.2 * (p.e0 - p.s0)));
    prev.set(n.k, n);
  }
}
