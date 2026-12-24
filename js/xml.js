// Parser MusicXML (score-partwise 3.x/4.0) → stesso oggetto "song" di js/midi.js.
// Mini-tokenizzatore XML autonomo (niente DOMParser): funziona sia nel browser sia in
// node, così i test girano senza dipendenze. Supporta: divisions anche in corso d'opera,
// battute, righi/voci, accordi (<chord/>), legature (<tie>), pause, backup/forward,
// note di grazia (ignorate), <sound tempo>, <dynamics> come velocità di default quando
// il file non contiene <velocity>, <transpose> cromatico, <part-name>.

import { finalize } from './midi.js?v=64';
import { gridOf } from './beats.js?v=1';

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const DYN = { pianississimo: 24, pianissimo: 32, 'ppp': 32, pp: 44, p: 58, mp: 70, mf: 84, f: 100, 'sfz': 106, ff: 114, fff: 124, 'forte-piano': 80 };

// ---------- tokenizzatore XML minimale ----------
function decodeEnt(s) {
  return s.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (m, e) => {
    if (e[0] === '#') return String.fromCodePoint(parseInt(e[1] === 'x' ? e.slice(2) : e.slice(1), e[1] === 'x' ? 16 : 10));
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    return named[e] ?? m;
  });
}

export function parseXML(text) {
  text = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<!DOCTYPE[^>]*>/gi, '').replace(/<\?[^>]*\?>/g, '');
  const root = { t: '#root', a: {}, c: [] };
  const stack = [root];
  let i = 0;
  while (i < text.length) {
    const lt = text.indexOf('<', i);
    if (lt < 0) break;
    if (lt > i) { const s = text.slice(i, lt).trim(); if (s) stack[stack.length - 1].c.push(decodeEnt(s)); }
    const gt = text.indexOf('>', lt);
    if (gt < 0) throw new Error('Invalid XML: unclosed tag');
    const body = text.slice(lt + 1, gt);
    if (body[0] === '/') stack.pop();
    else {
      const self = body.endsWith('/');
      const b = self ? body.slice(0, -1) : body;
      const m = /^([\w:.\-]+)((?:\s+[\w:.\-]+\s*=\s*"[^"]*")*)\s*$/.exec(b.trim());
      if (!m) throw new Error('Invalid XML: <' + b.slice(0, 40));
      const el = { t: m[1], a: {}, c: [] };
      for (const am of (m[2] || '').matchAll(/([\w:.\-]+)\s*=\s*"([^"]*)"/g)) el.a[am[1]] = decodeEnt(am[2]);
      stack[stack.length - 1].c.push(el);
      if (!self) stack.push(el);
    }
    i = gt + 1;
  }
  return root.c.find(e => e.t && e.t !== '#text');
}

const tag = (el, name) => el && el.c.find(e => typeof e === 'object' && e.t === name);
const kids = (el, name) => el.c.filter(e => typeof e === 'object' && (name == null || e.t === name));
const txt = (el) => (el == null ? '' : typeof el === 'string' ? el : el.c.join(''));
const num = (el, d = 0) => { const s = txt(el); const v = parseFloat(s); return Number.isFinite(v) ? v : d; };

// ---------- .mxl (MusicXML compresso) ----------
// Un .mxl è uno ZIP: META-INF/container.xml indica la partitura. Si legge la directory
// centrale (dimensioni affidabili anche con data descriptor) e si decomprime con
// DecompressionStream nativo: niente librerie, niente CDN.
export async function unzipMxl(buf) {
  const b = new Uint8Array(buf), dv = new DataView(buf);
  let e = b.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('Invalid .mxl file (not a ZIP archive)');
  const files = new Map();
  for (let p = dv.getUint32(e + 16, true), n = dv.getUint16(e + 10, true); n--;) {
    const nl = dv.getUint16(p + 28, true);
    files.set(new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl)),
      { method: dv.getUint16(p + 10, true), size: dv.getUint32(p + 20, true), off: dv.getUint32(p + 42, true) });
    p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  const read = async (name) => {
    const f = files.get(name);
    if (!f) return null;
    const start = f.off + 30 + dv.getUint16(f.off + 26, true) + dv.getUint16(f.off + 28, true);
    const data = b.subarray(start, start + f.size);
    if (f.method === 0) return new TextDecoder().decode(data);
    if (f.method !== 8) throw new Error(`Unsupported .mxl compression (method ${f.method})`);
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
  };
  const cont = await read('META-INF/container.xml');
  const rf = cont && cont.match(/<rootfile\b[^>]*\bfull-path="([^"]+)"/);
  const path = rf ? decodeEnt(rf[1]) : [...files.keys()].find(k => /\.(xml|musicxml)$/i.test(k) && !k.startsWith('META-INF/'));
  const text = path && await read(path);
  if (!text) throw new Error('No score found in the .mxl file');
  return text;
}

// ---------- partwise → song ----------
export function parseMusicXml(text) {
  const root = parseXML(text);
  if (!root || root.t !== 'score-partwise') throw new Error('Unrecognised MusicXML (score-partwise only)');
  const pl = tag(root, 'part-list');
  const names = new Map();
  if (pl) for (const ip of kids(pl, 'score-instrument')) {
    const nm = tag(ip, 'instrument-name');
    if (nm) names.set(ip.a.idRef, txt(nm).replace(/\s*\(.*\)\s*$/, ''));
  }
  const partNames = new Map();
  if (pl) for (const p of kids(pl, 'part')) { const pn = tag(p, 'part-name'); if (pn) partNames.set(p.a.id, txt(pn)); }
  const title = tag(root, 'movement-title') ? txt(tag(root, 'movement-title'))
    : (tag(tag(root, 'work'), 'work-title') ? txt(tag(tag(root, 'work'), 'work-title')) : null);
  const composer = kids(tag(root, 'identification') || { c: [] }, 'creator').find(c => c.a.type === 'composer');

  const qnotes = [];                 // {q0,q1,midi,v,tr,staff,acc,ti}
  const tempos = [{ q: 0, bpm: 120 }];
  const trackDefs = [], bars = [], keySig = [];

  kids(root, 'part').forEach((pe, pi) => {
    let num4 = 4, den4 = 4, divisions = 1, transpose = 0, dynV = 84, staves = 1, maxStaffSeen = 1;
    const measures = kids(pe, 'measure');
    let base = 0;                     // quarter assoluti all'inizio della battuta
    const open = new Map();           // chiave rigo*256+midi → nota da legare
    for (const me of measures) {
      let pos = 0, chordAt = 0, len = 0;
      for (const e of kids(me)) {
        if (e.t === 'attributes') {
          const d = tag(e, 'divisions'); if (d) divisions = num(d, divisions);
          const tm = tag(e, 'time'), ky = tag(e, 'key');
          if (tm && tag(tm, 'beats')) { num4 = txt(tag(tm, 'beats')).split('+').reduce((a, b) => a + (+b || 0), 0) || 4; den4 = num(tag(tm, 'beat-type'), 4) || 4; }
          if (ky && tag(ky, 'fifths') && !pi) keySig.push({ q: base + pos, fifths: Math.max(-7, Math.min(7, num(tag(ky, 'fifths'), 0))) });
          const st = tag(e, 'staves'); if (st) staves = Math.max(staves, num(st, 1));
          const tr = tag(e, 'transpose');
          if (tr && tag(tr, 'chromatic') != null) transpose = num(tag(tr, 'chromatic'), 0);
        } else if (e.t === 'direction') {
          const dyn = tag(e, 'dynamics');
          if (dyn) for (const el of dyn.c) if (typeof el === 'object' && DYN[el.t] != null) dynV = DYN[el.t];
          const snd = tag(e, 'sound');
          if (snd && snd.a.tempo) tempos.push({ q: base + pos, bpm: +snd.a.tempo });
        } else if (e.t === 'sound' && e.a.tempo) tempos.push({ q: base + pos, bpm: +e.a.tempo });
        else if (e.t === 'backup') pos -= num(tag(e, 'duration')) / divisions;
        else if (e.t === 'forward') pos += num(tag(e, 'duration')) / divisions;
        else if (e.t === 'note') {
          const isChord = !!tag(e, 'chord');
          if (tag(e, 'grace')) continue;
          const rest = !!tag(e, 'rest');
          const d = num(tag(e, 'duration'), divisions / 4) / divisions;
          const staff = Math.max(1, num(tag(e, 'staff'), 1));
          maxStaffSeen = Math.max(maxStaffSeen, staff);
          const start = isChord ? chordAt : base + pos;
          if (!isChord) { chordAt = base + pos; pos += d; len = Math.max(len, pos); }
          const end = (isChord ? base + pos : start + d);
          if (rest) continue;
          const p = tag(e, 'pitch');
          if (!p) continue;
          const step = txt(tag(p, 'step'));
          const alt = Math.round(num(tag(p, 'alter'), 0));
          const oct = Math.round(num(tag(p, 'octave'), 4));
          let midi = (oct + 1) * 12 + PC[step] + alt + transpose;
          while (midi < 21) midi += 12;
          while (midi > 108) midi -= 12;
          const v = tag(e, 'velocity') != null ? Math.max(1, Math.min(127, Math.round(num(tag(e, 'velocity'), 84)))) : dynV;
          const key = staff * 256 + midi;
          const tieEnds = kids(e, 'tie').some(t => t.a.type === 'stop' || t.a.type === 'both');
          const tieStarts = kids(e, 'tie').some(t => t.a.type === 'start' || t.a.type === 'both');
          // legatura di valore: la prima nota dura fino alla fine di questa, senza ribattuta (anche se cambia rigo)
          const from = tieEnds && [key, key - 256, key + 256].find(q => open.has(q) && Math.abs(open.get(q).q1 - start) < 1e-3);
          if (from) {
            const n = open.get(from);
            n.q1 = Math.max(n.q1, end); open.delete(from);
            if (tieStarts) open.set(key, n);
            continue;
          }
          const n = { q0: start, q1: end, midi, v, tr: pi, staff, alt: transpose % 12 ? undefined : Math.max(-2, Math.min(2, alt)) };   // strumento traspositore: grafia da ricalcolare
          qnotes.push(n);
          if (tieStarts) open.set(key, n);
        }
      }
      len = Math.max(len, pos);
      if (!pi && len > 0) bars.push({ q: base, len, num: num4, den: den4, no: parseInt(me.a.number) || (me.a.number === '0' ? 0 : bars.length + 1) });
      base += len;
    }
    trackDefs.push({ pi, staves: maxStaffSeen, name: partNames.get(pe.a.id) || names.get(pe.a.idRef) || (kids(pl, 'score-part').length > 1 ? `Part ${pi + 1}` : 'Piano') });
  });

  // mappa dei tempi quarter → secondi
  tempos.sort((a, b) => a.q - b.q);
  const secAt = (q) => {
    let t = 0, lastQ = 0, bpm = 120;
    for (const tp of tempos) {
      if (tp.q >= q) break;
      t += (tp.q - lastQ) * 60 / bpm; lastQ = tp.q; bpm = tp.bpm;
    }
    return t + (q - lastQ) * 60 / bpm;
  };

  // tracce: una per rigo quando la parte ne ha due (mano destra / sinistra)
  const tracks = [];
  const trOf = new Map();
  for (const td of trackDefs) {
    const n = td.staves > 1 ? 2 : 1;
    for (let s = 0; s < n; s++) {
      tracks.push({ id: tracks.length, name: td.name + (n === 2 ? (s ? ' · left hand' : ' · right hand') : '') });
      trOf.set(td.pi + ':' + (s + 1), tracks.length - 1);
    }
    if (n === 1) trOf.set(td.pi + ':0', tracks.length - 1);
  }
  const notes = [];
  for (const n of qnotes) {
    const staff = trackDefs[n.tr].staves > 1 ? Math.max(1, Math.min(2, n.staff)) : 1;
    const ti = trOf.get(n.tr + ':' + staff);
    notes.push({ k: n.midi, v: n.v, start: secAt(n.q0), end: Math.max(secAt(n.q0) + 0.05, secAt(n.q1)), tr: ti, ch: staff - 1, staff, alt: n.alt });
  }
  const song = finalize(notes, [], tracks, 0, keySig.map(k => ({ t: secAt(k.q), fifths: k.fifths })));
  if (bars.length) song.grid = gridOf(bars, secAt);
  song.score = { staves: trackDefs.some(t => t.staves > 1) ? 2 : 1, title: title || null, composer: composer ? txt(composer) : null };
  song.raw = [];
  return song;
}
