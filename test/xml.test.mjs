import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseMusicXml, parseXML, unzipMxl } from '../js/xml.js';

test('Bach BWV 772: MusicXML produce un\'esecuzione coerente', () => {
  const text = readFileSync(new URL('./bach-bwv772.musicxml', import.meta.url), 'utf8');
  const s = parseMusicXml(text);
  assert.ok(s.notes.length > 300, `${s.notes.length} note`);
  assert.ok(s.duration > 60, `durata ${s.duration.toFixed(0)} s`);
  assert.equal(s.tracks.length, 2, 'due parti');
  assert.equal(s.score.composer, 'J. S. Bach');
  assert.ok(s.score.staves >= 1);
  for (const n of s.notes) {
    assert.ok(n.k >= 21 && n.k <= 108, `nota fuori range: ${n.k}`);
    assert.ok(n.v >= 1 && n.v <= 127);
    assert.ok(n.end > n.start - 0.001);
  }
  const chord = s.notes.some((n, i) => i > 0 && Math.abs(n.start - s.notes[i - 1].start) < 1e-6 && n.k !== s.notes[i - 1].k);
  assert.ok(chord, 'almeno un accordo simultaneo');
});

test('mini-tokenizzatore XML: entità, commenti, self-closing', () => {
  const r = parseXML('<?xml version="1.0"?><!DOCTYPE a><a x="1&amp;2"><!--c--><b>ti&gt;p</b><b/></a>');
  assert.equal(r.t, 'a');
  assert.equal(r.a.x, '1&2');
  assert.equal(r.c.filter(e => typeof e === 'object' && e.t === 'b').length, 2);
  assert.equal(r.c.find(e => typeof e === 'object' && e.t === 'b').c[0], 'ti>p');
});

test('divisioni, tempo, accordi, legature e backup', () => {
  const xml = `<score-partwise><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1"><measure number="1"><attributes><divisions>4</divisions><staves>2</staves></attributes>
  <direction><sound tempo="60"/></direction>
  <note><pitch><step>C</step><octave>4</octave></pitch><duration>8</duration><staff>1</staff><voice>1</voice></note>
  <note><pitch><step>E</step><octave>4</octave></pitch><duration>8</duration><staff>1</staff><voice>1</voice><chord/></note>
  <note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration><staff>1</staff><voice>1</voice><tie type="start"/></note>
  <note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration><staff>1</staff><voice>1</voice><tie type="stop"/></note>
  <backup><duration>16</duration></backup>
  <note><pitch><step>G</step><octave>2</octave></pitch><duration>16</duration><staff>2</staff><voice>5</voice></note>
  </measure></part></score-partwise>`;
  const s = parseMusicXml(xml);
  const C = s.notes.find(n => n.k === 60), E = s.notes.find(n => n.k === 64), Fs = s.notes.filter(n => n.k === 66), G = s.notes.find(n => n.k === 43);
  assert.ok(C && E && G);
  assert.equal(Fs.length, 1, 'la nota legata non viene ribattuta');
  assert.ok(Math.abs(C.start) < 1e-6 && Math.abs(C.end - 2) < 0.01, '60 bpm: due quarti = 2 s');
  assert.equal(E.start, C.start, 'accordo: stesso attacco');
  assert.ok(Math.abs(Fs[0].start - 2) < 0.01 && Math.abs(Fs[0].end - 4) < 0.01, 'la nota legata dura quanto le due insieme');
  assert.notEqual(G.ti, C.ti, 'mano sinistra su traccia propria');
  assert.equal(Fs[0].alt, 1, 'alterazione esposta per lo spartito');
});

test('transpose cromatico applicato', () => {
  const xml = `<score-partwise><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1"><measure number="1"><attributes><divisions>1</divisions><transpose><chromatic>2</chromatic></transpose></attributes>
  <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note>
  </measure></part></score-partwise>`;
  const s = parseMusicXml(xml);
  assert.equal(s.notes[0].k, 62);
});

test('.mxl compresso: container.xml → partitura identica al .musicxml', async () => {
  const b = readFileSync(new URL('./bach-bwv772.mxl', import.meta.url));
  const text = await unzipMxl(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  const ref = readFileSync(new URL('./bach-bwv772.musicxml', import.meta.url), 'utf8');
  assert.equal(text, ref);
  assert.equal(parseMusicXml(text).notes.length, parseMusicXml(ref).notes.length);
  await assert.rejects(unzipMxl(new ArrayBuffer(64)), /not a ZIP/);
});

test('legatura su tre note: un solo attacco, durata intera; battute e movimenti', () => {
  const nt = (tie) => `<note><pitch><step>C</step><octave>4</octave></pitch><duration>3</duration>${tie}</note>`;
  const xml = `<score-partwise><part-list><score-part id="P1"/></part-list><part id="P1">
  <measure number="0"><attributes><divisions>1</divisions><key><fifths>-3</fifths></key><time><beats>3</beats><beat-type>4</beat-type></time></attributes>
  <direction><sound tempo="60"/></direction><note><rest/><duration>1</duration></note></measure>
  <measure number="1">${nt('<tie type="start"/>')}</measure>
  <measure number="2">${nt('<tie type="stop"/><tie type="start"/>')}</measure>
  <measure number="3">${nt('<tie type="stop"/>')}</measure></part></score-partwise>`;
  const s = parseMusicXml(xml);
  assert.equal(s.notes.length, 1);
  assert.ok(Math.abs(s.notes[0].start - 1) < 1e-6 && Math.abs(s.notes[0].end - 10) < 0.01, `${s.notes[0].start}–${s.notes[0].end}`);
  assert.equal(s.keys[0].fifths, -3);
  assert.deepEqual(s.grid.slice(0, 5).map(b => [b.t, b.bar, b.beat]), [[0, 0, 2], [1, 1, 0], [2, 1, 1], [3, 1, 2], [4, 2, 0]], 'levare contato dalla fine');
});
