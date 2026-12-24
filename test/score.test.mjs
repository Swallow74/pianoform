import test from 'node:test';
import assert from 'node:assert/strict';
import { ScoreView } from '../js/score.js';

test('spartito: il clic porta alla nota sotto il puntatore, anche dopo uno scorrimento', () => {
  globalThis.devicePixelRatio ??= 1;
  const texts = [], g = new Proxy({}, { get: (o, k) => o[k] ?? (k === 'fillText' ? (s) => texts.push(s) : () => {}) });
  const cv = { getContext: () => g, addEventListener() {}, clientWidth: 1000, clientHeight: 200, getBoundingClientRect: () => ({ left: 0 }) };
  const s = new ScoreView(cv);
  s.setSong({ notes: [{ k: 61, alt: 1, start: 12, end: 13, ti: 0 }], duration: 60 });
  let at;
  s.onSeek = (t) => { at = t; };
  s.draw(10);
  assert.ok(texts.includes('♯'), 'alterazione disegnata');
  s.onClick({ clientX: s.headX() + 2 * s.pps });
  assert.ok(Math.abs(at - 12) < 1e-9, `con testina a 10 s: ${at}`);
  s.follow = false; s.viewT = s.dragT = 20;                    // vista spostata a mano a 20 s
  s.draw(10);
  s.onClick({ clientX: s.headX() + 2 * s.pps });
  assert.ok(Math.abs(at - 22) < 1e-9, `con vista a 20 s: ${at}`);
});
