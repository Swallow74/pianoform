// Pianoform come libreria, per usarlo in altri progetti:
//
//   import { Pianoform } from './js/engine.js';
//   const p = await Pianoform.create(new AudioContext());
//   p.noteOn(60, 96); p.pedal(64, 127); p.noteOff(60);
//   await p.setParams({ temper: 'werckmeister', a4: 430 });   // ridisegna le corde
//
// Il grafo (corde → tavola → sala → limitatore) è già collegato a ctx.destination.
import { buildGraph, applyMix, workletParams, roomBuffer, ensureSamples, cutTails } from './audio.js?v=66';
import { DEFAULTS, designAll } from './model.js?v=62';

const DESIGN_KEYS = ['a4', 'temper', 'persp', 'stretch', 'inharm', 'detune', 'hardness', 'sustain', 'bright',
  'damper', 'phantom', 'duplex', 'polar', 'prompt', 'after', 'tuneJitter'];
const MIX_KEYS = ['soundboard', 'reverb', 'width', 'presence', 'bass', 'volume', 'loud', 'hall', 'seat', 'hallMix'];

export { DEFAULTS };

export class Pianoform {
  static async create(ctx, params = {}) {
    const P = { ...DEFAULTS, ...params };
    const g = await buildGraph(ctx, P);
    return new Pianoform(ctx, g, P);
  }

  constructor(ctx, g, P) { this.ctx = ctx; this.g = g; this.P = P; this.ready = true; }

  get sampleRate() { return this.ctx.sampleRate; }
  get analyser() { return this.g.analyser; }

  post(events, t = 0) { this.g.node.port.postMessage({ type: 'events', events: events.map(e => ({ t, ...e })) }); }
  noteOn(midi, vel, t = 0) { this.post([{ type: 'on', k: midi, v: Math.max(1, Math.min(127, Math.round(vel))) }], t); }
  noteOff(midi, t = 0) { this.post([{ type: 'off', k: midi }], t); }
  pedal(cc, v, t = 0) { this.post([{ type: 'cc', cc, v: Math.max(0, Math.min(127, Math.round(v))) }], t); }
  allNotesOff() { this.post([{ type: 'panic' }]); }
  silence() { cutTails(this.g); }   // taglio netto: niente code di risonanza e riverbero

  async setParams(p) {
    Object.assign(this.P, p);
    const ks = Object.keys(p);
    if (ks.some(k => DESIGN_KEYS.includes(k)))
      this.g.node.port.postMessage({ type: 'design', design: designAll(this.P, this.ctx.sampleRate) });
    if (ks.some(k => MIX_KEYS.includes(k))) applyMix(this.g, this.P);
    if (ks.includes('persp') || ks.includes('engine')) applyMix(this.g, this.P);
    if (ks.some(k => ['room', 'persp', 'hall', 'seat'].includes(k))) this.g.room.buffer = roomBuffer(this.ctx, this.P);
    if (ks.includes('engine') && this.P.engine === 'hybrid') ensureSamples(this.g);
    this.g.node.port.postMessage({ type: 'params', params: workletParams(this.P) });
  }

  dispose() {
    for (const n of [this.g.node, this.g.sbGain, this.g.direct, this.g.smp, this.g.room, this.g.tone, this.g.wet, this.g.dry, this.g.far,
      this.g.master, this.g.gate, this.g.width, this.g.presence, this.g.bass, this.g.loud, this.g.analyser]) n.disconnect();
    try { this.g.node.port.close(); } catch { /* già chiuso */ }
  }
}
