// Vista 3D del pianoforte a coda (three.js, WebGL): materiali PBR, ombre, riflessi
// d'ambiente, bloom. Stessa interfaccia di PianoView (renderer.js), che resta come
// ripiego quando WebGL non è disponibile.
// Coordinate "nostre" in metri come in renderer.js: x verso gli acuti, y in alto,
// z dalla tastiera verso la coda. In three.js z punta verso l'osservatore, quindi
// il mondo usa z' = -z (helper V).

import * as THREE from 'three';
import { RoomEnvironment } from './vendor/addons/environments/RoomEnvironment.js';
import { OrbitControls } from './vendor/addons/controls/OrbitControls.js';
import { EffectComposer } from './vendor/addons/postprocessing/EffectComposer.js';
import { RenderPass } from './vendor/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from './vendor/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from './vendor/addons/postprocessing/OutputPass.js';
import { RoundedBoxGeometry } from './vendor/addons/RoundedBoxGeometry.js';

const LOW = 21, KEYS = 88;
const WK = 0.0235, X0 = -52 * WK / 2;
const Y_RIM = 0.10, Y_STR = 0.06, Y_BASS = 0.072, Y_LANE = 0.15, Y_BOT = -0.21, FLOOR = -0.74;
const Z_FRONT = -0.15, Z_AGR = 0.115, Z_STRIKE = 0.165, Z_PIVOT = 0.10;
const NSEG = 12, MAXN = 1200, NFLASH = 64;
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

function offsetPoly(pts, d) { // d>0 verso l'interno (poligono antiorario in x,z)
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

// lastra estrusa in verticale: contorno (x,z) nostro, da y0 a y1
function slabGeo(outer, holes, y0, y1, curve = 1) {
  const sh = new THREE.Shape(outer.map(([x, z]) => new THREE.Vector2(x, z)));
  for (const h of holes) sh.holes.push(new THREE.Path(h.map(([x, z]) => new THREE.Vector2(x, z))));
  const geo = new THREE.ExtrudeGeometry(sh, { depth: y1 - y0, bevelEnabled: false, curveSegments: curve });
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
    this.opening = clampZ(offsetPoly(O, 0.17), 0.40);
    this.keys = [];
    let wi = 0;
    for (let m = LOW; m < LOW + KEYS; m++) {
      if (!isBlack(m)) { const x0 = X0 + wi * WK; this.keys.push({ m, black: false, x0: x0 + 0.0004, x1: x0 + WK - 0.0004, cx: x0 + WK / 2 }); wi++; }
      else { const cx = X0 + wi * WK + BOFF[m % 12] * 0.0137; this.keys.push({ m, black: true, x0: cx - 0.0068, x1: cx + 0.0068, cx }); }
    }
    this.strings = this.keys.map((k) => {
      const m = k.m, bass = m <= 40;
      const n = m < 29 ? 1 : m < 41 ? 2 : 3;
      const ang = bass ? 0.17 + (40 - m) * 0.0065 : -0.02 * Math.max(0, (m - 60) / 48);
      const dir = [Math.sin(ang), Math.cos(ang)];
      const o = [k.cx, Z_AGR];
      const L = Math.min(2.2, rayPoly(o, dir, this.plate) - 0.03); // la corda finisce sulle punte d'attacco, al bordo del telaio
      const bt = L - 0.06;
      return { m, n, bass, ang, dir, o, L, end: [o[0] + dir[0] * L, o[1] + dir[1] * L], bridge: [o[0] + dir[0] * bt, o[1] + dir[1] * bt], y: bass ? Y_BASS : Y_STR };
    });
  }

  // ---------- scena ----------
  build() {
    const S = this.scene;
    S.background = new THREE.Color(0x070605);
    S.fog = new THREE.Fog(0x070605, 5, 11);
    const pm = new THREE.PMREMGenerator(this.r);
    S.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    S.environmentIntensity = 0.2;
    pm.dispose();

    // materiali
    const M = this.mat = {
      lacquer: new THREE.MeshPhysicalMaterial({ color: 0x050505, roughness: 0.16, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.04 }),
      gold: new THREE.MeshPhysicalMaterial({ color: 0xe0ad4a, roughness: 0.3, metalness: 0.55, clearcoat: 0.6, clearcoatRoughness: 0.2, emissive: 0x2a1a04 }),
      brass: new THREE.MeshStandardMaterial({ color: 0xe2c27a, roughness: 0.22, metalness: 1 }),
      steel: new THREE.MeshStandardMaterial({ color: 0xcfd3da, roughness: 0.25, metalness: 1 }),
      felt: new THREE.MeshStandardMaterial({ color: 0x6e1d1a, roughness: 0.95 }),
      dwood: new THREE.MeshStandardMaterial({ color: 0x241710, roughness: 0.55 }),
      bridge: new THREE.MeshStandardMaterial({ color: 0x8a5129, roughness: 0.5 }),
      hole: new THREE.MeshStandardMaterial({ color: 0x160d06, roughness: 0.8 }),
    };
    const sb = woodTex('#c89a5a', '#6b4218', 7); sb.wrapS = sb.wrapT = THREE.RepeatWrapping; sb.rotation = -0.42; sb.repeat.set(1.3, 1.3);
    M.soundboard = new THREE.MeshStandardMaterial({ map: sb, roughness: 0.5, color: 0xffffff });
    const ve = woodTex('#5a2e16', '#1c0c04', 11, 220); ve.wrapS = ve.wrapT = THREE.RepeatWrapping; ve.repeat.set(4, 0.3);
    M.veneer = new THREE.MeshStandardMaterial({ map: ve, roughness: 0.35 });

    const add = (geo, mat, cast = true, recv = true, parent = S) => {
      const m = new THREE.Mesh(geo, mat); m.castShadow = cast; m.receiveShadow = recv; parent.add(m); return m;
    };

    // pavimento con pozza di luce
    const floorTex = canvasTex(512, 512, (g, w) => {
      const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
      gr.addColorStop(0, '#2a2420'); gr.addColorStop(0.5, '#141210'); gr.addColorStop(1, '#070605');
      g.fillStyle = gr; g.fillRect(0, 0, w, w);
    });
    const floor = add(new THREE.PlaneGeometry(14, 14), new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.42, metalness: 0 }), false, true);
    floor.rotation.x = -Math.PI / 2; floor.position.copy(V(0, FLOOR, 0.9));

    // cassa (anche ostacolo per i clic: i tasti proseguono nascosti sotto la fascia)
    this.occluders = [add(slabGeo(this.outer, [this.inner], Y_BOT, Y_RIM), M.lacquer)];
    add(slabGeo(this.inner, [offsetPoly(this.inner, 0.006)], -0.004, Y_RIM - 0.002), M.veneer, false, true);
    add(slabGeo(this.inner, [], Y_BOT, -0.004), M.dwood, false, false);
    const sbGeo = new THREE.ShapeGeometry(new THREE.Shape(this.inner.map(([x, z]) => new THREE.Vector2(x, z))));
    sbGeo.rotateX(-Math.PI / 2);
    const board = add(sbGeo, M.soundboard, false, true); board.position.y = 0.0;

    // ponticelli
    const tube = (arr, rad) => {
      const pts = arr.map(s => V(s.bridge[0], 0.022, s.bridge[1]));
      add(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 120, rad, 6, false), M.bridge, true, true);
    };
    tube(this.strings.filter(s => !s.bass), 0.008);
    tube(this.strings.filter(s => s.bass), 0.009);

    // telaio in ghisa dorata, traverse e fori
    add(slabGeo(this.plate, [this.opening], 0.026, 0.04), M.gold);
    for (const [a, b] of [[[-0.36, 0.38], [-0.58, 2.0]], [[-0.02, 0.38], [-0.38, 2.15]], [[0.3, 0.38], [-0.12, 1.95]]]) {
      add(slabGeo([[a[0] - 0.018, a[1]], [a[0] + 0.018, a[1]], [b[0] + 0.012, b[1]], [b[0] - 0.012, b[1]]], [], 0.026, 0.05), M.gold);
    }
    for (const [x, z, rr] of [[-0.6, 1.05, 0.035], [-0.62, 1.45, 0.03], [-0.6, 1.8, 0.028], [0.52, 0.38, 0.03], [0.3, 0.85, 0.028], [-0.2, 2.05, 0.03]]) {
      const h = add(new THREE.CylinderGeometry(rr, rr, 0.003, 32), M.hole, false, false); h.position.copy(V(x, 0.0405, z));
      const ring = add(new THREE.TorusGeometry(rr, 0.003, 8, 40), M.brass, false, false); ring.rotation.x = Math.PI / 2; ring.position.copy(V(x, 0.041, z));
    }
    this.plateTex = canvasTex(1024, 256, () => {});
    const pt = add(new THREE.PlaneGeometry(0.26, 0.065), new THREE.MeshStandardMaterial({ map: this.plateTex, transparent: true, roughness: 0.4, metalness: 0.6, color: 0xffffff }), false, false);
    pt.rotation.x = -Math.PI / 2; pt.position.copy(V(0.22, 0.0405, 0.3));

    // caviglie, agraffe, punte d'attacco (istanziati)
    const nStr = this.strings.reduce((a, s) => a + s.n, 0);
    const pins = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0022, 0.0022, 0.022, 8), M.steel, nStr);
    const hitch = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.0013, 0.0013, 0.012, 6), M.brass, nStr);
    const agr = new THREE.InstancedMesh(new THREE.BoxGeometry(0.006, 0.006, 0.006), M.brass, KEYS);
    const mx = new THREE.Matrix4();
    let pi = 0;
    this.strings.forEach((s, k) => {
      const perp = [s.dir[1], -s.dir[0]];
      for (let u = 0; u < s.n; u++) {
        const off = (u - (s.n - 1) / 2) * 0.0026;
        mx.makeTranslation(V(s.o[0] + perp[0] * off * 2.2, 0.05, 0.088 + ((k * 3 + u) % 2) * 0.014)); pins.setMatrixAt(pi, mx);
        mx.makeTranslation(V(s.end[0] + perp[0] * off, 0.045, s.end[1] + perp[1] * off)); hitch.setMatrixAt(pi, mx);
        pi++;
      }
      mx.makeTranslation(V(s.o[0], s.y - 0.003, s.o[1])); agr.setMatrixAt(k, mx);
    });
    for (const m of [pins, hitch, agr]) { m.castShadow = true; S.add(m); }

    // corde: segmenti aggiornati a ogni frame per la vibrazione
    this.strand = [];
    for (const s of this.strings) for (let u = 0; u < s.n; u++) this.strand.push({ s, u, off: (u - (s.n - 1) / 2) * 0.0026 });
    const nv = this.strand.length * NSEG * 2;
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
    sg.setAttribute('color', new THREE.BufferAttribute(new Float32Array(nv * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.stringGeo = sg;
    this.stringRest = new Float32Array(this.strand.length);
    this.updateStrings(null, true);
    const lines = new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ vertexColors: true, toneMapped: false }));
    lines.frustumCulled = false; S.add(lines);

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
      sp.visible = false; S.add(sp); this.sprites.push(sp);
    }

    // luci: chiave calda dall'alto a sinistra, controluce fredda, riempimento
    const key = new THREE.SpotLight(0xffe2bd, 22, 0, 0.5, 0.7, 1.6);
    key.position.copy(V(-1.3, 3.1, -0.9)); key.target.position.copy(V(0, 0, 0.8));
    key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0002; key.shadow.normalBias = 0.01;
    key.shadow.camera.near = 1; key.shadow.camera.far = 7; key.shadow.radius = 4;
    S.add(key, key.target);
    const rim = new THREE.SpotLight(0xb8c6ff, 5, 0, 0.4, 0.8, 1.5); rim.position.copy(V(-1.6, 2.8, 3.4)); rim.target.position.copy(V(0.2, 0.3, 1.2)); S.add(rim, rim.target);
    const fill = new THREE.SpotLight(0xffd7a8, 5, 0, 0.7, 1, 1.5); fill.position.copy(V(1.6, 1.4, -2.0)); fill.target.position.copy(V(0, -0.2, 0.3)); S.add(fill, fill.target);
    S.add(new THREE.HemisphereLight(0x2a2622, 0x050404, 0.3));
    this.keyLight = key;

    // post-produzione
    const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.r, rt);
    this.composer.addPass(new RenderPass(S, this.cam));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(4, 4), 0.55, 0.4, 1.3);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.paintText();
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
    this.setLid('aperto');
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

  setQuality(q) { this.quality = q; this.resize(); }

  // scritta sul telaio: dice il motore in uso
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
      g.textAlign = 'center'; g.fillStyle = 'rgba(70,45,12,0.75)';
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
    const dpr = Math.min(this.quality === 'alta' ? 2 : 1, window.devicePixelRatio || 1);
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

  // ---------- aggiornamenti ----------
  updateStrings(levels, init = false) {
    const pos = this.stringGeo.attributes.position.array, col = this.stringGeo.attributes.color.array;
    let v = 0;
    for (let i = 0; i < this.strand.length; i++) {
      const { s, u, off } = this.strand[i], k = s.m - LOW;
      const lv = levels ? Math.min(1, levels[k] * 28) : 0;
      if (!init && lv < 0.01 && this.stringRest[i]) { v += NSEG * 2; continue; }
      this.stringRest[i] = lv < 0.01 ? 1 : 0;
      const perp = [s.dir[1], -s.dir[0]];
      const ox = s.o[0] + perp[0] * off, oz = s.o[1] + perp[1] * off;
      const A = 0.008 * lv, ph = this.phase[k] + u * 1.3;
      const base = s.bass ? (u % 2 ? [0.34, 0.19, 0.1] : [0.42, 0.24, 0.13]) : (u % 2 ? [0.3, 0.31, 0.33] : [0.42, 0.43, 0.46]);
      const hot = s.bass ? [2.6, 1.7, 1.0] : [2.8, 2.6, 2.2];
      const c = base.map((b, j) => b + (hot[j] - b) * lv);
      let px = 0, pz = 0;
      for (let q = 0; q <= NSEG; q++) {
        const t = q / NSEG;
        const d = A * (Math.sin(Math.PI * t) * Math.sin(ph) + 0.35 * Math.sin(2 * Math.PI * t) * Math.sin(ph * 2.1));
        const x = ox + s.dir[0] * s.L * t + perp[0] * d, z = oz + s.dir[1] * s.L * t + perp[1] * d;
        if (q) {
          pos.set([px, s.y, -pz, x, s.y, -z], v * 3);
          col.set([...c, ...c], v * 3);
          v += 2;
        }
        px = x; pz = z;
      }
    }
    this.stringGeo.attributes.position.needsUpdate = true;
    this.stringGeo.attributes.color.needsUpdate = true;
  }

  updateDampers(init = false) {
    const mx = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    for (let k = 0; k < KEYS; k++) {
      const s = this.strings[k];
      const t0 = s.bass ? 0.16 : 0.12, len = s.bass ? 0.1 : 0.085, t = t0 + len / 2;
      const hw = (this.keys[k].black ? 0.0062 : 0.0085) * (s.bass ? 1.15 : 1);
      const lift = this.lift[k] * 0.022;
      q.setFromAxisAngle(up, s.ang);
      const cx = s.o[0] + s.dir[0] * t, cz = s.o[1] + s.dir[1] * t;
      sc.set(hw * 2, 0.004, len); mx.compose(V(cx, s.y + 0.003 + lift, cz), q, sc); this.dampFelt.setMatrixAt(k, mx);
      sc.set(hw * 1.7, 0.011, len * 0.9); mx.compose(V(cx, s.y + 0.0105 + lift, cz), q, sc); this.dampBlock.setMatrixAt(k, mx);
    }
    this.dampFelt.instanceMatrix.needsUpdate = true; this.dampBlock.instanceMatrix.needsUpdate = true;
  }

  flash(k, v, color, t) { this.flashes.push({ k, v, c: new THREE.Color(color), t }); }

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
    this.updateStrings(st.levels);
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
    this.placeLabels();
    if (this.quality === 'alta') this.composer.render();
    else this.r.render(this.scene, this.cam);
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
        const b = (0.45 + nt.v / 220) * fade * (playing ? 2.4 : 1.1);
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
      if (!f) { sp.visible = false; continue; }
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

