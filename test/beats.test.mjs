import test from 'node:test';
import assert from 'node:assert/strict';
import { gridOf, isMetric, beatAt, beatLen, beatOf } from '../js/beats.js';
import { parseMidi, writeMidi, finalize, transposeSong } from '../js/midi.js';
import { bachPrelude } from '../js/demo.js';

const smf = (track) => {
  const len = track.length;
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, len >> 24, len >> 16 & 255, len >> 8 & 255, len & 255, ...track]).buffer;
};
const vlq = (v) => { const o = [v & 127]; while (v >>= 7) o.unshift(v & 127 | 128); return o; };

test('MIDI in 3/4 poi 6/8, con cambio di tempo: battute e movimenti in secondi', () => {
  const ev = [0, 0xff, 0x58, 4, 3, 2, 24, 8, 0, 0xff, 0x51, 3, 0x0f, 0x42, 0x40];   // 3/4, 60 bpm
  for (let i = 0; i < 3; i++) ev.push(0, 0x90, 60, 80, 96, 0x80, 60, 0);
  ev.push(0, 0xff, 0x58, 4, 6, 3, 24, 8, 0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20);        // 6/8, 120 bpm
  for (let i = 0; i < 6; i++) ev.push(0, 0x90, 62, 80, 48, 0x80, 62, 0);
  ev.push(0, 0xff, 0x2f, 0);
  const g = parseMidi(smf(ev)).grid;
  assert.deepEqual(g.slice(0, 5).map(b => [+b.t.toFixed(3), b.bar, b.beat, b.of]), [[0, 1, 0, 3], [1, 1, 1, 3], [2, 1, 2, 3], [3, 2, 0, 2], [3.75, 2, 1, 2]]);
});

test('esecuzione registrata a tempo libero: nessuna battuta inventata', () => {
  const ev = []; let t = 0;
  for (let i = 0; i < 80; i++) { t += 0.13 + (i * 7919 % 101) / 400; ev.push({ t, type: 'on', k: 60 + i % 12, v: 70 }, { t: t + 0.1, type: 'off', k: 60 + i % 12 }); }
  assert.equal(parseMidi(writeMidi(ev).buffer).grid, undefined);
  assert.equal(isMetric([], 96), false);
});

test('griglia: ricerca, durata, levare, tempi composti', () => {
  const g = gridOf([{ q: 0, len: 1, num: 4, den: 4, no: 0 }, { q: 1, len: 4, num: 4, den: 4, no: 1 }], q => q / 2);
  assert.deepEqual(g.map(b => [b.t, b.bar, b.beat]), [[0, 0, 3], [0.5, 1, 0], [1, 1, 1], [1.5, 1, 2], [2, 1, 3]]);
  assert.equal(beatAt(g, 1.2), 2); assert.equal(beatAt(g, -1), -1); assert.equal(beatLen(g, 4), 0.5);
  assert.deepEqual(beatOf(12, 8), { q: 1.5, n: 4 }); assert.deepEqual(beatOf(3, 8), { q: 0.5, n: 3 });
});

test('demo: 35 battute di 4, gli attacchi cadono sui movimenti', () => {
  const s = bachPrelude();
  assert.equal(s.grid.at(-1).bar, 35);
  for (let b = 0; b < 32; b++) assert.ok(s.notes.some(n => Math.abs(n.start - s.grid[b * 4].t) < 0.03), `battuta ${b + 1}`);
});

test('trasposizione: non si accumula, resta sulla tastiera, torna identica', () => {
  const mk = () => finalize([[21, 0], [60, 0.5], [64, 1], [67, 1.5], [108, 2]].map(([k, t]) => ({ k, v: 80, start: t, end: t + 0.4, tr: 0 })), [], [{ id: 0, name: 'P' }], 1, [{ t: 0, fifths: 1 }]);
  const s = mk(), ref = mk();
  transposeSong(s, 5); transposeSong(s, 2);
  assert.deepEqual(s.notes.map(n => n.k), [23, 62, 66, 69, 98]);
  assert.equal(s.keys[0].fifths, 3);
  assert.equal(s.notes[2].alt, 1, 'Fa♯ in La maggiore');
  transposeSong(s, -3);
  assert.ok(s.notes.every(n => n.k >= 21 && n.k <= 108));
  assert.equal(s.keys[0].fifths, 4, 'Mi maggiore');
  transposeSong(s, 0);
  assert.deepEqual(s.notes.map(n => [n.k, n.alt]), ref.notes.map(n => [n.k, n.alt]));
  assert.equal(s.keys[0].fifths, 1);
});
