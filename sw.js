// Service worker Pianoform: l'app è statica senza CDN, si può installare e usare offline.
// Due cache: CACHE con il codice, nuova a ogni versione; MEDIA con campioni, risposte, font e brani (~75 MB),
// che sopravvive agli aggiornamenti. I file con ?v= e quelli di MEDIA non cambiano mai: niente richieste di
// controllo a ogni visita. Navigazione: rete quando c'è, cache se offline.
const MEDIA = 'pianoform-media-1';      // cambiare solo se cambia il contenuto di un file già pubblicato
const CACHE = 'pianoform-v85';

const CORE = [
  './', './index.html', './css/style.css?v=69', './css/fonts.css', './manifest.webmanifest',
  './js/main.js?v=83', './js/halls.js?v=1', './js/model.js?v=62', './js/piano-worklet.js?v=62', './js/audio.js?v=68',
  './js/setup.js?v=1', './js/beats.js?v=1', './js/express.js?v=3', './js/midi.js?v=64', './js/xml.js?v=65', './js/demo.js?v=60', './js/renderer.js?v=61',
  './js/renderer3d.js?v=63', './js/keys.js?v=3', './js/score.js?v=62',
  './js/vendor/three.module.min.js', './js/vendor/midi-file.js',
  './js/vendor/addons/RoundedBoxGeometry.js',
  './js/vendor/addons/controls/OrbitControls.js',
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
  './demo/grande-valse-brillante.mxl?v=1',
  './ir/CREDITS.txt', './samples/CREDITS.txt', './demo/CREDITS.txt',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon.svg',
];
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(self.location.hostname);   // sviluppo: i sorgenti cambiano senza cambiare ?v=
const CORE_MEDIA = [
  './fonts/cormorant-garamond.woff2', './fonts/cormorant-garamond-italic.woff2', './fonts/inter.woff2',
  './ir/sb-bass.wav?v=6', './ir/sb-mid.wav?v=6', './ir/sb-treble.wav?v=6',
];
// il catalogo della libreria e le licenze non sono qui: possono cambiare
const isMedia = (url) => url.href.startsWith(self.registration.scope) && /\/(samples|ir|fonts|lib)\/[^/]+\.(flac|wav|woff2|midi?|mxl|musicxml)$/i.test(url.pathname);
// campioni di una versione precedente: non servono più a nessuno e occuperebbero 60 MB
const isStale = (url) => /\/samples\/[^/]+\.flac$/.test(url.pathname) && url.search !== '?v=4';

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.allSettled(CORE.map(u => c.add(u)));   // un 404 non blocca l'installazione
    const m = await caches.open(MEDIA);
    await Promise.allSettled(CORE_MEDIA.map(async u => { if (!await m.match(u)) await m.add(u); }));
    self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = (await caches.keys()).filter(k => k.startsWith('pianoform-') && k !== CACHE && k !== MEDIA);   // le altre sono del sito ospite
    const m = await caches.open(MEDIA);
    for (const k of keys) {                                // dalle versioni precedenti si recuperano i campioni già scaricati
      const old = await caches.open(k);
      for (const r of await old.keys()) if (isMedia(new URL(r.url)) && !isStale(new URL(r.url)) && !await m.match(r)) await m.put(r, await old.match(r)).catch(() => {});
      await caches.delete(k);
    }
    for (const r of await m.keys()) if (isStale(new URL(r.url))) await m.delete(r);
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
    const media = isMedia(url), hit = await caches.match(req);
    if (hit) { if (!media && (LOCAL || !/[?&]v=/.test(url.search))) revalidate(req); return hit; }
    try { const r = await fetch(req); put(media ? MEDIA : CACHE, req, r); return r; }
    catch { return new Response('offline', { status: 503 }); }
  })());
});

async function put(cache, req, res) {
  if (!res?.ok) return;
  const copy = res.clone();                               // subito: dopo un'attesa la pagina ha già iniziato a leggere la risposta
  try { await (await caches.open(cache)).put(req, copy); } catch { /* quota piena: i brani restano scaricabili */ }
}
async function revalidate(req) {
  try { const r = await fetch(req); put(CACHE, req, r); } catch { /* offline */ }
}
