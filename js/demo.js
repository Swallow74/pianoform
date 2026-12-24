// J. S. Bach, Preludio in Do maggiore BWV 846 (pubblico dominio), generato per note.
import { finalize } from './midi.js';

const CHORDS = [
  [60, 64, 67, 72, 76], [60, 62, 69, 74, 77], [59, 62, 67, 74, 77], [60, 64, 67, 72, 76],
  [60, 64, 69, 76, 81], [60, 62, 66, 69, 74], [59, 62, 67, 74, 79], [59, 60, 64, 67, 72],
  [57, 60, 64, 67, 72], [50, 57, 62, 66, 72], [55, 59, 62, 67, 71], [55, 58, 64, 67, 73],
  [53, 57, 62, 69, 74], [53, 56, 62, 65, 71], [52, 55, 60, 67, 72], [52, 53, 57, 60, 65],
  [50, 53, 57, 60, 65], [43, 50, 55, 59, 65], [48, 52, 55, 60, 64], [48, 55, 58, 60, 64],
  [41, 53, 57, 60, 64], [42, 48, 57, 60, 63], [44, 53, 59, 60, 62], [43, 53, 55, 59, 62],
  [43, 52, 55, 60, 64], [43, 50, 55, 60, 65], [43, 50, 55, 59, 65], [43, 51, 57, 60, 66],
  [43, 52, 55, 60, 67], [43, 50, 55, 60, 65], [43, 50, 55, 59, 65], [36, 48, 55, 58, 64],
];

export function bachPrelude() {
  const bpm = 66, s16 = 60 / bpm / 4;
  const notes = [], controls = [];
  let t = 0.4, seed = 7;
  const hum = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5);
  const add = (k, at, dur, v, hand) => notes.push({ k, v: Math.max(20, Math.min(120, Math.round(v + hum() * 8))), start: at + hum() * 0.012, end: at + dur, tr: hand });
  const bars = CHORDS.length;
  for (let m = 0; m < bars; m++) {
    const c = CHORDS[m];
    // arco dinamico: crescendo verso la battuta 23 (pedale di dominante), poi diminuendo
    const arc = 58 + 18 * Math.sin(Math.PI * Math.min(1, m / 26));
    controls.push({ t: t + 0.04, cc: 64, v: 0 }, { t: t + 0.09, cc: 64, v: 100 });
    for (let h = 0; h < 2; h++) {
      const b = t + h * 8 * s16;
      add(c[0], b, 16 * s16 - h * 8 * s16 - 0.02, arc - 4, 1);
      add(c[1], b + s16, 7 * s16, arc - 8, 1);
      for (let r = 0; r < 2; r++) for (let i = 2; i < 5; i++) {
        const pos = 2 + r * 3 + (i - 2);
        add(c[i], b + pos * s16, s16 * 1.1, arc + (pos === 2 ? 4 : 0) - (r ? 3 : 0), 0);
      }
    }
    t += 16 * s16;
  }
  // battute 33-34: figure conclusive, poi accordo finale
  const fig = (bass, line) => {
    add(bass[0], t, 16 * s16, 62, 1); add(bass[1], t + s16, 15 * s16, 58, 1);
    line.forEach((k, i) => add(k, t + (i + 2) * s16, s16 * 1.1, 62 - i * 0.8, 0));
    controls.push({ t: t + 0.04, cc: 64, v: 0 }, { t: t + 0.09, cc: 64, v: 100 });
    t += 16 * s16;
  };
  fig([36, 48], [53, 57, 60, 65, 60, 57, 60, 57, 53, 57, 53, 50, 53, 50]);
  fig([36, 47], [67, 71, 74, 77, 74, 71, 74, 71, 67, 71, 62, 65, 64, 62]);
  controls.push({ t: t + 0.04, cc: 64, v: 0 }, { t: t + 0.09, cc: 64, v: 110 });
  for (const [k, v] of [[36, 60], [48, 56], [64, 58], [67, 58], [72, 64]]) add(k, t + 0.05, 4.5, v, k < 60 ? 1 : 0);
  controls.push({ t: t + 5.2, cc: 64, v: 0 });
  const song = finalize(notes, controls, [{ id: 0, name: 'Right hand' }, { id: 1, name: 'Left hand' }]);
  song.grid = Array.from({ length: 35 * 4 }, (_, i) => ({ t: 0.4 + i * 4 * s16, bar: (i >> 2) + 1, beat: i & 3, of: 4 }));
  return song;
}
