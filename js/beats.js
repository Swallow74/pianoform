// Battute e movimenti di un brano: servono al metronomo, al contatore, allo spartito e all'attacco a vuoto.
// Griglia = [{ t, bar, beat, of }] in secondi, ordinata; beat 0 = movimento forte, of = movimenti nella battuta.

// durata del movimento in quarti: nei tempi composti (6/8, 9/8, 12/8) è la nota puntata
export function beatOf(num, den) {
  const u = 4 / den;
  return den >= 8 && num > 3 && num % 3 === 0 ? { q: 3 * u, n: num / 3 } : { q: u, n: num };
}

// bars: [{ q, len, num, den, no }] battute in quarti; secAt: quarti → secondi
export function gridOf(bars, secAt) {
  const out = [];
  for (const b of bars) {
    const { q, n } = beatOf(b.num, b.den), full = q * n;
    // battuta in levare: i movimenti si contano dalla fine
    const lead = b.len < full - 1e-3 ? full - b.len : 0;
    for (let i = 0; i < n; i++) {
      const at = i * q - lead;
      if (at < -1e-6 || at > b.len - 1e-3) continue;
      out.push({ t: secAt(b.q + at), bar: b.no, beat: i, of: n });
    }
    if (lead && !(out.length && out[out.length - 1].bar === b.no)) out.push({ t: secAt(b.q), bar: b.no, beat: n - 1, of: n });
  }
  return out;
}

// Quota di attacchi che cadono sulla suddivisione in dodicesimi di quarto: un MIDI scritto sta quasi tutto lì,
// un'esecuzione registrata a tempo libero no (e le sue battute non vorrebbero dire niente).
export function isMetric(ticks, div) {
  if (!div || !ticks.length) return false;
  const g = div / 12, tol = Math.max(1, div * 0.012);
  let ok = 0;
  for (const t of ticks) if (Math.abs(t - Math.round(t / g) * g) <= tol) ok++;
  return ok / ticks.length > 0.6;
}

// ultimo movimento iniziato entro t (indice, −1 prima del primo)
export function beatAt(grid, t) {
  let lo = 0, hi = grid.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (grid[m].t <= t) lo = m + 1; else hi = m; }
  return lo - 1;
}
// durata del movimento i in secondi (l'ultimo dura quanto il precedente)
export function beatLen(grid, i) {
  const a = Math.max(0, Math.min(grid.length - 2, i));
  return grid.length > 1 ? grid[a + 1].t - grid[a].t : 0.5;
}
