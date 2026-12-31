// Confronta l'interpretazione di js/express.js con esecuzioni vere: Vienna 4x22 Piano Corpus (W. Goebl, CC BY 4.0,
// https://github.com/CPJKU/vienna4x22), quattro brani suonati ciascuno da 22 pianisti e abbinati allo spartito nota per nota.
// I dati non stanno nel repo: si scaricano a parte e si passa la cartella.
//   node --import ./test/register.mjs scripts/compare-vienna.mjs <cartella vienna4x22> [amount]
import fs from 'node:fs';
import path from 'node:path';
import { finalize, autoPedal } from '../js/midi.js';
import { gridOf } from '../js/beats.js';
import { express } from '../js/express.js';

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }, ACC = { n: 0, '#': 1, b: -1, x: 2, '##': 2, bb: -2 };
const mean = (l) => l.reduce((s, x) => s + x, 0) / (l.length || 1);
const sd = (l) => { const m = mean(l); return Math.sqrt(mean(l.map(x => (x - m) ** 2))); };
const corr = (a, b) => { const x = mean(a), y = mean(b); return mean(a.map((v, i) => (v - x) * (b[i] - y))) / (sd(a) * sd(b) || 1); };
const q = (l, p) => l.slice().sort((a, b) => a - b)[Math.min(l.length - 1, Math.floor(l.length * p))];

// una esecuzione: note scritte (quarti) con quelle suonate (secondi), pedale
export function readMatch(text) {
  const notes = [], pedal = [];
  let tick = 1 / 960, ts = [4, 4];
  const clock = /midiClockUnits,(\d+)/.exec(text), rate = /midiClockRate,(\d+)/.exec(text);
  if (clock && rate) tick = +rate[1] / 1e6 / +clock[1];
  const sig = /timeSignature,(\d+)\/(\d+)/.exec(text); if (sig) ts = [+sig[1], +sig[2]];
  for (const l of text.split('\n')) {
    let m = /^snote\(([^,]+),\[(\w),([^\]]+)\],(-?\d+),(\d+):(\d+),[^,]*,[^,]*,(-?[\d.]+),(-?[\d.]+),\[([^\]]*)\]\)-(?:note\([^,]+,(\d+),(\d+),(\d+),(\d+)|deletion)/.exec(l);
    if (m) {
      const beat = 4 / ts[1], attr = m[9].split(',');
      notes.push({ id: m[1], k: 12 * (+m[4] + 1) + PC[m[2]] + (ACC[m[3]] ?? 0), bar: +m[5], q0: +m[7] * beat, q1: +m[8] * beat, attr, staff: attr.includes('staff2') ? 2 : 1,
        hit: m[10] ? { on: +m[11] * tick, off: +m[12] * tick, v: +m[13] } : null });
    } else if ((m = /^sustain\((\d+),(\d+)/.exec(l))) pedal.push({ t: +m[1] * tick, v: +m[2] });
  }
  return { notes, pedal, ts };
}

// lo stesso brano come lo vedrebbe l'app: velocità unica, tempo costante (quello medio dei pianisti)
export function deadpan(perf, spq) {
  const { notes, ts } = perf, lo = Math.min(...notes.map(n => n.q0)), hi = Math.max(...notes.map(n => n.q1)), full = ts[0] * 4 / ts[1];
  const list = notes.map((n, i) => ({ k: n.k, v: 64, start: (n.q0 - lo) * spq, end: Math.max(n.q0 - lo + 0.05, n.q1 - lo) * spq, tr: n.staff - 1, staff: n.staff, i, grace: n.q1 === n.q0 ? 1 : undefined, short: n.attr.includes('stac') || undefined }));
  const s = finalize(list, [], [{ id: 0, name: 'R' }, { id: 1, name: 'L' }]);
  const bars = []; if (lo < 0) bars.push({ q: lo, len: -lo, num: ts[0], den: ts[1], no: 0 });
  for (let x = 0, no = 1; x < hi - 1e-6; x += full) bars.push({ q: x, len: full, num: ts[0], den: ts[1], no: no++ });
  s.grid = gridOf(bars, x => (x - lo) * spq);
  return s;
}

// misure comuni a pianisti e Expression. hits: una { on, off, v } per nota scritta (o null)
export function measure(perf, hits, spq, pedal) {
  const by = new Map();
  perf.notes.forEach((n, i) => { if (hits[i] && n.q1 > n.q0) { const k = n.q0.toFixed(3); by.has(k) ? by.get(k).push(i) : by.set(k, [i]); } });
  const on = [...by].map(([x, l]) => { const top = l.reduce((a, b) => perf.notes[b].k > perf.notes[a].k ? b : a); return { q: +x, l, top, t: hits[top].on }; }).sort((a, b) => a.q - b.q);
  const lead = [], tempo = new Map(), art = [];
  on.forEach((o, i) => {
    for (const j of o.l) if (j !== o.top) lead.push(1000 * (hits[j].on - o.t));
    const nx = on[i + 1]; if (!nx) return;
    tempo.set(o.q, Math.log2((nx.t - o.t) / ((nx.q - o.q) * spq)));
    const n = perf.notes[o.top]; if (Math.abs(n.q1 - nx.q) < 1e-3 && !n.attr.includes('stac')) art.push((hits[o.top].off - o.t) / (nx.t - o.t));
  });
  return { on, lead, tempo, art };
}

// stato del pedale (0/1) in otto punti di ogni intervallo tra due attacchi, sul tempo dello spartito
function pedalStates(events, times) {
  const ev = events.slice().sort((a, b) => a.t - b.t), out = [];
  let i = 0, v = 0;
  for (let j = 0; j + 1 < times.length; j++) for (let k = 0; k < 8; k++) {
    const t = times[j] + (k + 0.5) / 8 * (times[j + 1] - times[j]);
    while (i < ev.length && ev[i].t <= t) v = ev[i++].v >= 50 ? 1 : 0;
    out.push(v);
  }
  return out;
}

if (process.argv[1]?.endsWith('compare-vienna.mjs')) {
  const dir = path.join(process.argv[2], 'match'), amount = +(process.argv[3] ?? 1);
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.match')).sort(), pieces = Map.groupBy(files, f => f.replace(/_p\d+\.match$/, ''));
  const tot = [];
  for (const [name, list] of pieces) {
    const P = list.map(f => readMatch(fs.readFileSync(path.join(dir, f), 'utf8'))), ref = P[0].notes;
    const same = P.map(p => new Map(p.notes.map(n => [n.id, n.hit]))), hits = same.map(m => ref.map(n => m.get(n.id) ?? null));
    const spqOf = (h) => { const a = ref.map((n, i) => [n.q0, h[i]]).filter(x => x[1]); return (a.at(-1)[1].on - a[0][1].on) / (a.at(-1)[0] - a[0][0]); };
    const spq = hits.map(spqOf), M = hits.map((h, i) => measure(P[i], h, spq[i]));
    const s = deadpan(P[0], q(spq, 0.5)); express(s, amount);
    const mine = []; for (const n of s.notes) mine[n.i] = { on: n.start + n.lag, off: n.end, v: n.v };
    const me = measure(P[0], mine, q(spq, 0.5));
    const ok = ref.map((_, i) => i).filter(i => hits.every(h => h[i]));
    const vm = ok.map(i => mean(hits.map(h => h[i].v))), v1 = ok.map(i => mine[i].v), one = mean(hits.map(h => corr(ok.map(i => h[i].v), vm)));
    const qs = [...me.tempo.keys()].filter(x => M.every(m => m.tempo.has(x))).slice(0, -1);
    const tm = qs.map(x => mean(M.map(m => m.tempo.get(x)))), t1 = qs.map(x => me.tempo.get(x)), tone = mean(M.map(m => corr(qs.map(x => m.tempo.get(x)), tm)));
    const f = (x, d = 2) => x.toFixed(d).padStart(6);
    console.log(`\n${name}  (${ref.length} note, ${f(60 / q(spq, .5), 0)} quarti/min)`);
    console.log(`  velocità   somiglianza alla media dei 22: Expression ${f(corr(v1, vm))}  un pianista ${f(one)}   | dev.std ${f(sd(v1), 1)} contro ${f(mean(hits.map(h => sd(ok.map(i => h[i].v)))), 1)}`);
    console.log(`  tempo      somiglianza:                   Expression ${f(corr(t1, tm))}  un pianista ${f(tone)}   | dev.std ${f(100 * sd(t1), 1)}% contro ${f(100 * mean(M.map(m => sd(qs.map(x => m.tempo.get(x))))), 1)}%`);
    console.log(`  anticipo della melodia (ms, mediana)       Expression ${f(q(me.lead, .5), 0)}  pianisti ${f(q(M.flatMap(m => m.lead), .5), 0)}  (quartili ${f(q(M.flatMap(m => m.lead), .25), 0)} ${f(q(M.flatMap(m => m.lead), .75), 0)})`);
    console.log(`  legato melodia (durata/intervallo)         Expression ${f(q(me.art, .5))}  pianisti ${f(q(M.flatMap(m => m.art), .5))}  (quartili ${f(q(M.flatMap(m => m.art), .25))} ${f(q(M.flatMap(m => m.art), .75))})`);
    const steps = [...new Set(ref.filter(n => n.q1 > n.q0).map(n => n.q0))].sort((x, y) => x - y), w = steps.slice(1).flatMap((x, i) => Array(8).fill(x - steps[i]));
    const human = P.map((p, j) => {
      if (p.pedal.length < 4) return null;
      const t = steps.map(x => q(ref.flatMap((n, i) => n.q0 === x && hits[j][i] ? [hits[j][i].on] : []), 0.5));
      for (let i = 1; i < t.length; i++) if (!(t[i] > t[i - 1])) t[i] = t[i - 1] + 0.02;
      return pedalStates(p.pedal, t);
    }).filter(Boolean);
    const agree = (x, others) => { let ok = 0, all = 0; x.forEach((v, i) => { const m = mean(others.map(h => h[i])); ok += w[i] * (v ? m : 1 - m); all += w[i]; }); return 100 * ok / all; };
    const auto = pedalStates(autoPedal(s.notes.filter(n => !n.short && !n.grace).map(n => ({ start: n.s0, end: n.e0, k: n.k })), s.grid0), steps.map(x => (x - steps[0]) * q(spq, 0.5)));
    const ped = [agree(auto, human), mean(human.map((h, i) => agree(h, human.filter((_, j) => j !== i))))];
    console.log(`  pedale     accordo con gli altri:         automatico ${f(ped[0], 0)}% un pianista ${f(ped[1], 0)}%`);
    tot.push([corr(v1, vm), one, corr(t1, tm), tone, ...ped]);
  }
  console.log('\nmedia: velocità', mean(tot.map(t => t[0])).toFixed(2), '/', mean(tot.map(t => t[1])).toFixed(2), ' tempo', mean(tot.map(t => t[2])).toFixed(2), '/', mean(tot.map(t => t[3])).toFixed(2), ' pedale', mean(tot.map(t => t[4])).toFixed(0) + '% /', mean(tot.map(t => t[5])).toFixed(0) + '%');
}
