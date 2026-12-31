import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseMidi, writeMidi, autoPedal, finalize, spell } from '../js/midi.js';

const midiUrl = new URL('./bach-bwv772.mid', import.meta.url);

test('Bach BWV 772: il MIDI produce un\'esecuzione coerente', () => {
  const s = parseMidi(readFileSync(midiUrl));
  assert.ok(s.notes.length > 300, `${s.notes.length} note`);
  assert.ok(s.duration > 60, `durata ${s.duration}`);
  for (const n of s.notes) {
    assert.ok(n.k >= 21 && n.k <= 108, `nota fuori range: ${n.k}`);
    assert.ok(n.v >= 1 && n.v <= 127);
    assert.ok(n.end > n.start - 0.001);
  }
  for (let i = 1; i < s.notes.length; i++) assert.ok(s.notes[i - 1].start <= s.notes[i].start, 'note ordinate');
  assert.ok(s.controls.every(c => [64, 66, 67].includes(c.cc)), 'solo pedali reali');
  assert.ok(s.tracks.length >= 1);
});

test('il nome della sequenza (meta 0x03) diventa il titolo del brano', () => {
  const trk = [0x00, 0xff, 0x03, 0x05, ...Buffer.from('Suite'), 0x00, 0x90, 60, 90, 0x60, 0x80, 60, 0, 0x00, 0xff, 0x2f, 0x00];
  const file = [...Buffer.from('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, 0, 0x60, ...Buffer.from('MTrk'), 0, 0, 0, trk.length, ...trk];
  assert.equal(parseMidi(Buffer.from(file)).title, 'Suite');
});

test('titolo e tracce in UTF-8 restano leggibili, quelli in latin1 anche', () => {
  const file = (bytes) => {
    const trk = [0x00, 0xff, 0x03, bytes.length, ...bytes, 0x00, 0x90, 60, 90, 0x60, 0x80, 60, 0, 0x00, 0xff, 0x2f, 0x00];
    return Buffer.from([...Buffer.from('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, 0, 0x60, ...Buffer.from('MTrk'), 0, 0, 0, trk.length, ...trk]);
  };
  const s = parseMidi(file(Buffer.from('戦場のメリークリスマス')));
  assert.equal(s.title, '戦場のメリークリスマス');
  assert.equal(s.tracks[0].name, '戦場のメリークリスマス');
  assert.equal(parseMidi(file(Buffer.from('Étude', 'latin1'))).title, 'Étude');
});

test('meta eventi e running status non disallineano lo stream', () => {
  const trk = [
    0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20,             // tempo 500000 µs/quarter
    0x00, 0xff, 0x03, 0x02, 0x48, 0x31,                   // nome traccia "H1"
    0x00, 0x90, 60, 90,                                   // do4
    0x81, 0x70, 64, 80,                                   // running status: mi4 dopo 240 tick (0.25 s)
    0x81, 0x70, 60, 0,                                    // nota-on velocità 0 = off (altri 240 tick)
    0x00, 0xb0, 64, 127,                                  // sustain
    0x00, 0xff, 0x2f, 0x00,                               // fine traccia
  ];
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0];
  const th = [0x4d, 0x54, 0x72, 0x6b, trk.length >> 24 & 255, trk.length >> 16 & 255, trk.length >> 8 & 255, trk.length & 255, ...trk];
  const s = parseMidi(new Uint8Array([...head, ...th]).buffer);
  assert.equal(s.notes.length, 2);
  const a = s.notes.find(n => n.k === 60), b = s.notes.find(n => n.k === 64);
  assert.ok(a && b);
  assert.ok(Math.abs(b.start - 0.25) < 0.001, `mi4 a 0.25 s, ${b.start}`);   // 240 tick a 480 t/q, 500000 µs/q
  assert.ok(Math.abs(a.end - 0.5) < 0.001);
  assert.equal(s.controls.length, 1);
  assert.equal(s.controls[0].cc, 64);
});

test('SysEx GM Reset e chunk sconosciuti non spostano il tempo', () => {
  const trk = [0, 0xf0, 5, 0x7e, 0x7f, 9, 1, 0xf7, 0, 0x90, 60, 100, 0x83, 0x60, 0x80, 60, 64, 0, 0xff, 0x2f, 0];
  const bytes = new Uint8Array([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0,   // MThd formato 0, 480 tick/quarto
    0x58, 0x46, 0x49, 0x48, 0, 0, 0, 2, 1, 2,                      // chunk "XFIH" non standard
    0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, trk.length, ...trk,
  ]);
  const s = parseMidi(bytes.buffer);
  assert.equal(s.notes.length, 1);
  assert.ok(Math.abs(s.notes[0].start) < 1e-6, `inizio ${s.notes[0].start}`);
  assert.ok(Math.abs(s.notes[0].end - 0.5) < 1e-6, `fine ${s.notes[0].end}`);
});

test('writeMidi → parseMidi: round-trip', () => {
  const evs = [
    { t: 0, type: 'on', k: 60, v: 90 }, { t: 0.5, type: 'off', k: 60, v: 0 },
    { t: 1, type: 'cc', cc: 64, v: 127 },
    { t: 1.25, type: 'on', k: 64, v: 70 }, { t: 2, type: 'off', k: 64, v: 0 },
  ];
  const bytes = writeMidi(evs, { bpm: 120, name: 'Test' });
  const s = parseMidi(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  assert.equal(s.notes.length, 2);
  assert.ok(Math.abs(s.notes[0].start) < 1e-6);
  assert.ok(Math.abs(s.notes[0].end - 0.5) < 0.01);
  assert.ok(Math.abs(s.notes[1].start - 1.25) < 0.01);
  assert.ok(Math.abs(s.notes[1].v - 70) < 1);
  assert.equal(s.controls[0].cc, 64);
  assert.ok(Math.abs(s.controls[0].t - 1) < 0.01);
});

// stato del pedale all'istante t
const pedalAt = (evs, t) => evs.reduce((v, e) => e.t <= t ? e.v : v, 0);
const chord = (t, len, ...ks) => ks.map(k => ({ start: t, end: t + len, k }));

test('autoPedal genera sustain quando manca', () => {
  const evs = autoPedal([{ start: 0.2, end: 1, k: 60 }, { start: 0.5, end: 1.5, k: 64 }]);
  assert.equal(evs[0].cc, 64);
  assert.equal(evs[0].v, 127);
  assert.ok(evs.some(e => e.v === 0 && e.t > 1.5));
  assert.deepEqual(autoPedal([]), []);
});

test('autoPedal cambia a ogni armonia, subito dopo l\'attacco', () => {
  const evs = autoPedal([[48, 64, 67], [43, 62, 71], [45, 60, 64], [41, 60, 69]].flatMap((c, i) => chord(i, 1, ...c)));
  for (let i = 0; i < 4; i++) {
    assert.equal(pedalAt(evs, i + 0.6), 127, `accordo ${i}: pedale giù`);
    if (!i) continue;
    assert.equal(pedalAt(evs, i + 0.005), 127, 'lega l\'accordo prima');
    assert.equal(pedalAt(evs, i + 0.1), 0, 'poi lo pulisce');
  }
  assert.equal(pedalAt(evs, 5), 0);
});

test('autoPedal tiene gli arpeggi, lascia asciutte le scale e le pause', () => {
  const arp = [48, 55, 60, 64, 67, 72, 67, 64].map((k, i) => ({ start: i * 0.15, end: i * 0.15 + 0.15, k }));
  assert.equal(autoPedal(arp).length, 2, 'un accordo solo, una pedalata');
  const run = autoPedal([48, 50, 52, 53, 55, 57, 59, 60, 59, 57, 55, 53, 52, 50].map((k, i) => ({ start: i * 0.12, end: i * 0.12 + 0.12, k })));
  let wet = 0;
  for (let t = 0; t < 1.6; t += 0.02) if (pedalAt(run, t)) wet += 0.02;
  assert.ok(wet < 0.6, `scala nel basso: pedale giù per ${wet.toFixed(2)} s su 1,6`);
  const rest = autoPedal([...chord(0, 1, 48, 64), ...chord(3, 1, 48, 64)]);
  assert.equal(pedalAt(rest, 2), 0, 'nella pausa il pedale è su');
});

test('finalize chiude le ribattute della stessa nota', () => {
  const s = finalize([
    { k: 60, v: 90, start: 0, end: 2, tr: 0 },
    { k: 60, v: 95, start: 1, end: 2, tr: 0 },
  ], [], [{ id: 0, name: 'P' }]);
  assert.ok(s.notes[0].end <= 1, 'la prima nota termina prima della ribattuta');
});

// "A3+C4 G#3" → note a passi di 0,4 s, con l'alterazione attesa in `want`
const written = (s) => s.split(' ').flatMap((c, i) => c.split('+').map((q) => {
  const [, l, acc, o] = q.match(/^([A-G])([#b]?)(\d)$/), want = acc === '#' ? 1 : acc ? -1 : 0;
  return { k: { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[l] + want + 12 * (+o + 1), start: i * 0.4, end: i * 0.4 + 0.4, want, q };
}));

test('grafia: diesis e bemolli seguono tonalità e contesto', () => {
  for (const s of [
    'A3+C4+E4 E3+G#3+B3+D4 A3+C4+E4 D3+F3+A3 B3+D#4+F#4+A4 E3+G#3+B3+D4 A3+C4+E4',
    'C4+Eb4+G4 F3+Ab3+C4 G3+B3+D4+F4 C4+Eb4+G4 Ab3+C4+Eb4 F#3+A3+C4+Eb4 G3+B3+D4 C4+Eb4+G4',
    'F#4 G#4 A#4 B4 C#5 D#5 E#5 F#5 C#4+E#4+G#4+B4 F#4+A#4+C#5',
    'Db4 Eb4 F4 Gb4 Ab4 Bb4 C5 Db5 Ab3+C4+Eb4+Gb4 Db4+F4+Ab4',
    'E3+G#3+B3 B3+D#4+F#4+A4 C#4+E4+G#4 G#3+B#3+D#4+F#4 C#4+E4+G#4 F#3+A#3+C#4+E4 B3+D#4+F#4 E3+G#3+B3',
  ]) {
    const N = written(s);
    spell(N);
    for (const n of N) assert.equal(n.alt, n.want, `${n.q} in "${s}"`);
  }
});

test('grafia: l\'armatura del MIDI decide tra enarmoniche, un Do maggiore da solo no', () => {
  const alts = (fifths, ks) => {
    const trk = [0x00, 0xff, 0x59, 0x02, fifths & 255, 0, ...ks.flatMap((k) => [0x00, 0x90, k, 90, 0x60, 0x80, k, 0]), 0x00, 0xff, 0x2f, 0x00];
    const file = [...Buffer.from('MThd'), 0, 0, 0, 6, 0, 0, 0, 1, 0, 0x60, ...Buffer.from('MTrk'), 0, 0, 0, trk.length, ...trk];
    return parseMidi(Buffer.from(file)).notes.map((n) => n.alt);
  };
  assert.deepEqual(alts(6, [66, 70, 73]), [1, 1, 1]);          // Fa♯ La♯ Do♯
  assert.deepEqual(alts(-6, [66, 70, 73]), [-1, -1, -1]);      // Sol♭ Si♭ Re♭
  assert.deepEqual(alts(0, [63, 65, 67, 68, 70, 72, 74, 75]), [-1, 0, 0, -1, -1, 0, 0, -1]);   // Mi♭ maggiore
});

test('unisono: un colpo solo, tenuto quanto la voce più lunga, chiuso dalla ribattuta', () => {
  const mk = (k, start, end, tr) => ({ k, v: 80, start, end, tr });
  const s = finalize([mk(60, 0, 2, 0), mk(60, 0, 0.5, 1), mk(60, 1.5, 2, 0), mk(64, 0, 1, 0)], [], [{ id: 0, name: 'R' }, { id: 1, name: 'L' }]);
  const [a, b, c] = s.notes.filter(n => n.k === 60);
  assert.equal(b.twin, a); assert.equal(a.twin, null); assert.equal(c.twin, null);
  assert.equal(a.end, b.end);
  assert.ok(Math.abs(a.end - 1.496) < 1e-9, `${a.end}: non 20 ms, e non oltre la ribattuta`);
  assert.equal(c.end, 2);
});

test('velocità di rilascio: si conserva solo se varia davvero', () => {
  const song = (rv) => parseMidi(writeMidi([0, 1, 2, 3].flatMap(i => [{ t: i, type: 'on', k: 60 + i, v: 80 }, { t: i + 0.8, type: 'off', k: 60 + i, rv: rv(i) }])).buffer);
  assert.deepEqual(song(i => 20 + 30 * i).notes.map(n => n.rv), [20, 50, 80, 110]);
  assert.deepEqual(song(() => 90).notes.map(n => n.rv), [undefined, undefined, undefined, undefined]);
});
