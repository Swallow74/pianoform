// Build di produzione per il deploy: dist/ con il codice dell'app minificato e senza sourcemap,
// così online il sorgente non è leggibile. In locale (./serve.sh, test) si usano i sorgenti in js/.
//   dist/js/main.js          main.js + tutti i suoi moduli (model, audio, midi, xml, demo, renderer, score)
//   dist/js/renderer3d.js    vista 3D (caricata a richiesta da main.js); three e addon restano esterni
//   dist/js/piano-worklet.js motore audio (AudioWorklet)
//   dist/js/vendor/          librerie di terzi così come sono (three, midi-file: già pubbliche)
//   dist/index.html, dist/sw.js  copie con i ?v= dei tre file sostituiti dall'hash del contenuto
// I ?v= di main, renderer3d e worklet sono quindi automatici; quelli di css restano a mano.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist');
const BANNER = `/*! Pianoform © ${new Date().getFullYear()} Alessandro Del Rosso. License: AGPL-3.0-or-later. Source: https://github.com/Swallow74/pianoform */`;
const hash = s => createHash('sha256').update(s).digest('hex').slice(0, 10);

// Moduli propri: si accorpano (togliendo il ?v=). Esterni: three, vendor/ e renderer3d (import dinamico).
const resolver = {
  name: 'pianoform',
  setup(b) {
    b.onResolve({ filter: /^three$|\/vendor\/|renderer3d\.js/ }, a =>
      a.kind === 'entry-point' ? undefined : { path: a.path, external: true });
    b.onResolve({ filter: /\?v=\d+$/ }, a => ({ path: path.join(a.resolveDir, a.path.replace(/\?v=\d+$/, '')) }));
  },
};

async function bundle(entry) {
  const r = await build({
    entryPoints: [path.join(root, 'js', entry)], bundle: true, format: 'esm', minify: true,
    target: 'es2022', legalComments: 'none', banner: { js: BANNER }, write: false, plugins: [resolver],
  });
  return r.outputFiles[0].text;
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(path.join(out, 'js'), { recursive: true });
fs.cpSync(path.join(root, 'js', 'vendor'), path.join(out, 'js', 'vendor'), { recursive: true });

const worklet = await bundle('piano-worklet.js');
const r3d = await bundle('renderer3d.js');
const hW = hash(worklet), h3 = hash(r3d);
const sub = (s, name, h) => {
  const re = new RegExp(`${name.replace('.', '\\.')}\\?v=\\d+`, 'g');
  if (!re.test(s)) throw new Error(`${name}?v= non trovato`);
  return s.replace(re, `${name}?v=${h}`);
};
let main = await bundle('main.js');
main = sub(sub(main, 'piano-worklet.js', hW), 'renderer3d.js', h3);
const hM = hash(main);
// il catalogo della libreria entra nell'hash: se cambia, la cache del service worker si rinnova
const hC = fs.existsSync(path.join(root, 'lib/catalog.json.gz')) ? hash(fs.readFileSync(path.join(root, 'lib/catalog.json.gz'))) : '';

const write = (f, s) => fs.writeFileSync(path.join(out, f), s);
write('js/piano-worklet.js', worklet);
write('js/renderer3d.js', r3d);
write('js/main.js', main);
write('index.html', sub(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), 'main.js', hM));

let sw = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
sw = sub(sub(sub(sw, 'main.js', hM), 'piano-worklet.js', hW), 'renderer3d.js', h3);
// moduli ormai dentro main.js: fuori dal precache
sw = sw.replace(/ *'\.\/js\/(halls|model|setup|beats|express|audio|midi|xml|demo|renderer|keys|score)\.js\?v=\d+',\s*/g, '');
sw = sw.replace(/const CACHE = '([^']+)';/, (_, c) => `const CACHE = '${c}-${hash(hM + hW + h3 + hC)}';`);
write('sw.js', sw);

const kb = s => (Buffer.byteLength(s) / 1024).toFixed(0) + ' KiB';
console.log(`dist/ ok: main ${kb(main)}, renderer3d ${kb(r3d)}, worklet ${kb(worklet)}`);
