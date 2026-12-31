// Vista 3D del pianoforte a coda (three.js, WebGL): materiali PBR, ombre, riflessi
// d'ambiente, bloom. Stessa interfaccia di PianoView (renderer.js), che resta come
// ripiego quando WebGL non è disponibile.
// Coordinate "nostre" in metri come in renderer.js: x verso gli acuti, y in alto,
// z dalla tastiera verso la coda. In three.js z punta verso l'osservatore, quindi
// il mondo usa z' = -z (helper V).

import * as THREE from 'three';
import { OrbitControls } from './vendor/addons/controls/OrbitControls.js';
import { EffectComposer } from './vendor/addons/postprocessing/EffectComposer.js';
import { RenderPass } from './vendor/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from './vendor/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from './vendor/addons/postprocessing/OutputPass.js';
import { RoundedBoxGeometry } from './vendor/addons/RoundedBoxGeometry.js';

const LOW = 21, KEYS = 88;
const WK = 0.0235, X0 = -52 * WK / 2;
const Y_RIM = 0.125, Y_STR = 0.052, Y_BASS = 0.066, Y_PLATE = 0.036, Y_LANE = 0.156, Y_BOT = -0.21, FLOOR = -0.74;
const Z_FRONT = -0.15, Z_AGR = 0.30, Z_STRIKE = 0.36, Z_PIVOT = 0.10;
const MAXN = 1200, NFLASH = 64, NRING = 12;
const isBlack = (m) => [1, 3, 6, 8, 10].includes(m % 12);
const BOFF = { 1: -0.22, 3: 0.22, 6: -0.28, 8: 0, 10: 0.28 };
const V = (x, y, z) => new THREE.Vector3(x, y, -z);

function cubic(out, p0, p1, p2, p3, n = 26) {
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1]]);
  }
}

function offsetPoly(pts, dist) { // dist>0 verso l'interno (poligono antiorario in x,z); può variare lungo il bordo: dist(x, z)
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
    let n1 = [b[1] - a[1], -(b[0] - a[0])], n2 = [c[1] - b[1], -(c[0] - b[0])];
    const l1 = Math.hypot(...n1) || 1, l2 = Math.hypot(...n2) || 1;
    n1 = [n1[0] / l1, n1[1] / l1]; n2 = [n2[0] / l2, n2[1] / l2];
    let m = [n1[0] + n2[0], n1[1] + n2[1]];
    const lm = Math.hypot(...m) || 1; m = [m[0] / lm, m[1] / lm];
    const d = typeof dist === 'function' ? dist(b[0], b[1]) : dist;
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

// lastra estrusa in verticale: contorno (x,z) nostro, da y0 a y1
function slabGeo(outer, holes, y0, y1, curve = 1, bevel = 0) {
  const sh = new THREE.Shape(outer.map(([x, z]) => new THREE.Vector2(x, z)));
  for (const h of holes) sh.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, z))));
  const geo = new THREE.ExtrudeGeometry(sh, { depth: y1 - y0, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: curve });
  geo.rotateX(-Math.PI / 2); geo.translate(0, y0, 0); // (x, z) → (x, y0.., -z)
  return geo;
}

function canvasTex(w, h, paint, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  paint(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function rnd(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function woodTex(base, dark, seed, stripes = 140) {
  return canvasTex(1024, 1024, (g, w, h) => {
    const r = rnd(seed);
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < stripes; i++) {
      const x = r() * w, lw = 1 + r() * 5;
      g.strokeStyle = dark; g.globalAlpha = 0.05 + r() * 0.18; g.lineWidth = lw;
      g.beginPath();
      for (let y = 0; y <= h; y += 32) g.lineTo(x + Math.sin(y * 0.006 + i) * 6 + (r() - 0.5) * 2, y);
      g.stroke();
    }
    g.globalAlpha = 0.05;
    for (let i = 0; i < 4000; i++) { g.fillStyle = r() > 0.5 ? '#fff' : '#000'; g.fillRect(r() * w, r() * h, 1, 2 + r() * 8); }
    g.globalAlpha = 1;
  });
}

const glowTex = () => canvasTex(128, 128, (g, w) => {
  const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, w, w);
}, false);

// studio fotografico: stanza buia con pannelli luminosi, usata solo come mappa d'ambiente
function studio() {
  const s = new THREE.Scene(); s.background = new THREE.Color(0x17171b);
  const panel = (w, h, x, y, z, col, k) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(k), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  panel(5, 1.6, -2.5, 6, -2, 0xfff0dc, 5);      // softbox principale, dietro in alto
  panel(0.5, 6, -7, 2.5, 1, 0xbfd4ff, 7);       // striscia fredda a sinistra
  panel(0.5, 6, 7, 2.5, -1, 0xffdcb4, 6);       // striscia calda a destra
  panel(7, 0.35, 0, 3.2, 7, 0xffffff, 5);       // filo di luce davanti
  panel(3, 3, 3, 7, 3, 0xffe8d0, 1.6);          // riempimento
  panel(12, 4, 0, 5.5, -7, 0x9aa4b8, 0.7);      // cielo dietro: schiarisce i piani orizzontali della lacca
  panel(14, 14, 0, -4, 0.01, 0x7a5a40, 0.3);     // il palco, visto dalle fasce verticali e dalle gambe
  panel(9, 1.2, 0, 0.9, 8, 0x8f97a8, 1.5);      // orizzonte davanti: disegna la fascia e le gambe
  panel(1.4, 3, -5, 1.2, 6, 0xffe2c0, 3); panel(1.4, 3, 5, 1.2, 6, 0xc4d4ff, 3);
  return s;
}

// barra del telaio: tubo lungo la curva, più grosso alle estremità dove si allarga sul telaio
function strutGeo(pts, r) {
  const c = new THREE.CatmullRomCurve3(pts, false, 'centripetal'), n = 72, rad = 14;
  const g = new THREE.TubeGeometry(c, n, r, rad, false), a = g.attributes.position, v = new THREE.Vector3(), o = new THREE.Vector3();
  for (let i = 0; i <= n; i++) {
    c.getPointAt(i / n, o);
    const e = Math.min(i, n - i) / n, k = 1 + 0.75 * Math.exp(-Math.pow((e - 0.035) / 0.03, 2)) - 0.55 * Math.exp(-Math.pow(e / 0.012, 2));
    for (let j = 0; j <= rad; j++) { const q = i * (rad + 1) + j; v.fromBufferAttribute(a, q).sub(o).multiplyScalar(k).add(o); a.setXYZ(q, v.x, v.y, v.z); }
  }
  g.computeVertexNormals();
  return g;
}

export class PianoView3D {
  constructor(canvas) {
    this.cv = canvas;
    const r = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    if (!r.getContext()) throw new Error('WebGL not available');
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0;
    this.r = r;
    this.camH = 0.4; this.lookahead = 3.2; this.speed = 0.55;
    this.depth = new Float32Array(KEYS); this.lift = new Float32Array(KEYS);
    this.phase = new Float32Array(KEYS).map((_, i) => i * 1.7);
    this.pdepth = { una: 0, sost: 0, sustain: 0 };
    this.flashes = [];
    this.quality = 'alta';
    this.ray = new THREE.Raycaster();
    this.scene = new THREE.Scene();
    this.cam = new THREE.PerspectiveCamera(36, 1, 0.05, 40);
    this.geometry();
    this.build();
    this.controls = new OrbitControls(this.cam, canvas);
    Object.assign(this.controls, {
      enableDamping: true, dampingFactor: 0.08, enablePan: false, rotateSpeed: 0.6,
      minPolarAngle: 0.2, maxPolarAngle: 1.42, minAzimuthAngle: -1.1, maxAzimuthAngle: 1.1,
      minDistance: 1.2, maxDistance: 7,
    });
    // tasto sinistro = suonare; destro = ruotare; rotella = avvicinare
    this.controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };
    canvas.addEventListener('dblclick', (e) => { if (!this.hitKey(e.offsetX, e.offsetY) && !this.hitPedal(e.offsetX, e.offsetY)) this.layout(); });
    document.fonts?.ready.then(() => this.paintText());
  }

  // ---------- geometria (identica alla vista 2D) ----------
  geometry() {
    const O = [[-0.75, 0], [0.75, 0], [0.75, 0.32]];
    cubic(O, [0.75, 0.32], [0.75, 0.80], [0.32, 0.92], [0.17, 1.42]);
    cubic(O, [0.17, 1.42], [0.03, 1.88], [-0.03, 2.25], [-0.42, 2.25]);
    cubic(O, [-0.42, 2.25], [-0.62, 2.25], [-0.75, 2.12], [-0.75, 1.92]);
    this.outer = O;
    const clampZ = (p, z) => p.map(([x, zz]) => [x, Math.max(z, zz)]);
    this.clampZ = clampZ;
    this.inner = clampZ(offsetPoly(O, 0.045), 0.075);
    this.plate = clampZ(offsetPoly(O, 0.065), 0.08);
    // apertura del telaio: stretta a sinistra, larga lungo la curva (lì il telaio porta i fori)
    const sm = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
    this.flank = (x, z) => { const l = sm(-0.45, -0.7, x) * sm(2.2, 1.8, z); return 0.1 * l + (0.115 + 0.095 * sm(0.3, 1.0, z)) * (1 - l); };
    this.opening = clampZ(offsetPoly(O, this.flank), Z_AGR - 0.006);   // le agraffe stanno appena dentro: i raggi delle corde partono da qui
    this.keys = [];
    let wi = 0;
    for (let m = LOW; m < LOW + KEYS; m++) {
      if (!isBlack(m)) { const x0 = X0 + wi * WK; this.keys.push({ m, black: false, x0: x0 + 0.0004, x1: x0 + WK - 0.0004, cx: x0 + WK / 2 }); wi++; }
      else { const cx = X0 + wi * WK + BOFF[m % 12] * 0.0137; this.keys.push({ m, black: true, x0: cx - 0.0068, x1: cx + 0.0068, cx }); }
    }
    this.strings = this.keys.map((k) => {
      const m = k.m, bass = m <= 40;
      const n = m < 29 ? 1 : m < 41 ? 2 : 3;
      const ang = bass ? 0.15 + (40 - m) * 0.0065 : -0.16 * Math.pow((108 - m) / 67, 1.6);
      const dir = [Math.sin(ang), Math.cos(ang)];
      const o = [k.cx, Z_AGR];
      const L = Math.min(2.2, rayPoly(o, dir, this.opening) + 0.012); // la corda finisce sulle punte d'attacco, al bordo del telaio
      const bt = L - Math.min(0.09, 0.035 + L * 0.04);
      return { m, n, bass, ang, dir, o, L, end: [o[0] + dir[0] * L, o[1] + dir[1] * L], bridge: [o[0] + dir[0] * bt, o[1] + dir[1] * bt], y: bass ? Y_BASS : Y_STR };
    });
  }

  // ---------- scena ----------
  build() {
    const S = this.scene;
    S.background = new THREE.Color(0x070605);
    S.fog = new THREE.Fog(0x070605, 5, 11);
    const pm = new THREE.PMREMGenerator(this.r);
    S.environment = pm.fromScene(studio(), 0.015).texture;
    S.environmentIntensity = 0.85;
    pm.dispose();

    // materiali
    const M = this.mat = {
      lacquer: new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.16, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04 }),
      frame: new THREE.MeshPhysicalMaterial({ roughness: 0.42, metalness: 0.85, clearcoat: 0.5, clearcoatRoughness: 0.25 }),   // ghisa verniciata: colore da setFinish
      strut: new THREE.MeshPhysicalMaterial({ roughness: 0.3, metalness: 1 }),
      brass: new THREE.MeshStandardMaterial({ color: 0xe2c27a, roughness: 0.22, metalness: 1 }),
      steel: new THREE.MeshStandardMaterial({ color: 0xcfd3da, roughness: 0.25, metalness: 1 }),
      felt: new THREE.MeshStandardMaterial({ color: 0x8c1a1c, roughness: 0.95 }),
      dwood: new THREE.MeshStandardMaterial({ color: 0x241710, roughness: 0.55 }),
      bridge: new THREE.MeshStandardMaterial({ color: 0x8a5129, roughness: 0.5 }),
    };
    // vetro: trasparente di fronte, pieno di taglio (Fresnel). Con la lacca l'opacità resta 1.
    this.glass = { value: 0 };
    M.lacquer.onBeforeCompile = (sh) => {
      sh.uniforms.uGlass = this.glass;
      sh.fragmentShader = 'uniform float uGlass;\n' + sh.fragmentShader.replace('#include <opaque_fragment>',
        `diffuseColor.a = mix(1.0, 0.3 + 0.65 * pow(1.0 - abs(dot(normalize(normal), normalize(vViewPosition))), 2.0), uGlass);
        #include <opaque_fragment>`);
    };
    const sb = woodTex('#c9a878', '#7a5630', 7, 260); sb.wrapS = sb.wrapT = THREE.RepeatWrapping; sb.rotation = -0.42; sb.repeat.set(1.3, 1.3);
    M.soundboard = new THREE.MeshStandardMaterial({ map: sb, roughness: 0.5, color: 0xffffff });
    const ve = woodTex('#5a2e16', '#1c0c04', 11, 220); ve.wrapS = ve.wrapT = THREE.RepeatWrapping; ve.repeat.set(4, 0.3);
    M.veneer = new THREE.MeshStandardMaterial({ map: ve, roughness: 0.35 });

    const add = (geo, mat, cast = true, recv = true, parent = S) => {
      const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = recv; parent.add(m); return m;
    };

    // palco in legno: assi sfalsate, che sfumano nel buio lontano dal piano
    const floorTex = canvasTex(2048, 2048, (g, w) => {
      const r = rnd(23), pw = 26;
      for (let x = 0, i = 0; x < w; x += pw, i++) {
        for (let y = -r() * 420; y < w;) {
          const l = 260 + r() * 300, k = 0.75 + r() * 0.5;
          g.fillStyle = `rgb(${92 * k | 0},${58 * k | 0},${34 * k | 0})`; g.fillRect(x, y, pw - 1.2, l - 1.5);
          g.strokeStyle = 'rgba(20,10,4,.35)'; g.lineWidth = 1;
          for (let q = 0; q < 4; q++) { const gx = x + r() * pw; g.beginPath(); g.moveTo(gx, y); g.lineTo(gx + (r() - 0.5) * 6, y + l); g.stroke(); }
          y += l;
        }
      }
      const gr = g.createRadialGradient(w / 2, w / 2, w * 0.08, w / 2, w / 2, w / 2);
      gr.addColorStop(0, 'rgba(7,6,5,.15)'); gr.addColorStop(0.45, 'rgba(7,6,5,.62)'); gr.addColorStop(1, 'rgba(7,6,5,1)');
      g.fillStyle = gr; g.fillRect(0, 0, w, w);
    });
    const floor = add(new THREE.PlaneGeometry(11, 11), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.5, metalness: 0 }), false, true);
    floor.rotation.x = -Math.PI / 2; floor.position.copy(V(0, FLOOR, 0.9));

    // cassa (anche ostacolo per i clic: i tasti proseguono nascosti sotto la fascia)
    this.occluders = [add(slabGeo(this.outer, [this.inner], Y_BOT, Y_RIM, 1, 0.004), M.lacquer)];
    this.solidOnly = [add(slabGeo(this.inner, [offsetPoly(this.inner, 0.006)], -0.004, Y_RIM - 0.002), M.veneer, false, true),
      add(slabGeo(this.inner, [], Y_BOT, -0.004), M.dwood, false, false)];
    const sbGeo = new THREE.ShapeGeometry(new THREE.Shape(this.inner.map(([x, z]) => new THREE.Vector2(x, z))));
    sbGeo.rotateX(-Math.PI / 2);
    const board = add(sbGeo, M.soundboard, false, true); board.position.y = 0.0;

    // onde sulla tavola: anelli che partono dal ponticello della nota suonata
    this.rings = Array.from({ length: NRING }, () => ({ p: new THREE.Vector4(0, 0, 99, 0), c: new THREE.Color() }));
    this.ringI = 0;
    this.ringMat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
      uniforms: { uS: { value: this.rings.map(r => r.p) }, uC: { value: this.rings.map(r => r.c) } },
      vertexShader: 'varying vec2 q; void main() { q = position.xz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `varying vec2 q; uniform vec4 uS[${NRING}]; uniform vec3 uC[${NRING}];
        void main() {
          vec3 c = vec3(0.0);
          for (int i = 0; i < ${NRING}; i++) {
            float a = uS[i].z; if (a > 2.2) continue;
            float d = distance(q, uS[i].xy), r = a * 0.62, w = 0.004 + 0.011 * a;
            float e = exp(-pow((d - r) / w, 2.0)) + 0.4 * exp(-pow((d - r * 0.62) / w, 2.0)) + 0.35 * exp(-d * d * 260.0 - a * 7.0);
            c += uC[i] * e * uS[i].w * exp(-a * 2.1);
          }
          gl_FragColor = vec4(c, 1.0);
        }`,
    });
    this.ringMesh = add(sbGeo, this.ringMat, false, false); this.ringMesh.position.y = 0.002;

    // ponticelli: nastri di legno che arrivano fin sotto le corde
    const ribbon = (arr, w, top) => {
      const c = new THREE.CatmullRomCurve3(arr.map(s => new THREE.Vector3(s.bridge[0], 0, s.bridge[1]))).getSpacedPoints(80);
      const side = (k) => c.map((p, i) => {
        const a = c[Math.max(0, i - 1)], b = c[Math.min(80, i + 1)], l = Math.hypot(b.x - a.x, b.z - a.z);
        return [p.x - (b.z - a.z) / l * w * k, p.z + (b.x - a.x) / l * w * k];
      });
      add(slabGeo([...side(1), ...side(-1).reverse()], [], 0, top), M.bridge);
    };
    ribbon(this.strings.filter(s => !s.bass), 0.012, Y_STR - 0.002);
    ribbon(this.strings.filter(s => s.bass), 0.013, Y_BASS - 0.002);

    // telaio in ghisa: lastra smussata con i fori lungo la curva, ciascuno col suo bordo lucido
    const holes = [], path = this.outer.filter(([x, z]) => z > 0.5 && x > -0.45);
    let walk = 0.02;
    for (let i = 1; i < path.length; i++) {
      const [ax, az] = path[i - 1], [bx, bz] = path[i], l = Math.hypot(bx - ax, bz - az);
      while (walk < l) {
        const t = walk / l, x = ax + (bx - ax) * t, z = az + (bz - az) * t, f = this.flank(x, z);
        const r = Math.min(0.043, (f - 0.05) * 0.29), d = 0.052 + (f - 0.05) / 2;
        holes.push([x - (bz - az) / l * d, z + (bx - ax) / l * d, r]);
        walk += r * 2 + 0.085;
      }
      walk -= l;
    }
    const circle = ([x, z, r]) => Array.from({ length: 40 }, (_, i) => [x + r * Math.cos(i * Math.PI / 20), z + r * Math.sin(i * Math.PI / 20)]);
    add(slabGeo(this.plate, [this.opening, ...holes.map(circle)], Y_PLATE - 0.012, Y_PLATE, 1, 0.0025), M.frame);
    const lip = new THREE.LatheGeometry([[0.93, -0.35], [0.95, 0.08], [1.0, 0.17], [1.07, 0.18], [1.13, 0.1], [1.17, 0.11], [1.22, 0.07], [1.26, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 56);
    for (const [x, z, r] of holes) { const m = add(lip, M.strut); m.scale.setScalar(r); m.position.copy(V(x, Y_PLATE, z)); }
    // viti del telaio
    const bolt = new THREE.SphereGeometry(0.0075, 18, 10, 0, 6.2832, 0, Math.PI / 2);
    for (let i = 1; i < holes.length; i++) {
      const [ax, az] = holes[i - 1], [bx, bz] = holes[i], l = Math.hypot(bx - ax, bz - az);
      const m = add(bolt, M.brass); m.position.copy(V((ax + bx) / 2 + (bz - az) / l * 0.03, Y_PLATE, (az + bz) / 2 - (bx - ax) / l * 0.03));
    }
    // barre: tra una sezione di corde e l'altra, ad arco sopra gli smorzatori
    const gap = (m) => { const a = this.strings[m - LOW], b = this.strings[m + 1 - LOW]; return [(a.o[0] + b.o[0]) / 2, (a.ang + b.ang) / 2]; };
    const arm = (x, ang, z0 = 0.235) => {
      const dir = [Math.sin(ang), Math.cos(ang)], L = rayPoly([x, Z_AGR + 0.02], dir, this.opening) + 0.055;
      const at = (t, y) => V(x + dir[0] * (z0 - Z_AGR + (L + Z_AGR - z0) * t), y, z0 + dir[1] * (L + Z_AGR - z0) * t);
      const far = Math.max(0.62, 1 - 0.16 / L), near = Math.min(0.3, 0.1 / L);
      add(strutGeo([at(0, Y_PLATE + 0.002), at(near * 0.45, 0.066), at(near, 0.1), at((near + far) / 2, 0.112), at(far, 0.1), at(1 - (1 - far) * 0.4, 0.066), at(1, Y_PLATE + 0.002)], 0.0085), M.strut);
    };
    for (const m of [54, 67, 81]) arm(...gap(m));
    const [bx] = gap(40); arm(bx + 0.006, this.strings[41 - LOW].ang); arm(bx - 0.006, this.strings[40 - LOW].ang);   // la Y tra bassi e tenore

    this.plateTex = canvasTex(1024, 256, () => {});
    const pt = add(new THREE.PlaneGeometry(0.25, 0.0625), new THREE.MeshStandardMaterial({ map: this.plateTex, transparent: true, roughness: 0.6 }), false, true);
    pt.rotation.x = -Math.PI / 2; pt.position.copy(V(-0.5, 0.0012, 1.12));   // marchio sulla tavola, come sui pianoforti veri

    // feltro rosso sotto le corde, tra caviglie e agraffe
    const strip = add(new THREE.BoxGeometry(-2 * X0 + 0.03, 0.01, 0.014), M.felt); strip.position.copy(V(0, Y_PLATE + 0.004, 0.262));

    // caviglie (con la spira di corda), agraffe, punte d'attacco (istanziati)
    this.strand = [];
    for (const s of this.strings) for (let u = 0; u < s.n; u++) this.strand.push({ s, u, off: (u - (s.n - 1) / 2) * 0.0028 });
    const nStr = this.strand.length;
    const pins = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0027, 0.0031, 0.03, 10), M.steel, nStr);
    const coil = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0043, 0.0043, 0.007, 12), M.steel, nStr);
    const hitch = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0014, 0.0014, 0.014, 6), M.steel, nStr);
    const agr = new THREE.InstancedMesh(new THREE.BoxGeometry(0.0085, 0.02, 0.007), M.brass, KEYS);
    const mx = new THREE.Matrix4();
    this.strand.forEach((w, i) => {
      const { s, u, off } = w, k = s.m - LOW, px = s.dir[1], pz = -s.dir[0];
      const row = s.n === 1 ? 1 : s.n === 2 ? u * 1.4 + 0.3 : u;
      w.pin = [s.o[0] + off * 1.9, 0.112 + row * 0.042 + (k % 3) * 0.011];
      mx.makeTranslation(V(w.pin[0], Y_PLATE + 0.013, w.pin[1])); pins.setMatrixAt(i, mx);
      mx.makeTranslation(V(w.pin[0], Y_PLATE + 0.012, w.pin[1])); coil.setMatrixAt(i, mx);
      mx.makeTranslation(V(s.end[0] + px * off, Y_PLATE + 0.006, s.end[1] + pz * off)); hitch.setMatrixAt(i, mx);
      if (!u) { mx.makeTranslation(V(s.o[0], s.y - 0.008, s.o[1])); agr.setMatrixAt(k, mx); }
    });
    for (const m of [pins, coil, hitch, agr]) { m.castShadow = true; m.receiveShadow = true; S.add(m); }
    this.buildStrings();

    // smorzatori
    this.dampBlock = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), M.dwood, KEYS);
    this.dampFelt = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), M.felt, KEYS);
    for (const m of [this.dampBlock, this.dampFelt]) { m.castShadow = true; m.receiveShadow = true; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); S.add(m); }
    this.updateDampers(true);

    // tastiera
    this.buildKeyboard(add);
    this.buildLegs(add);
    this.buildLid(add);

    // note in arrivo (additive, HDR per il bloom)
    const nmat = new THREE.MeshBasicMaterial({ color: 0xffffff, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false });
    this.notes = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), nmat, MAXN);
    this.notes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.notes.setColorAt(0, new THREE.Color()); this.notes.count = 0; this.notes.frustumCulled = false;
    const halo = canvasTex(64, 64, (g, w) => {
      const gr = g.createLinearGradient(0, 0, w, 0);
      gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(0.5, 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, w, w);
    }, false);
    const hgeo = new THREE.PlaneGeometry(1, 1); hgeo.rotateX(-Math.PI / 2);
    this.halos = new THREE.InstancedMesh(hgeo, new THREE.MeshBasicMaterial({ map: halo, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }), MAXN);
    this.halos.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.halos.setColorAt(0, new THREE.Color()); this.halos.count = 0; this.halos.frustumCulled = false;
    S.add(this.notes, this.halos);

    // guide d'ottava e linea d'attacco
    const og = new THREE.BufferGeometry();
    this.octaves = this.keys.filter(k => k.m % 12 === 0).map(k => k.x0 - 0.0004);
    og.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.octaves.length * 6), 3));
    const oc = new Float32Array(this.octaves.length * 6);
    for (let i = 0; i < this.octaves.length; i++) oc.set([0.17, 0.14, 0.09, 0, 0, 0], i * 6);
    og.setAttribute('color', new THREE.BufferAttribute(oc, 3));
    this.octLines = new THREE.LineSegments(og, new THREE.LineBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, toneMapped: false }));
    this.octLines.frustumCulled = false;
    const strike = add(new THREE.BoxGeometry(-2 * X0, 0.0012, 0.0016), new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.25, 0.8), toneMapped: false }), false, false);
    strike.position.copy(V(0, Y_LANE, Z_STRIKE));
    S.add(this.octLines);

    // lampi d'attacco
    const gt = glowTex();
    this.sprites = [];
    for (let i = 0; i < NFLASH; i++) {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: gt, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }));
      sp.frustumCulled = false; S.add(sp); this.sprites.push(sp);
    }

    // luci: chiave calda dall'alto a sinistra, controluce fredda, riempimento
    const key = new THREE.SpotLight(0xffe2bd, 22, 0, 0.5, 0.7, 1.6);
    key.position.copy(V(-1.3, 3.1, -0.9)); key.target.position.copy(V(0, 0, 0.8));
    key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0002; key.shadow.normalBias = 0.01;
    key.shadow.camera.near = 1; key.shadow.camera.far = 7; key.shadow.radius = 4;
    S.add(key, key.target);
    const rim = new THREE.SpotLight(0xb8c6ff, 5, 0, 0.4, 0.8, 1.5); rim.position.copy(V(-1.6, 2.8, 3.4)); rim.target.position.copy(V(0.2, 0.3, 1.2)); S.add(rim, rim.target);
    const fill = new THREE.SpotLight(0xffd7a8, 5, 0, 0.7, 1, 1.5); fill.position.copy(V(1.6, 1.4, -2.0)); fill.target.position.copy(V(0, -0.2, 0.3)); S.add(fill, fill.target);
    S.add(new THREE.HemisphereLight(0x3a3530, 0x0a0806, 0.8));
    this.keyLight = key;

    // post-produzione
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.r, rt);
    this.composer.addPass(new RenderPass(S, this.cam));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.55, 0.4, 1.3);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.paintText();
    this.setFinish('lacquer');
  }

  buildKeyboard(add) {
    const M = this.mat, S = this.scene;
    const white = new THREE.MeshPhysicalMaterial({ color: 0xe6e0d2, roughness: 0.34, clearcoat: 0.3, clearcoatRoughness: 0.2 });
    const black = new THREE.MeshPhysicalMaterial({ color: 0x0d0d0f, roughness: 0.28, clearcoat: 0.9, clearcoatRoughness: 0.12 });
    const wGeo = new RoundedBoxGeometry(WK - 0.0009, 0.021, 0.155, 2, 0.0016);
    const bGeo = new RoundedBoxGeometry(0.0128, 0.0125, 0.092, 2, 0.0018);
    this.keyObjs = [];
    this.hitMeshes = [];
    for (let k = 0; k < KEYS; k++) {
      const key = this.keys[k];
      const pivot = new THREE.Group(); pivot.position.copy(V(key.cx, 0, Z_PIVOT)); S.add(pivot);
      const mat = (key.black ? black : white).clone();
      const mesh = new THREE.Mesh(key.black ? bGeo : wGeo, mat);
      mesh.castShadow = true; mesh.receiveShadow = true;
      if (key.black) mesh.position.copy(new THREE.Vector3(0, 0.0063, -(-0.06 + 0.046 - Z_PIVOT)));
      else mesh.position.copy(new THREE.Vector3(0, -0.0105, -(Z_FRONT + 0.0775 - Z_PIVOT)));
      mesh.userData.k = k;
      pivot.add(mesh);
      this.keyObjs.push({ pivot, mesh, mat, base: mat.color.clone(), tint: new THREE.Color() });
      this.hitMeshes.push(mesh);
    }
    // letto, guanciali, listello frontale, fascia del nome
    const box = (w, h, d, x, y, z, mat) => { const m = add(new THREE.BoxGeometry(w, h, d), mat); m.position.copy(V(x, y, z)); return m; };
    box(-2 * X0 + 0.02, 0.04, 0.17, 0, -0.045, -0.083, M.lacquer);
    for (const sx of [-1, 1]) box(0.138, 0.097, 0.166, sx * 0.681, -0.0125, -0.083, M.lacquer);
    box(-2 * X0 + 0.004, 0.046, 0.008, 0, -0.04, -0.169, M.lacquer);
    box(-2 * X0, 0.012, 0.012, 0, 0.006, 0.006, M.dwood);
    this.brandTex = canvasTex(1024, 128, () => {});
    const br = add(new THREE.PlaneGeometry(0.34, 0.0425), new THREE.MeshStandardMaterial({ map: this.brandTex, emissiveMap: this.brandTex, emissive: 0xffffff, emissiveIntensity: 0.45, transparent: true, metalness: 0.9, roughness: 0.25, color: 0xffffff }), false, false);
    br.position.copy(V(0, 0.062, -0.0006));
  }

  buildLegs(add) {
    const M = this.mat, S = this.scene;
    const h = Y_BOT - FLOOR - 0.035;
    for (const [x, z] of [[-0.66, 0.12], [0.66, 0.12], [-0.36, 1.98]]) {
      const leg = add(new THREE.CylinderGeometry(0.05, 0.036, h, 28), M.lacquer); leg.position.copy(V(x, Y_BOT - h / 2, z));
      const cap = add(new THREE.CylinderGeometry(0.06, 0.06, 0.02, 28), M.lacquer); cap.position.copy(V(x, Y_BOT - 0.01, z));
      const ring = add(new THREE.CylinderGeometry(0.039, 0.039, 0.012, 28), M.brass); ring.position.copy(V(x, FLOOR + 0.041, z));
      const wh = add(new THREE.SphereGeometry(0.02, 16, 12), M.brass); wh.position.copy(V(x, FLOOR + 0.02, z));
    }
    // lira
    const zL = 0.17;
    for (const sx of [-1, 1]) {
      const p = add(new THREE.CylinderGeometry(0.014, 0.018, Y_BOT - FLOOR - 0.14, 16), M.lacquer);
      p.position.copy(V(sx * 0.11, (Y_BOT + FLOOR + 0.14) / 2, zL));
    }
    const plinth = add(new RoundedBoxGeometry(0.34, 0.07, 0.11, 3, 0.012), M.lacquer); plinth.position.copy(V(0, FLOOR + 0.105, zL));
    const top = add(new RoundedBoxGeometry(0.3, 0.03, 0.08, 3, 0.01), M.lacquer); top.position.copy(V(0, Y_BOT - 0.015, zL));
    const pedShape = [[-0.012, 0], [0.012, 0], [0.018, -0.07], [0.027, -0.11], [0.02, -0.128], [0, -0.133], [-0.02, -0.128], [-0.027, -0.11], [-0.018, -0.07]];
    const pg = slabGeo(pedShape, [], -0.006, 0.006, 6);
    this.pedals = {};
    this.pedalHitMeshes = [];
    [['una', -0.075], ['sost', 0], ['sustain', 0.075]].forEach(([k, x]) => {
      const piv = new THREE.Group(); piv.position.copy(V(x, FLOOR + 0.1, zL - 0.055)); S.add(piv);
      const m = new THREE.Mesh(pg, M.brass); m.castShadow = true; piv.add(m);
      const hit = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.05, 0.15), new THREE.MeshBasicMaterial()); hit.visible = false;
      hit.position.copy(V(0, 0, -0.075)); hit.userData.k = k; piv.add(hit);
      this.pedals[k] = piv; this.pedalHitMeshes.push(hit);
    });
    // etichette HTML dei pedali
    const host = this.cv.parentElement;
    this.pedLabels = {};
    for (const [k, l, h] of [['una', 'una corda', 'left shift'], ['sost', 'sostenuto', 'right shift'], ['sustain', 'sustain', 'space']]) {
      const d = document.createElement('div'); d.className = 'pedlab'; d.innerHTML = `${l}<small>${h}</small>`;
      host.appendChild(d); this.pedLabels[k] = d;
    }
  }

  buildLid(add) {
    const shape = this.clampZ(this.outer, 0.3).map(([x, z]) => [x + 0.75, z]);
    this.lid = new THREE.Group(); this.lid.position.set(-0.75, Y_RIM + 0.004, 0);
    const m = new THREE.Mesh(slabGeo(shape, [], 0, 0.02), this.mat.lacquer); m.castShadow = true; this.lid.add(m);
    this.scene.add(this.lid);
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.011, 1, 12), this.mat.lacquer); stick.castShadow = true;
    this.stick = stick; this.scene.add(stick);
    this.setLid('tolto');
  }

  setLid(mode) {
    this.lidMode = mode;
    const ang = mode === 'aperto' ? 0.62 : mode === 'mezzo' ? 0.2 : 0;
    this.lid.visible = mode !== 'tolto'; this.stick.visible = ang > 0 && this.lid.visible;
    this.lid.rotation.z = ang;
    if (ang > 0) { // asta: dal bordo della cassa al lato inferiore del coperchio
      const b = V(0.6, Y_RIM, 0.75), t = V(0.5, Y_RIM + 1.25 * Math.tan(ang), 0.75);
      this.stick.position.copy(b).add(t).multiplyScalar(0.5);
      this.stick.scale.set(1, b.distanceTo(t), 1);
      this.stick.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), t.clone().sub(b).normalize());
    }
  }

  // finitura: lacca nera con telaio dorato, oppure vetro con telaio argentato
  setFinish(f) {
    const glass = f === 'glass', M = this.mat, L = M.lacquer;
    L.color.set(glass ? 0x0e4a4c : 0x050505); L.emissive.set(glass ? 0x03191b : 0); L.roughness = glass ? 0.06 : 0.12;
    L.transparent = glass; L.depthWrite = !glass; L.needsUpdate = true;
    this.glass.value = glass ? 1 : 0;
    M.frame.color.set(glass ? 0xb9bec4 : 0xd9a441); M.strut.color.set(glass ? 0xe8ecf0 : 0xf0c470);
    for (const m of this.solidOnly) m.visible = !glass;
    this.r.shadowMap.needsUpdate = true;
  }

  setQuality(q) { this.quality = q; this.warm = false; this.resize(); }

  // scritta sulla tavola: dice il motore in uso
  setEngine(e) {
    const t = e === 'physical' ? 'PHYSICAL MODEL · WAVEGUIDES' : 'HYBRID · SAMPLES & PHYSICAL STRINGS';
    if (t === this.engineText) return;
    this.engineText = t;
    if (this.plateTex) this.paintText();
  }
  // punto a schermo (px) sul davanti del tasto k: ci si appoggiano le etichette della tastiera del computer
  keyPoint(k) {
    const key = this.keys[k];
    const p = (key.black ? V(key.cx, 0.0135, -0.047) : V(key.cx, 0.001, -0.128)).project(this.cam);
    return [(p.x + 1) / 2 * this.W, (1 - p.y) / 2 * this.H];
  }


  paintText() {
    const draw = (tex, fn) => { const c = tex.image, g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height); fn(g, c.width, c.height); tex.needsUpdate = true; };
    draw(this.plateTex, (g, w, h) => {
      g.textAlign = 'center'; g.fillStyle = 'rgba(45,26,10,0.85)';
      g.font = 'italic 600 150px "Cormorant Garamond", Georgia, serif'; g.fillText('Pianoform', w / 2, 150);
      g.font = '500 40px Inter, sans-serif'; g.fillText(this.engineText || '', w / 2, 220);
    });
    draw(this.brandTex, (g, w, h) => {
      g.font = '600 92px "Cormorant Garamond", Georgia, serif'; g.textBaseline = 'middle';
      const gr = g.createLinearGradient(w * 0.2, 0, w * 0.8, 0);
      gr.addColorStop(0, '#9b7a3a'); gr.addColorStop(0.5, '#f6dea2'); gr.addColorStop(1, '#9b7a3a');
      g.fillStyle = gr;
      const brand = 'PIANOFORM', tr = 18;
      let tw = -tr; for (const ch of brand) tw += g.measureText(ch).width + tr;
      let x = (w - tw) / 2; for (const ch of brand) { g.fillText(ch, x, h / 2); x += g.measureText(ch).width + tr; }
    });
  }

  // ---------- camera ----------
  resize() {
    const dpr = Math.min({ alta: 2, media: 1.75, bassa: 1.25 }[this.quality] ?? 2, window.devicePixelRatio || 1);
    const rc = this.cv.getBoundingClientRect();
    this.W = Math.max(1, rc.width); this.H = Math.max(1, rc.height);
    this.r.setPixelRatio(dpr); this.r.setSize(this.W, this.H, false);
    this.composer.setPixelRatio(dpr); this.composer.setSize(this.W, this.H);
    this.bloom.enabled = this.quality === 'alta';
    this.r.shadowMap.enabled = this.quality !== 'bassa';
    this.layout();
  }

  layout() {
    const cam = this.cam, h = this.camH, D = 1.3;
    cam.aspect = this.W / this.H; cam.clearViewOffset();
    const tgt = V(0, -0.1, 0.85);
    cam.position.copy(V(0, (0.75 + 1.0 * h) * D, 0.85 + (-2.5 + 0.35 * h) * D));
    cam.lookAt(tgt); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    if (this.controls) { this.controls.target.copy(tgt); this.controls.update(); }
    // inquadratura: cassa + tastiera + pedali (con le etichette), come nella vista 2D
    const pts = [];
    for (const [x, z] of this.outer) pts.push(V(x, Y_RIM, z));
    pts.push(V(-0.75, -0.06, -0.17), V(0.75, -0.06, -0.17), V(0, FLOOR, -0.02), V(-0.66, FLOOR, 0.12), V(0.66, FLOOR, 0.12));
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) {
      p.project(cam);
      const px = (p.x + 1) / 2 * this.W, py = (1 - p.y) / 2 * this.H;
      x0 = Math.min(x0, px); x1 = Math.max(x1, px); y0 = Math.min(y0, py); y1 = Math.max(y1, py);
    }
    y1 += 34; y0 -= 14; // spazio per le etichette sotto i pedali e sopra la coda
    const pad = 0.03, bw = (x1 - x0) * (1 + 2 * pad), bh = (y1 - y0) * (1 + 2 * pad);
    const asp = this.W / this.H;
    let rw = bw, rh = bh;
    if (rw / rh > asp) rh = rw / asp; else rw = rh * asp;
    const cx = (x0 + x1) / 2, cy = y1 + (y1 - y0) * pad - bh / 2 - (rh - bh) * 0.15;
    cam.setViewOffset(this.W, this.H, cx - rw / 2, cy - rh / 2, rw, rh);
    cam.updateProjectionMatrix();
  }

  // ---------- corde ----------
  // Cilindri istanziati, deformati nel vertex shader: posizione e materiale sono quelli PBR di three,
  // la vibrazione (e l'impulso che corre avanti e indietro lungo la corda) viene da aV e aC.
  buildStrings() {
    const N = this.strand.length, tot = N * 2;                // tratto vibrante + tratto caviglia → agraffa
    const base = new THREE.CylinderGeometry(1, 1, 1, 6, 28, true);
    const g = new THREE.InstancedBufferGeometry(); g.index = base.index; g.instanceCount = tot;
    for (const a of ['position', 'normal', 'uv']) g.setAttribute(a, base.attributes[a]);
    const O = new Float32Array(tot * 3), D = new Float32Array(tot * 4), R = new Float32Array(tot * 4);
    this.aV = new THREE.InstancedBufferAttribute(new Float32Array(tot * 4), 4).setUsage(THREE.DynamicDrawUsage); // ampiezza, fase, secondi dal colpo, forza
    this.aC = new THREE.InstancedBufferAttribute(new Float32Array(tot * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.strand.forEach(({ s, off, pin }, i) => {
      const px = s.dir[1], pz = -s.dir[0], m = s.m;
      const r = s.bass ? 0.00125 + (40 - m) * 0.00005 : 0.00072 + (108 - m) * 0.000004;
      const x = s.o[0] + px * off, z = s.o[1] + pz * off;
      O.set([x, s.y, -z], i * 3); D.set([s.dir[0], 0, -s.dir[1], s.L], i * 4);
      R.set(s.bass ? [r, 0.72, 0.36, 0.2] : [r, 0.8, 0.82, 0.86], i * 4);
      const y0 = Y_PLATE + 0.012, dx = x - pin[0], dy = s.y - y0, dz = -(z - pin[1]), l = Math.hypot(dx, dy, dz), j = N + i;
      O.set([pin[0], y0, -pin[1]], j * 3); D.set([dx / l, dy / l, dz / l, l], j * 4); R.set([s.bass ? 0.0009 : 0.0007, 0.8, 0.82, 0.86], j * 4);
    });
    g.setAttribute('aO', new THREE.InstancedBufferAttribute(O, 3)); g.setAttribute('aD', new THREE.InstancedBufferAttribute(D, 4));
    g.setAttribute('aR', new THREE.InstancedBufferAttribute(R, 4)); g.setAttribute('aV', this.aV); g.setAttribute('aC', this.aC);
    this.uPx = { value: 0 };                                   // mezzo spessore minimo a schermo, per unità di distanza
    const mat = new THREE.MeshStandardMaterial({ metalness: 0.9, roughness: 0.32 });
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uPx = this.uPx;
      sh.vertexShader = `uniform float uPx; attribute vec3 aO; attribute vec4 aD; attribute vec4 aR; attribute vec4 aV; attribute vec3 aC; varying vec3 vHot; varying vec3 vTint;
        ` + sh.vertexShader
        .replace('#include <beginnormal_vertex>', `vec3 T = aD.xyz, P = normalize(cross(vec3(0.0, 1.0, 0.0), -T)), U = cross(P, T);
          vec3 objectNormal = P * normal.x + U * normal.z;`)
        .replace('#include <begin_vertex>', `float t = position.y + 0.5, env = sin(PI * t);
          float w = env * sin(aV.y) + 0.35 * sin(2.0 * PI * t) * sin(aV.y * 2.1) + 0.18 * sin(3.0 * PI * t) * sin(aV.y * 3.3);
          float rad = max(aR.x, uPx * -(modelViewMatrix * vec4(aO + T * (aD.w * t), 1.0)).z) * (1.0 + 0.8 * env * min(1.0, aV.x * 160.0));
          vec3 transformed = aO + T * (aD.w * t) + P * (position.x * rad + aV.x * w) + U * (position.z * rad + aV.x * 0.3 * w);
          float head = abs(mod(aV.z * 2.4 + 1.0, 2.0) - 1.0);
          float pulse = exp(-pow((t - head) / 0.07, 2.0)) * exp(-aV.z * 1.7) * aV.w;
          vHot = aC * (aV.x * 95.0 * (0.35 + 0.65 * env) + pulse * 1.9); vTint = aR.yzw;`);
      sh.fragmentShader = 'varying vec3 vHot; varying vec3 vTint;\n' + sh.fragmentShader
        .replace('#include <color_fragment>', 'diffuseColor.rgb *= vTint;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += vHot;');
    };
    const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.receiveShadow = true; this.scene.add(mesh);
    this.hitAge = new Float32Array(KEYS).fill(99); this.hitVel = new Float32Array(KEYS);
    this.hitCol = Array.from({ length: KEYS }, () => new THREE.Color(0xffd9a0));
  }

  // ---------- aggiornamenti ----------
  updateStrings(levels, dt) {
    const V4 = this.aV.array, C3 = this.aC.array;
    this.strand.forEach(({ s, u }, i) => {
      const k = s.m - LOW, lv = levels ? Math.min(1, levels[k] * 28) : 0, c = this.hitCol[k], j = i * 4;
      V4[j] = 0.0065 * lv * (s.bass ? 1.2 : 1); V4[j + 1] = this.phase[k] + u * 1.3; V4[j + 2] = this.hitAge[k]; V4[j + 3] = this.hitVel[k];
      C3[i * 3] = c.r; C3[i * 3 + 1] = c.g; C3[i * 3 + 2] = c.b;
    });
    for (let k = 0; k < KEYS; k++) this.hitAge[k] += dt;
    for (const r of this.rings) r.p.z += dt;
    this.aV.needsUpdate = this.aC.needsUpdate = true;
  }

  updateDampers(init = false) {
    const mx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (let k = 0; k < KEYS; k++) {
      const s = this.strings[k];
      const t0 = s.bass ? 0.16 : 0.12, len = s.bass ? 0.1 : 0.085, t = t0 + len / 2;
      const hw = (this.keys[k].black ? 0.0062 : 0.0085) * (s.bass ? 1.15 : 1);
      const lift = this.lift[k] * 0.014;
      q.setFromAxisAngle(up, s.ang);
      const cx = s.o[0] + s.dir[0] * t, cz = s.o[1] + s.dir[1] * t;
      sc.set(hw * 2, 0.004, len); mx.compose(V(cx, s.y + 0.003 + lift, cz), q, sc); this.dampFelt.setMatrixAt(k, mx);
      sc.set(hw * 1.7, 0.011, len * 0.9); mx.compose(V(cx, s.y + 0.0105 + lift, cz), q, sc); this.dampBlock.setMatrixAt(k, mx);
    }
    this.dampFelt.instanceMatrix.needsUpdate = true; this.dampBlock.instanceMatrix.needsUpdate = true;
  }

  flash(k, v, color, t) {
    const c = new THREE.Color(color), s = this.strings[k];
    this.flashes.push({ k, v, c, t });
    this.hitAge[k] = 0; this.hitVel[k] = 0.35 + v / 140; this.hitCol[k].copy(c);
    const r = this.rings[this.ringI++ % NRING];
    r.p.set(s.bridge[0], -s.bridge[1], 0, 0.4 + v / 90); r.c.copy(c);
  }

  draw(st) {
    const dt = Math.min(0.05, st.dt || 0.016);
    let dampMoved = false;
    for (let k = 0; k < KEYS; k++) {
      const lv = st.levels ? st.levels[k] : 0;
      this.phase[k] += dt * (14 + k * 0.35) * (0.6 + Math.min(1, lv * 30));
      this.depth[k] += ((st.keys[k] ? 1 : 0) - this.depth[k]) * Math.min(1, dt * 38);
      const nl = this.lift[k] + ((st.dampOpen ? st.dampOpen[k] : 0) - this.lift[k]) * Math.min(1, dt * 16);
      if (Math.abs(nl - this.lift[k]) > 1e-4) dampMoved = true;
      this.lift[k] = nl;
      // tasto
      const o = this.keyObjs[k], d = this.depth[k];
      o.pivot.rotation.x = d * 0.042;
      const kc = st.keyColor && st.keyColor[k];
      if (kc) {
        o.mat.color.copy(o.base).lerp(o.tint.set(kc), Math.min(1, d * 1.3) * (this.keys[k].black ? 0.55 : 0.5));
        o.mat.emissive.copy(o.tint).multiplyScalar(0.18 * d);
      } else { o.mat.color.copy(o.base); o.mat.emissive.setScalar(0); }
    }
    if (dampMoved) this.updateDampers();
    this.updateStrings(st.levels, dt);
    this.drawLanes(st);
    this.drawFlashes(st.now);
    // pedali
    const p = st.pedals || {};
    for (const k of ['una', 'sost', 'sustain']) {
      const v = Math.min(1, p[k] || 0);
      this.pdepth[k] += (v - this.pdepth[k]) * Math.min(1, dt * 20);
      this.pedals[k].rotation.x = this.pdepth[k] * 0.16;
      this.pedals[k].children[0].material = this.pdepth[k] > 0.3 ? (this.mat.brassOn || (this.mat.brassOn = Object.assign(this.mat.brass.clone(), { emissive: new THREE.Color(0x6b4a10) }))) : this.mat.brass;
      this.pedLabels[k].classList.toggle('on', v > 0.05);
    }
    this.controls.update();
    this.cam.updateMatrixWorld();
    this.uPx.value = 0.65 / (this.H * this.cam.projectionMatrix.elements[5] / 2 * this.r.getPixelRatio());
    this.placeLabels();
    if (this.quality === 'alta') this.composer.render();
    else this.r.render(this.scene, this.cam);
    this.warm = true;
  }

  placeLabels() { // etichette sotto i pedali, distanziate quanto basta per leggerle
    const v = V(0, FLOOR, -0.02).project(this.cam), w = V(0.075, FLOOR, -0.02).project(this.cam);
    const cx = (v.x + 1) / 2 * this.W, cy = (1 - v.y) / 2 * this.H + 8;
    const gap = Math.max(84, (w.x - v.x) / 2 * this.W);
    [['una', -1], ['sost', 0], ['sustain', 1]].forEach(([k, i]) => {
      this.pedLabels[k].style.transform = `translate(${(cx + i * gap).toFixed(1)}px, ${cy.toFixed(1)}px) translateX(-50%)`;
    });
  }

  drawLanes(st) {
    const spd = this.speed * 3.2, zs = Z_STRIKE, zf = Math.min(zs + this.lookahead * spd, 2.05); // pista dentro la cassa
    // guide d'ottava
    const op = this.octLines.geometry.attributes.position.array;
    this.octaves.forEach((x, i) => op.set([x, Y_LANE, -zs, x, Y_LANE, -zf], i * 6));
    this.octLines.geometry.attributes.position.needsUpdate = true;
    let n = 0;
    if (st.song) {
      const { notes, tracks, maxDur } = st.song, t = st.now;
      let lo = 0, hi = notes.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (notes[mid].start < t - maxDur) lo = mid + 1; else hi = mid; }
      const mx = new THREE.Matrix4(), c = new THREE.Color();
      for (let i = lo; i < notes.length && n < MAXN; i++) {
        const nt = notes[i];
        if (nt.start > t + this.lookahead) break;
        if (zs + (nt.start - t) * spd >= zf) continue;
        if (nt.end <= t || !tracks[nt.ti].on) continue;
        let z0 = zs + (nt.start - t) * spd, z1 = zs + (nt.end - t) * spd;
        const playing = z0 <= zs;
        z0 = Math.max(zs, z0); z1 = Math.min(zf, z1);
        if (z1 - z0 < 0.002) continue;
        const key = this.keys[nt.k - LOW], hw = key.black ? 0.0068 : 0.0098;
        const cx = this.strings[nt.k - LOW].o[0];
        const fade = 1 - Math.pow((z0 - zs) / (zf - zs), 1.6);
        const b = (0.45 + nt.v / 220) * fade * (playing ? 1.25 : 0.8);
        c.set(tracks[nt.ti].color).multiplyScalar(b);
        if (playing) c.lerp(new THREE.Color(b, b, b), 0.25);
        mx.makeScale(hw * 2, 0.007, z1 - z0).setPosition(cx, Y_LANE + 0.0035, -(z0 + z1) / 2);
        this.notes.setMatrixAt(n, mx); this.notes.setColorAt(n, c);
        mx.makeScale(hw * 7, 1, z1 - z0 + 0.03).setPosition(cx, Y_LANE - 0.001, -(z0 + z1) / 2);
        this.halos.setMatrixAt(n, mx); this.halos.setColorAt(n, c.multiplyScalar(playing ? 0.35 : 0.18));
        n++;
      }
    }
    for (const m of [this.notes, this.halos]) {
      m.count = n; m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
  }

  drawFlashes(now) {
    this.flashes = this.flashes.filter(f => now - f.t < 0.5 && now >= f.t - 0.02);
    const list = this.flashes.slice(-NFLASH);
    for (let i = 0; i < NFLASH; i++) {
      const sp = this.sprites[i], f = list[i];
      if (!f) { sp.visible = !this.warm; sp.material.color.set(0); continue; }   // nel primo fotogramma si disegnano neri (invisibili): lo shader si compila lì, non alla prima nota
      const s = this.strings[f.k], age = Math.max(0, now - f.t), a = (1 - age / 0.5) * (0.5 + f.v / 110);
      const tt = Z_STRIKE - Z_AGR;
      sp.position.copy(V(s.o[0] + s.dir[0] * tt, s.y + 0.01, s.o[1] + s.dir[1] * tt));
      const r = 0.03 + age * 0.12;
      sp.scale.set(r, r, r);
      sp.material.color.copy(f.c).multiplyScalar(a * 1.3);
      sp.visible = true;
    }
  }

  // ---------- interazione ----------
  pick(x, y, meshes) {
    this.ray.setFromCamera(new THREE.Vector2(x / this.W * 2 - 1, 1 - y / this.H * 2), this.cam);
    return this.ray.intersectObjects(meshes, false)[0] || null;
  }

  hitKey(x, y) {
    if (!this.W) return null;
    const h = this.pick(x, y, [...this.hitMeshes, ...this.occluders]);
    if (!h || h.object.userData.k == null) return null;
    const k = h.object.userData.k, key = this.keys[k];
    const z = -h.point.z, zBack = key.black ? -0.06 + 0.092 : 0, zFront = key.black ? -0.06 : Z_FRONT;
    const u = Math.min(1, Math.max(0, (zBack - z) / (zBack - zFront)));
    return { m: k + LOW, vel: Math.round(30 + 90 * u) };
  }

  hitPedal(x, y) {
    if (!this.W) return null;
    return this.pick(x, y, this.pedalHitMeshes)?.object.userData.k || null;
  }
}

