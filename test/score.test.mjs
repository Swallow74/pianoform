import test from 'node:test';
import assert from 'node:assert/strict';
import { ScoreView, engrave } from '../js/score.js';
import { finalize } from '../js/midi.js';
import { gridOf } from '../js/beats.js';

test('spartito: il clic porta alla nota sotto il puntatore, anche dopo uno scorrimento', () => {
  globalThis.devicePixelRatio ??= 1;
  const texts = [], g = new Proxy({}, { get: (o, k) => o[k] ?? (k === 'fillText' ? (s) => texts.push(s) : () => ({ addColorStop() {} })) });
  const cv = { getContext: () => g, addEventListener() {}, clientWidth: 1000, clientHeight: 200, getBoundingClientRect: () => ({ left: 0 }) };
  const s = new ScoreView(cv);
  s.setSong({ notes: [{ k: 61, alt: 1, start: 12, end: 13, ti: 0 }], tracks: [{ on: true, color: '#ffffff' }], duration: 60 });
  let at;
  s.onSeek = (t) => { at = t; };
  s.draw(10);
  assert.ok(texts.includes('♯'), 'alterazione disegnata');
  s.onClick({ clientX: s.headX() + 2 * s.pps });
  assert.ok(Math.abs(at - 12) < 1e-9, `con testina a 10 s: ${at}`);
  s.scrollTo(20);                                              // vista spostata a mano a 20 s
  s.draw(10);
  s.onClick({ clientX: s.headX() + 2 * s.pps });
  assert.ok(Math.abs(at - 22) < 1e-9, `con vista a 20 s: ${at}`);
});

test('spartito: alterazioni solo quando servono, valide fino alla stanghetta', () => {
  // Sol maggiore, 4/4 a 60: Fa♯ (in armatura), Fa♮, ancora Fa♮, Fa♯ | Fa♯
  const ks = [66, 65, 65, 66, 66], bars = [0, 4].map((q, i) => ({ q, len: 4, num: 4, den: 4, no: i + 1 }));
  const song = finalize(ks.map((k, i) => ({ k, v: 80, start: i, end: i + 0.95, tr: 0 })), [], [{ id: 0, name: 'P' }], 0, [{ t: 0, fifths: 1 }]);
  song.notes.forEach((n, i) => { n.alt = ks[i] === 66 ? 1 : 0; });
  song.grid = gridOf(bars, q => q);
  assert.deepEqual(engrave(song).items.map(i => i.acc), [null, 0, null, 1, null]);
});

test('spartito: rigo, seconde affiancate e travature', () => {
  const at = (k, start, end) => ({ k, v: 80, start, end, tr: 0 });
  const song = finalize([at(60, 0, 1), at(62, 0, 1), at(40, 0, 2), at(72, 1, 1.45), at(74, 1.5, 1.95)], [], [{ id: 0, name: 'P' }], 0, []);
  song.grid = gridOf([{ q: 0, len: 4, num: 4, den: 4, no: 1 }], q => q);
  const { chords: [treble, bass] } = engrave(song);
  assert.equal(bass.length, 1); assert.equal(bass[0].items[0].n.k, 40);
  assert.deepEqual(treble[0].items.map(i => !!i.shift), [false, true], 'Do e Re affiancati');
  assert.equal(treble[0].beam, null);
  assert.ok(treble[1].beam && treble[1].beam === treble[2].beam, 'due crome sotto la stessa travatura');
  assert.equal(treble[1].beams, 1);
});
