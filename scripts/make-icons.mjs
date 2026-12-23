// Genera icons/icon-192.png e icons/icon-512.png senza dipendenze: disegna la
// tastiera dorata su sfondo scuro e scrive un PNG con zlib + CRC.
// Uso: npm run icons
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}
function png(w, h, px) {                 // px: Uint8Array RGBA w*h
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 4 + 1)] = 0; px.copy ? px.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4) : Buffer.from(px.buffer, y * w * 4, w * 4).copy(raw, y * (w * 4 + 1) + 1); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6;               // 8 bit, RGBA
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
function render(N) {
  const px = Buffer.alloc(N * N * 4);
  const bg1 = [34, 28, 19], bg2 = [7, 6, 5], gold = [244, 213, 141], ivory = [239, 231, 212], black = [13, 11, 9];
  const top = Math.round(N * 0.64), kh = Math.round(N * 0.28), pad = Math.round(N * 0.11), kw = (N - pad * 2) / 8;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const t = y / N;
    let c = mix(bg1, bg2, Math.min(1, t * 1.6));
    const r = 0.19 * N;                                        // arrotondamento
    if (y >= top - pad / 2 && y <= top + kh && x >= pad && x <= N - pad) {
      const wi = Math.floor((x - pad) / kw);
      const local = (x - pad) - wi * kw;
      const boundary = local < 1.5 || local > kw - 1.5;
      c = boundary ? mix(ivory, black, 0.55) : ivory;
      const blacks = [1, 2, 4, 5, 6];
      for (const b of blacks) {
        const bx0 = pad + b * kw - kw * 0.28, bx1 = pad + b * kw + kw * 0.28;
        if (x >= bx0 && x <= bx1 && y <= top + kh * 0.6) { c = black; break; }
      }
      if (y > top + kh - 2 || x < pad + 1 || x > N - pad - 2) c = mix(c, gold, 0.7);
    }
    const o = (y * N + x) * 4;
    px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255;
    void r;
  }
  return px;
}

mkdirSync('icons', { recursive: true });
writeFileSync('icons/icon-192.png', png(192, 192, render(192)));
writeFileSync('icons/icon-512.png', png(512, 512, render(512)));
console.log('icons/icon-192.png, icons/icon-512.png');
