import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeWav } from '../js/audio.js';

const buf = (f, n = 4800, sampleRate = 48000) => { const d = [0, 1].map(c => Float32Array.from({ length: n }, (_, i) => f(i, c))); return { length: n, numberOfChannels: 2, sampleRate, getChannelData: c => d[c] }; };
async function chunks(blob) {
  const v = new DataView(await blob.arrayBuffer()), id = o => String.fromCharCode(...new Uint8Array(v.buffer, o, 4)), out = {};
  assert.equal(id(0), 'RIFF'); assert.equal(v.getUint32(4, true), v.byteLength - 8);
  for (let o = 12; o < v.byteLength;) { const n = v.getUint32(o + 4, true); out[id(o)] = new DataView(v.buffer, o + 8, n); o += 8 + n + (n & 1); }
  return out;
}

test('WAV: intestazione, titolo e campioni a 16 e 24 bit', async () => {
  for (const bits of [16, 24]) {
    const c = await chunks(encodeWav(buf((i, ch) => ch ? -0.5 : 0.5), bits, 'Für Elise ♯'));
    const f = c['fmt '], B = bits / 8;
    assert.deepEqual([f.getUint16(0, true), f.getUint16(2, true), f.getUint32(4, true), f.getUint32(8, true), f.getUint16(12, true), f.getUint16(14, true)], [1, 2, 48000, 48000 * 2 * B, 2 * B, bits]);
    assert.equal(c.data.byteLength, 4800 * 2 * B);
    assert.ok(new TextDecoder().decode(c.LIST).includes('Für Elise ♯'));
    const at = o => bits === 16 ? c.data.getInt16(o, true) / 32767 : (c.data.getUint16(o, true) | c.data.getInt8(o + 2) << 16) / 8388607;
    assert.ok(Math.abs(at(0) - 0.5) < 1e-4 && Math.abs(at(B) + 0.5) < 1e-4);
  }
});

test('WAV: oltre il massimo si ferma al massimo, il silenzio resta silenzio', async () => {
  const hot = (await chunks(encodeWav(buf(i => i & 1 ? 3 : -3)))).data;
  assert.deepEqual([hot.getInt16(0, true), hot.getInt16(4, true)], [-32768, 32767]);
  const zero = (await chunks(encodeWav(buf(() => 0)))).data;
  for (let i = 0; i < zero.byteLength; i += 2) assert.equal(zero.getInt16(i, true), 0);
});

test('WAV 16 bit: un segnale sotto il bit meno significativo sopravvive grazie al dither', async () => {
  const n = 48000, d = (await chunks(encodeWav(buf(i => 0.4 / 32767 * Math.sin(2 * Math.PI * 1000 * i / 48000) + 1e-12, n)))).data;
  let re = 0; for (let i = 0; i < n; i++) re += d.getInt16(i * 4, true) * Math.sin(2 * Math.PI * 1000 * i / 48000);
  assert.ok(Math.abs(re * 2 / n - 0.4) < 0.05, `ampiezza ricostruita ${re * 2 / n}`);
});
