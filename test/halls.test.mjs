// Sale calcolate: energia e durata devono seguire la fisica di sala e posto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { HALLS, hallInfo, hallIR } from '../js/halls.js';

const fs = 24000;
const energy = (d, a = 0, b = d.length) => { let e = 0; for (let i = a; i < b; i++) e += d[i] * d[i]; return e; };

test('posti: allontanandosi il riverbero cresce rispetto al diretto e il piano si stringe', () => {
  for (const id in HALLS) {
    const inf = HALLS[id].seats.map((_, s) => hallInfo(id, s));
    for (let s = 1; s < 4; s++) {
      assert.ok(inf[s].r > inf[s - 1].r && inf[s].energy > inf[s - 1].energy, `${id} ${s}`);
      assert.ok(inf[s].width <= inf[s - 1].width);
    }
    const near = hallIR(fs, id, 0), far = hallIR(fs, id, 3);
    assert.ok(energy(far[0]) > 4 * energy(near[0]), id);
    for (const d of [...near, ...far]) assert.ok(d.every(Number.isFinite), id);
  }
});

test('durata: salone < sala da concerto < chiesa < cisterna, e la risposta decade davvero così', () => {
  const T = ['salon', 'concert', 'chapel', 'cistern'].map(id => hallInfo(id).t60[3]);
  assert.ok(T.every((v, i) => !i || v > T[i - 1]), T.join(' '));
  const [d] = hallIR(fs, 'concert', 2), at = s => energy(d, Math.round(s * fs), Math.round((s + 0.1) * fs));
  const slope = 10 * Math.log10(at(0.3) / at(0.9)) / 0.6;   // dB al secondo
  assert.ok(Math.abs(60 / slope - 2.1) < 0.4, `T60 misurato ${60 / slope}`);
});

test('orecchie: la parete vicina si sente dal suo lato', () => {
  const [L, R] = hallIR(fs, 'salon', 2);   // posto con la finestra a destra di chi guarda il piano
  assert.ok(energy(R, 0, fs * 0.03) > energy(L, 0, fs * 0.03));
});

test('sala sconosciuta o assente: si torna alla sala semplice', () => {
  for (const id of ['', undefined, 'constructor', 'x']) assert.equal(hallInfo(id, 1), null);
  assert.equal(hallInfo('concert', 99).name, 'Balcony');
});
