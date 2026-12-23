// Vista del pianoforte a coda in prospettiva (Canvas 2D, proiezione manuale).
// Coordinate mondo in metri: x verso gli acuti, y in alto, z dalla tastiera verso la coda.

const LOW = 21, KEYS = 88;
const WK = 0.0235, X0 = -52 * WK / 2;
const Y_RIM = 0.10, Y_STR = 0.06, Y_BASS = 0.072, Y_LANE = 0.15, Y_BOT = -0.21;
const Z_FRONT = -0.15, Z_AGR = 0.115, Z_STRIKE = 0.165;
const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);
const BOFF = { 1: -0.22, 3: 0.22, 6: -0.28, 8: 0, 10: 0.28 };

function cubic(out, p0, p1, p2, p3, n = 26) {
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]);
  }
}

function offsetPoly(pts, d) { // poligono antiorario in (x,z); d>0 verso l'interno
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
    let n1 = [b[1] - a[1], -(b[0] - a[0])], n2 = [c[1] - b[1], -(c[0] - b[0])];
    const l1 = Math.hypot(...n1) || 1, l2 = Math.hypot(...n2) || 1;
    n1 = [n1[0] / l1, n1[1] / l1]; n2 = [n2[0] / l2, n2[1] / l2];
    let m = [n1[0] + n2[0], n1[1] + n2[1]];
    const lm = Math.hypot(...m) || 1; m = [m[0] / lm, m[1] / lm];
    const k = d / Math.max(0.35, m[0] * n1[0] + m[1] * n1[1]);
    out.push([b[0] - m[0] * k, b[1] - m[1] * k]);
  }
  return out;
}

function rayPoly(o, dir, poly) { // distanza di uscita del raggio dal poligono (origine interna)
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const den = dir[0] * ez - dir[1] * ex;
    if (Math.abs(den) < 1e-12) continue;
    const t = ((a[0] - o[0]) * ez - (a[1] - o[1]) * ex) / den;
    const u = ((a[0] - o[0]) * dir[1] - (a[1] - o[1]) * dir[0]) / den;
    if (t > 1e-6 && u >= 0 && u <= 1) best = Math.min(best, t);
  }
  return best;
}

function hexRgb(h) { const v = parseInt(h.slice(1), 16); return [v >> 16 & 255, v >> 8 & 255, v & 255]; }
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

export class PianoView {
  constructor(canvas) {
    this.cv = canvas; this.g = canvas.getContext('2d');
    this.camH = 0.4;
    this.depth = new Float32Array(KEYS);
    this.lift = new Float32Array(KEYS);
    this.phase = new Float32Array(KEYS).map((_, i) => i * 1.7);
    this.flashes = [];
    this.lookahead = 3.2; this.speed = 0.55;
    this.pedalHits = [];
    this.geometry();
  }

  geometry() {
    const O = [[-0.75, 0], [0.75, 0], [0.75, 0.32]];
    cubic(O, [0.75, 0.32], [0.75, 0.80], [0.32, 0.92], [0.17, 1.42]);
    cubic(O, [0.17, 1.42], [0.03, 1.88], [-0.03, 2.25], [-0.42, 2.25]);
    cubic(O, [-0.42, 2.25], [-0.62, 2.25], [-0.75, 2.12], [-0.75, 1.92]);
    this.outer = O;
    const clampZ = (p, z) => p.map(([x, zz]) => [x, Math.max(z, zz)]);
    this.inner = clampZ(offsetPoly(O, 0.045), 0.075);
    this.plate = clampZ(offsetPoly(O, 0.065), 0.08);
    this.opening = clampZ(offsetPoly(O, 0.17), 0.40);

    // tasti
    this.keys = [];
    let wi = 0;
    for (let m = LOW; m < LOW + KEYS; m++) {
      if (!isBlack(m)) { const x0 = X0 + wi * WK; this.keys.push({ m, black: false, x0: x0 + 0.0004, x1: x0 + WK - 0.0004, cx: x0 + WK / 2 }); wi++; }
      else { const cx = X0 + wi * WK + BOFF[m % 12] * 0.0137; this.keys.push({ m, black: true, x0: cx - 0.0068, x1: cx + 0.0068, cx }); }
    }
    // corde
    this.strings = this.keys.map((k) => {
      const m = k.m, bass = m <= 40;
      const n = m < 29 ? 1 : m < 41 ? 2 : 3;
      let x = k.cx;
      const ang = bass ? 0.17 + (40 - m) * 0.0065 : -0.02 * Math.max(0, (m - 60) / 48);
      const dir = [Math.sin(ang), Math.cos(ang)];
      const o = [x, Z_AGR];
      const L = Math.min(2.2, rayPoly(o, dir, this.plate) - 0.03); // la corda finisce sulle punte d'attacco, al bordo del telaio
      const end = [o[0] + dir[0] * L, o[1] + dir[1] * L];
      const bridgeT = L - 0.06;
      return { m, n, bass, dir, o, end, L, bridge: [o[0] + dir[0] * bridgeT, o[1] + dir[1] * bridgeT], y: bass ? Y_BASS : Y_STR, hasDamper: m <= 88 };
    });
  }

  // ---------- proiezione ----------
  camera() {
    const h = this.camH;
    const tgt = [0, 0, 0.85], D = 1.3; // distanza maggiore = prospettiva più morbida
    const pos = [0, (0.75 + 1.0 * h) * D, 0.85 + (-2.5 + 0.35 * h) * D];
    let f = [tgt[0] - pos[0], tgt[1] - pos[1], tgt[2] - pos[2]];
    const lf = Math.hypot(...f); f = f.map(v => v / lf);
    const r = [f[2], 0, -f[0]]; const lr = Math.hypot(...r); r[0] /= lr; r[2] /= lr;
    const u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
    this.cpos = pos; this.cf = f; this.cr = r; this.cu = u;
    this.s = 1; this.ox = 0; this.oy = 0;
  }

  P(x, y, z) {
    const p = this.cpos, dx = x - p[0], dy = y - p[1], dz = z - p[2];
    const zc = dx * this.cf[0] + dy * this.cf[1] + dz * this.cf[2];
    const xc = dx * this.cr[0] + dz * this.cr[2];
    const yc = dx * this.cu[0] + dy * this.cu[1] + dz * this.cu[2];
    return [this.ox + this.s * xc / zc, this.oy - this.s * yc / zc];
  }

  depthOf(x, y, z) { const p = this.cpos; return (x - p[0]) * this.cf[0] + (y - p[1]) * this.cf[1] + (z - p[2]) * this.cf[2]; }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = this.cv.getBoundingClientRect();
    this.W = r.width; this.H = r.height; this.dpr = dpr;
    this.cv.width = Math.round(r.width * dpr); this.cv.height = Math.round(r.height * dpr);
    this.layout();
  }

  layout() {
    this.camera();
    const pts = [];
    for (const [x, z] of this.outer) { pts.push(this.P(x, Y_RIM, z)); pts.push(this.P(x, Y_BOT, z)); }
    pts.push(this.P(-0.75, -0.06, -0.16), this.P(0.75, -0.06, -0.16));
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const W = this.W, H = this.H;
    this.PH = Math.max(64, Math.min(112, H * 0.14));
    const hz = this.P(0, Y_LANE, 60)[1];
    const availW = W * 0.94, availH = (H - this.PH - 8) - 40;
    // spazio sopra per le note in arrivo
    const span = (y1 - y0) + Math.max(0, y0 - hz) * 0.18;
    const s = Math.min(availW / (x1 - x0), availH / span);
    this.s = s;
    this.ox = W / 2 - s * (x0 + x1) / 2;
    this.oy = (H - this.PH - 6) - s * y1;
    this.buildStatic();
  }

  // ---------- strato statico ----------
  buildStatic() {
    const dpr = this.dpr;
    const c = this.st || (this.st = document.createElement('canvas'));
    c.width = this.cv.width; c.height = this.cv.height;
    const g = c.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, this.W, this.H);
    this.drawBackground(g);
    this.drawCase(g);
    g.save(); this.clipOpening(g); this.drawInterior(g); g.restore();
    this.drawRimTop(g);
    this.drawFrontPanel(g);
  }

  path(g, poly, y, close = true) {
    g.beginPath();
    poly.forEach(([x, z], i) => { const [a, b] = this.P(x, y, z); i ? g.lineTo(a, b) : g.moveTo(a, b); });
    if (close) g.closePath();
  }

  clipOpening(g) { this.path(g, this.inner, Y_RIM); g.clip(); }

  drawBackground(g) {
    const W = this.W, H = this.H;
    const bg = g.createRadialGradient(W / 2, H * 0.55, 20, W / 2, H * 0.55, Math.max(W, H) * 0.8);
    bg.addColorStop(0, '#1d1a17'); bg.addColorStop(0.55, '#0e0d0c'); bg.addColorStop(1, '#060606');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    // pavimento / cono di luce
    const [fx, fy] = this.P(0, -0.75, 0.9);
    const fl = g.createRadialGradient(fx, fy, 10, fx, fy, this.s * 1.1);
    fl.addColorStop(0, 'rgba(255,220,170,0.07)'); fl.addColorStop(1, 'rgba(255,220,170,0)');
    g.fillStyle = fl; g.fillRect(0, 0, W, H);
    g.save();
    try { g.filter = `blur(${Math.round(this.s * 0.03)}px)`; } catch (e) { /* Safari */ }
    this.path(g, offsetPoly(this.outer, -0.06), -0.75);
    g.fillStyle = 'rgba(0,0,0,0.75)'; g.fill();
    g.restore();
  }

  drawCase(g) {
    const O = this.outer, n = O.length, quads = [];
    for (let i = 0; i < n; i++) {
      const a = O[i], b = O[(i + 1) % n];
      const nx = b[1] - a[1], nz = -(b[0] - a[0]), l = Math.hypot(nx, nz) || 1;
      quads.push({ a, b, nx: nx / l, nz: nz / l, d: this.depthOf((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2) });
    }
    quads.sort((p, q) => q.d - p.d);
    const L = [-0.55, 0.83]; // luce da sinistra/fronte
    for (const q of quads) {
      const lam = Math.max(0, q.nx * L[0] + q.nz * -L[1]);
      const spec = Math.pow(Math.max(0, q.nx * 0.85 + q.nz * -0.53), 18);
      const v = Math.round(9 + 26 * lam * lam + 120 * spec);
      const p1 = this.P(q.a[0], Y_RIM, q.a[1]), p2 = this.P(q.b[0], Y_RIM, q.b[1]);
      const p3 = this.P(q.b[0], Y_BOT, q.b[1]), p4 = this.P(q.a[0], Y_BOT, q.a[1]);
      const gr = g.createLinearGradient(p1[0], p1[1], p4[0], p4[1]);
      gr.addColorStop(0, `rgb(${v + 6},${v + 5},${v + 5})`); gr.addColorStop(1, `rgb(${v * 0.35 | 0},${v * 0.35 | 0},${v * 0.38 | 0})`);
      g.fillStyle = gr; g.strokeStyle = gr; g.lineWidth = 1;
      g.beginPath(); g.moveTo(...p1); g.lineTo(...p2); g.lineTo(...p3); g.lineTo(...p4); g.closePath(); g.fill(); g.stroke();
    }
  }

  drawInterior(g) {
    // pareti interne
    this.path(g, this.inner, Y_RIM);
    const [, ty] = this.P(0, Y_RIM, 2.2), [, by] = this.P(0, 0, 0.1);
    let gr = g.createLinearGradient(0, ty, 0, by);
    gr.addColorStop(0, '#3a2414'); gr.addColorStop(1, '#1a0f08');
    g.fillStyle = gr; g.fill();
    // tavola armonica in abete
    this.path(g, this.inner, 0);
    gr = g.createLinearGradient(...this.P(-0.7, 0, 2), ...this.P(0.6, 0, 0.2));
    gr.addColorStop(0, '#9a6a35'); gr.addColorStop(0.5, '#c79556'); gr.addColorStop(1, '#a87a42');
    g.fillStyle = gr; g.fill();
    g.save(); this.path(g, this.inner, 0); g.clip();
    g.lineWidth = 0.7;
    for (let i = -40; i < 60; i++) {
      const x = i * 0.028;
      g.strokeStyle = `rgba(90,52,18,${0.10 + 0.08 * Math.abs(Math.sin(i * 7.3))})`;
      g.beginPath(); g.moveTo(...this.P(x - 0.9, 0, -0.1)); g.lineTo(...this.P(x + 0.9, 0, 2.4)); g.stroke();
    }
    g.restore();
    // ponticelli
    const br = (arr, w) => {
      g.lineCap = 'round'; g.lineJoin = 'round';
      for (const [col, lw] of [['#2a160a', w * 1.4], ['#7a4522', w], ['#a0643a', w * 0.35]]) {
        g.strokeStyle = col; g.lineWidth = lw;
        g.beginPath(); arr.forEach((s, i) => { const p = this.P(s.bridge[0], 0.012, s.bridge[1]); i ? g.lineTo(...p) : g.moveTo(...p); }); g.stroke();
      }
    };
    const pxm = this.s / 2.3; // pixel per metro a media profondità
    br(this.strings.filter(s => !s.bass), pxm * 0.018);
    br(this.strings.filter(s => s.bass), pxm * 0.02);
    // piastra in ghisa dorata
    g.beginPath();
    this.plate.forEach(([x, z], i) => { const p = this.P(x, 0.035, z); i ? g.lineTo(...p) : g.moveTo(...p); }); g.closePath();
    this.opening.forEach(([x, z], i) => { const p = this.P(x, 0.035, z); i ? g.lineTo(...p) : g.moveTo(...p); }); g.closePath();
    gr = g.createLinearGradient(...this.P(-0.75, 0, 0.1), ...this.P(0.6, 0, 1.8));
    gr.addColorStop(0, '#8a6a2c'); gr.addColorStop(0.3, '#d9b35e'); gr.addColorStop(0.55, '#b48a3a'); gr.addColorStop(0.8, '#e4c477'); gr.addColorStop(1, '#8f6c2e');
    g.fillStyle = gr; g.fill('evenodd');
    g.strokeStyle = 'rgba(60,40,10,0.6)'; g.lineWidth = 1; g.stroke();
    // fori decorativi nella piastra
    for (const [x, z, r] of [[-0.6, 1.05, 0.035], [-0.62, 1.45, 0.03], [-0.6, 1.8, 0.028], [0.52, 0.38, 0.03], [0.3, 0.85, 0.028], [-0.2, 2.05, 0.03]]) {
      g.beginPath();
      for (let a = 0; a <= 24; a++) { const p = this.P(x + r * Math.cos(a / 24 * 6.283), 0.035, z + r * Math.sin(a / 24 * 6.283)); a ? g.lineTo(...p) : g.moveTo(...p); }
      g.fillStyle = '#2b1a0c'; g.fill(); g.strokeStyle = '#f2d589'; g.lineWidth = 1; g.stroke();
    }
    // traverse
    for (const [a, b] of [[[-0.36, 0.38], [-0.58, 2.0]], [[-0.02, 0.38], [-0.38, 2.15]], [[0.3, 0.38], [-0.12, 1.95]]]) {
      const pts = [[a[0] - 0.018, a[1]], [a[0] + 0.018, a[1]], [b[0] + 0.012, b[1]], [b[0] - 0.012, b[1]]];
      g.save(); this.path(g, this.plate, 0.05); g.clip();
      this.path(g, pts, 0.05);
      const sg = g.createLinearGradient(...this.P(a[0], 0, a[1]), ...this.P(b[0], 0, b[1]));
      sg.addColorStop(0, '#e6c779'); sg.addColorStop(1, '#a37d36');
      g.fillStyle = sg; g.fill(); g.strokeStyle = 'rgba(70,45,10,0.7)'; g.stroke();
      g.restore();
    }
    this.plateText(g);
    // corde a riposo
    this.drawStrings(g, null);
    // capotasto/agraffe
    for (const s of this.strings) {
      const p = this.P(s.o[0], s.y, s.o[1]);
      g.fillStyle = '#e8d08c'; g.fillRect(p[0] - 1, p[1] - 1, 2, 2);
    }
  }

  // scritta sul telaio: dice il motore in uso
  setEngine(e) {
    const t = e === 'physical' ? 'PHYSICAL MODEL · WAVEGUIDES' : 'HYBRID · SAMPLES & PHYSICAL STRINGS';
    if (t === this.engineText) return;
    this.engineText = t;
    if (this.W) this.buildStatic();
  }
  // punto a schermo (px) sul davanti del tasto k: ci si appoggiano le etichette della tastiera del computer
  keyPoint(k) {
    const key = this.keys[k];
    return key.black ? this.P(key.cx, 0.0135, -0.047) : this.P(key.cx, -0.001, -0.128);
  }

  plateText(g) {
    const o = this.P(0.22, 0.04, 0.27), ex = this.P(0.32, 0.04, 0.27), ez = this.P(0.22, 0.04, 0.37);
    g.save();
    g.setTransform(this.dpr * (ex[0] - o[0]) / 0.1, this.dpr * (ex[1] - o[1]) / 0.1, this.dpr * (o[0] - ez[0]) / 0.1, this.dpr * (o[1] - ez[1]) / 0.1, this.dpr * o[0], this.dpr * o[1]);
    g.font = 'italic 600 0.05px "Cormorant Garamond", Georgia, serif';
    g.textAlign = 'center'; g.fillStyle = 'rgba(70,45,12,0.55)';
    g.fillText('Pianoform', 0, 0);
    g.font = '500 0.014px Inter, sans-serif';
    g.fillText(this.engineText || '', 0, 0.022);
    g.restore();
  }

  drawStrings(g, levels, t = 0) {
    const order = [...this.strings].sort((a, b) => (a.bass === b.bass ? 0 : a.bass ? 1 : -1));
    for (const s of order) {
      const k = s.m - LOW;
      const lv = levels ? Math.min(1, levels[k] * 28) : 0;
      if (levels && lv < 0.02) continue;
      const perp = [s.dir[1], -s.dir[0]];
      for (let u = 0; u < s.n; u++) {
        const off = (u - (s.n - 1) / 2) * 0.0026;
        const ox = s.o[0] + perp[0] * off, oz = s.o[1] + perp[1] * off;
        if (!levels) {
          const a = this.P(ox, s.y, oz), b = this.P(s.end[0] + perp[0] * off, s.y, s.end[1] + perp[1] * off);
          g.strokeStyle = s.m <= 40 ? (u % 2 ? '#b8743f' : '#cf8a4f') : (u % 2 ? '#a7abb3' : '#d8dbe1');
          g.lineWidth = s.m <= 40 ? 1.35 : 0.8;
          g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke();
        } else {
          // corda in vibrazione: modo fondamentale + armonica, ampiezza dal motore fisico
          const A = 0.009 * lv, ph = this.phase[k] + u * 1.3;
          g.beginPath();
          for (let i = 0; i <= 14; i++) {
            const q = i / 14, len = s.L - 0.035;
            const disp = A * (Math.sin(Math.PI * q) * Math.sin(ph) + 0.35 * Math.sin(2 * Math.PI * q) * Math.sin(ph * 2.1));
            const x = ox + s.dir[0] * len * q + perp[0] * disp, z = oz + s.dir[1] * len * q + perp[1] * disp;
            const p = this.P(x, s.y + 0.001, z);
            i ? g.lineTo(...p) : g.moveTo(...p);
          }
          g.strokeStyle = s.m <= 40 ? `rgba(255,200,140,${0.35 + 0.6 * lv})` : `rgba(255,248,230,${0.35 + 0.6 * lv})`;
          g.lineWidth = 1.2 + lv * 1.8;
          g.stroke();
        }
      }
    }
  }

  drawRimTop(g) {
    g.beginPath();
    this.outer.forEach(([x, z], i) => { const p = this.P(x, Y_RIM, z); i ? g.lineTo(...p) : g.moveTo(...p); }); g.closePath();
    this.inner.forEach(([x, z], i) => { const p = this.P(x, Y_RIM, z); i ? g.lineTo(...p) : g.moveTo(...p); }); g.closePath();
    const gr = g.createLinearGradient(...this.P(-0.75, Y_RIM, 0), ...this.P(0.75, Y_RIM, 2));
    gr.addColorStop(0, '#2a2a2d'); gr.addColorStop(0.4, '#0c0c0e'); gr.addColorStop(1, '#1d1d20');
    g.fillStyle = gr; g.fill('evenodd');
    this.path(g, this.outer, Y_RIM);
    g.strokeStyle = 'rgba(255,255,255,0.18)'; g.lineWidth = 1; g.stroke();
    this.path(g, this.inner, Y_RIM);
    g.strokeStyle = 'rgba(255,230,190,0.08)'; g.stroke();
  }

  drawFrontPanel(g) {
    // nome sulla fascia frontale
    const o = this.P(0, 0.045, 0), ex = this.P(0.1, 0.045, 0), ey = this.P(0, 0.145, 0);
    g.save();
    g.setTransform(this.dpr * (ex[0] - o[0]) / 0.1, this.dpr * (ex[1] - o[1]) / 0.1, this.dpr * (ey[0] - o[0]) / 0.1, this.dpr * (ey[1] - o[1]) / 0.1, this.dpr * o[0], this.dpr * o[1]);
    g.scale(1, -1);
    g.font = '600 0.026px "Cormorant Garamond", Georgia, serif';
    g.textAlign = 'left'; g.textBaseline = 'middle';
    const tg = g.createLinearGradient(-0.1, 0, 0.1, 0);
    tg.addColorStop(0, '#9b7a3a'); tg.addColorStop(0.5, '#f1d79a'); tg.addColorStop(1, '#9b7a3a');
    g.fillStyle = tg;
    // nome del costruttore: lettere spaziate a mano (non con spazi), come sui pianoforti veri
    const brand = 'PIANOFORM', track = 0.0045;
    let w = -track;
    for (const ch of brand) w += g.measureText(ch).width + track;
    let bx = -w / 2;
    for (const ch of brand) { g.fillText(ch, bx, 0); bx += g.measureText(ch).width + track; }
    g.restore();
    // guanciali laterali e listello frontale
    for (const sx of [-1, 1]) {
      const xa = sx * 0.611, xb = sx * 0.75;
      const top = [[xa, -0.165], [xb, -0.165], [xb, 0], [xa, 0]];
      this.path(g, top, 0.035); g.fillStyle = '#17171a'; g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.12)'; g.stroke();
      const f = [this.P(xa, 0.035, -0.165), this.P(xb, 0.035, -0.165), this.P(xb, -0.06, -0.165), this.P(xa, -0.06, -0.165)];
      g.beginPath(); f.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p)); g.closePath();
      g.fillStyle = '#0a0a0c'; g.fill();
      const side = sx < 0 ? 0.611 : -0.611;
      const sf = [this.P(-side, 0.035, -0.165), this.P(-side, 0.035, 0), this.P(-side, -0.01, 0), this.P(-side, -0.01, -0.165)];
      g.beginPath(); sf.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p)); g.closePath();
      g.fillStyle = '#121214'; g.fill();
    }
  }

  // ---------- frame dinamico ----------
  draw(st) {
    const g = this.g, dpr = this.dpr;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.st, 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dt = Math.min(0.05, st.dt || 0.016);
    for (let k = 0; k < KEYS; k++) {
      const lv = st.levels ? st.levels[k] : 0;
      this.phase[k] += dt * (14 + k * 0.35) * (0.6 + Math.min(1, lv * 30));
      const dtgt = st.keys[k] ? 1 : 0;
      this.depth[k] += (dtgt - this.depth[k]) * Math.min(1, dt * 38);
      this.lift[k] += ((st.dampOpen ? st.dampOpen[k] : 0) - this.lift[k]) * Math.min(1, dt * 16);
    }
    g.save(); this.clipOpening(g);
    if (st.levels) this.drawStrings(g, st.levels);
    this.drawDampers(g);
    this.drawFlashes(g, st.now);
    g.restore();
    this.drawLanes(g, st);
    this.drawKeys(g, st);
    this.drawPedals(g, st.pedals || { sustain: 0, sost: 0, una: 0 });
  }

  drawDampers(g) {
    for (const s of this.strings) {
      if (!s.hasDamper) continue;
      const k = s.m - LOW, lift = this.lift[k] * 0.014;
      const t0 = s.bass ? 0.16 : 0.12, t1 = t0 + (s.bass ? 0.1 : 0.085);
      const hw = (this.keys[k].black ? 0.0062 : 0.0085) * (s.bass ? 1.15 : 1);
      const perp = [s.dir[1], -s.dir[0]];
      const at = (t, w) => [s.o[0] + s.dir[0] * t + perp[0] * w, s.o[1] + s.dir[1] * t + perp[1] * w];
      const yb = s.y + 0.002 + lift, yt = yb + 0.009;
      const c = [at(t0, -hw), at(t0, hw), at(t1, hw), at(t1, -hw)];
      if (lift > 0.001) { // ombra sulle corde
        this.path(g, c, s.y); g.fillStyle = `rgba(0,0,0,${0.25 * this.lift[k]})`; g.fill();
      }
      // faccia frontale
      const f = [this.P(c[0][0], yt, c[0][1]), this.P(c[1][0], yt, c[1][1]), this.P(c[1][0], yb, c[1][1]), this.P(c[0][0], yb, c[0][1])];
      g.beginPath(); f.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p)); g.closePath();
      g.fillStyle = '#6b2a24'; g.fill(); // feltro
      this.path(g, c, yt);
      g.fillStyle = this.lift[k] > 0.5 ? '#2e2119' : '#1a130e'; g.fill();
      g.strokeStyle = 'rgba(255,220,170,0.12)'; g.lineWidth = 0.5; g.stroke();
    }
  }

  drawFlashes(g, now) {
    g.globalCompositeOperation = 'lighter';
    this.flashes = this.flashes.filter(f => now - f.t < 0.45 && now >= f.t - 0.02);
    for (const f of this.flashes) {
      const s = this.strings[f.k], age = Math.max(0, now - f.t), a = (1 - age / 0.45) * (0.35 + f.v / 160);
      const tt = Z_STRIKE - Z_AGR;
      const p = this.P(s.o[0] + s.dir[0] * tt, s.y, s.o[1] + s.dir[1] * tt);
      const r = this.s * (0.012 + age * 0.06);
      const gr = g.createRadialGradient(p[0], p[1], 0, p[0], p[1], r);
      gr.addColorStop(0, rgba(f.c, a)); gr.addColorStop(1, rgba(f.c, 0));
      g.fillStyle = gr; g.beginPath(); g.arc(p[0], p[1], r, 0, 6.283); g.fill();
    }
    g.globalCompositeOperation = 'source-over';
  }

  flash(k, v, color, t) { this.flashes.push({ k, v, c: hexRgb(color), t }); }

  drawLanes(g, st) {
    const zs = Z_STRIKE, zf = zs + this.lookahead * this.speed * 3.2;
    const spd = this.speed * 3.2;
    // linee guida delle ottave
    g.lineWidth = 1;
    for (const k of this.keys) {
      if (k.m % 12 !== 0) continue;
      const x = k.x0 - 0.0004;
      const a = this.P(x, Y_LANE, zs), b = this.P(x, Y_LANE, zf);
      const gr = g.createLinearGradient(a[0], a[1], b[0], b[1]);
      gr.addColorStop(0, 'rgba(240,215,160,0.16)'); gr.addColorStop(1, 'rgba(240,215,160,0)');
      g.strokeStyle = gr; g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke();
    }
    // linea d'attacco
    const la = this.P(X0, Y_LANE, zs), lb = this.P(-X0, Y_LANE, zs);
    g.strokeStyle = 'rgba(255,225,170,0.35)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(...la); g.lineTo(...lb); g.stroke();
    if (!st.song) return;
    const { notes, tracks, maxDur } = st.song, t = st.now;
    let lo = 0, hi = notes.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (notes[mid].start < t - maxDur) lo = mid + 1; else hi = mid; }
    const drawList = [];
    for (let i = lo; i < notes.length; i++) {
      const n = notes[i];
      if (n.start > t + this.lookahead) break;
      if (n.end <= t || !tracks[n.ti].on) continue;
      drawList.push(n);
    }
    // dal fondo verso il davanti
    drawList.sort((a, b) => b.start - a.start);
    for (const n of drawList) {
      const key = this.keys[n.k - LOW];
      let z0 = zs + (n.start - t) * spd, z1 = zs + (n.end - t) * spd;
      const playing = z0 <= zs;
      z0 = Math.max(zs, z0); z1 = Math.min(zf, z1);
      if (z1 <= z0) continue;
      const hw = key.black ? 0.0068 : 0.0098;
      const cx = this.strings[n.k - LOW].o[0];
      const col = hexRgb(tracks[n.ti].color);
      const fade = 1 - Math.pow((z0 - zs) / (zf - zs), 1.6);
      const bright = 0.55 + n.v / 280;
      const top = [this.P(cx - hw, Y_LANE + 0.006, z0), this.P(cx + hw, Y_LANE + 0.006, z0), this.P(cx + hw, Y_LANE + 0.006, z1), this.P(cx - hw, Y_LANE + 0.006, z1)];
      // alone
      g.globalCompositeOperation = 'lighter';
      const halo = [this.P(cx - hw * 2.6, Y_LANE, z0 - 0.01), this.P(cx + hw * 2.6, Y_LANE, z0 - 0.01), this.P(cx + hw * 2.6, Y_LANE, z1 + 0.01), this.P(cx - hw * 2.6, Y_LANE, z1 + 0.01)];
      g.beginPath(); halo.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p)); g.closePath();
      g.fillStyle = rgba(col, (playing ? 0.22 : 0.09) * fade); g.fill();
      g.globalCompositeOperation = 'source-over';
      // corpo
      const gr = g.createLinearGradient(top[0][0], top[0][1], top[3][0], top[3][1]);
      gr.addColorStop(0, rgba(col.map(v => Math.min(255, v + (playing ? 90 : 40))), fade * bright));
      gr.addColorStop(1, rgba(col, fade * bright * 0.75));
      g.beginPath(); top.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p)); g.closePath();
      g.fillStyle = gr; g.fill();
      // bordo frontale (spessore)
      const f0 = this.P(cx - hw, Y_LANE - 0.002, z0), f1 = this.P(cx + hw, Y_LANE - 0.002, z0);
      g.beginPath(); g.moveTo(...top[0]); g.lineTo(...top[1]); g.lineTo(...f1); g.lineTo(...f0); g.closePath();
      g.fillStyle = rgba(col.map(v => v * 0.6 | 0), fade); g.fill();
      if (playing) {
        g.strokeStyle = 'rgba(255,250,235,0.9)'; g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(...top[0]); g.lineTo(...top[1]); g.stroke();
      }
    }
  }

  keyPoly(k, d) {
    const key = this.keys[k];
    if (!key.black) {
      const yF = -0.0095 * d, yB = -0.002 * d;
      return { top: [this.P(key.x0, yF, Z_FRONT), this.P(key.x1, yF, Z_FRONT), this.P(key.x1, yB, 0), this.P(key.x0, yB, 0)],
        front: [this.P(key.x0, yF, Z_FRONT), this.P(key.x1, yF, Z_FRONT), this.P(key.x1, yF - 0.02, Z_FRONT), this.P(key.x0, yF - 0.02, Z_FRONT)] };
    }
    const zf = -0.06, yT = 0.0125 - 0.0085 * d, yTB = 0.0125 - 0.002 * d, i = 0.0012;
    return {
      top: [this.P(key.x0 + i, yT, zf + 0.008), this.P(key.x1 - i, yT, zf + 0.008), this.P(key.x1 - i, yTB, 0), this.P(key.x0 + i, yTB, 0)],
      front: [this.P(key.x0 + i, yT, zf + 0.008), this.P(key.x1 - i, yT, zf + 0.008), this.P(key.x1, 0, zf), this.P(key.x0, 0, zf)],
      side: key.cx < 0
        ? [this.P(key.x1 - i, yT, zf + 0.008), this.P(key.x1 - i, yTB, 0), this.P(key.x1, 0, 0), this.P(key.x1, 0, zf)]
        : [this.P(key.x0 + i, yT, zf + 0.008), this.P(key.x0 + i, yTB, 0), this.P(key.x0, 0, 0), this.P(key.x0, 0, zf)],
    };
  }

  drawKeys(g, st) {
    const poly = (pts) => { g.beginPath(); pts.forEach((p, i) => i ? g.lineTo(...p) : g.moveTo(...p)); g.closePath(); };
    // letto della tastiera
    poly([this.P(X0, -0.001, Z_FRONT - 0.002), this.P(-X0, -0.001, Z_FRONT - 0.002), this.P(-X0, -0.001, 0), this.P(X0, -0.001, 0)]);
    g.fillStyle = '#0b0b0c'; g.fill();
    this.keyHit = [];
    for (let pass = 0; pass < 2; pass++) {
      for (let k = 0; k < KEYS; k++) {
        const key = this.keys[k];
        if (key.black !== !!pass) continue;
        const d = this.depth[k], pp = this.keyPoly(k, d);
        const col = st.keyColor && st.keyColor[k] ? hexRgb(st.keyColor[k]) : null;
        const mix = (base, a) => col ? base.map((v, i) => Math.round(v + (col[i] - v) * a * Math.min(1, d * 1.3))) : base;
        if (!key.black) {
          poly(pp.front); g.fillStyle = rgba(mix([196, 188, 172], 0.45), 1); g.fill();
          poly(pp.top);
          const gr = g.createLinearGradient(pp.top[0][0], pp.top[0][1], pp.top[3][0], pp.top[3][1]);
          gr.addColorStop(0, rgba(mix([250, 247, 238], 0.5), 1)); gr.addColorStop(1, rgba(mix([226, 219, 203], 0.5), 1));
          g.fillStyle = gr; g.fill();
          g.strokeStyle = 'rgba(40,30,20,0.35)'; g.lineWidth = 0.7; g.stroke();
        } else {
          poly(pp.side); g.fillStyle = rgba(mix([20, 20, 22], 0.4), 1); g.fill();
          poly(pp.front); g.fillStyle = rgba(mix([10, 10, 12], 0.4), 1); g.fill();
          poly(pp.top);
          const gr = g.createLinearGradient(pp.top[0][0], pp.top[0][1], pp.top[3][0], pp.top[3][1]);
          gr.addColorStop(0, rgba(mix([58, 58, 64], 0.55), 1)); gr.addColorStop(1, rgba(mix([18, 18, 21], 0.55), 1));
          g.fillStyle = gr; g.fill();
          g.strokeStyle = 'rgba(255,255,255,0.07)'; g.lineWidth = 0.6; g.stroke();
        }
        this.keyHit.push({ k, black: key.black, top: pp.top, front: pp.front });
      }
    }
    // listello frontale e ombra sotto la tastiera
    poly([this.P(X0 - 0.01, -0.008, Z_FRONT - 0.006), this.P(-X0 + 0.01, -0.008, Z_FRONT - 0.006), this.P(-X0 + 0.01, -0.06, Z_FRONT - 0.006), this.P(X0 - 0.01, -0.06, Z_FRONT - 0.006)]);
    const p1 = this.P(0, -0.008, Z_FRONT), p2 = this.P(0, -0.06, Z_FRONT);
    const gr = g.createLinearGradient(p1[0], p1[1], p2[0], p2[1]);
    gr.addColorStop(0, '#26262a'); gr.addColorStop(0.12, '#0d0d0f'); gr.addColorStop(1, '#050506');
    g.fillStyle = gr; g.fill();
  }

  hitKey(x, y) {
    if (!this.keyHit) return null;
    const inside = (pts) => {
      let c = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i], [xj, yj] = pts[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
      }
      return c;
    };
    const order = [...this.keyHit.filter(h => h.black), ...this.keyHit.filter(h => !h.black)];
    for (const h of order) {
      if (inside(h.top) || inside(h.front)) {
        const yb = (h.top[2][1] + h.top[3][1]) / 2, yf = (h.top[0][1] + h.top[1][1]) / 2;
        const u = Math.min(1, Math.max(0, (y - yb) / (yf - yb || 1)));
        return { m: h.k + LOW, vel: Math.round(30 + 90 * u) };
      }
    }
    return null;
  }

  drawPedals(g, p) {
    const W = this.W, H = this.H, PH = this.PH, cx = W / 2, top = H - PH;
    const u = PH / 100;
    // lira
    g.save();
    const lyre = g.createLinearGradient(cx - 80 * u, 0, cx + 80 * u, 0);
    lyre.addColorStop(0, '#060606'); lyre.addColorStop(0.5, '#1c1c1f'); lyre.addColorStop(1, '#060606');
    g.fillStyle = lyre;
    g.beginPath();
    g.moveTo(cx - 40 * u, top); g.bezierCurveTo(cx - 75 * u, top + 30 * u, cx - 80 * u, top + 52 * u, cx - 96 * u, top + 60 * u);
    g.lineTo(cx + 96 * u, top + 60 * u); g.bezierCurveTo(cx + 80 * u, top + 52 * u, cx + 75 * u, top + 30 * u, cx + 40 * u, top);
    g.closePath(); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.08)'; g.stroke();
    g.fillStyle = '#0d0d0f'; g.fillRect(cx - 104 * u, top + 58 * u, 208 * u, 14 * u);
    g.strokeStyle = 'rgba(232,190,110,0.25)'; g.strokeRect(cx - 104 * u, top + 58 * u, 208 * u, 14 * u);
    const defs = [['una', 'una corda', 'left shift'], ['sost', 'sostenuto', 'right shift'], ['sustain', 'sustain', 'space']];
    this.pedalHits = [];
    defs.forEach(([key, label, keyHint], i) => {
      const v = Math.min(1, p[key] || 0);
      const x = cx + (i - 1) * 64 * u, y = top + 66 * u + v * 13 * u;
      const w = 13 * u, h = 26 * u;
      const pg = g.createLinearGradient(x - w, 0, x + w, 0);
      pg.addColorStop(0, '#7d5e24'); pg.addColorStop(0.45, v > 0.05 ? '#ffe7a8' : '#e9c97d'); pg.addColorStop(1, '#8a6a2c');
      if (v > 0.05) { g.shadowColor = 'rgba(255,200,110,0.7)'; g.shadowBlur = 16 * v; }
      g.fillStyle = pg;
      g.beginPath();
      g.moveTo(x - w * 0.55, y - 4 * u);
      g.bezierCurveTo(x - w * 0.6, y + h * 0.3, x - w * 1.05, y + h * 0.75, x - w * 0.7, y + h);
      g.quadraticCurveTo(x, y + h * 1.12, x + w * 0.7, y + h);
      g.bezierCurveTo(x + w * 1.05, y + h * 0.75, x + w * 0.6, y + h * 0.3, x + w * 0.55, y - 4 * u);
      g.closePath(); g.fill();
      g.shadowBlur = 0;
      g.fillStyle = 'rgba(255,255,255,0.25)'; g.fillRect(x - 1, y, 2, h * 0.7);
      g.font = `${Math.max(9, 10 * u)}px Inter, sans-serif`; g.textAlign = 'center';
      g.fillStyle = v > 0.05 ? '#ffe9b0' : 'rgba(230,215,190,0.42)';
      if (v > 0.05) { g.shadowColor = 'rgba(255,205,110,0.9)'; g.shadowBlur = 12 * v; }
      g.fillText(label.toUpperCase(), x, top + 22 * u);
      g.shadowBlur = 0;
      g.font = `${Math.max(8, 8.5 * u)}px Inter, sans-serif`;
      g.fillStyle = v > 0.05 ? 'rgba(243,217,152,0.8)' : 'rgba(230,215,190,0.3)';
      g.fillText(keyHint.toUpperCase(), x, top + 34 * u);
      g.font = `${Math.max(9, 10 * u)}px Inter, sans-serif`;
      this.pedalHits.push({ key, x0: x - 30 * u, x1: x + 30 * u, y0: top, y1: H });
    });
    g.restore();
  }

  hitPedal(x, y) { return this.pedalHits.find(h => x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1)?.key || null; }
}
