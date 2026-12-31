// Il worklet è importabile in node (tutto è dentro il guard typeof AudioWorkletProcessor):
// qui si misura che il rumore di rilascio esista davvero e che il temperamento muova le frequenze.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PianoEngine } from '../js/piano-worklet.js';
import { DEFAULTS, designAll, noteFreq, TEMPERAMENTS } from '../js/model.js';

const fs = 48000, B = 128;
function run(events, params) {
  const P = { ...DEFAULTS, ...params };
  const eng = new PianoEngine(fs, { design: designAll(P, fs), params: { hardness: 1, knock: 0, pedNoise: 0, relNoise: P.relNoise, symp: 0, velCurve: 1, maxVoices: 8 } });
  eng.push(events);
  const out = new Float32Array(24 * B);
  for (let b = 0; b < 24; b++) {
    const L = out.subarray(b * B, (b + 1) * B), R = new Float32Array(B);
    eng.render(L, R, b * B);
  }
  return out;
}
const energy = (a, i0, i1) => { let e = 0; for (let i = i0; i < i1; i++) e += a[i] * a[i]; return e / (i1 - i0); };

test('rumore di rilascio: senza nota in corso lo scatto c\'è, con relNoise=0 no', () => {
  const real = Math.random;
  let s = 7; Math.random = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;   // PRNG seme: confronta solo la presenza del rumore
  try {
    const on = [{ t: 0.002, type: 'on', k: 60, v: 96 }, { t: 0.042, type: 'off', k: 60, v: 0 }];
    // il click e lo stridio seguono il rilascio: dopo l'off l'energia (soprattutto in
    // alta frequenza) deve essere maggiore che con relNoise = 0
    const loud = run(on, { relNoise: 2 });
    const quiet = run(on, { relNoise: 0 });
    const i0 = 15 * B + 32, i1 = 20 * B;
    let hL = 0, hQ = 0;
    for (let i = i0; i < i1; i++) { hL += (loud[i] - loud[i - 1]) ** 2; hQ += (quiet[i] - quiet[i - 1]) ** 2; }
    assert.ok(hL > hQ * 1.005, `transitorio di rilascio mancante (${hL} vs ${hQ})`);
    // rilascio di un tasto non suonato → nessuna voce attiva: silenzio
    const none = run([{ t: 0.01, type: 'off', k: 60 }], { relNoise: 2 });
    assert.equal(energy(none, 0, 24 * B), 0);
  } finally { Math.random = real; }
});

test('temperamenti: noteFreq sposta le quinte secondo la tabella', () => {
  const eq = noteFreq(67, { ...DEFAULTS, temper: 'equabile', stretch: 0 });      // Sol3
  const py = noteFreq(67, { ...DEFAULTS, temper: 'pytagorica', stretch: 0 });
  const mu = noteFreq(67, { ...DEFAULTS, temper: 'mesotonica', stretch: 0 });
  assert.ok(Math.abs(1200 * Math.log2(py / eq) - 2) < 0.1, 'quinta pitagorica +2 ¢');
  assert.ok(Math.abs(1200 * Math.log2(mu / eq) + 3.5) < 0.2, 'quinta mesotonica −3.5 ¢');
  const E = noteFreq(64, { ...DEFAULTS, temper: 'vallotti', stretch: 0 });
  const Eeq = noteFreq(64, { ...DEFAULTS, temper: 'equabile', stretch: 0 });
  assert.ok(Math.abs(1200 * Math.log2(E / Eeq) - (-8)) < 0.1, `terza Vallotti ≈ 392 ¢ (${1200 * Math.log2(E / Eeq)})`);
  assert.equal(new Set(Object.values(TEMPERAMENTS).map(t => t.cents.length)).size, 1);
});

test('progettazione completa a 44.1 e 48 kHz senza note non sintonizzabili', () => {
  for (const rate of [44100, 48000]) {
    const d = designAll(DEFAULTS, rate);
    assert.equal(d.length, 88);
    for (const n of d) {
      assert.ok(n && n.f0 > 27 && n.f0 < 4300, `f0 folle a ${rate}: ${n && n.f0}`);
      assert.ok(n.strings.length >= 1 && n.strings.every(s => s.N >= 4));
      assert.ok(Number.isFinite(n.gain) && n.gain > 0);
    }
  }
});

test('coda dei campioni: si unisce alla fine del campione senza salti e poi si spegne', () => {
  const real = Math.random, sr = 48000, f0 = 220, end = 9.6;
  const x = (t) => 12000 * Math.sin(2 * Math.PI * f0 * t);
  const pcm = (t0, t1, r, g) => { const n = Math.round((t1 - t0) * r), o = new Int16Array(2 * n); for (let i = 0; i < n; i++) o[2 * i] = o[2 * i + 1] = Math.round(x(t0 + i / r) * g(t0 + i / r)); return o; };
  const w = (t) => Math.min(1, Math.max(0, (t - 7.2) / 0.8)) * Math.PI / 2;
  const whole = pcm(0, end, sr, () => 1), head = pcm(0, 8, sr, t => Math.cos(w(t)) ** 2), tail = { d: pcm(7.2, end, sr / 4, t => Math.sin(w(t)) ** 2), r: sr / 4 };
  const play = (data, tails) => {
    let s = 7; Math.random = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    const P = { ...DEFAULTS }, zero = Array.from({ length: 30 }, () => [0, 0]), k88 = new Array(88).fill(0);
    const eng = new PianoEngine(sr, { design: designAll(P, sr), params: { hardness: 1, knock: 0, pedNoise: 0, relNoise: 0, symp: 0, velCurve: 1, maxVoices: 8, engine: 'hybrid', body: 0 },
      samples: { noms: [30, 100], lv: zero, br: zero, fc: new Array(30).fill(1500), tune: k88, kdb: k88, data: Array.from({ length: 30 }, () => [data, data]), tails: tails && [[tails, tails]] } });
    eng.push([{ t: 0, type: 'on', k: 21, v: 90 }]);
    const n = Math.ceil(10 * sr / B), out = new Float32Array(n * B);
    for (let b = 0; b < n; b++) { const S = out.subarray(b * B, (b + 1) * B); eng.render(new Float32Array(B), new Float32Array(B), b * B, null, [S, new Float32Array(B)]); }
    return { out, alive: eng.ks[0].inst.length };
  };
  try {
    const ref = play(whole), got = play(head, tail), cut = play(head);
    let e = 0, r = 0; for (let i = 7 * sr; i < 9.4 * sr; i++) { e += (got.out[i] - ref.out[i]) ** 2; r += ref.out[i] ** 2; }
    assert.ok(r > 0 && 10 * Math.log10(e / r) < -45, `giunzione imprecisa: ${(10 * Math.log10(e / r)).toFixed(1)} dB`);
    assert.equal(energy(cut.out, Math.round(8.2 * sr), 9 * sr), 0, 'senza coda la nota finisce a 8 s');
    assert.equal(got.alive, 0, 'a coda finita la nota si libera');
  } finally { Math.random = real; }
});

test('nota ribattuta: mai la stessa registrazione due volte di fila', () => {
  const NL = 8, nk = 30, row = (f) => Array.from({ length: nk }, () => Array.from({ length: NL }, (_, i) => f(i)));
  const data = row(() => new Int16Array(200));
  for (const [k, kinds] of [[60, 3], [84, 2]]) {
    const eng = new PianoEngine(fs, { design: designAll(DEFAULTS, fs), params: { velCurve: 1, maxVoices: 64, engine: 'hybrid' } });
    eng.smp = { noms: [16, 32, 48, 64, 80, 96, 112, 127], lv: row(i => -30 + 3 * i), br: row(i => -30 + 2 * i), fc: Array(nk).fill(1500), data };
    const s = eng.ks[k - 21], used = [];
    for (let i = 0; i < 200; i++) { eng.sampleOn(k - 21, 75, i * 0.2); used.push(data[(k - 21) / 3].indexOf(s.inst.at(-1).buf)); }
    for (let i = 1; i < used.length; i++) assert.notEqual(used[i], used[i - 1], `nota ${k}, colpo ${i}`);
    assert.equal(new Set(used).size, kinds, `nota ${k}: strati ${[...new Set(used)]}`);
  }
});

test('corpo dei bassi: rinforza la fondamentale allo stesso modo qualunque sia la fase del campione', () => {
  const real = Math.random, sr = 48000, P = { ...DEFAULTS }, design = designAll(P, sr), zero = Array.from({ length: 30 }, () => [0, 0]), k88 = new Array(88).fill(0);
  const level = (k, ph, body) => {
    const c = 21 + 3 * Math.min(29, Math.round((k - 21) / 3)), f = 440 * 2 ** ((c - 69) / 12), d = new Int16Array(4 * sr);
    for (let i = 0; i < 2 * sr; i++) d[2 * i] = d[2 * i + 1] = Math.round(4000 * Math.sin(2 * Math.PI * f * i / sr + ph));
    const eng = new PianoEngine(sr, { design, params: { hardness: 1, knock: 0, pedNoise: 0, relNoise: 0, symp: 0, velCurve: 1, maxVoices: 8, engine: 'hybrid', body },
      samples: { noms: [30, 100], lv: zero, br: zero, fc: new Array(30).fill(1500), tune: k88, kdb: k88, data: Array.from({ length: 30 }, () => [d, d]) } });
    eng.push([{ t: 0, type: 'on', k, v: 70 }]);
    let e = 0;
    for (let b = 0; b < Math.ceil(1.5 * sr / B); b++) { const L = new Float32Array(B), R = new Float32Array(B); eng.render(L, R, b * B); for (const x of L) e += x * x; }
    return 10 * Math.log10(e);
  };
  try {
    Math.random = () => 0.5;
    for (const [k, lo, hi] of [[38, 4, 5.5], [43, 3, 5], [48, 0.5, 2], [60, 0, 0.01]]) {
      const up = [0, 1.6, 3.1, 4.7].map(ph => level(k, ph, 3) - level(k, ph, 0));
      assert.ok(Math.max(...up) - Math.min(...up) < 0.3, `nota ${k}: dipende dalla fase, ${up.map(x => x.toFixed(1))}`);
      for (const x of up) assert.ok(x >= lo - 1e-6 && x <= hi, `nota ${k}: ${x.toFixed(2)} dB`);
    }
  } finally { Math.random = real; }
});
