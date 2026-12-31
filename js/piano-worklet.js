// Motore audio a modello fisico (AudioWorklet).
// Ogni tasto = 1..3 corde a guida d'onda digitale con dispersione (rigidezza),
// perdite dipendenti dalla frequenza, accoppiamento al ponticello, martelletto
// in feltro non lineare (F = K·c^p) che interagisce con la corda in tempo reale,
// smorzatori, pedali (anche mezzo pedale), risonanza simpatica delle corde libere.

const KEYS = 88, LOW = 21;
const SUB = 4; // sotto-passi del martelletto
const POLW = 0.8; // polarizzazione orizzontale: peso in uscita
// motore ibrido: campioni Accurate-Salamander a livello uniforme, dinamica da amp_veltrack (sfz: 98,5%);
// guadagno scelto per lasciare il mezzoforte al livello della catena fisica
const SMP_G = 1.2, SMP_VT = 0.985;
// secondo da cui parte la coda a bassa risoluzione, che si incrocia con la fine del campione (vedi audio.js)
const SMP_TAIL = 7.2;
const cubic = (a, b, c, d, f) => b + 0.5 * f * (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)));
// motore ibrido, corpo dei bassi. I campioni fino al Do♯2 hanno la fondamentale debole (Do1: −46 dB sotto il picco, che
// cade sulla 4ª armonica) e suonano come note medie: sotto suona anche la corda fisica, filtrata a BODY_FC, che dà
// fondamentale e prime armoniche; il campione resta attacco e timbro. Dal Re2 (BODY_K) il campione la fondamentale ce l'ha,
// a livello pari e scordata fino a 0,6 Hz rispetto alla corda: insieme battevano e si cancellavano (da −8 a +10 dB secondo
// lo strato di velocità). Lì niente corda: una mensola alza i bassi del campione stesso, e svanisce al Mi♭3.
const BODY_FC = 180, BODY_K = 38, BODY_K1 = 51, BODY_SH = 0.26;
// la corda fisica dei bassi dura molto più del campione (T60 di coda 40 s contro 8 s di file): col pedale il corpo
// restava da solo come rombo grave. Dopo BODY_HOLD secondi il suo peso scende con un T60 aggiuntivo di BODY_T60.
const BODY_HOLD = 1, BODY_T60 = 30;
const BODY_W = Float32Array.from({ length: KEYS }, (_, k) => k + LOW < BODY_K ? 1 : 0);
const BODY_S = Float32Array.from({ length: KEYS }, (_, k) => k + LOW < BODY_K ? 0 : BODY_SH * (1 - smooth(BODY_K + 2, BODY_K1, k + LOW)));
// Quello che un campione da solo non sa fare, tarato su registrazioni vere (vedi README, "Taratura dell'ibrido").
// Alone dopo il rilascio: lo smorzatore non ferma tutto. Una frazione REL_RHO del suono (di più negli acuti, dove molte corde
// non hanno smorzatore) si spegne con T60 REL_T: −40, −54, −71 dB a 0,3, 0,6 e 1,2 s (in due pianoforti veri −50, −58, −72; prima −45, −73, −112).
const REL_RHO = Float32Array.from({ length: KEYS }, (_, k) => 0.025 * 2 ** (Math.max(0, k + LOW - 57) / 15)), REL_T = 2.6;
// Risonanza simpatica: corde meno "lunghe" di quelle del modello solo fisico (T60 × SYM_T) ma eccitate di più, soprattutto
// dal colpo (peso SYM_A al martelletto, che cala in SYM_TAU s, tra SYM_LO e SYM_HI Hz: più in basso rimbomba): l'alone parte forte e si spegne, come nel piano vero.
const SYM_T = 0.45, SYM_G = 1.2, SYM_A = 8, SYM_TAU = 0.03, SYM_LO = 90, SYM_HI = 400;
// Una corda: mensola sugli acuti (dB) e coda che cala meno; misurate sul modello fisico, dove il martelletto spostato
// colpisce due corde su tre col feltro più morbido. I bassi (una o due corde) cambiano poco.
const UNA_DB = 3.5, UNA_TAIL = 0.15;
// Carattere del tasto: i due tasti accanto a quello registrato usano lo stesso campione e suonavano identici (1 dB di
// differenza tra le armoniche; in un piano vero 8). CH_N armoniche spostate di ±CH_DB, sempre uguali per quel tasto.
const CH_N = 5, CH_DB = 6;
const hash = (a, b) => { const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return x - Math.floor(x); };
// smorzatore sui campioni: T60 dopo il rilascio del tasto (bassi lenti, acuti rapidi)
const damperT60 = m => m <= 60 ? 1.2 + (m - 21) * (0.45 - 1.2) / 39 : Math.max(0.2, 0.45 + (m - 60) * (0.25 - 0.45) / 28);

function smooth(e0, e1, x) {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

// risonatore a due poli (passa-banda a guadagno unitario al picco)
function reson(f, T, fs) {
  const r = Math.exp(-6.9 / (T * fs)), w = 2 * Math.PI * f / fs;
  return { a1: -2 * r * Math.cos(w), a2: r * r, g: (1 - r * r) * 0.5, y1: 0, y2: 0, x1: 0, x2: 0 };
}
function resonTick(o, x) {
  const y = o.g * (x - o.x2) - o.a1 * o.y1 - o.a2 * o.y2;
  o.x2 = o.x1; o.x1 = x; o.y2 = o.y1; o.y1 = y;
  return y;
}

// Passa-basso di 2° ordine (Q 0.5, bilineare), normalizzato a guadagno 1 sulla fondamentale f0
function lp2(fc, f0, fs) {
  const w = Math.tan(Math.PI * fc / fs), q = 0.5, n = 1 / (1 + w / q + w * w);
  const b0 = w * w * n, a1 = 2 * (w * w - 1) * n, a2 = (1 - w / q + w * w) * n, t = 2 * Math.PI * f0 / fs;
  // |H(e^jt)| = |b0 (1 + 2z^-1 + z^-2)| / |1 + a1 z^-1 + a2 z^-2|
  const nr = 1 + 2 * Math.cos(t) + Math.cos(2 * t), ni = -2 * Math.sin(t) - Math.sin(2 * t);
  const dr = 1 + a1 * Math.cos(t) + a2 * Math.cos(2 * t), di = -a1 * Math.sin(t) - a2 * Math.sin(2 * t);
  const g = Math.hypot(dr, di) / (b0 * Math.hypot(nr, ni));
  return { c: [b0 * g, a1, a2], z: new Float64Array(4) };
}
function lpTick(o, x) {
  const c = o.c, z = o.z;
  const y = c[0] * (x + 2 * z[0] + z[1]) - c[1] * z[2] - c[2] * z[3]; z[1] = z[0]; z[0] = x; z[3] = z[2]; z[2] = y;
  return y;
}

class Voice {
  constructor(d, fs) {
    this.d = d; this.fs = fs;
    // linee: 0..n-1 corde (polarizzazione verticale, accoppiate al ponticello), n = polarizzazione orizzontale
    const S = [...d.strings, d.pol], n = d.strings.length, M = d.M;
    this.n = n; this.M = M; this.nl = n + 1;
    this.bufs = S.map(s => new Float32Array(s.N));
    this.N = Int32Array.from(S, s => s.N);
    this.k1 = Int32Array.from(S, s => s.k1);
    this.k2 = Int32Array.from(S, s => s.k2);
    this.w = new Int32Array(n + 1);
    this.thA = Float64Array.from(S, s => s.thA);
    this.b0 = Float64Array.from(S, s => s.b0);
    this.a1 = Float64Array.from(S, s => s.a1);
    this.thx = new Float64Array(n + 1); this.thy = new Float64Array(n + 1);
    this.ly = new Float64Array(n + 1);
    this.apx = new Float64Array((n + 1) * M); this.apy = new Float64Array((n + 1) * M);
    this.tmp = new Float64Array(n + 1);
    this.apA = d.apA; this.c = d.couple;
    this.damp = 1; this.dampT = 1;
    this.active = false;
    this.hOn = false; this.yh = 0; this.vh = 0; this.ys = 0; this.hT = 0; this.cp = 0;
    this.K = d.K; this.struck = n;
    // rumori meccanici: tonfo del tasto sul fondo, "clic" del martelletto, smorzatore che ricade
    this.kn = 0; this.knLp = 0; this.knDec = Math.exp(-1 / (0.004 * fs));
    this.knA = Math.exp(-2 * Math.PI * Math.min(2500, 300 + d.f0 * 1.5) / fs);
    this.thump = reson(85 + d.m * 0.6, 0.06, fs); this.thE = 0; this.thDec = Math.exp(-1 / (0.012 * fs));
    this.dn = 0; this.dnAmt = 0; this.dnLp = 0; this.dnDec = Math.exp(-1 / (0.03 * fs)); this.dnA = Math.exp(-2 * Math.PI * 420 / fs);
    // rilascio del tasto: scatto della molla + stridio del feltro che tocca la corda ancora viva
    this.rn = 0; this.rnLp = 0; this.bz = 0; this.bzLp = 0;
    // parziali longitudinali
    this.L = d.long ? d.long.f.map((f, i) => reson(f, i ? 0.12 : 0.2, fs)) : null;
    this.qh = 0; this.qx = 0; this.qa = Math.exp(-2 * Math.PI * 1.2 * d.f0 / fs);
    // duplex
    this.dup = d.duplex ? reson(d.duplex.f, d.duplex.T, fs) : null;
    this.lp = d.lp ? lp2(d.lp, d.f0, fs) : null;
    this.ob = new Float32Array(128); this.obFrame = -1;
    this.energy = 0; this.age = 0; this.kill = 0;
  }

  reset() {
    for (const b of this.bufs) b.fill(0);
    this.thx.fill(0); this.thy.fill(0); this.ly.fill(0); this.apx.fill(0); this.apy.fill(0);
    this.w.fill(0); this.hOn = false; this.energy = 0; this.kill = 0; this.damp = 1; this.dampT = 1;
    this.kn = 0; this.thE = 0; this.dn = 0; this.rn = 0; this.rnLp = 0; this.bz = 0; this.bzLp = 0;
    for (const o of [this.thump, this.dup, ...(this.L || [])]) if (o) { o.y1 = o.y2 = o.x1 = o.x2 = 0; }
    if (this.lp) this.lp.z.fill(0);
  }

  // rilascio: ogni tasto suona un po' diverso (forza, timbro e durata), come i pedali
  release(rel) {
    if (!rel || !this.active || this.age < 0.03) return;
    const fs = this.fs, r = Math.random;
    this.rn = rel * 0.00035 * (0.5 + r());                       // click del tasto che risale
    this.rnA = Math.exp(-2 * Math.PI * (2600 * (0.6 + 0.8 * r())) / fs);
    this.rnD = Math.exp(-1 / ((0.004 + 0.005 * r()) * fs));
    this.bz = Math.min(0.006, Math.sqrt(this.energy) * rel * (0.10 + 0.16 * r())); // feltro sulla corda
    this.bzA = Math.exp(-2 * Math.PI * (4500 * (0.7 + 0.6 * r())) / fs);
    this.bzD = Math.exp(-1 / (0.010 * fs));
  }

  strike(v0, hard, una, knock) {
    this.hOn = true; this.yh = 0; this.vh = v0; this.ys = 0; this.hT = 0; this.cp = 0;
    this.struck = (una > 0.5 && this.n === 3) ? 2 : this.n;
    this.K = this.d.K * hard * (1 - 0.4 * una);
    this.kn = knock * v0 * v0 * 0.0016 * (1 - 0.3 * una);
    this.thE = knock * v0 * 0.012;
    this.active = true; this.kill = 0; this.age = 0;
  }

  render(L, R, sym, i0, i1, dampT, frame, Bu) {
    const { n, nl, M, bufs, N, w, thA, b0, a1, thx, thy, ly, apx, apy, tmp, apA, c, d } = this;
    const gain = d.gain, gl = d.gl, gr = d.gr;
    const fs = this.fs, ob = this.ob;
    if (this.obFrame !== frame) { ob.fill(0); this.obFrame = frame; }
    // smorzatore che ricade su una corda che vibra: breve tonfo di feltro (segue il cursore del rumore di rilascio)
    if (dampT < 0.99 && this.dampT >= 0.99 && this.age > 0.03) this.dn = Math.min(0.02, Math.sqrt(this.energy) * 0.5) * this.dnAmt;
    this.dampT = dampT;
    const rb0 = d.rb[0], rb1 = d.rb[1], rb2 = d.rb[2], lpf = this.lp;
    const Ls = this.L, lg = d.long ? d.long.g : 0, dup = this.dup, dg = d.duplex ? d.duplex.g : 0;
    let damp = this.damp, en = 0;
    for (let i = i0; i < i1; i++) {
      damp += (dampT - damp) * 0.003;
      let sum = 0, bridge = 0;
      for (let s = 0; s < nl; s++) {
        const xo = bufs[s][w[s]];
        if (s < n) bridge += xo; else bridge += POLW * xo;
        let y = thA[s] * (xo - thy[s]) + thx[s]; thx[s] = xo; thy[s] = y;
        for (let m = 0, j = s * M; m < M; m++, j++) {
          const yy = apA * (y - apy[j]) + apx[j]; apx[j] = y; apy[j] = yy; y = yy;
        }
        y = b0[s] * y - a1[s] * ly[s]; ly[s] = y;
        y *= damp;
        tmp[s] = y; if (s < n) sum += y;
      }
      const cs = c * sum;
      for (let s = 0; s < nl; s++) {
        bufs[s][w[s]] = s < n ? tmp[s] - cs : tmp[s];
        w[s] = w[s] + 1 === N[s] ? 0 : w[s] + 1;
      }
      if (this.hOn) this.hammer();
      let out = -bridge * gain;
      // modulazione di tensione -> moto longitudinale -> parziali fantasma (f_i + f_j)
      if (Ls) {
        const q = bridge * bridge;
        this.qh = this.qa * (this.qh + q - this.qx); this.qx = q; // passa-alto
        let lo = 0.3 * this.qh;
        for (let r = 0; r < Ls.length; r++) lo += resonTick(Ls[r], this.qh) * (r ? 2.5 : 4);
        out -= lo * lg * gain;
      }
      if (dup) out += resonTick(dup, bridge) * dg * gain * 40;
      if (lpf) out = lpTick(lpf, out);
      if (this.kn > 1e-7) {
        this.knLp = this.knA * this.knLp + (1 - this.knA) * (Math.random() * 2 - 1);
        out += this.knLp * this.kn; this.kn *= this.knDec;
      }
      if (this.thE > 1e-7 || Math.abs(this.thump.y1) > 1e-7) {
        out += resonTick(this.thump, (Math.random() * 2 - 1) * this.thE) * 6;
        this.thE *= this.thDec;
      }
      if (this.dn > 1e-7) {
        this.dnLp = this.dnA * this.dnLp + (1 - this.dnA) * (Math.random() * 2 - 1);
        out += this.dnLp * this.dn; this.dn *= this.dnDec;
      }
      if (this.rn > 1e-8) {
        this.rnLp = this.rnA * this.rnLp + (1 - this.rnA) * (Math.random() * 2 - 1);
        out += this.rnLp * this.rn; this.rn *= this.rnD;
      }
      if (this.bz > 1e-8) {
        this.bzLp = this.bzA * this.bzLp + (1 - this.bzA) * (Math.random() * 2 - 1);
        out += this.bzLp * this.bz; this.bz *= this.bzD;
      }
      if (this.kill > 0) {
        out *= this.kill; this.kill -= 1 / (0.015 * fs);
        if (this.kill <= 0) { this.active = false; this.reset(); return; }
      }
      L[i] += out * gl; R[i] += out * gr; sym[i] += out; ob[i] = out;
      if (Bu) { Bu[0][i] += out * rb0; Bu[1][i] += out * rb1; Bu[2][i] += out * rb2; }
      en += out * out;
    }
    this.damp = damp;
    this.energy = en / Math.max(1, i1 - i0);
    this.age += (i1 - i0) / fs;
  }

  hammer() {
    const { bufs, N, w, k1, k2, struck, n } = this;
    const Z2 = 2 * this.d.Z, mh = this.d.mh, p = this.d.p, K = this.K, al = this.d.alpha;
    const dt = 1 / (this.fs * SUB);
    let vin = 0;
    for (let s = 0; s < struck; s++) {
      const b = bufs[s], nn = N[s];
      vin += b[(w[s] - k1[s] + nn) % nn] - b[(w[s] - k2[s] + nn) % nn];
    }
    vin /= struck;
    let Fs = 0;
    for (let i = 0; i < SUB; i++) {
      const comp = this.yh - this.ys;
      // feltro con isteresi: F = K (c^p + alpha d(c^p)/dt)  (Stulov; Hunt & Crossley)
      const cp = comp > 0 ? Math.pow(comp, p) : 0;
      let F = K * (cp + al * (cp - this.cp) / dt);
      this.cp = cp;
      if (F < 0 || comp <= 0) F = 0;
      const Fi = F / struck;
      this.vh -= F / mh * dt;
      this.yh += this.vh * dt;
      this.ys += (vin + Fi / Z2) * dt;
      Fs += Fi;
    }
    const dv = Fs / SUB / Z2;
    if (dv !== 0) {
      for (let s = 0; s < struck; s++) {
        const b = bufs[s], nn = N[s];
        b[(w[s] - k1[s] + nn) % nn] += dv;
        b[(w[s] - k2[s] + nn) % nn] -= dv;
      }
      // la polarizzazione orizzontale riceve una piccola parte dell'impulso
      const b = bufs[n], nn = N[n], dp = dv * this.d.polI;
      b[(w[n] - k1[n] + nn) % nn] += dp;
      b[(w[n] - k2[n] + nn) % nn] -= dp;
    }
    this.hT += 1 / this.fs;
    if (this.hT > 0.04 || (this.vh < 0 && this.yh < this.ys - 0.003)) this.hOn = false;
  }
}

export class PianoEngine {
  constructor(fs, o = {}) {
    this.fs = fs;
    this.voices = new Array(KEYS).fill(null);
    this.keyDown = new Uint8Array(KEYS);
    this.rel = new Float32Array(KEYS).fill(1);   // rapidità dello smorzatore dalla velocità di rilascio (1 = neutra)
    this.sost = new Uint8Array(KEYS);
    this.sustain = 0; this.una = 0; this.sostOn = false;
    this.queue = [];
    this.P = { hardness: 1, knock: 0, symp: 0.5, velCurve: 1.0, maxVoices: 56, damper: 1, relNoise: 0, engine: 'physical', body: 3 };
    // corpo dei bassi (ibrido): somma pesata delle corde gravi, poi passa-basso di 4° ordine su diretto L/R e tre tavole
    this.lay = null;
    this.layLp = Array.from({ length: 5 }, () => [new Biquad('lowpass', BODY_FC, 0.5412, fs), new Biquad('lowpass', BODY_FC, 1.3066, fs)]);
    // motore ibrido: campioni per la nota, corde fisiche solo per le risonanze
    this.smp = null;
    this.ks = Array.from({ length: KEYS }, () => ({ inst: [], ob: new Float32Array(128), obFrame: -1, energy: 0, lastT: -9, lastL: -1, ch: null, lo: null, loG: 0 }));
    this.kb = [new Float32Array(128), new Float32Array(128)];
    this.sdk = Float64Array.from({ length: KEYS }, (_, k) => 6.9 / (damperT60(k + LOW) * fs));
    this.skill = Math.exp(-6.9 / (0.1 * fs));
    this.sym = new Float32Array(128);
    this.levels = new Float32Array(KEYS);
    this.ver = 0;
    // rumori del pedale
    this.pn = 0; this.pnLp = 0; this.pnDec = Math.exp(-1 / (0.07 * fs));
    this.pnUp = Math.exp(-2 * Math.PI * 1800 / fs); this.pnDown = Math.exp(-2 * Math.PI * 380 / fs); this.pnA = this.pnUp;
    this.pnF = 70; this.pnD = 0.08;   // frequenza e smorzamento del tonfo, ricalcolati a ogni comando
    this.pt = 0; this.pth = { a1: -2 * Math.exp(-6.9 / (0.08 * fs)) * Math.cos(2 * Math.PI * 70 / fs), a2: Math.exp(-13.8 / (0.08 * fs)), g: 0.02, y1: 0, y2: 0, x1: 0, x2: 0 };
    this.ptDec = Math.exp(-1 / (0.015 * fs));
    if (o.params) Object.assign(this.P, o.params);
    if (o.design) this.setDesign(o.design);
    if (o.samples) this.smp = o.samples;
    if (o.events) this.push(o.events);
  }

  setDesign(d) {
    this.design = d; this.ver++;
    const fs = this.fs;
    // risonatori simpatici
    this.sb = d.map(x => {
      const len = Math.ceil(x.sympD) + 3;
      return { buf: new Float32Array(len), len, D: x.sympD, w: 0, prev: 0, g: 0, gU: x.sympG, gH: x.sympG ** (1 / SYM_T), gD: x.sympGd, e: 0 };
    });
    // voci inattive ricostruite subito, quelle attive alla prossima nota libera
    for (let k = 0; k < KEYS; k++) {
      const v = this.voices[k];
      if (!v || !v.active) this.voices[k] = null;
    }
  }

  push(evs) {
    for (const e of evs) this.queue.push(e);
    this.queue.sort((a, b) => a.t - b.t);
  }

  clear() { this.queue.length = 0; }

  keyOff(k, rv = 0) {
    this.keyDown[k] = 0;
    this.rel[k] = rv > 0 && this.sustain < 0.5 ? 2 ** ((rv - 64) / 64) : 1;   // col pedale giù decide il pedale
    const v = this.voices[k];
    if (v && v.active) v.release(this.P.relNoise ?? 0);
  }

  damperAmt(k) {
    const d = this.design[k];
    if (!d.hasDamper || this.keyDown[k] || this.sost[k]) return 0;
    return 1 - smooth(0.22, 0.72, this.sustain);
  }

  apply(e) {
    const k = e.k - LOW;
    switch (e.type) {
      case 'on': {
        if (k < 0 || k >= KEYS) return;
        if (e.v <= 0) { this.keyOff(k); return; }
        this.keyDown[k] = 1; this.rel[k] = 1;
        if (this.P.engine === 'hybrid' && this.smp) {
          this.sampleOn(k, e.v, this.now);
          if (!(BODY_W[k] > 0 && (this.P.body ?? 3) > 0)) break;
        }
        let v = this.voices[k];
        if (!v || (!v.active && v.ver !== this.ver)) { v = new Voice(this.design[k], this.fs); v.ver = this.ver; this.voices[k] = v; }
        if (!v.active) this.steal(k);
        // velocità del martelletto: da ~0.15 m/s (ppp) a ~6 m/s (fff)
        const x = Math.pow(Math.min(127, e.v) / 127, this.P.velCurve);
        v.strike(0.15 * Math.pow(40, x), this.P.hardness, this.una, this.P.knock);
        break;
      }
      case 'off': if (k >= 0 && k < KEYS) this.keyOff(k, e.rv); break;
      case 'cc':
        if (e.cc === 64) {
          const nv = e.v / 127;
          // smorzatori che si alzano tutti insieme (fruscio + leggero tonfo) o ricadono (tonfo di feltro).
          // ogni pressione è un po' diversa: forza, timbro e durata variano, altrimenti suona finta.
          if (nv >= 0.5 && this.sustain < 0.5) {        // pedale premuto: i feltri si staccano
            this.pn = 0.010 * (0.6 + 0.8 * Math.random());
            this.pnA = Math.exp(-2 * Math.PI * (1800 * (0.75 + 0.6 * Math.random())) / this.fs);
            this.pt = 0.006 * (0.5 + 0.9 * Math.random());
            this.pnF = 70 * (0.8 + 0.5 * Math.random());
            this.pnD = 0.08 * (0.8 + 0.5 * Math.random());
          } else if (nv < 0.5 && this.sustain >= 0.5) { // pedale rilasciato: i feltri ricadono sulle corde
            this.pn = 0.006 * (0.6 + 0.8 * Math.random());
            this.pnA = Math.exp(-2 * Math.PI * (380 * (0.7 + 0.7 * Math.random())) / this.fs);
            this.pt = 0.009 * (0.5 + 0.9 * Math.random());
            this.pnF = 70 * (0.8 + 0.5 * Math.random());
            this.pnD = 0.08 * (0.8 + 0.5 * Math.random());
          }
          if (this.pn > 0) {                            // il risonatore del tonfo cambia con l'evento
            const r = Math.exp(-6.9 / (this.pnD * this.fs));
            this.pth.a1 = -2 * r * Math.cos(2 * Math.PI * this.pnF / this.fs);
            this.pth.a2 = r * r;
            this.pth.y1 = 0; this.pth.y2 = 0;
          }
          this.sustain = nv;
        }
        else if (e.cc === 67) this.una = e.v / 127;
        else if (e.cc === 66) {
          const on = e.v >= 64;
          if (on && !this.sostOn) for (let i = 0; i < KEYS; i++) this.sost[i] = this.keyDown[i];
          if (!on) this.sost.fill(0);
          this.sostOn = on;
        } else if (e.cc === 123 || e.cc === 120) { this.keyDown.fill(0); this.sost.fill(0); }
        break;
      case 'panic':
        for (const s of this.ks) for (const o of s.inst) o.kill = true;
        this.keyDown.fill(0); this.sost.fill(0); this.sustain = 0; this.una = 0; this.sostOn = false;
        break;
    }
  }

  // campione più vicino (uno ogni terza minore) e strato di velocità più vicino; livello e brillantezza
  // vengono interpolati tra i due strati che racchiudono la velocità, così non ci sono salti di timbro.
  sampleOn(k, vel, t = 0) {
    const S = this.smp, m = k + LOW, ci = Math.min(S.data.length - 1, Math.round(k / 3)), c = LOW + ci * 3;
    const x = Math.max(1, Math.pow(Math.min(127, vel) / 127, this.P.velCurve) * 127);
    const N = S.noms, lv = S.lv[ci], br = S.br[ci], D = S.data[ci];
    let j = 0; while (j < N.length - 2 && x > N[j + 1]) j++;
    const ul = Math.min(1, Math.max(0, (x - N[j]) / (N[j + 1] - N[j])));
    const lvT = lv[j] + (lv[j + 1] - lv[j]) * ul;
    const brT = br[j] + (br[j + 1] - br[j]) * ul;
    const s = this.ks[k];
    let li = ul < 0.5 ? j : j + 1;
    // nota ribattuta: mai la stessa registrazione due volte di fila. Si pesca tra i due strati che racchiudono la velocità
    // e il successivo più vicino, ricondotti allo stesso livello e timbro. Dal Mi♭5 in su gli strati si somigliano
    // meno (fino a 5 dB) e il terzo non si usa; non si usa nemmeno se andrebbe alzato di oltre 6 dB (fruscio).
    if (t - s.lastT < 1.5) {
      const pool = [j, j + 1], far = ul < 0.5 ? j - 1 : j + 2;
      if (m < 75 && far >= 0 && far < N.length && lvT - lv[far] < 6) pool.push(far);
      const other = pool.filter(x => x !== s.lastL && D[x]);
      if (other.length) li = other[Math.floor(Math.random() * other.length)];
    }
    // strato non ancora scaricato: il più vicino tra quelli arrivati, riportato anche lui a livello e brillantezza giusti
    if (!D[li]) {
      let b = -1;
      for (let i = 0; i < N.length; i++) if (D[i] && (b < 0 || Math.abs(N[i] - x) < Math.abs(N[b] - x))) b = i;
      if (b < 0) return;
      li = b;
    }
    s.lastT = t; s.lastL = li;
    // micro-variazioni a ogni colpo: ±0,5 dB, ±1 cent, ±1 dB di brillantezza
    const uc = this.una * (this.design[k].strings.length === 3 ? 1 : 0.3);
    const gdB = lvT - lv[li] + (S.kdb ? S.kdb[k] : 0) + (Math.random() * 2 - 1) * 0.5, shelf = brT - br[li] + (Math.random() * 2 - 1) - UNA_DB * uc;
    // accordatura: trasposizione dal campione + correzione per tasto dell'sfz Accurate + temperamento/diapason/stretch
    const cents = this.design[k].smpCents + (S.tune ? S.tune[k] : 0) + (Math.random() * 2 - 1);
    const rate = 2 ** ((m - c) / 12 + cents / 1200);
    const tw = Math.tan(Math.PI * Math.min(S.fc[ci], 0.45 * this.fs) / this.fs);
    const tl = S.tails?.[ci]?.[li];
    // ribattuta: il martelletto non ferma la corda che vibra già (nel modello fisico ne resta il 100% entro 0,2 dB), i due
    // suoni si sommano. Restano i due precedenti più forti: gli altri sono coperti e costerebbero calcolo.
    if (!s.inst.length) s.ch = this.character(k, m - c);
    else for (const o of s.inst.filter(o => !o.kill).sort((a, b) => b.e - a.e).slice(2)) o.kill = true;
    s.inst.push({ buf: D[li], tl: tl ? tl.d : null, tr: tl ? tl.r / this.fs : 0, pos: 0, rate, g: SMP_G * (1 - SMP_VT + SMP_VT * (x / 127) ** 2) * 10 ** (gdB / 20) * (1 - 0.25 * this.una) / 32768, env: 1, res: 0, e: 0, age: 0, xc: SYM_A, xm: 0, xn: 0, uc: uc * UNA_TAIL, kill: false,
      // mensola di 1° ordine a fc: brillantezza dello strato riportata a quella della velocità suonata
      sh: Math.abs(shelf) > 0.05 ? 10 ** (shelf / 20) - 1 : 0, sa: (1 - tw) / (1 + tw), hl: 0, hr: 0, xl: 0, xr: 0 });
    // polifonia: oltre il limite si spegne l'istanza più debole (chi è già in coda vale ~30 dB meno)
    let cnt = 0, q = null, qe = Infinity;
    for (const t of this.ks) for (const o of t.inst) { if (o.kill) continue; cnt++; const e = o.g * (o.env + o.res) * (o.pos > SMP_TAIL * this.fs ? 0.03 : 1); if (e < qe) { qe = e; q = o; } }
    if (cnt > this.P.maxVoices && q) q.kill = true;
  }

  // banco di risonatori in parallelo sulle prime armoniche (y = x + Σ g·passabanda); null sul tasto registrato
  character(k, off) {
    if (!off || !CH_DB) return null;
    const f0 = this.design[k].f0, h0 = k + LOW < BODY_K ? 3 : 1, c = [], w = [1, 0.6, 0.35, 0.2, 0.12];
    let p = 0, q = 0;
    for (let i = 0; i < CH_N; i++) {
      const h = h0 + i, f = h * f0;
      if (f > 6000) break;
      const g = 10 ** ((hash(k, h) * 2 - 1) * (h === 1 ? CH_DB / 2 : CH_DB) / 20), al = Math.sin(2 * Math.PI * f / this.fs) / (4 * h), a0 = 1 + al;   // banda f0/2
      p += w[i] * g * g; q += w[i];
      c.push((g - 1) * al / a0, -2 * Math.cos(2 * Math.PI * f / this.fs) / a0, (1 - al) / a0);
    }
    if (!c.length) return null;
    const n = c.length / 3;
    return { n, c: Float64Array.from(c), y: new Float64Array(4 * n), x: new Float64Array(4), g: Math.sqrt((q + 1) / (p + 1)) };
  }

  renderSamples(SL, SR, sym, i0, i1) {
    const fs = this.fs, tau = Math.exp(-1 / (SYM_TAU * fs)), xa = 1 - Math.exp(-2 * Math.PI * SYM_HI / fs), xb = 1 - Math.exp(-2 * Math.PI * SYM_LO / fs), len = Math.max(1, i1 - i0);
    if (this.kb[0].length < i1) this.kb = [new Float32Array(i1), new Float32Array(i1)];
    const [KL, KR] = this.kb;
    for (let k = 0; k < KEYS; k++) {
      const s = this.ks[k];
      if (!s.inst.length) continue;
      if (s.obFrame !== this.blk) { s.ob.fill(0); s.obFrame = this.blk; }
      const ob = s.ob, amt = this.damperAmt(k), dk = Math.exp(-amt * this.sdk[k] * this.rel[k] * (this.P.damper ?? 1)), rk = Math.exp(-amt * 6.9 / (REL_T * fs));
      KL.fill(0, i0, i1); KR.fill(0, i0, i1);
      const rho = REL_RHO[k];
      let e = 0;
      for (const o of s.inst) {
        const buf = o.buf, end = (buf.length >> 1) - 2, mul = o.kill ? this.skill : dk, mr = o.kill ? this.skill : rk, rate = o.rate;
        const g = o.uc ? o.g * (1 + o.uc * (1 - Math.exp(-o.age / 0.6))) : o.g;
        const sh = o.sh, sa = o.sa, h0 = (1 + sa) / 2;
        const tl = o.tl, tr = o.tr, t0 = SMP_TAIL * fs, tend = tl ? (tl.length >> 1) - 3 : 0;
        let pos = o.pos, env = o.env, res = o.res, xc = o.xc, xl = o.xm, xh = o.xn, eo = 0;
        for (let i = i0; i < i1; i++) {
          let a = 0, b = 0;
          if (pos < end) {
            const p = pos | 0, f = pos - p, j = p << 1;
            a = buf[j] + (buf[j + 2] - buf[j]) * f; b = buf[j + 1] + (buf[j + 3] - buf[j + 1]) * f;
          }
          const q = tl ? (pos - t0) * tr : 0;
          if (q >= 1 && q < tend) {   // interpolazione cubica: a 12 kHz quella lineare lascerebbe immagini udibili
            const p = q | 0, f = q - p, j = p << 1;
            a += cubic(tl[j - 2], tl[j], tl[j + 2], tl[j + 4], f); b += cubic(tl[j - 1], tl[j + 1], tl[j + 3], tl[j + 5], f);
          } else if (pos >= end) { env = res = 0; break; }
          const ge = g * (env + res);
          a *= ge; b *= ge;
          if (sh) {
            o.hl = h0 * (a - o.xl) + sa * o.hl; o.xl = a; a += sh * o.hl;
            o.hr = h0 * (b - o.xr) + sa * o.hr; o.xr = b; b += sh * o.hr;
          }
          const mo = (a + b) * 0.5; xl += xa * (mo - xl); xh += xb * (xl - xh);
          const mx = (mo + xc * (xl - xh)) * SYM_G; sym[i] += mx; ob[i] += mx; eo += mo * mo;
          KL[i] += a; KR[i] += b;
          const en = env * mul; res = (res + (o.kill ? 0 : (env - en) * rho)) * mr; env = en; xc *= tau; pos += rate;
        }
        o.pos = pos; o.env = env; o.res = res; o.xc = xc; o.xm = xl; o.xn = xh; o.age += len / fs; o.e = eo / len; e += eo;
      }
      if (s.ch) this.colour(s.ch, KL, KR, i0, i1);
      const lo = BODY_S[k] * (this.P.body ?? 3);
      if (lo > 0) {
        if (!s.lo || s.loG !== lo) { s.loG = lo; s.lo = [0, 1].map(() => new Biquad('lowshelf', BODY_FC, Math.SQRT1_2, fs, 1 + lo)); }
        const [fl, fr] = s.lo;
        for (let i = i0; i < i1; i++) { SL[i] += fl.tick(KL[i]); SR[i] += fr.tick(KR[i]); }
      } else for (let i = i0; i < i1; i++) { SL[i] += KL[i]; SR[i] += KR[i]; }
      s.inst = s.inst.filter(o => o.env + o.res > 1e-4);
      s.energy = e / len;
    }
  }

  colour(h, KL, KR, i0, i1) {
    const { n, c, y, x, g } = h;
    for (let ch = 0; ch < 2; ch++) {
      const B = ch ? KR : KL, o = ch * 2 * n;
      let x1 = x[2 * ch], x2 = x[2 * ch + 1];
      for (let i = i0; i < i1; i++) {
        const v = B[i], d = v - x2;
        let t = v;
        for (let j = 0; j < n; j++) {
          const q = o + 2 * j, w = d * c[3 * j] - c[3 * j + 1] * y[q] - c[3 * j + 2] * y[q + 1];
          y[q + 1] = y[q]; y[q] = w; t += w;
        }
        x2 = x1; x1 = v; B[i] = t * g;
      }
      x[2 * ch] = x1; x[2 * ch + 1] = x2;
    }
  }

  // pausa/stop: tutto tace subito (corde, campioni, risonanze simpatiche, rumori del pedale)
  silence() {
    for (const v of this.voices) if (v && v.active) { v.active = false; v.reset(); }
    for (const s of this.ks) { s.inst.length = 0; s.energy = 0; }
    if (this.sb) for (const r of this.sb) { r.buf.fill(0); r.prev = 0; r.e = 0; }
    this.pn = 0; this.pt = 0; this.pth.y1 = this.pth.y2 = 0;
    this.levels.fill(0);
  }

  steal(except) {
    let cnt = 0, q = -1, qe = Infinity;
    for (let k = 0; k < KEYS; k++) {
      const v = this.voices[k];
      if (!v || !v.active || v.kill > 0) continue;
      cnt++;
      if (k !== except && v.age > 0.05 && v.energy < qe) { qe = v.energy; q = k; }
    }
    if (cnt >= this.P.maxVoices && q >= 0) this.voices[q].kill = 1;
  }

  render(L, R, frame0, Bu = null, Sm = null) {
    const n = L.length, fs = this.fs;
    this.Sm = Sm;
    this.Bu = Bu;
    this.blk = (this.blk || 0) + 1;
    if (this.sym.length !== n) this.sym = new Float32Array(n);
    const sym = this.sym; sym.fill(0);
    let i0 = 0;
    const q = this.queue;
    while (i0 < n) {
      let i1 = n;
      this.now = (frame0 + i0) / fs;
      while (q.length && Math.round(q[0].t * fs) <= frame0 + i0) this.apply(q.shift());
      if (q.length) i1 = Math.min(n, Math.max(i0 + 1, Math.round(q[0].t * fs) - frame0));
      if (this.design) {
        this.segment(L, R, sym, i0, i1);
        if (this.smp) this.renderSamples(this.Sm ? this.Sm[0] : L, this.Sm ? this.Sm[1] : R, sym, i0, i1);
      }
      i0 = i1;
    }
    this.sympathetic(L, R, sym, n);
  }

  segment(L, R, sym, i0, i1) {
    const hyb = this.P.engine === 'hybrid' && this.smp, n = L.length;
    let Y = null;
    if (hyb) {   // ibrido: le corde suonano solo come corpo dei bassi (vedi BODY_W), in buffer a parte
      if (!this.lay || this.lay.n !== n) this.lay = { n, acc: Array.from({ length: 5 }, () => new Float32Array(n)), tmp: Array.from({ length: 6 }, () => new Float32Array(n)) };
      Y = this.lay;
      for (const a of Y.acc) a.fill(0, i0, i1);
    }
    for (let k = 0; k < KEYS; k++) {
      const v = this.voices[k];
      if (!v || !v.active) continue;
      const amt = this.damperAmt(k), dT = 1 - amt * (1 - v.d.gd ** this.rel[k]);
      v.dnAmt = this.P.relNoise ?? 0;
      if (!hyb) { v.render(L, R, sym, i0, i1, dT, this.blk, this.Bu); continue; }
      const T = Y.tmp, w = BODY_W[k] * (this.P.body ?? 3) * Math.exp(-Math.max(0, v.age - BODY_HOLD) * 6.9 / BODY_T60);
      for (const a of T) a.fill(0, i0, i1);
      v.render(T[0], T[1], T[2], i0, i1, dT, this.blk, [T[3], T[4], T[5]]);
      if (w > 0) for (let c = 0; c < 5; c++) { const s = T[c < 2 ? c : c + 1], a = Y.acc[c]; for (let i = i0; i < i1; i++) a[i] += w * s[i]; }
    }
    if (!hyb) return;
    const outs = [L, R, ...(this.Bu || [])];
    for (let c = 0; c < outs.length; c++) {
      const a = Y.acc[c], o = outs[c], [f1, f2] = this.layLp[c];
      for (let i = i0; i < i1; i++) o[i] += f2.tick(f1.tick(a[i]));
    }
  }

  sympathetic(L, R, sym, n) {
    // rumore del meccanismo del pedale (leva dei feltri + tonfo del feltro):
    // entra anche nelle corde libere, che rispondono per simpatia
    const pns = this.P.pedNoise ?? 0;
    if (pns > 0 && (this.pn > 1e-7 || this.pt > 1e-7 || Math.abs(this.pth.y1) > 1e-8)) {
      for (let i = 0; i < n; i++) {
        this.pnLp = this.pnA * this.pnLp + (1 - this.pnA) * (Math.random() * 2 - 1);
        const t = this.pt > 1e-7 ? (Math.random() * 2 - 1) * this.pt : 0;
        const o = (this.pnLp * this.pn + resonTick(this.pth, t) * 3) * pns;
        L[i] += o; R[i] += o; sym[i] += o * 4; if (this.Bu) this.Bu[1][i] += o;
        this.pn *= this.pnDec; this.pt *= this.ptDec;
      }
    }
    const amt = this.P.symp * 0.0016, hyb = this.P.engine === 'hybrid' && this.smp;
    if (amt <= 0) return;
    for (let k = 0; k < KEYS; k++) {
      const r = this.sb[k], open = 1 - this.damperAmt(k);
      const gT = r.gD + ((hyb ? r.gH : r.gU) - r.gD) * open;
      if (open < 0.01 && r.e < 1e-12) { r.g = gT; continue; }
      const { buf, len, D } = r;
      const v = this.voices[k], own = v && v.obFrame === this.blk ? v.ob : null;
      const ks = this.ks[k], ownS = ks.obFrame === this.blk && ks.inst.length ? ks.ob : null;
      let w = r.w, prev = r.prev, g = r.g, e = 0;
      const di = Math.floor(D), fr = D - di;
      const gl = this.design[k].gl, gr = this.design[k].gr, rb = this.design[k].rb, Bu = this.Bu;
      for (let i = 0; i < n; i++) {
        g += (gT - g) * 0.002;
        let p0 = w - di; if (p0 < 0) p0 += len;
        let p1 = p0 - 1; if (p1 < 0) p1 += len;
        const rd = buf[p0] + (buf[p1] - buf[p0]) * fr;
        const fb = 0.5 * (rd + prev); prev = rd;
        // la corda risuona per le altre note, non per sé stessa (quella è già la voce)
        buf[w] = (sym[i] - (own ? own[i] : 0) - (ownS ? ownS[i] : 0)) * amt + g * fb;
        if (++w === len) w = 0;
        L[i] += fb * gl; R[i] += fb * gr; e += fb * fb;
        if (Bu) { Bu[0][i] += fb * rb[0]; Bu[1][i] += fb * rb[1]; Bu[2][i] += fb * rb[2]; }
      }
      r.w = w; r.prev = prev; r.g = g; r.e = e / n;
    }
  }

  // stato per la grafica + liberazione delle voci esaurite
  housekeeping() {
    let active = 0;
    for (let k = 0; k < KEYS; k++) {
      const v = this.voices[k];
      let lv = 0;
      if (v && v.active) {
        if (!v.hOn && v.age > 0.25 && v.energy < 2e-11) { v.active = false; v.reset(); }
        else { active++; lv = Math.sqrt(v.energy); }
      }
      const s = this.ks[k];
      if (s.inst.length) { active += s.inst.length; lv = Math.max(lv, Math.sqrt(s.energy)); } else s.energy = 0;
      this.levels[k] = lv;
    }
    return active;
  }
}

// Limitatore con anticipo (lookahead): il guadagno scende prima del picco con una
// rampa morbida, quindi niente saturazione né distorsione da compressore rapido.
// Agisce solo sopra il tetto di -1 dBFS: sotto, il segnale passa intatto.
// Biquad RBJ (usato per la banda laterale dell'ampiezza stereo)
class Biquad {
  constructor(type, f, Q, fs, gain = 1) {   // gain (ampiezza): solo per la mensola
    const w = 2 * Math.PI * f / fs, cw = Math.cos(w), al = Math.sin(w) / (2 * Q), a0 = 1 + al;
    const lp = type === 'lowpass';
    const b0 = lp ? (1 - cw) / 2 : (1 + cw) / 2;
    const b1 = lp ? 1 - cw : -(1 + cw);
    const b2 = b0;
    this.b0 = b0 / a0; this.b1 = b1 / a0; this.b2 = b2 / a0;
    this.a1 = -2 * cw / a0; this.a2 = (1 - al) / a0;
    if (type === 'lowshelf') {
      const A = Math.sqrt(gain), p = A + 1, m = A - 1, q = 2 * Math.sqrt(A) * al, d = p + m * cw + q;
      this.b0 = A * (p - m * cw + q) / d; this.b1 = 2 * A * (m - p * cw) / d; this.b2 = A * (p - m * cw - q) / d;
      this.a1 = -2 * (m + p * cw) / d; this.a2 = (p + m * cw - q) / d;
    }
    this.x1 = this.x2 = this.y1 = this.y2 = 0;
  }
  tick(x) {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1; this.x1 = x; this.y2 = this.y1; this.y1 = y;
    return y;
  }
}

export class Limiter {
  constructor(fs) {
    this.W = Math.max(8, Math.round(0.005 * fs));        // anticipo 5 ms
    const W = this.W;
    this.dl = [new Float32Array(W), new Float32Array(W)];
    this.gq = new Float64Array(W); this.gp = 0;          // finestra per il minimo
    this.mq = new Float64Array(W); this.mt = new Int32Array(W); this.mh = 0; this.mn = 0; this.t = 0;
    this.box = new Float64Array(W).fill(1); this.bs = W; this.bp = 0;
    this.rel = 1; this.rc = 1 - Math.exp(-1 / (0.35 * fs));
    this.p = 0; this.gr = 1;
    this.ceil = 10 ** (-1 / 20); this.th = 10 ** (-12 / 20);
  }
  target(a) {
    return a <= this.ceil ? 1 : this.ceil / a;
  }
  process(L, R) {
    const { W, dl, mq, mt, box } = this;
    const n = L.length;
    for (let i = 0; i < n; i++) {
      const l = L[i], r = R[i];
      const g = this.target(Math.max(Math.abs(l), Math.abs(r)));
      // minimo scorrevole (coda monotona) sulle ultime W richieste
      const t = this.t++;
      while (this.mn > 0 && mq[(this.mh + this.mn - 1) % W] >= g) this.mn--;
      if (this.mn === W) { this.mh = (this.mh + 1) % W; this.mn--; }
      mq[(this.mh + this.mn) % W] = g; mt[(this.mh + this.mn) % W] = t; this.mn++;
      while (t - mt[this.mh] >= W) { this.mh = (this.mh + 1) % W; this.mn--; }
      const env = mq[this.mh];
      this.rel = env < this.rel ? env : this.rel + (env - this.rel) * this.rc;
      // media mobile: rampa lineare lunga quanto l'anticipo
      this.bs += this.rel - box[this.bp]; box[this.bp] = this.rel; this.bp = (this.bp + 1) % W;
      const gg = this.bs / W;
      const p = this.p;
      L[i] = dl[0][p] * gg; R[i] = dl[1][p] * gg;
      dl[0][p] = l; dl[1][p] = r; this.p = (p + 1) % W;
      if (gg < this.gr) this.gr = gg;
    }
    if ((this.t & 0xffff) < n) { let s = 0; for (const v of box) s += v; this.bs = s; } // niente deriva
  }
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  // Ampiezza stereo: allarga solo la banda 120-1500 Hz del canale laterale (differenza L-R),
  // dove il video di riferimento ha corpo decorrelato. Il canale medio (L+R)/2 resta intatto,
  // quindi il mix in mono non cambia.
  class WidthProcessor extends AudioWorkletProcessor {
    static get parameterDescriptors() {
      return [{ name: 'amount', defaultValue: 6, minValue: 0, maxValue: 12, automationRate: 'k-rate' }];
    }
    constructor() {
      super();
      this.hp = new Biquad('highpass', 120, Math.SQRT1_2, sampleRate);
      this.lp = new Biquad('lowpass', 1500, Math.SQRT1_2, sampleRate);
    }
    process(ins, outs, params) {
      const i = ins[0], o = outs[0];
      if (!i || !i.length) { o[0].fill(0); if (o[1]) o[1].fill(0); return true; }
      const L = i[0], R = i[1] || i[0], OL = o[0], OR = o[1] || o[0];
      const g = 10 ** ((params.amount[0] ?? 6) / 20);
      for (let n = 0; n < L.length; n++) {
        const m = (L[n] + R[n]) * 0.5, s = (L[n] - R[n]) * 0.5;
        const s2 = s + (g - 1) * this.lp.tick(this.hp.tick(s));
        OL[n] = m + s2; OR[n] = m - s2;
      }
      return true;
    }
  }
  registerProcessor('pianoform-width', WidthProcessor);

  class LimiterProcessor extends AudioWorkletProcessor {
    constructor() { super(); this.lim = new Limiter(sampleRate); }
    process(ins, outs) {
      const i = ins[0], o = outs[0];
      if (!i || !i.length) { o[0].fill(0); if (o[1]) o[1].fill(0); return true; }
      o[0].set(i[0]); if (o[1]) o[1].set(i[1] || i[0]);
      this.lim.process(o[0], o[1] || o[0]);
      return true;
    }
  }
  registerProcessor('pianoform-limiter', LimiterProcessor);

  class PianoProcessor extends AudioWorkletProcessor {
    constructor(opt) {
      super();
      const o = opt.processorOptions || {};
      this.eng = new PianoEngine(sampleRate, o);
      this.tick = 0;
      this.port.onmessage = (ev) => {
        const m = ev.data, e = this.eng;
        if (m.type === 'design') e.setDesign(m.design);
        else if (m.type === 'params') Object.assign(e.P, m.params);
        else if (m.type === 'events') e.push(m.events);
        else if (m.type === 'clear') e.clear();
        else if (m.type === 'silence') e.silence();
        else if (m.type === 'samples') e.smp = { noms: m.noms, lv: m.lv, br: m.br, fc: m.fc, tune: m.tune, kdb: m.kdb, data: m.data };
        else if (m.type === 'layer') m.pcm.forEach((d, i) => { e.smp.data[i][m.l] = d; });
        else if (m.type === 'ping') this.port.postMessage({ type: 'pong' });
        else if (m.type === 'tails') { if (e.smp) e.smp.tails = m.tails; }
      };
    }
    process(_in, outs) {
      const o = outs[0], L = o[0], R = o[1] || o[0];
      const b = outs[1], s = outs[2];
      this.eng.render(L, R, currentFrame, b && b.length === 3 ? b : null, s && s.length === 2 ? s : null);
      if (++this.tick % 5 === 0) {
        const active = this.eng.housekeeping();
        this.port.postMessage({ type: 'levels', levels: this.eng.levels.slice(), active, sustain: this.eng.sustain });
      }
      return true;
    }
  }
  registerProcessor('pianoform-piano', PianoProcessor);
}
