// Spartito scorrevole: doppio rigo con chiavi, armatura, stanghette e travature, sincronizzato con scoreNow().
// Lo spazio orizzontale è proporzionale al tempo. Le note attive prendono il colore della loro traccia.
// Clic = va lì; trascinamento e rotella scorrono la pagina, che dopo poco torna a seguire la musica.
import { beatAt, beatLen } from './beats.js?v=1';
import { toPlayed } from './express.js?v=3';

const LETTER = { 0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6 };
const diatonic = (k) => (Math.floor(k / 12) - 1) * 7 + LETTER[k % 12];   // solo tasti bianchi; C4 (MIDI 60) = 28
const ACCS = { 2: '𝄪', 1: '♯', 0: '♮', '-1': '♭', '-2': '𝄫' };
const BASE = [30, 18];                                     // riga più bassa: Mi4 (violino), Sol2 (basso)
const SHARPS = [38, 35, 39, 36, 33, 37, 34], FLATS = [34, 37, 33, 36, 32, 35, 31];   // posizioni in armatura
const ORDER = [3, 0, 4, 1, 5, 2, 6];                       // Fa Do Sol Re La Mi Si

// chiavi disegnate da noi: linea mediana (in interlinee, y verso l'alto) con lo spessore in ogni punto
const G_CLEF = [[.12, -.45, .1], [-.38, -.2, .2], [-.32, .45, .26], [.35, .75, .32], [1.02, .2, .42], [.85, -.65, .36], [.05, -1.05, .24], [-.95, -.72, .34], [-1.42, .2, .46], [-1.1, 1.3, .42], [-.2, 2.35, .36], [.5, 3.3, .36], [.52, 4.25, .28], [.18, 4.65, .14], [-.2, 4.1, .16], [-.22, 3.0, .17], [.05, 1.0, .16], [.38, -1.2, .16], [.46, -2.1, .16], [.12, -2.75, .16], [-.4, -2.72, .18]];
const F_CLEF = [[-.95, .05, .16], [-.72, .72, .16], [0, 1.0, .24], [.72, .62, .46], [.85, -.2, .5], [.45, -1.3, .36], [-.3, -2.2, .2], [-1.05, -2.8, .06]];
function brush(pts) {                                      // spline di Catmull-Rom ingrossata → contorno pieno
  const L = [], R = [], at = (i) => pts[Math.max(0, Math.min(pts.length - 1, i))];
  const mid = [];
  for (let i = 0; i < pts.length - 1; i++) for (let s = 0; s < 8; s++) {
    const u = s / 8, [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    mid.push([0, 1, 2].map(j => .5 * (2 * b[j] + (c[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u ** 3)));
  }
  mid.push(at(pts.length - 1));
  mid.forEach((p, i) => {
    const q = mid[Math.min(mid.length - 1, i + 1)], o = mid[Math.max(0, i - 1)];
    const dx = q[0] - o[0], dy = q[1] - o[1], n = Math.hypot(dx, dy) || 1, w = Math.max(.04, p[2]) / 2;
    L.push([p[0] - dy / n * w, p[1] + dx / n * w]); R.unshift([p[0] + dy / n * w, p[1] - dx / n * w]);
  });
  return [...L, ...R];
}
let SHAPES = null;
const shapes = () => SHAPES || (SHAPES = [brush(G_CLEF), brush(F_CLEF)]);

// Impaginazione: rigo, posizione, alterazione da scrivere, accordi e travature. Non dipende dalle misure del canvas.
// Valori e raggruppamenti vengono dal tempo scritto (s0, grid0), le posizioni in orizzontale da quello suonato (start, grid).
export function engrave(song) {
  const grid = song.grid0 || song.grid || [], keys = song.keys?.length ? song.keys : [{ t: 0, fifths: 0 }];
  const staves = song.score?.staves === 2;
  const keyAlt = (f, letter) => { const i = ORDER.indexOf(letter); return f > 0 ? +(i < f) : f < 0 ? -(6 - i < -f) : 0; };
  const chords = [[], []], mem = new Map();
  let ki = 0, bar = null;
  const items = song.notes.map((n) => {
    const pos = diatonic(n.k - n.alt);                     // la posizione è quella della nota scritta
    let st = staves && n.staff && !song.transpose ? n.staff - 1 : +(pos < 28);
    if (st === 0 && pos < 22 || st === 1 && pos > 34) st = +(pos < 28);   // cambio di chiave nell'originale: troppi tagli
    const s = n.s0 ?? n.start, e = n.e0 ?? n.end;
    while (ki + 1 < keys.length && keys[ki + 1].t <= s + .02) ki++;
    const g = beatAt(grid, s + .03), b = g < 0 ? null : grid[g].bar;
    if (b !== bar || b === null) { mem.clear(); bar = b; } // le alterazioni valgono fino alla stanghetta
    const id = st * 100 + pos, want = mem.get(id) ?? (keyAlt(keys[ki].fifths, ((pos % 7) + 7) % 7) || 0);
    const it = { n, st, pos, acc: n.alt === want ? null : n.alt, dur: n.grace ? .25 : n.quarters ?? (g < 0 ? 0 : (e - s) / beatLen(grid, g)) };
    mem.set(id, n.alt);
    const row = chords[st], last = row[row.length - 1];
    if (last && s - last.s < .035 && last.grace === n.grace) { last.items.push(it); last.lo = Math.min(last.lo, pos); last.hi = Math.max(last.hi, pos); last.dur = Math.min(last.dur, it.dur); }
    else row.push({ t: n.start, s, st, grace: n.grace, items: [it], lo: pos, hi: pos, dur: it.dur, beat: g, beams: 0, beam: null });
    return it;
  });
  chords.forEach((all, st) => {
    all.forEach((c, i) => {
      if (c.grace) { c.beat = -1; c.main = all.slice(i + 1, i + 12).find(m => !m.grace); }   // piccola, appoggiata alla sua nota
      const mid = BASE[st] + 4;
      c.up = (c.lo + c.hi) / 2 < mid;
      c.items.sort((a, b) => a.pos - b.pos);
      c.items.forEach((it, i) => { it.shift = i > 0 && it.pos - c.items[i - 1].pos === 1 && !c.items[i - 1].shift; });   // seconde affiancate
    });
    // travatura: gli attacchi brevi dello stesso movimento
    const row = all.filter(c => !c.grace);
    for (let i = 0; i < row.length;) {
      let j = i + 1;
      while (j < row.length && row[j].beat === row[i].beat && row[i].beat >= 0) j++;
      const grp = row.slice(i, j).filter(c => c.dur < 1.4), len =   // le note lunghe sotto un disegno rapido hanno il gambo loro
        row[i].beat >= 0 ? beatLen(grid, row[i].beat) : 0;
      if (grp.length < j - i) for (const c of row.slice(i, j)) if (c.dur >= 1.4 && grp.length > 1) c.up = false;
      if (grp.length > 1) {
        const end = grid[row[i].beat].t + len, up = grp.reduce((s, c) => s + (c.lo + c.hi) / 2 - BASE[st] - 4, 0) < 0;
        const beam = { up, ext: up ? Math.max(...grp.map(c => c.hi)) : Math.min(...grp.map(c => c.lo)), last: grp[grp.length - 1] };
        grp.forEach((c, q) => {
          const r = ((grp[q + 1]?.s ?? end) - c.s) / len;
          c.up = up; c.beam = beam; c.beams = r < .17 ? 3 : r < .36 ? 2 : 1; c.next = grp[q + 1] || null; c.prev = grp[q - 1] || null;
        });
      }
      i = j;
    }
  });
  // spazio per secondo: i valori più rapidi del brano devono restare leggibili
  const gaps = chords.map(r => r.filter(c => !c.grace)).flatMap(r => r.slice(1).map((c, i) => c.t - r[i].t)).filter(d => d > .04).sort((a, b) => a - b);
  const pps = Math.max(80, Math.min(230, 17 / (gaps[Math.floor(gaps.length * .15)] || .2)));
  return { items, chords, grid: song.grid || [], keys: keys.map(k => ({ ...k, t: toPlayed(song, k.t) })), pps };
}

export class ScoreView {
  constructor(cv) {
    this.cv = cv;
    this.g = cv.getContext('2d');
    this.pps = 96;
    this.t = 0; this.viewT = 0;
    this.follow = true;
    this.idle = 0;                                         // istante dell'ultimo scorrimento a mano
    cv.addEventListener('pointerdown', (e) => { this.p0 = e.clientX; this.v0 = this.viewT; this.moved = 0; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', (e) => {
      if (this.p0 == null) return;
      const dx = e.clientX - this.p0;
      this.moved = Math.max(this.moved, Math.abs(dx));
      if (this.moved > 6) this.scrollTo(this.v0 - dx / this.pps);        // il foglio segue il dito
    });
    cv.addEventListener('pointerup', (e) => {
      if (this.p0 != null && this.moved <= 6) this.onClick(e);
      this.p0 = null;
    });
    cv.addEventListener('pointercancel', () => { this.p0 = null; });
    cv.addEventListener('wheel', (e) => { this.scrollTo(this.viewT + (Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) / this.pps); e.preventDefault(); }, { passive: false });
    cv.addEventListener('dblclick', () => { this.follow = true; });
  }
  scrollTo(t) { this.follow = false; this.idle = performance.now(); this.viewT = Math.max(0, Math.min(this.song?.duration ?? 0, t)); }
  setSong(song) { this.song = song; this.e = engrave(song); this.pps = this.e.pps; this.follow = true; }
  timeAt(x) { return this.viewT + (x - this.headX()) / this.pps; }
  onClick(e) {
    const r = this.cv.getBoundingClientRect();
    const t = this.timeAt(e.clientX - r.left);
    if (this.onSeek && t >= -.1 && t <= (this.song?.duration ?? 1e9)) { this.follow = true; this.onSeek(Math.max(0, Math.min(this.song.duration, t))); }
  }
  headX() { return Math.max(118, this.cv.clientWidth * 0.26); }

  draw(t, playing = true) {
    this.t = t;
    const cv = this.cv, g = this.g;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (!this.follow && playing && this.p0 == null && performance.now() - this.idle > 4000) this.follow = true;
    if (this.follow) { const d = t - this.viewT; this.viewT = Math.abs(d) > 3 || Math.abs(d) < .02 || playing && Math.abs(d) < .3 ? t : this.viewT + d * .2; }
    if (!this.e) return;
    const { items, chords, grid, keys } = this.e, tv = this.viewT, headX = this.headX();
    const S = Math.max(5, Math.min(8.4, h / 22.5));        // interlinea
    const low = [h / 2 - S * 2.1, h / 2 + S * 6.1];        // riga più bassa dei due righi
    const X = (tt) => headX + (tt - tv) * this.pps, Y = (pos, st) => low[st] - (pos - BASE[st]) * S / 2;
    const ink = 'rgba(238,225,199,.86)', line = 'rgba(227,194,122,.34)';
    const t0 = tv - headX / this.pps - .6, t1 = tv + (w - headX) / this.pps + .3;

    g.strokeStyle = line; g.lineWidth = 1;
    g.beginPath();
    for (const st of [0, 1]) for (let i = 0; i < 5; i++) { const y = Math.round(Y(BASE[st] + i * 2, st)) + .5; g.moveTo(10, y); g.lineTo(w - 10, y); }
    g.stroke();

    // stanghette e numeri di battuta
    const top = Y(38, 0), bot = Y(18, 1);
    g.font = '500 10px Inter, system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
    let lastNo = -99;
    for (let i = Math.max(0, beatAt(grid, t0)); i < grid.length && grid[i].t < t1; i++) {
      if (grid[i].beat) continue;
      const x = Math.round(X(grid[i].t) - S * 1.55) + .5;
      g.strokeStyle = 'rgba(227,194,122,.42)'; g.beginPath(); g.moveTo(x, top); g.lineTo(x, bot); g.stroke();
      if (x - lastNo > 26) { g.fillStyle = 'rgba(227,194,122,.6)'; g.fillText(grid[i].bar, x + 3, top - S * 1.1); lastNo = x; }
    }

    for (const st of [0, 1]) {
      const row = chords[st];
      let lo = 0, hi = row.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (row[m].t < t0) lo = m + 1; else hi = m; }
      for (let i = lo; i < row.length && row[i].t < t1; i++) {
        const c = row[i], z = c.grace ? .62 : 1, hx = S * .58 * z, hy = S * .44 * z;
        const x = c.main ? X(c.main.t) - S * (.4 + 1.05 * c.grace + (c.main.items.some(it => it.acc != null) ? 1 : 0)) : X(c.t);
        // tagli addizionali
        g.strokeStyle = 'rgba(227,194,122,.5)'; g.lineWidth = 1; g.beginPath();
        for (let p = BASE[st] - 2; p >= c.lo; p -= 2) { g.moveTo(x - S, Y(p, st)); g.lineTo(x + S, Y(p, st)); }
        for (let p = BASE[st] + 10; p <= c.hi; p += 2) { g.moveTo(x - S, Y(p, st)); g.lineTo(x + S, Y(p, st)); }
        g.stroke();
        // gambo, travatura o codetta
        if (c.dur < 3.6) {
          const s = c.up ? 1 : -1, sx = x + s * (hx - .6), y0 = Y(c.up ? c.lo : c.hi, st);
          const y1 = c.beam ? Y(c.beam.ext, st) - s * S * 3.1 : Y(c.up ? c.hi : c.lo, st) - s * S * 3.1 * z;
          g.strokeStyle = g.fillStyle = ink; g.lineWidth = 1.15;
          g.beginPath(); g.moveTo(sx, y0); g.lineTo(sx, y1); g.stroke();
          for (let b = 0; b < c.beams; b++) {
            const by = y1 + s * b * S * .72, bh = s * S * .44;
            const to = c.next ? (c.next.beams > b ? X(c.next.t) + s * (hx - .6) : !c.prev || c.prev.beams <= b ? sx + S * .9 : null) : c.prev && c.prev.beams <= b ? sx - S * .9 : null;
            if (to != null) g.fillRect(Math.min(sx, to), Math.min(by, by + bh), Math.abs(to - sx), Math.abs(bh));
          }
          if (!c.beam && c.beat >= 0 && c.dur < .62) {
            g.beginPath(); g.moveTo(sx, y1); g.quadraticCurveTo(sx + S * .2, y1 + s * S, sx + S * .95, y1 + s * S * 1.5);
            g.quadraticCurveTo(sx + S * .5, y1 + s * S * .9, sx, y1 + s * S * .75); g.fill();
          }
        }
        for (const it of c.items) {
          const n = it.n, on = t >= n.start && t < n.end, y = Y(it.pos, st), xx = x + (it.shift ? (c.up ? 1 : -1) * hx * 1.9 : 0);
          const off = this.song.tracks[n.ti] && !this.song.tracks[n.ti].on;
          const col = on ? this.song.tracks[n.ti]?.color ?? '#ffeda0' : off ? 'rgba(238,225,199,.25)' : ink;
          if (on) { g.fillStyle = col; g.globalAlpha = .28; g.beginPath(); g.arc(xx, y, S * 1.15, 0, 6.2832); g.fill(); g.globalAlpha = 1; }
          g.fillStyle = g.strokeStyle = col;
          if (it.acc != null) { g.font = `500 ${(S * 2.05).toFixed(1)}px "Apple Symbols", "Noto Music", "Segoe UI Symbol", serif`; g.textAlign = 'right'; g.fillText(ACCS[it.acc], x - S * .85 - (it.shift && !c.up ? hx * 2 : 0), y + S * .62); g.textAlign = 'left'; }
          g.beginPath();
          if (it.dur > 1.75) { g.lineWidth = S * .24; g.ellipse(xx, y, hx * .86, hy * .8, -.38, 0, 6.2832); g.stroke(); }   // minima e oltre
          else { g.ellipse(xx, y, hx, hy, -.38, 0, 6.2832); g.fill(); }
        }
      }
    }

    // testina di lettura
    g.strokeStyle = 'rgba(244,213,141,.85)'; g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(headX, 6); g.lineTo(headX, h - 6); g.stroke();

    // chiavi e armatura restano ferme a sinistra, le note vi passano sotto
    let f = 0;
    for (const k of keys) if (k.t <= tv + .05 || k === keys[0]) f = k.fifths;
    const kx = 18 + S * 3.4, left = kx + Math.abs(f) * S * .95 + 6;
    const fade = g.createLinearGradient(0, 0, left + 16, 0);
    fade.addColorStop(0, '#0d0a08'); fade.addColorStop(left / (left + 16), '#0d0a08'); fade.addColorStop(1, 'rgba(13,10,8,0)');
    g.fillStyle = fade; g.fillRect(0, 0, left + 16, h);
    g.strokeStyle = line; g.lineWidth = 1; g.beginPath();
    for (const st of [0, 1]) for (let i = 0; i < 5; i++) { const y = Math.round(Y(BASE[st] + i * 2, st)) + .5; g.moveTo(10, y); g.lineTo(left + 16, y); }
    g.moveTo(10.5, top); g.lineTo(10.5, bot); g.stroke();
    g.fillStyle = 'rgba(238,215,160,.95)';
    shapes().forEach((pts, st) => {
      const cx = 14 + S * 1.7, cy = Y(st ? 24 : 32, st);   // riga del Sol, riga del Fa
      g.beginPath(); pts.forEach(([a, b], i) => g[i ? 'lineTo' : 'moveTo'](cx + a * S, cy - b * S)); g.closePath(); g.fill();
      for (const [a, b, r] of st ? [[-.78, 0, .3], [1.5, .5, .17], [1.5, -.5, .17]] : [[-.42, -2.42, .34]]) { g.beginPath(); g.arc(cx + a * S, cy - b * S, r * S, 0, 6.2832); g.fill(); }
    });
    g.font = `500 ${(S * 2.05).toFixed(1)}px "Apple Symbols", "Noto Music", "Segoe UI Symbol", serif`;
    for (let i = 0; i < Math.abs(f); i++) for (const st of [0, 1]) g.fillText(f > 0 ? '♯' : '♭', kx + i * S * .95, Y((f > 0 ? SHARPS : FLATS)[i] - st * 14, st) + S * .62);
  }
}
