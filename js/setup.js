// Configurazione dello strumento: cursori del pannello con i loro limiti, pulizia dei valori che arrivano
// da fuori (collegamenti condivisi, preferenze salvate, preset dell'utente) e collegamenti #p=….
import { DEFAULTS, PRESETS, TEMPERAMENTS } from './model.js?v=62';
import { HALLS } from './halls.js?v=1';

const pct = v => Math.round(v * 100) + '%', times = v => v.toFixed(2) + '×', noise = v => v < 0.005 ? 'off' : v.toFixed(2) + '×';
export const SLIDERS = [
  ['Sound', [
    ['volume', 'Volume', 0, 1.5, 0.01, pct],
    ['hardness', 'Hammer hardness', 0.3, 3, 0.01, times],
    ['velCurve', 'Velocity curve', 0.5, 1.8, 0.01, v => v.toFixed(2)],
    ['body', 'Bass body (hybrid)', 1, 10, 0.1, pct],
    ['velGain', 'File velocity', 0.5, 2.5, 0.05, v => '×' + v.toFixed(2)],
    ['express', 'Expression', 0, 1, 0.01, v => v < 0.005 ? 'off' : pct(v) + ' (flat pieces only)'],
    ['autoPedal', 'Auto sustain', 0, 1, 1, v => v ? 'on (if the file has none)' : 'off'],
    ['knock', 'Mechanical noise', 0, 1.5, 0.01, pct],
    ['pedNoise', 'Pedal noise', 0, 2, 0.05, noise],
    ['relNoise', 'Release noise', 0, 2, 0.05, noise],
  ]],
  ['Strings', [
    ['inharm', 'Inharmonicity (stiffness)', 0, 3, 0.01, times],
    ['detune', 'Unison detuning', 0, 12, 0.1, v => v.toFixed(1) + ' ¢'],
    ['sustain', 'Sustain length', 0.3, 2, 0.01, times],
    ['bright', 'Brightness', 0.3, 2.5, 0.01, times],
    ['damper', 'Damper strength', 0.2, 2, 0.01, times],
    ['symp', 'Sympathetic resonance', 0, 1.5, 0.01, pct],
    ['polar', 'Second polarization', 0, 2.5, 0.01, pct],
    ['prompt', 'Prompt decay', 0.2, 1.5, 0.01, times],
    ['after', 'Aftersound length', 0.5, 2, 0.01, times],
    ['tuneJitter', 'Chord blend', 0, 3, 0.05, v => v.toFixed(2) + ' ¢'],
    ['phantom', 'Longitudinal partials', 0, 3, 0.01, pct],
    ['duplex', 'Duplex / aliquots', 0, 3, 0.01, pct],
  ]],
  ['Tuning', [
    ['a4', 'Pitch A₄', 415, 466, 0.5, v => v.toFixed(1) + ' Hz'],
    ['stretch', 'Stretch tuning', 0, 2, 0.01, times],
  ]],
  ['Room', [
    ['soundboard', 'Soundboard', 0, 1, 0.01, pct],
    ['hallMix', 'Hall sound', 0, 1.5, 0.01, pct],
    ['reverb', 'Reverb', 0, 1, 0.01, pct],
    ['room', 'Room size (T60)', 0.5, 6, 0.1, v => v.toFixed(1) + ' s'],
    ['width', 'Stereo width', 0, 12, 0.1, v => v.toFixed(1) + ' dB'],
    ['bass', 'Bass weight (<90 Hz)', 0, 24, 0.5, v => '+' + v.toFixed(1) + ' dB'],
    ['presence', 'Presence (4 kHz)', -2, 10, 0.1, v => v.toFixed(1) + ' dB'],
    ['maxVoices', 'Max polyphony', 16, 88, 1, v => v + ' voices'],
  ]],
];

const RANGE = Object.fromEntries(SLIDERS.flatMap(([, l]) => l.map(([k, , lo, hi]) => [k, [lo, hi]])));
Object.assign(RANGE, { loud: [0, 1], seat: [0, 3], velFixed: [0, 127], velLo: [0, 127], velHi: [0, 127], prefV: [0, 999] });
const ONE_OF = { engine: ['hybrid', 'physical'], persp: ['player', 'hall'], temper: Object.keys(TEMPERAMENTS), hall: ['', ...Object.keys(HALLS)] };

// Tiene solo le voci note, ciascuna nei limiti del suo cursore: un collegamento manomesso o una preferenza
// rovinata non può spegnere il motore (NaN) né alzare il volume oltre il massimo del pannello.
export function cleanSetup(o) {
  const out = {};
  for (const [k, v] of Object.entries(o && typeof o === 'object' ? o : {})) {
    if (Object.hasOwn(RANGE, k)) {
      if (typeof v !== 'number' && typeof v !== 'boolean' || !Number.isFinite(+v)) continue;
      const [lo, hi] = RANGE[k], x = Math.max(lo, Math.min(hi, +v));
      out[k] = k === 'seat' ? Math.round(x) : x;
    } else if (Object.hasOwn(ONE_OF, k)) { if (ONE_OF[k].includes(v)) out[k] = v; }
  }
  return out;
}

// Voci che non fanno parte del timbro: un preset non le tocca e non contano nel riconoscerlo.
export const PERSONAL = ['volume', 'maxVoices', 'velGain', 'velFixed', 'velLo', 'velHi', 'velCurve', 'autoPedal', 'express', 'loud', 'prefV'];
const SOUND = Object.keys(DEFAULTS).filter(k => !PERSONAL.includes(k));

// nome del preset uguale alla configurazione corrente, o '' se è stata ritoccata
export function presetOf(P, mine = {}) {
  const same = (p) => SOUND.every(k => (P[k] ?? DEFAULTS[k]) === (p[k] ?? DEFAULTS[k]));
  for (const [n, p] of Object.entries(PRESETS)) if (same(p)) return n;
  for (const [n, p] of Object.entries(mine)) if (same(p)) return 'my:' + n;
  return '';
}

// collegamenti: JSON in base64url (i vecchi, scritti e letti in modo diverso, si aprono lo stesso)
export function packLink(o) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function unpackLink(hash) {
  const m = /(?:^#?|&)p=([^&]+)/.exec(hash);
  if (!m) return null;
  try {
    const raw = atob(decodeURIComponent(m[1]).replace(/-/g, '+').replace(/_/g, '/'));
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, c => c.charCodeAt(0))));
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
  } catch { return null; }
}
