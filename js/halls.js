// Sale calcolate: forma, materiali e posto d'ascolto → risposta all'impulso binaurale.
// Prime riflessioni con le sorgenti immagine (Allen & Berkley 1979), coda diffusa con il livello e il
// decadimento della teoria statistica (Eyring; Barron & Lee 1988): il rapporto tra suono diretto e
// riverbero di ogni posto esce dal calcolo, non è regolato a mano.
// Misure in metri: x dal fondo del palco verso la platea, y in larghezza, z in altezza.
// Assorbimento per ottava (125, 250, 500, 1k, 2k, 4k+ Hz).

const C = 343, EDGES = [177, 354, 707, 1414, 2828], NB = 6;
const AIR = [0.0001, 0.0003, 0.0006, 0.001, 0.0019, 0.0058];   // assorbimento dell'aria (1/m), 20 °C, 50 %
const Q = 2.5;                                                  // direttività del coperchio aperto verso la sala

export const HALLS = {
  concert: {
    name: 'Concert hall', size: [44, 22, 17], src: [6, 10.6, 1.2],
    walls: [0.2, 0.18, 0.16, 0.15, 0.15, 0.15], floor: [0.3, 0.45, 0.57, 0.62, 0.65, 0.62], ceil: [0.15, 0.1, 0.06, 0.05, 0.05, 0.05],
    seats: [['On stage', 8.6, 12.4, 1.3], ['Front row', 13, 11, 1.2], ['Middle of the stalls', 23, 11.6, 1.6], ['Balcony', 38, 12, 8]],
  },
  salon: {
    name: 'Wooden salon', size: [14, 9, 5.5], src: [3, 4.2, 1.1],
    walls: [0.28, 0.22, 0.17, 0.15, 0.14, 0.13], floor: [0.15, 0.25, 0.4, 0.5, 0.55, 0.55], ceil: [0.15, 0.11, 0.1, 0.08, 0.08, 0.08],
    seats: [['Beside the piano', 4.6, 5.3, 1.2], ['First chairs', 6.5, 4.6, 1.2], ['By the window', 8.5, 7.8, 1.2], ['By the door', 13, 2, 1.6]],
  },
  chapel: {
    name: 'Stone church', size: [38, 16, 20], src: [6, 7.6, 1.2],
    walls: [0.05, 0.06, 0.08, 0.09, 0.1, 0.11], floor: [0.1, 0.1, 0.12, 0.14, 0.16, 0.16], ceil: [0.05, 0.05, 0.04, 0.04, 0.05, 0.05],
    seats: [['Beside the piano', 8, 9, 1.3], ['First pews', 12, 8.3, 1.2], ['Nave', 21, 8.6, 1.2], ['Under the organ loft', 36, 6, 1.6]],
  },
  cistern: {
    name: 'Underground cistern', size: [30, 20, 7], src: [7, 9.4, 1.1],
    walls: [0.03, 0.035, 0.045, 0.05, 0.06, 0.08], floor: [0.01, 0.01, 0.015, 0.02, 0.02, 0.03], ceil: [0.03, 0.035, 0.045, 0.05, 0.06, 0.08],
    seats: [['Beside the piano', 9, 10.8, 1.3], ['Between the columns', 13, 7, 1.5], ['Across the water', 21, 12, 1.5], ['Far corner', 28.5, 2, 1.5]],
  },
};

// grandezze acustiche di sala e posto: T60 per banda, distanza, energia riflessa (diretto = 1), larghezza del piano visto dal posto
export function hallInfo(id, seat = 1) {
  const h = Object.hasOwn(HALLS, id ?? '') ? HALLS[id] : null; if (!h) return null;
  const [lx, ly, lz] = h.size, s = h.seats[Math.max(0, Math.min(h.seats.length - 1, seat | 0))];
  const Vol = lx * ly * lz, Sf = lx * ly, Sw = 2 * (lx + ly) * lz, S = 2 * Sf + Sw;
  const t60 = AIR.map((m, b) => 0.161 * Vol / (-S * Math.log(1 - (Sf * (h.floor[b] + h.ceil[b]) + Sw * h.walls[b]) / S) + 4 * m * Vol));
  const pos = s.slice(1), r = Math.hypot(pos[0] - h.src[0], pos[1] - h.src[1], pos[2] - h.src[2]);
  const dens = 4 * Math.PI * C * r * r / (Vol * Q);              // energia riflessa per secondo all'istante dell'emissione
  const energy = dens * t60[3] / 13.816 * Math.exp(-13.816 * r / C / t60[3]);
  return { h, name: s[0], pos, r, t60, dens, energy, width: Math.min(1, 2.6 / r) };
}

// Due canali (orecchio sinistro e destro) alla frequenza fs. Il suono diretto non c'è: ha ampiezza 1 e sta all'istante 0.
export function hallIR(fs, id, seat = 1) {
  const { h, pos, r, t60, dens } = hallInfo(id, seat), [lx, ly, lz] = h.size, Vol = lx * ly * lz;
  const mix = 0.0016 * Math.sqrt(Vol) + 0.02;                    // tempo di mescolamento: da qui in poi solo coda diffusa
  const n = Math.round(Math.min(8, Math.max(...t60) * 0.9 + 0.2) * fs), t0 = r / C;
  const fx = (h.src[0] - pos[0]) / r, fy = (h.src[1] - pos[1]) / r, fl = Math.hypot(fx, fy);   // si guarda verso il piano
  const ears = [0, 1].map(() => Array.from({ length: NB }, () => new Float32Array(n)));
  // sorgenti immagine fino al tempo di mescolamento; l'energia che perdono passa alla coda
  const R = (mix + t0) * C, wall = (refl, k) => Math.pow(1 - refl, k / 2);
  const mx = Math.ceil(R / lx / 2) + 1, my = Math.ceil(R / ly / 2) + 1, mz = Math.ceil(R / lz / 2) + 1;
  for (let i = -mx; i <= mx; i++) for (let j = -my; j <= my; j++) for (let k = -mz; k <= mz; k++) for (let p = 0; p < 8; p++) {
    const px = p & 1, py = p >> 1 & 1, pz = p >> 2;
    const nw = Math.abs(2 * i - px) + Math.abs(2 * j - py), nf = Math.abs(k - pz), nc = Math.abs(k);   // rimbalzi su pareti, pavimento, soffitto
    if (!(nw + nf + nc)) continue;
    const dx = 2 * i * lx + (px ? -1 : 1) * h.src[0] - pos[0], dy = 2 * j * ly + (py ? -1 : 1) * h.src[1] - pos[1], dz = 2 * k * lz + (pz ? -1 : 1) * h.src[2] - pos[2];
    const d = Math.hypot(dx, dy, dz), t = d / C - t0;
    if (t >= mix) continue;
    const side = (dx * fy - dy * fx) / fl / d;                    // seno dell'angolo laterale: > 0 a destra
    const spec = Math.sqrt(1 - Math.max(0, t) / mix) * r / d / Math.sqrt(Q);
    for (let e = 0; e < 2; e++) {
      const toward = e ? side : -side;
      const at = (t + 0.0045 - 0.00026 * toward) * fs, i0 = Math.floor(at), fr = at - i0;
      for (let b = 0; b < NB; b++) {
        const shadow = toward < 0 ? Math.pow(10, toward * [0, 0.05, 0.12, 0.25, 0.4, 0.6][b]) : 1;     // ombra della testa, più forte sugli acuti
        const g = spec * shadow * wall(h.walls[b], nw) * wall(h.floor[b], nf) * wall(h.ceil[b], nc) * Math.exp(-AIR[b] * (d - r) / 2);
        ears[e][b][i0] += g * (1 - fr); ears[e][b][i0 + 1] += g * fr;
      }
    }
  }
  // coda diffusa: stesso rumore in tutte le bande, ognuna col suo decadimento; sotto ~350 Hz le orecchie sono quasi d'accordo
  let seed = 90210;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 3.4641;               // varianza 1
  const env = t60.map(T => Math.sqrt(dens / fs) * Math.exp(-6.908 * t0 / T)), dec = t60.map(T => Math.exp(-6.908 / (T * fs)));
  const own = [0.45, 0.8, 1, 1, 1, 1], fade = Math.round(0.2 * n);      // le code più lunghe di 8 s sfumano, non si troncano
  for (let i = Math.round(0.0045 * fs); i < n; i++) {
    const t = i / fs, w = Math.sqrt(Math.min(1, t / mix)) * Math.min(1, (n - i) / fade), c = rnd(), a = [rnd(), rnd()];
    for (let b = 0; b < NB; b++) {
      const g = env[b] * w, o = own[b], q = Math.sqrt(1 - o * o);
      ears[0][b][i] += g * (o * a[0] + q * c); ears[1][b][i] += g * (o * a[1] + q * c);
      env[b] *= dec[b];
    }
  }
  // somma delle bande: a ogni confine un passa-basso sulla differenza tra banda sotto e banda sopra (somma esatta se sono uguali)
  return ears.map((x) => {
    const out = x[NB - 1].slice();
    for (let b = 0; b < NB - 1; b++) {
      const lo = x[b], hi = x[b + 1], w = Math.tan(Math.PI * EDGES[b] / fs), k = 1 / (1 + Math.SQRT2 * w + w * w);
      const b0 = w * w * k, a1 = 2 * (w * w - 1) * k, a2 = (1 - Math.SQRT2 * w + w * w) * k;
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < n; i++) {
        const u = lo[i] - hi[i], y = b0 * (u + 2 * x1 + x2) - a1 * y1 - a2 * y2;
        x2 = x1; x1 = u; y2 = y1; y1 = y; out[i] += y;
      }
    }
    return out;
  });
}
