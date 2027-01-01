import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseMusicXml, parseXML, unzipMxl } from '../js/xml.js';
import { isPlain } from '../js/express.js';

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

// segni d'espressione, nella struttura vera di MusicXML (<direction-type>, <notations>)
const page = (body) => parseMusicXml(`<score-partwise><part-list><score-part id="P1"/></part-list><part id="P1"><measure number="1">
  <attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
  <direction><sound tempo="60"/></direction>${body}</measure></part></score-partwise>`);
const nota = (step, d = 2, x = '', attr = '') => `<note${attr}><pitch><step>${step}</step><octave>4</octave></pitch>${d ? `<duration>${d}</duration>` : ''}<voice>1</voice>${x}</note>`;
const segno = (x, staff = '') => `<direction><direction-type>${x}</direction-type>${staff}</direction>`;
const art = (x) => `<notations><articulations><${x}/></articulations></notations>`;

test('dinamiche: segni, forcella, sforzato, accento, velocità propria', () => {
  const s = page(segno('<dynamics><p/></dynamics>') + nota('C') + segno('<wedge type="crescendo"/>') + nota('D') + nota('E') + segno('<wedge type="stop"/>') + segno('<dynamics><f/></dynamics>') + nota('F'));
  assert.deepEqual(s.notes.map(n => n.v), [58, 58, 79, 100]);
  assert.equal(s.score.marked, true);
  const t = page(nota('C') + segno('<dynamics><sfz/></dynamics>') + nota('D') + nota('E', 2, art('accent')) + nota('F', 2, '', ' dynamics="50"'));
  assert.deepEqual(t.notes.map(n => n.v), [84, 102, 96, 45]);
  assert.equal(page(nota('C')).score.marked, false);
});

test('dinamica nella sua posizione anche se scritta prima delle note dell\'altro rigo', () => {
  const s = page(nota('C', 4, '<staff>1</staff>') + segno('<dynamics><ff/></dynamics>') + nota('D', 4, '<staff>1</staff>') + '<backup><duration>8</duration></backup>' +
    nota('E', 4, '<staff>2</staff>') + nota('F', 4, '<staff>2</staff>'));
  assert.deepEqual(s.notes.map(n => n.v), [84, 84, 114, 114]);
});

test('staccato, corona e acciaccature', () => {
  const s = page(nota('C', 2, art('staccato')) + nota('D') + nota('E', 0, '<grace/>') + nota('F') + nota('G', 2, '<notations><fermata/></notations>'));
  const [C, D, E, F, G] = s.notes;
  assert.ok(Math.abs(C.end - 0.5) < 1e-6 && C.short && C.quarters === 1, 'metà durata, ma scritta come un quarto');
  assert.ok(E.grace === 1 && Math.abs(E.start - 1.91) < 1e-6 && Math.abs(E.end - 2) < 0.01, `acciaccatura prima del battito: ${E.start}`);
  assert.ok(Math.abs(F.start - 2) < 1e-6 && Math.abs(D.start - 1) < 1e-6, 'le altre note non si spostano');
  assert.ok(Math.abs(G.end - G.start - 1.75) < 1e-6 && G.quarters === 1, 'corona: 75% in più');
  const t = page(nota('E', 0, '<grace/>') + nota('F'));
  assert.ok(t.notes[0].start === 0 && Math.abs(t.notes[1].start - 0.09) < 1e-6, 'all\'inizio del brano non si va sotto zero');
});

test('brano di apertura: ritornelli per esteso, dinamiche scritte, interpretabile', async () => {
  const b = readFileSync(new URL('../demo/grande-valse-brillante.mxl', import.meta.url));
  const s = parseMusicXml(await unzipMxl(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)));
  assert.equal(s.grid.at(-1).bar, 387);
  assert.equal(s.notes.length, 4432);
  assert.ok(s.score.marked && isPlain(s) && !s.controls.some(c => c.cc === 64), 'pedale automatico ed Expression devono potersi applicare');
  assert.match(`${s.score.composer} ${s.score.title}`, /Chopin.*Op\. 18/);
});

// Una battuta per elemento, ognuna con una nota sola (Do4 = battuta 1, poi per semitoni): si legge l'ordine in cui suonano.
// Segni: |: e :| ritornello, [1 e ] finale, tempo=…, oppure i nomi di <sound> (fine, segno, tocoda, coda, dacapo, dalsegno).
const STEPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const brano = (bars) => parseMusicXml(`<score-partwise><part-list><score-part id="P1"/></part-list><part id="P1">${bars.map((b, i) => {
  const w = b.split(' '), no = w.find(x => x.startsWith('no='))?.slice(3) ?? i + 1, num = w.find(x => x[0] === '[')?.slice(1).replace(/_/g, ' ');
  const snd = w.filter(x => /^(fine|segno|tocoda|coda|dacapo|dalsegno)$/.test(x)).map(x => `<direction><sound ${x}="${x === 'dacapo' ? 'yes' : 'x'}"/></direction>`).join('');
  const t = w.find(x => x.startsWith('tempo='))?.slice(6), s = STEPS[i % 12];
  return `<measure number="${no}">${i ? '' : '<attributes><divisions>1</divisions></attributes><sound tempo="240"/>'}${t ? `<sound tempo="${t}"/>` : ''}
    <barline location="left">${num ? `<ending number="${num}" type="start"/>` : ''}${w.includes('|:') ? '<repeat direction="forward"/>' : ''}</barline>
    <note><pitch><step>${s[0]}</step>${s[1] ? '<alter>1</alter>' : ''}<octave>${4 + Math.floor(i / 12)}</octave></pitch><duration>4</duration></note>${snd}
    <barline location="right">${w.includes(']') ? '<ending number="' + (num ?? '') + '" type="stop"/>' : ''}${w.includes(':|') ? '<repeat direction="backward"/>' : ''}</barline></measure>`;
}).join('')}</part></score-partwise>`);
const giro = (...bars) => brano(bars).notes.map(n => n.k - 59).join(' ');

test('ritornelli e finali svolti nell\'ordine giusto', () => {
  assert.equal(giro('', '|:', ':|', ''), '1 2 3 2 3 4');
  assert.equal(giro('', ':|', '', ':|'), '1 2 1 2 3 4 3 4', 'senza segno d\'inizio si riparte dopo il ritornello precedente');
  assert.equal(giro('|:', '[1 ] :|', '[2 ]', ''), '1 2 1 3 4');
  assert.equal(giro('|:', '[1 ] :|', '', ''), '1 2 1 3 4', 'solo «1.»: la seconda volta si salta');
  assert.equal(giro('|:', '[1,_3 ] :|', '[2,_4 ] :|', ''), '1 2 1 3 1 2 1 3 4');
  assert.equal(giro('|:', '[1 ] :|', '[2 ] |:', ':|', ''), '1 2 1 3 4 3 4 5', 'seconda volta che apre un altro ritornello');
  assert.equal(giro('', '', 'no=1', ':|'), '1 2 3 4 3 4', 'la numerazione che riparte è un altro movimento');
});

test('segni imprecisi: nessuna battuta persa', () => {
  assert.equal(giro('|:', '[1 ]', ':|', '[2 ]', ''), '1 2 3 1 4 5', 'parentesi più corta della prima volta');
  assert.equal(giro('|:', '[1 ]', '[2 ] :|', ''), '1 2 1 3 4', 'ritornello scritto solo sulla seconda volta');
  assert.equal(giro('', '[1 ]', '[2 ]', ''), '1 2 3 4', 'finali senza ritornello');
  assert.equal(giro('[7 ', '] :|', ''), '1 2 1 2 3', 'numero senza senso');
  assert.equal(giro('|:', '[1 ] :|', '[2 ', '', ']', '[1 ] :|', '[2 ]'), '1 2 1 3 4 5 6 4 5 7', 'seconda volta tirata fino alla sezione dopo');
});

test('pausa finale assurda: la battuta torna della sua misura', () => {
  const s = page(nota('C') + '<note><rest/><duration>2002</duration><voice>1</voice></note></measure><measure number="2">' + nota('D'));
  assert.equal(s.notes[1].start, 4);
});

test('D.C., D.S., Coda e Fine', () => {
  assert.equal(giro('|:', ':| fine', '|:', ':| dacapo'), '1 2 1 2 3 4 3 4 1 2', 'alla ripresa niente ritornelli, fino al Fine');
  assert.equal(giro('|:', '[1 ] :|', '[2 ] fine', 'dacapo'), '1 2 1 3 4 1 3', 'alla ripresa l\'ultimo finale');
  assert.equal(giro('', 'segno', 'tocoda', 'dalsegno', 'coda', ''), '1 2 3 4 2 3 5 6');
  assert.equal(giro('', 'fine', 'dacapo', 'dacapo'), '1 2 3 1 2 4 1 2', 'rondò: dopo il Fine si va avanti');
  assert.equal(giro('', 'dacapo', ''), '1 2 1 2 3', 'senza Fine si riprende tutto una volta');
  assert.equal(giro('', 'dalsegno', ''), '1 2 3', 'segno assente: il rimando non vale');
});

test('alla ripresa tornano tempo, tonalità e dinamica scritti in quel punto', () => {
  const s = brano(['|:', 'tempo=120 :|', '']);
  assert.deepEqual(s.notes.map(n => +n.start.toFixed(3)), [0, 1, 3, 4, 6]);
  assert.deepEqual(s.grid.filter(g => !g.beat).map(g => g.bar), [1, 2, 3, 4, 5], 'battute contate come si suonano');
  const key = (f) => `<attributes><key><fifths>${f}</fifths></key></attributes>`, rep = (d) => `<barline><repeat direction="${d}"/></barline>`;
  const k = page(key(2) + segno('<dynamics><p/></dynamics>') + nota('C') + '</measure><measure number="2">' + key(-1) + segno('<dynamics><f/></dynamics>') + nota('D') + rep('backward'));
  assert.deepEqual(k.keys.map(x => [x.t, x.fifths]), [[0, 2], [1, -1], [2, 2], [3, -1]]);
  assert.deepEqual(k.notes.map(n => n.v), [58, 100, 58, 100]);
});

test('ritornello: legature e acciaccature a cavallo del segno', () => {
  const tie = (...t) => t.map(x => `<tie type="${x}"/>`).join(''), m = '</measure><measure>', end = (n, t, r = '') => `<barline><ending number="${n}" type="${t}"/>${r}</barline>`;
  const s = page(nota('C') + nota('D', 4, tie('start')) + m + end(1, 'start') + nota('D', 4, tie('stop')) + end(1, 'stop', '<repeat direction="backward"/>') +
    m + end(2, 'start') + nota('D', 4, tie('stop')) + nota('E') + end(2, 'stop'));
  assert.deepEqual(s.notes.map(n => [n.k, n.start, Math.round(n.end - n.start)]), [[60, 0, 1], [62, 1, 4], [60, 5, 1], [62, 6, 4], [64, 10, 1]], 'legata alla prima e alla seconda volta');
  const g = page(nota('C') + nota('D') + nota('E', 0, '<grace/>') + '<barline><repeat direction="backward"/></barline>' + m + nota('F'));
  assert.deepEqual(g.notes.filter(n => n.grace).map(n => Math.round(n.end)), [2, 4], 'prima della nota che segue davvero');
});
