// Vista "Tastiera": 88 tasti piatti a tutta larghezza su canvas 2D, niente WebGL.
// Sopra i tasti: le note in arrivo del brano scendono verso la linea di battuta
// (modalità "impara") e le note già suonate salgono come un piano-roll, colorate
// per velocity. In alto a destra l'HUD: velocity dell'ultima nota e indicatore dei
// pedali (cliccabili). Con una tastiera corta (61/76) l'estensione fisica è
// evidenziata e il resto dei tasti resta attenuato.
// L'interfaccia è la stessa delle viste piano (flash/keyPoint/hitKey/hitPedal/draw),
// così main.js non fa differenza tra le tre.

import { LOW, KEYS } from './model.js?v=62';

const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);
const BOFF = { 1: -0.22, 3: 0.22, 6: -0.28, 8: 0, 10: 0.28 };
const NOTE_NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

// colore della scia per velocity: dai blu dei pianissimo all'oro dei fortissimo
const VEL_COL = Array.from({ length: 128 }, (_, v) => {
  const t = v / 127;
  return `hsl(${Math.round(205 - 160 * t)}, ${Math.round(62 + 28 * t)}%, ${Math.round(36 + 28 * t)}%)`;
});

function hexRgb(h) { const v = parseInt(h.slice(1), 16); return [v >> 16 & 255, v >> 8 & 255, v & 255]; }
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

export class KeysView {
  constructor(canvas) {
    this.cv = canvas;
    this.g = canvas.getContext('2d');
    this.flashes = [];
    this.depth = new Float32Array(KEYS);      // compressione del tasto 0..1
    this.roll = [];                           // note suonate in salita: { k, v, c, t0, t1, open }
    this.lookahead = 3.2;                     // la passa main.js (cursore "look-ahead")
    this.camH = 0.4;                          // ignorata: la vista è piatta
    this.clock = 0;                           // tempo proprio: scorre anche col brano in pausa (aspetta)
    this.pedalHits = [];
    this.vel = 0; this.velAge = 9; this.velCol = VEL_COL[84];
    this.engineText = '';
    this.pulse = 0;
  }

  setEngine(e) { this.engineText = e === 'physical' ? 'PHYSICAL MODEL' : 'HYBRID'; }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = this.cv.getBoundingClientRect();
    this.W = Math.max(1, r.width); this.H = Math.max(1, r.height); this.dpr = dpr;
    this.cv.width = Math.round(r.width * dpr); this.cv.height = Math.round(r.height * dpr);
    this.layout();
  }

  layout() {
    const W = this.W, H = this.H;
    this.PAD = Math.max(6, Math.min(18, W * 0.015));
    this.KH = Math.max(74, Math.min(200, H * 0.34));
    this.keysTop = H - this.KH;
    this.horizon = this.keysTop * 0.5;        // sotto: note in arrivo; sopra: scia che sale
    const ww = (W - 2 * this.PAD) / 52;
    this.ww = ww;
    this.keys = [];                           // indice 0..87 -> { m, black, x0, x1, cx, bw? }
    this.whiteAt = [];                        // colonna i (0..51) -> nota MIDI del bianco
    let wi = 0;
    for (let m = LOW; m < LOW + KEYS; m++) {
      if (!isBlack(m)) { this.keys.push({ m, black: false, x0: PADx(this, wi), x1: PADx(this, wi + 1), cx: PADx(this, wi) + ww / 2 }); this.whiteAt.push(m); wi++; }
      else {
        const cx = PADx(this, wi) + BOFF[m % 12] * ww * 0.55, bw = ww * 0.58;
        this.keys.push({ m, black: true, x0: cx - bw / 2, x1: cx + bw / 2, cx, bw });
      }
    }
  }

  // ---------- interazione ----------
  keyPoint(k) {
    const key = this.keys[k];
    return [key.cx, key.black ? this.keysTop + this.KH * 0.16 : this.H - this.KH * 0.3];
  }

  hitKey(x, y) {
    if (y < this.keysTop || x < this.PAD || x > this.W - this.PAD) return null;
    const u = Math.min(1, Math.max(0, (y - this.keysTop) / this.KH));       // verso il bordo anteriore (in basso) = più forte
    const bh = this.KH * 0.56;
    if (y <= this.keysTop + bh) {
      for (const k of this.keys) if (k.black && x >= k.x0 && x <= k.x1) return { m: k.m, vel: Math.round(30 + 90 * u) };
    }
    let i = Math.floor((x - this.PAD) / this.ww);
    i = Math.max(0, Math.min(51, i));
    return { m: this.whiteAt[i], vel: Math.round(30 + 90 * u) };
  }

  hitPedal(x, y) { return this.pedalHits.find(h => x >= h.x0 && x <= h.x1 && y >= h.y0 && y <= h.y1)?.key || null; }

  // own: nota suonata dal vivo; solo queste vanno nella scia e nell'HUD (il brano ha già le note in discesa)
  flash(k, v, color, t, own = false) {
    const c = typeof color === 'string' && color[0] === '#' ? hexRgb(color) : [243, 210, 122];
    this.flashes.push({ k, v, c, t });
    if (!own) return;
    this.roll.push({ k, v: Math.max(1, Math.min(127, v)), c, t0: t, t1: t, open: true, fresh: true });
    if (this.roll.length > 900) this.roll.splice(0, this.roll.length - 900);
    this.vel = Math.max(1, Math.min(127, v)); this.velAge = 0; this.velCol = VEL_COL[this.vel];
  }

  // ---------- disegno ----------
  draw(st) {
    const g = this.g, dpr = this.dpr;
    this.clock += Math.min(0.05, st.dt || 0.016);
    this.pulse += Math.min(0.05, st.dt || 0.016);
    this.velAge += Math.min(0.05, st.dt || 0.016);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = this.W, H = this.H;
    g.clearRect(0, 0, W, H);

    // fondale
    const bg = g.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, '#0a0908'); bg.addColorStop(1, '#14110d');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);

    // chiudi la scia delle note non più tenute; le nuove prendono il tempo visivo corrente
    // (resta fermo con il brano in pausa o in modalità "aspetta", poi riparte con esso)
    for (const r of this.roll) {
      if (r.fresh) { r.t0 = r.t1 = st.now; r.fresh = false; }
      if (r.open) { if (st.keys && st.keys[r.k]) r.t1 = st.now; else { r.open = false; r.t1 = Math.max(r.t1, st.now); } }
    }

    this.drawRoll(g, st);
    this.drawFall(g, st);
    this.drawHitLine(g);
    this.drawKeys(g, st);
    if (st.win) this.drawWindow(g, st.win);
    this.drawFlashes(g, st);
    this.drawHud(g, st);
  }

  // scia delle note suonate: barre che salgono dal livello d'orizzonte, colore = velocity
  drawRoll(g, st) {
    const span = Math.max(4, this.lookahead * 1.8);
    const v = (this.horizon - 8) / span;
    const t = st.now;
    this.roll = this.roll.filter(r => t - r.t1 < span && r.t1 <= t + 0.05);   // t torna indietro (stop, nuovo brano): scia azzerata
    for (const r of this.roll) {
      const key = this.keys[r.k];
      const age = t - r.t1;
      if (age > span) continue;
      const y0 = this.horizon - (t - r.t0) * v, y1 = this.horizon - age * v;
      if (y1 < -20) continue;
      const a = Math.max(0, 1 - age / span) * (0.5 + r.v / 254);
      const x0 = key.black ? key.cx - key.bw / 2 : key.x0 + 0.6, wdt = key.black ? key.bw : key.x1 - key.x0 - 1.2;
      g.fillStyle = VEL_COL[r.v].replace('hsl', 'hsla').replace('%)', `%, ${a.toFixed(3)})`);
      rr(g, x0, Math.max(4, y0), wdt, Math.max(2.5, y1 - y0), 2);
      g.fill();
    }
  }

  // note in arrivo: scendono dalla linea d'orizzonte verso i tasti ("impara")
  drawFall(g, st) {
    if (!st.song) return;
    const { notes, tracks, maxDur } = st.song, t = st.now, LA = Math.max(0.6, this.lookahead);
    const yAt = (tt) => this.keysTop - Math.min(1, Math.max(0, (tt - t) / LA)) * (this.keysTop - this.horizon);
    let lo = 0, hi = notes.length;                                 // déjà jouées: restano solo nella scia
    while (lo < hi) { const mid = (lo + hi) >> 1; if (notes[mid].start < t - maxDur) lo = mid + 1; else hi = mid; }
    for (let i = lo; i < notes.length; i++) {
      const n = notes[i];
      if (n.start > t + LA) break;
      if (!tracks[n.ti].on || n.end < t) continue;
      const key = this.keys[n.k - LOW];
      const yS = yAt(n.start), yE = yAt(Math.min(n.end, t + LA));
      if (yS - yE < 0.5) continue;
      const waiting = st.wait && st.wait.has(n.k) && n.start >= t - 0.08 && n.start <= t + 0.08;
      const col = hexRgb(tracks[n.ti].color);
      const x0 = key.black ? key.cx - key.bw / 2 : key.x0 + 0.6, wdt = key.black ? key.bw : key.x1 - key.x0 - 1.2;
      const a = (0.35 + (n.v / 127) * 0.55) * (1 - Math.pow(Math.max(0, (n.start - t) / LA), 2.2) * 0.75);
      g.fillStyle = rgba(col, Math.max(0.18, a));
      rr(g, x0, yE, wdt, yS - yE, 2.5); g.fill();
      g.strokeStyle = rgba(col.map(c => Math.min(255, c + 70)), Math.min(0.9, a + 0.1));
      g.lineWidth = 1; g.stroke();
      if (waiting) {                                              // nota attesa: pulsa sulla linea di battuta
        const p = 0.55 + 0.45 * Math.sin(this.pulse * 5);
        g.strokeStyle = `rgba(255,240,200,${p.toFixed(3)})`;
        g.lineWidth = 2; rr(g, x0 - 1, yE - 1, wdt + 2, yS - yE + 2, 3); g.stroke();
      }
    }
  }

  drawHitLine(g) {
    g.strokeStyle = 'rgba(232,196,112,0.5)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, this.keysTop - 0.5); g.lineTo(this.W, this.keysTop - 0.5); g.stroke();
    g.strokeStyle = 'rgba(236,228,212,0.09)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(0, this.horizon + 0.5); g.lineTo(this.W, this.horizon + 0.5); g.stroke();
  }

  drawKeys(g, st) {
    const { keysTop, KH } = this;
    for (let k = 0; k < KEYS; k++) this.depth[k] += ((st.keys[k] ? 1 : 0) - this.depth[k]) * Math.min(1, (st.dt || 0.016) * 38);
    // alito degli smorzatori aperti: sottile linea rossa sopra il tasto
    const bed = g.createLinearGradient(0, keysTop, 0, keysTop + KH);
    bed.addColorStop(0, '#101012'); bed.addColorStop(1, '#050506');
    g.fillStyle = bed; g.fillRect(0, keysTop, this.W, KH);
    // Do中央 e ottave: guida verticale debole
    g.strokeStyle = 'rgba(255,240,200,0.05)'; g.lineWidth = 1;
    for (const key of this.keys) if (!key.black && key.m % 12 === 0) { g.beginPath(); g.moveTo(key.x0 + 0.5, this.horizon); g.lineTo(key.x0 + 0.5, keysTop); g.stroke(); }
    for (const key of this.keys) {
      if (key.black) continue;
      const k = key.m - LOW, d = this.depth[k], col = st.keyColor && st.keyColor[k] ? hexRgb(st.keyColor[k]) : null;
      const base = [246, 241, 230], dark = [210, 203, 188];
      const mix = (c) => col ? c.map((v, i) => Math.round(v + (col[i] - v) * (0.18 + d * 0.5))) : c;
      const gr = g.createLinearGradient(0, keysTop, 0, keysTop + KH);
      gr.addColorStop(0, `rgb(${mix(base.map(v => v * (1 - d * 0.10))).join(',')})`);
      gr.addColorStop(1, `rgb(${mix(dark.map(v => v * (1 - d * 0.16))).join(',')})`);
      g.fillStyle = gr;
      g.fillRect(key.x0, keysTop, key.x1 - key.x0 - 1, KH - d * 1.5);
      g.strokeStyle = 'rgba(30,22,12,0.4)'; g.lineWidth = 1;
      g.strokeRect(key.x0 + 0.5, keysTop + 0.5, key.x1 - key.x0 - 1, KH - d * 1.5 - 1);
      if (d > 0.04) {                                             // fronte del tasto premuto
        g.fillStyle = rgba(mix([188, 178, 158]), 0.9);
        g.fillRect(key.x0, keysTop + KH - d * 3, key.x1 - key.x0 - 1, d * 3);
      }
      if (st.dampOpen && st.dampOpen[k] > 0.5) {
        g.fillStyle = 'rgba(200,70,60,0.55)';
        g.fillRect(key.x0 + 1, keysTop + 1, key.x1 - key.x0 - 3, 2);
      }
    }
    const bh = KH * 0.56;
    for (const key of this.keys) {
      if (!key.black) continue;
      const k = key.m - LOW, d = this.depth[k], col = st.keyColor && st.keyColor[k] ? hexRgb(st.keyColor[k]) : null;
      const base = [34, 34, 38], tip = [12, 12, 14];
      const mix = (c) => col ? c.map((v, i) => Math.round(v + (col[i] - v) * (0.25 + d * 0.65))) : c;
      const gr = g.createLinearGradient(0, keysTop, 0, keysTop + bh);
      gr.addColorStop(0, `rgb(${mix(tip).join(',')})`); gr.addColorStop(0.75, `rgb(${mix(base).join(',')})`); gr.addColorStop(1, `rgb(${mix([64, 64, 70]).join(',')})`);
      g.fillStyle = gr;
      rr(g, key.x0, keysTop, key.bw, bh - d * 2, 1.5); g.fill();
      g.fillStyle = 'rgba(255,255,255,0.06)';
      g.fillRect(key.x0 + 1, keysTop + bh - d * 2 - 3, key.bw - 2, 2);
      if (st.dampOpen && st.dampOpen[k] > 0.5) {
        g.fillStyle = 'rgba(200,70,60,0.6)';
        g.fillRect(key.x0 + 1, keysTop + bh - 3, key.bw - 2, 2);
      }
    }
  }

  // estensione fisica di una tastiera corta: fuori dai limiti i tasti si attenuano
  drawWindow(g, win) {
    const [lo, hi] = win;
    const x0 = this.keys[lo - LOW].x0, x1 = this.keys[hi - LOW].x1;
    g.fillStyle = 'rgba(4,3,2,0.45)';
    g.fillRect(0, this.keysTop, Math.max(0, x0), this.KH);
    g.fillRect(x1, this.keysTop, this.W - x1, this.KH);
    g.fillStyle = 'rgba(5,4,3,0.5)';
    g.fillRect(0, 0, Math.max(0, x0), this.keysTop);
    g.fillRect(x1, 0, this.W - x1, this.keysTop);
    g.strokeStyle = 'rgba(232,196,112,0.75)'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(x0 + 0.5, 0); g.lineTo(x0 + 0.5, this.H); g.moveTo(x1 - 0.5, 0); g.lineTo(x1 - 0.5, this.H); g.stroke();
    const label = `keys: ${NOTE_NAMES[lo % 12]}${Math.floor(lo / 12) - 1}–${NOTE_NAMES[hi % 12]}${Math.floor(hi / 12) - 1}`;
    g.font = '600 10px Inter, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'bottom';
    g.fillStyle = 'rgba(243,217,152,0.85)';
    g.fillText(label, Math.min(this.W - 130, x1 + 8), this.keysTop - 6);
  }

  drawFlashes(g, st) {
    this.flashes = this.flashes.filter(f => st.now - f.t < 0.5 && st.now >= f.t - 0.02);
    for (const f of this.flashes) {
      const key = this.keys[f.k], age = Math.max(0, st.now - f.t);
      const a = (1 - age / 0.5) * (0.35 + f.v / 200);
      g.fillStyle = rgba(f.c, a);
      rr(g, key.black ? key.x0 : key.x0 + 1, this.keysTop, (key.black ? key.bw : key.x1 - key.x0) - 2, this.KH * 0.4, 3);
      g.fill();
    }
  }

  // pannello: velocity dell'ultima nota + indicatori dei pedali (cliccabili)
  drawHud(g, st) {
    const W = this.W, x1 = W - 14, w = 178, x0 = x1 - w, y0 = 12, h = 58;
    g.fillStyle = 'rgba(12,10,8,0.72)';
    rr(g, x0, y0, w, h, 10); g.fill();
    g.strokeStyle = 'rgba(227,194,122,0.22)'; g.lineWidth = 1; g.stroke();

    // velocity
    g.font = '600 9px Inter, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'top';
    g.fillStyle = 'rgba(230,215,190,0.55)'; g.fillText('VELOCITY', x0 + 12, y0 + 9);
    const fade = Math.max(0, 1 - this.velAge / 6);
    const bx = x0 + 12, by = y0 + 26, bw = 108, bh = 8;
    g.fillStyle = 'rgba(236,228,212,0.12)'; rr(g, bx, by, bw, bh, 4); g.fill();
    if (fade > 0.02 && this.vel) {
      g.globalAlpha = 0.35 + 0.65 * fade;
      g.fillStyle = this.velCol; rr(g, bx, by, Math.max(6, bw * this.vel / 127), bh, 4); g.fill();
      g.globalAlpha = 1;
    }
    g.font = '700 14px Inter, sans-serif'; g.textAlign = 'right';
    g.fillStyle = fade > 0.02 ? 'rgba(243,220,160,1)' : 'rgba(230,215,190,0.35)';
    g.fillText(fade > 0.02 ? String(this.vel) : '—', x0 + w - 12, by - 6);

    // pedali
    const ped = st.pedals || { sustain: 0, sost: 0, una: 0 };
    const defs = [['una', 'U', 'una corda'], ['sost', 'S', 'sostenuto'], ['sustain', 'F', 'forte']];
    this.pedalHits = [];
    defs.forEach(([key, letter], i) => {
      const v = Math.min(1, ped[key] || 0), on = v > 0.05;
      const px = x0 + 12 + i * 22, py = y0 + 40, ps = 15;
      g.fillStyle = on ? 'rgba(255,214,120,0.95)' : 'rgba(236,228,212,0.14)';
      rr(g, px, py, ps, ps, 4); g.fill();
      if (on) { g.shadowColor = 'rgba(255,200,110,0.8)'; g.shadowBlur = 9; g.fill(); g.shadowBlur = 0; }
      g.fillStyle = on ? '#241703' : 'rgba(236,228,212,0.5)';
      g.font = '700 10px Inter, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(letter, px + ps / 2, py + ps / 2 + 0.5);
      this.pedalHits.push({ key, x0: px - 4, x1: px + ps + 4, y0: py - 4, y1: py + ps + 4 });
    });
    if (this.engineText) {
      g.font = '600 9px Inter, sans-serif'; g.textAlign = 'right'; g.textBaseline = 'middle';
      g.fillStyle = 'rgba(230,215,190,0.4)';
      g.fillText(this.engineText, x0 + w - 12, y0 + 47);
    }
  }
}

function PADx(v, i) { return v.PAD + i * v.ww; }

// Rettangolo arrotondato (i rulli hanno spigoli morbidi, niente bagliori costosi)
function rr(g, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2); r = Math.max(0, r);
  g.beginPath();
  g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
