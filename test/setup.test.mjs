import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanSetup, packLink, unpackLink, presetOf, SLIDERS } from '../js/setup.js';
import { DEFAULTS, PRESETS } from '../js/model.js';

test('i default stanno nei limiti dei cursori e passano intatti dalla pulizia', () => {
  const c = cleanSetup(DEFAULTS);
  for (const [, l] of SLIDERS) for (const [k] of l) assert.equal(c[k], DEFAULTS[k], k);
  for (const k of ['engine', 'persp', 'temper', 'hall', 'seat']) assert.equal(c[k], DEFAULTS[k], k);
});

test('valori manomessi: fuori limite accorciati, assurdi e sconosciuti scartati', () => {
  const c = cleanSetup({ volume: 1e9, reverb: -4, bright: NaN, symp: '1', a4: null, hall: 'constructor', engine: 'x', seat: 2.4, __proto__: { a: 1 }, foo: 1, body: Infinity });
  assert.deepEqual(c, { volume: 1.5, reverb: 0, seat: 2 });
  for (const v of [null, undefined, 3, 'x', []]) assert.deepEqual(cleanSetup(v), {});
});

test('collegamento: andata e ritorno anche con - e _ e con accenti', () => {
  for (let i = 0; i < 300; i++) {
    const o = { reverb: i / 7, t: 'è♯' + String.fromCharCode(200 + i * 13), n: '?>~'.repeat(i % 5) };
    assert.deepEqual(unpackLink('#p=' + packLink(o)), o);
  }
  // collegamenti della versione precedente: btoa(unescape(encodeURIComponent(…))) con + e / sostituiti
  const old = { reverb: 0.4, song: '>>>???' }, p = Buffer.from(JSON.stringify(old)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
  assert.deepEqual(unpackLink('#p=' + p), old);
  for (const h of ['', '#', '#p=', '#p=%%%', '#p=e30x!', '#x=1']) assert.equal(unpackLink(h), null);
});

test('il preset corrente si riconosce, un ritocco lo toglie, volume e tocco non contano', () => {
  assert.equal(presetOf({ ...DEFAULTS }), 'Concert grand');
  for (const n of Object.keys(PRESETS)) assert.equal(presetOf({ ...DEFAULTS, ...PRESETS[n], volume: 0.3, velGain: 1.4 }), n);
  assert.equal(presetOf({ ...DEFAULTS, bright: 1.23 }), '');
  assert.equal(presetOf({ ...DEFAULTS, bright: 1.23 }, { Mio: { bright: 1.23 } }), 'my:Mio');
});
