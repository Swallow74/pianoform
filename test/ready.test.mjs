// Prima di far partire un brano main.js manda "ping" al worklet e aspetta la risposta: senza, nessun brano partirebbe.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, designAll } from '../js/model.js';

test('il worklet risponde al ping di avvio', async () => {
  const procs = {}, sent = [];
  globalThis.sampleRate = 48000; globalThis.currentFrame = 0; globalThis.currentTime = 0;
  globalThis.AudioWorkletProcessor = class { port = { postMessage: (m) => sent.push(m) }; };
  globalThis.registerProcessor = (n, c) => { procs[n] = c; };
  await import('../js/piano-worklet.js?worklet');
  const p = new procs['pianoform-piano']({ processorOptions: { design: designAll(DEFAULTS, 48000), params: {} } });
  p.port.onmessage({ data: { type: 'ping' } });
  assert.deepEqual(sent, [{ type: 'pong' }]);
});
