// Parser MusicXML (score-partwise 3.x/4.0) → stesso oggetto "song" di js/midi.js.
// Mini-tokenizzatore XML autonomo (niente DOMParser): funziona sia nel browser sia in
// node, così i test girano senza dipendenze. Supporta: divisions anche in corso d'opera,
// battute, righi/voci, accordi (<chord/>), legature (<tie>), pause, backup/forward,
// acciaccature, <sound tempo>, <transpose> cromatico, <part-name>. Segni d'espressione:
// dinamiche e forcelle (o la velocità propria della nota, se c'è), sforzati, accenti, staccato, corone.

import { finalize } from './midi.js?v=64';
import { gridOf } from './beats.js?v=1';

const PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const DYN = { pppp: 24, ppp: 32, pp: 44, p: 58, mp: 70, mf: 84, f: 100, ff: 114, fff: 124, ffff: 127 };
const SFORZ = new Set(['sf', 'sfz', 'sffz', 'fz', 'rf', 'rfz']);      // valgono per un solo attacco
const SHORT = { staccato: 0.5, staccatissimo: 0.3, spiccato: 0.3 };  // quota di durata che resta
const GRACE = 0.09;                                                  // secondi di un'acciaccatura
const vel = (v) => Math.max(1, Math.min(127, Math.round(v)));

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

// Livello scritto in ogni punto di un rigo. marks: [{q, v, staff}] (staff 0 = tutta la parte); wedges: [{q0, q1, dir, staff}].
// Un segno vale per tutta la parte, a meno che l'altro rigo ne abbia uno suo nello stesso punto.
function dynamicsOf(marks, wedges, staff) {
  const mine = (list, q) => list.filter(m => !m.staff || m.staff === staff || !list.some(o => o.staff === staff && o[q] === m[q]));
  const pts = mine(marks, 'q').sort((a, b) => a.q - b.q);
  const at = (q) => {
    let m = null;
    for (const p of pts) { if (p.q > q + 1e-6) break; m = p; }
    return !m ? DYN.mf : m.to == null ? m.v : m.v + (m.to - m.v) * Math.min(1, (q - m.q) / (m.q1 - m.q));
  };
  for (const w of mine(wedges, 'q0').sort((a, b) => a.q0 - b.q0)) {
    if (w.q1 <= w.q0) continue;
    const v = at(w.q0), next = pts.find(p => p.q >= w.q1 - 0.01 && p.q <= w.q1 + 1);   // la forcella porta al segno che la segue
    const to = next && Math.sign(next.v - v) === w.dir ? next.v : Math.max(DYN.ppp, Math.min(DYN.fff, v + 16 * w.dir));
    pts.push({ q: w.q0, v, to, q1: w.q1 });
    if (!next) pts.push({ q: w.q1, v: to });
    pts.sort((a, b) => a.q - b.q);
  }
  return at;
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
  const holds = [];                  // corone: {q0, q1}
  let marked = false;                // il file ha dinamiche scritte

  kids(root, 'part').forEach((pe, pi) => {
    let num4 = 4, den4 = 4, divisions = 1, transpose = 0, staves = 1, maxStaffSeen = 1;
    const measures = kids(pe, 'measure');
    let base = 0;                     // quarter assoluti all'inizio della battuta
    const open = new Map();           // chiave rigo*256+midi → nota da legare
    const first = qnotes.length, marks = [], wedges = [], wOpen = new Map(), sforz = [];
    const graces = new Map(), lastOn = new Map();                      // per voce: acciaccature in attesa della nota, ultimo attacco
    const pitchOf = (e) => {
      const p = tag(e, 'pitch');
      if (!p) return null;
      const alt = Math.round(num(tag(p, 'alter'), 0));
      let midi = (Math.round(num(tag(p, 'octave'), 4)) + 1) * 12 + PC[txt(tag(p, 'step'))] + alt + transpose;
      while (midi < 21) midi += 12;
      while (midi > 108) midi -= 12;
      return { midi, alt: transpose % 12 ? undefined : Math.max(-2, Math.min(2, alt)) };   // strumento traspositore: grafia da ricalcolare
    };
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
          const q = base + pos, on = num(tag(e, 'staff'), 0);
          for (const dt of kids(e, 'direction-type')) {
            for (const { t } of kids(dt, 'dynamics').flatMap(d => kids(d))) {
              if (SFORZ.has(t)) sforz.push({ q, staff: on });
              else if (t === 'fp' || t === 'sfp') marks.push({ q, v: DYN.f, staff: on }, { q: q + 0.01, v: DYN.p, staff: on });
              else if (DYN[t]) marks.push({ q, v: DYN[t], staff: on });
            }
            for (const w of kids(dt, 'wedge')) {
              const id = w.a.number ?? '1', dir = { crescendo: 1, diminuendo: -1 }[w.a.type], o = wOpen.get(id);
              if (dir) wOpen.set(id, { q0: q, dir, staff: on });
              else if (w.a.type === 'stop' && o) { wedges.push({ ...o, q1: q }); wOpen.delete(id); }
            }
          }
          const snd = tag(e, 'sound');
          if (snd && snd.a.tempo) tempos.push({ q: base + pos, bpm: +snd.a.tempo });
        } else if (e.t === 'sound' && e.a.tempo) tempos.push({ q: base + pos, bpm: +e.a.tempo });
        else if (e.t === 'backup') pos -= num(tag(e, 'duration')) / divisions;
        else if (e.t === 'forward') pos += num(tag(e, 'duration')) / divisions;
        else if (e.t === 'note') {
          const isChord = !!tag(e, 'chord');
          const voice = txt(tag(e, 'voice')), signs = kids(e, 'notations'), arts = signs.flatMap(x => kids(x, 'articulations')).flatMap(x => kids(x)).map(x => x.t);
          if (tag(e, 'grace')) {
            const p = pitchOf(e), g = graces.get(voice) ?? graces.set(voice, []).get(voice);
            if (p) { if (isChord && g.length) g[g.length - 1].push(p); else g.push([p]); }
            continue;
          }
          const rest = !!tag(e, 'rest');
          const d = num(tag(e, 'duration'), divisions / 4) / divisions;
          const staff = Math.max(1, num(tag(e, 'staff'), 1));
          maxStaffSeen = Math.max(maxStaffSeen, staff);
          const start = isChord ? chordAt : base + pos;
          if (!isChord) { chordAt = base + pos; pos += d; len = Math.max(len, pos); }
          const end = (isChord ? base + pos : start + d);
          if (end > start && signs.some(x => tag(x, 'fermata'))) holds.push({ q0: start, q1: end });
          if (!isChord) {
            const g = graces.get(voice) ?? [];                         // prima del battito, subito prima della nota
            g.forEach((ch, i) => { for (const p of ch) qnotes.push({ ...p, q0: start, q1: start, tr: pi, staff, grace: g.length - i, of: g.length, prev: lastOn.get(voice) }); });
            graces.delete(voice); lastOn.set(voice, start);
          }
          if (rest) continue;
          const p = pitchOf(e);
          if (!p) continue;
          const { midi, alt } = p;
          // velocità propria della nota: percentuale di 90 (MusicXML), altrimenti decide la dinamica scritta
          const own = tag(e, 'velocity') != null ? num(tag(e, 'velocity'), 84) : e.a.dynamics != null ? 0.9 * parseFloat(e.a.dynamics) : NaN;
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
          const n = { q0: start, q1: end, midi, own, tr: pi, staff, alt,
            accent: arts.includes('strong-accent') ? 18 : arts.includes('accent') ? 12 : 0,
            short: tieStarts ? undefined : SHORT[arts.find(a => SHORT[a])] };
          qnotes.push(n);
          if (tieStarts) open.set(key, n);
        }
      }
      len = Math.max(len, pos);
      if (!pi && len > 0) bars.push({ q: base, len, num: num4, den: den4, no: parseInt(me.a.number) || (me.a.number === '0' ? 0 : bars.length + 1) });
      base += len;
    }
    const level = new Map();
    for (const n of qnotes.slice(first)) {
      if (!level.has(n.staff)) level.set(n.staff, dynamicsOf(marks, wedges, n.staff));
      const hit = !n.grace && sforz.some(s => Math.abs(s.q - n.q0) < 1e-3 && (!s.staff || s.staff === n.staff)) ? 18 : 0;
      n.v = vel((n.own > 0 ? n.own : level.get(n.staff)(n.q0)) + Math.max(hit, n.accent || 0) - (n.grace ? 8 : 0));
    }
    marked ||= marks.length + wedges.length > 0;
    trackDefs.push({ pi, staves: maxStaffSeen, name: partNames.get(pe.a.id) || names.get(pe.a.idRef) || (kids(pl, 'score-part').length > 1 ? `Part ${pi + 1}` : 'Piano') });
  });

  // mappa dei tempi quarter → secondi
  tempos.sort((a, b) => a.q - b.q);
  const plainAt = (q) => {
    let t = 0, lastQ = 0, bpm = 120;
    for (const tp of tempos) {
      if (tp.q >= q) break;
      t += (tp.q - lastQ) * 60 / bpm; lastQ = tp.q; bpm = tp.bpm;
    }
    return t + (q - lastQ) * 60 / bpm;
  };
  // corona: l'ultima nota che la porta dura il 75% in più (al massimo 1,5 s); se più voci ce l'hanno insieme conta una volta
  const longer = [];
  for (const h of holds.sort((a, b) => a.q1 - b.q1 || b.q0 - a.q0)) {
    if (longer.length && h.q0 < longer[longer.length - 1].q1 - 1e-6) continue;
    longer.push({ ...h, x: Math.min(1.5, 0.75 * (plainAt(h.q1) - plainAt(h.q0))) });
  }
  let lead = 0;                      // acciaccature sulla prima nota: il brano comincia un attimo dopo
  const secAt = (q) => longer.reduce((t, h) => q > h.q0 ? t + h.x * Math.min(1, (q - h.q0) / (h.q1 - h.q0)) : t, plainAt(q) + lead);
  // un'acciaccatura non occupa più di metà del tempo dall'attacco precedente
  const graceLen = (n) => Math.min(GRACE, n.prev == null ? GRACE : 0.5 * (secAt(n.q0) - secAt(n.prev)) / n.of);
  for (const n of qnotes) if (n.grace) lead = Math.max(lead, lead - (secAt(n.q0) - n.grace * graceLen(n)));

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
    const note = { k: n.midi, v: n.v, start: secAt(n.q0), tr: ti, ch: staff - 1, staff, alt: n.alt };
    if (n.grace) {
      const d = graceLen(n);
      Object.assign(note, { start: note.start - n.grace * d, end: note.start - (n.grace - 1) * d, grace: n.grace });
    } else {
      note.quarters = n.q1 - n.q0;                                     // durata scritta, per lo spartito
      note.end = Math.max(note.start + 0.05, note.start + (secAt(n.q1) - note.start) * (n.short ?? 1));
      if (n.short) note.short = true;
    }
    notes.push(note);
  }
  const song = finalize(notes, [], tracks, 0, keySig.map(k => ({ t: secAt(k.q), fifths: k.fifths })));
  if (bars.length) song.grid = gridOf(bars, secAt);
  song.score = { staves: trackDefs.some(t => t.staves > 1) ? 2 : 1, title: title || null, composer: composer ? txt(composer) : null, marked };
  song.raw = [];
  return song;
}
