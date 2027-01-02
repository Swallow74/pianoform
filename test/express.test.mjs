import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { express, isPlain, toPlayed, toWritten } from '../js/express.js';
import { parseMusicXml } from '../js/xml.js';
import { parseMidi, finalize } from '../js/midi.js';
import { gridOf } from '../js/beats.js';
import { bachPrelude } from '../js/demo.js';
import { engrave } from '../js/score.js';

const bach = () => parseMusicXml(readFileSync(new URL('./bach-bwv772.musicxml', import.meta.url), 'utf8'));
const played = (s) => s.notes.map(n => [n.start, n.end, n.v, n.lag]);
// melodia di quarti sopra accordi ribattuti, 16 battute di 4/4 a 120
function tune() {
  const N = [];
  for (let b = 0; b < 64; b++) {
    const t = b / 2;
    N.push({ k: [72, 74, 76, 79, 77, 76, 74, 72][b % 8], v: 80, start: t, end: t + 0.5, tr: 0 });
    for (const k of [48, 55, 60]) N.push({ k, v: 80, start: t, end: t + 0.5, tr: 1 });
  }
  const s = finalize(N, [{ t: 8, cc: 64, v: 127 }], [{ id: 0, name: 'R' }, { id: 1, name: 'L' }]);
  s.grid = gridOf(Array.from({ length: 16 }, (_, i) => ({ q: i * 4, len: 4, num: 4, den: 4, no: i + 1 })), q => q / 2);
  return s;
}

test('piatto o no: spartito sì, esecuzione con dinamica propria, registrazione e tempo libero no', () => {
  assert.equal(isPlain(bach()), true);
  assert.equal(isPlain(bachPrelude()), false, 'la demo ha già la sua dinamica');
  assert.equal(isPlain({ ...tune(), asIs: true }), false);
  assert.equal(isPlain({ ...tune(), grid: undefined }), false);
  const s = bachPrelude(), before = played(s);
  assert.equal(express(s, 1), false);
  assert.deepEqual(played(s), before, 'un brano espressivo non si tocca');
});

test('melodia sopra l\'accompagnamento, note ordinate, tasti mai ribattuti da premuti', () => {
  for (const s of [tune(), bach()]) {
    assert.equal(express(s, 1), true);
    const end = new Map();
    s.notes.forEach((n, i) => {
      assert.ok(n.v >= 1 && n.v <= 127 && n.end > n.start + n.lag);
      if (i) assert.ok(s.notes[i - 1].start <= n.start);
      const p = end.get(n.k);
      if (p && n.start - p.start < 0.021) assert.ok(p.v === n.v && p.lag === n.lag, 'unisono: un colpo solo');
      else assert.ok(!p || p.end <= n.start, 'tasto ancora premuto');
      end.set(n.k, n);
    });
  }
  const s = tune(); express(s, 1);
  const avg = (ti) => s.notes.filter(n => n.ti === ti).reduce((a, n) => a + n.v, 0) / s.notes.filter(n => n.ti === ti).length;
  assert.ok(avg(0) > avg(1) + 8, `${avg(0)} contro ${avg(1)}`);
  assert.ok(s.notes.every(n => n.ti ? n.lag > 0 && n.lag < 0.03 : n.lag === 0), 'la melodia parte per prima');
});

test('ripetibile, si azzera, e con zero torna tutto com\'era scritto', () => {
  const s = tune(), dur = s.duration, w = s.notes.map(n => [n.start, n.end, n.v, 0]);
  express(s, 0.7); const a = played(s);
  express(s, 0.2); express(s, 0.7);
  assert.deepEqual(played(s), a);
  assert.equal(express(s, 0), false);
  assert.deepEqual(played(s), w); assert.equal(s.duration, dur); assert.equal(s.grid, s.grid0);
});

test('tempo: note, battute e pedale si muovono insieme; spento resta quello scritto', () => {
  const s = tune(); express(s, 1);
  assert.ok(s.warp && s.duration > s.duration0 && s.duration < s.duration0 * 1.1, 'solo il rallentando finale allunga');
  for (let i = 0; i < 64; i++) assert.ok(Math.abs(s.notes.filter(n => n.ti === 0)[i].start - s.grid[i].t) < 1e-9);
  assert.ok(Math.abs(s.controls[0].t - s.grid[16].t) < 1e-9);
  for (const t of [0, 3.3, 20, 40]) assert.ok(Math.abs(toWritten(s, toPlayed(s, t)) - t) < 1e-9);
  assert.ok(s.grid[63].t - s.grid[62].t > 1.15 * (s.grid[30].t - s.grid[29].t), 'rallenta alla fine');
  express(s, 1, false);
  assert.equal(s.warp, null);
  assert.ok(s.notes.every(n => n.start === n.s0 && n.lag === 0) && s.notes.some(n => n.v !== n.v0), 'la dinamica resta');
});

test('lo spartito scritto non cambia con l\'interpretazione', () => {
  const s = bach(), look = () => JSON.stringify(engrave(s).chords.map(r => r.map(c => [c.beat, c.beams, c.up, c.items.map(i => [i.pos, i.acc, i.dur])])));
  const a = look(); express(s, 1);
  assert.equal(look(), a);
});

test('MIDI a velocità unica: piatto', () => {
  const ev = [];
  for (let i = 0; i < 16; i++) ev.push(0, 0x90, 60 + i % 5, 80, 96, 0x80, 60 + i % 5, 0);
  ev.push(0, 0xff, 0x2f, 0);
  const s = parseMidi(new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, ev.length, ...ev]).buffer);
  assert.equal(express(s, 0.6), true);
});

test('la nota che porta alla battuta nuova si fa aspettare', () => {
  // crome uguali, 12 battute di 4/4: nessuna pausa, nessuna nota lunga
  const s = finalize(Array.from({ length: 96 }, (_, i) => ({ k: 72 + [0, 2, 4, 5, 7, 5, 4, 2][i % 8], v: 64, start: i * 0.25, end: i * 0.25 + 0.25, tr: 0 })), [], [{ id: 0, name: 'R' }]);
  s.grid = gridOf(Array.from({ length: 12 }, (_, i) => ({ q: i * 4, len: 4, num: 4, den: 4, no: i + 1 })), q => q * 0.5);
  assert.equal(express(s, 1), true);
  const len = (i) => s.notes[i + 1].start - s.notes[i].start;
  for (let b = 0; b < 9; b++) assert.ok(len(b * 8 + 7) > len(b * 8 + 6) * 1.08, `battuta ${b + 1}: ${len(b * 8 + 6).toFixed(3)} poi ${len(b * 8 + 7).toFixed(3)}`);
});

test('una frase ripetuta varia di poco, sempre allo stesso modo, senza cambiare livello', () => {
  // quattro battute di melodia e accordi, suonate quattro volte
  const s = tune(); for (const n of s.notes) if (n.ti === 0) n.k = 72 + [0, 2, 4, 7, 5, 4, 2, 0, 4, 5, 7, 9, 7, 5, 4, 2][Math.round(n.s0 * 2) % 16];
  express(s, 1);
  const mel = s.notes.filter(n => n.ti === 0).map(n => n.v), low = s.notes.filter(n => n.ti === 1).map(n => n.v);
  for (const [l, len] of [[mel, 16], [low, 48]]) {
    const d = Array.from({ length: l.length - len }, (_, i) => l[i + len] - l[i]), mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
    assert.ok(mean(d.map(Math.abs)) > 2 && mean(d.map(Math.abs)) < 6.5, `variazione ${mean(d.map(Math.abs))}`);
    assert.ok(Math.abs(mean(d)) < 2, `livello ${mean(d)}`);
  }
  const a = played(s); express(s, 1); assert.deepEqual(played(s), a);
});

test('piano e forte scritti si avvicinano, la melodia resta in rilievo anche nel piano', () => {
  const play = (v) => {
    const s = tune(); for (const n of s.notes) n.v0 = v;
    express(s, 1);
    const mean = (ti) => { const l = s.notes.filter(n => n.ti === ti).map(n => n.v); return l.reduce((a, b) => a + b, 0) / l.length; };
    return [mean(0), mean(1)];
  };
  const [p, pLow] = play(40), [f, fLow] = play(96);
  assert.ok(f - p > 20 && f - p < 32, `tra p e f ${f - p} punti, scritti 56`);
  assert.ok(p > 50, `melodia nel piano ${p}`);
  assert.ok(Math.abs((p - pLow) - (f - fLow)) < 1.5, `distacco ${p - pLow} nel piano, ${f - fLow} nel forte`);
});

test('legato: le note lente si sovrappongono, nei passi veloci il tasto si lascia prima della successiva', () => {
  const over = (d) => {   // scala a intervalli di d secondi, in battute di otto note
    const s = finalize(Array.from({ length: 64 }, (_, i) => ({ k: 72 + [0, 2, 4, 5, 7, 5, 4, 2][i % 8], v: 64, start: i * d, end: i * d + d, tr: 0 })), [], [{ id: 0, name: 'R' }]);
    s.grid = gridOf(Array.from({ length: 8 }, (_, i) => ({ q: i * 4, len: 4, num: 4, den: 4, no: i + 1 })), q => q * d * 2);
    assert.equal(express(s, 1, false), true);
    const l = s.notes.slice(1).map((n, i) => s.notes[i].end - n.start).sort((a, b) => a - b);
    return 1000 * l[l.length >> 1];
  };
  assert.ok(Math.abs(over(0.1) + 10) < 1, `veloce ${over(0.1)} ms`);
  assert.ok(Math.abs(over(0.5) - 30) < 1, `lento ${over(0.5)} ms`);
});
