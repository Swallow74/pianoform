// Service worker Pianoform: l'app è statica senza CDN, si può installare e usare offline.
// Strategia: core pre-cachato all'installazione; per il resto cache-first con
// riempimento silenzioso dalla rete; navigazione: rete quando c'è, cache se offline.
const CACHE = 'pianoform-v79';

const CORE = [
  './', './index.html', './css/style.css?v=68', './css/fonts.css', './manifest.webmanifest',
  './fonts/cormorant-garamond.woff2', './fonts/cormorant-garamond-italic.woff2', './fonts/inter.woff2',
  './js/main.js?v=74', './js/model.js?v=61', './js/piano-worklet.js?v=61', './js/audio.js?v=64',
  './js/midi.js?v=62', './js/xml.js?v=63', './js/demo.js?v=59', './js/renderer.js?v=61',
  './js/renderer3d.js?v=61', './js/keys.js?v=2', './js/score.js?v=60',
  './js/vendor/three.module.min.js', './js/vendor/midi-file.js',
  './js/vendor/addons/RoundedBoxGeometry.js',
  './js/vendor/addons/controls/OrbitControls.js',
  './js/vendor/addons/environments/RoomEnvironment.js',
  './js/vendor/addons/postprocessing/EffectComposer.js',
  './js/vendor/addons/postprocessing/RenderPass.js',
  './js/vendor/addons/postprocessing/ShaderPass.js',
  './js/vendor/addons/postprocessing/MaskPass.js',
  './js/vendor/addons/postprocessing/Pass.js',
  './js/vendor/addons/postprocessing/UnrealBloomPass.js',
  './js/vendor/addons/postprocessing/OutputPass.js',
  './js/vendor/addons/shaders/CopyShader.js',
  './js/vendor/addons/shaders/LuminosityHighPassShader.js',
  './js/vendor/addons/shaders/OutputShader.js',
  './ir/sb-bass.wav?v=6', './ir/sb-mid.wav?v=6', './ir/sb-treble.wav?v=6', './ir/CREDITS.txt', './samples/CREDITS.txt',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon.svg',
];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.allSettled(CORE.map(u => c.add(u)));   // un 404 non blocca l'installazione
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('pianoform-') && k !== CACHE) await caches.delete(k);   // le altre sono del sito ospite
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Fuori dalla cartella dell'app: solo i file statici di header e footer del sito (servono offline); ricerca e notifiche restano in rete.
  if (!req.url.startsWith(self.registration.scope) && !/^\/(styles|js|fonts|images)\//.test(url.pathname)) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => { put(CACHE, req, r); return r; }).catch(() => caches.match('./index.html', { ignoreSearch: true })));
    return;
  }
  e.respondWith((async () => {
    const hit = await caches.match(req);
    if (hit) { revalidate(req); return hit; }
    try { const r = await fetch(req); put(CACHE, req, r); return r; }
    catch { return new Response('offline', { status: 503 }); }
  })());
});

async function put(cache, req, res) {
  if (res && (res.ok || res.type === 'opaque')) (await caches.open(cache)).put(req, res.clone()).catch(() => { /* quota piena: i brani restano scaricabili */ });
}
async function revalidate(req) {
  try { const r = await fetch(req); put(CACHE, req, r); } catch { /* offline */ }
}
