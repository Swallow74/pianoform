// Spartito scorrevole: due righi (violino / basso) che scorrono sotto una testina
// di lettura, sincronizzato con scoreNow(). Le note attive si accendono del colore
// della traccia. Cliccando si va al punto corrispondente (seek).

const SPACE = 8;            // interlinea in px (a 1×)
const LETTER = { 0: 0, 2: 1, 4: 2, 5: 3, 7: 4, 9: 5, 11: 6 };
const diatonic = (k) => (Math.floor(k / 12) - 1) * 7 + LETTER[k % 12];   // solo tasti bianchi; C4 (MIDI 60) = 28
const ACCS = { 2: '𝄪', 1: '♯', '-1': '♭', '-2': '𝄫' };

export class ScoreView {
  constructor(cv) {
    this.cv = cv;
    this.g = cv.getContext('2d');
    this.pps = 96;
    this.notes = [];
    this.follow = true;
    this.dragT = 0;
    cv.addEventListener('pointerdown', (e) => { this.p0 = e.clientX; this.moved = 0; cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointermove', (e) => {
      if (this.p0 == null) return;
      const dx = e.clientX - this.p0;
      this.moved = Math.max(this.moved, Math.abs(dx));
      if (Math.abs(dx) > 6) { this.follow = false; this.dragT = this.t + dx / this.pps; }
    });
    cv.addEventListener('pointerup', (e) => {
      if (this.p0 != null && this.moved <= 6) this.onClick(e);     // clic = seek
      this.p0 = null;
    });
    cv.addEventListener('wheel', (e) => { this.follow = false; this.dragT = this.t + e.deltaY / 40; e.preventDefault(); }, { passive: false });
    cv.addEventListener('dblclick', () => { this.follow = true; });
  }
  setSong(song) { this.song = song; this.notes = song.notes; }
  timeAt(x) { return this.viewT + (x - this.headX()) / this.pps; }
  onClick(e) {
    const r = this.cv.getBoundingClientRect();
    const t = this.timeAt(e.clientX - r.left);
    if (this.onSeek && t >= 0 && t <= (this.song?.duration ?? 1e9)) this.onSeek(Math.min(this.song.duration, t));
  }
  headX() { return this.cv.clientWidth * 0.26; }
  draw(t) {
    this.t = t;
    const cv = this.cv, g = this.g;
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w) return;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    if (this.follow) this.viewT = t; else this.viewT += ((this.dragT ?? t) - this.viewT) * 0.2;
    const tv = this.viewT, headX = this.headX();
    const X = (tt) => headX + (tt - tv) * this.pps;
    // due righi: centro geometrico a h/2; C4 è il perno comune
    const midY = h / 2, y = (pos) => midY + (28 - pos) * SPACE / 2;
    const staff = (basePos, n = 5) => {
      g.strokeStyle = 'rgba(227,194,122,.34)'; g.lineWidth = 1;
      g.beginPath();
      for (let i = 0; i < n; i++) { const yy = y(basePos + i * 2) + .5; g.moveTo(10, yy); g.lineTo(w - 10, yy); }
      g.stroke();
    };
    staff(30); staff(18);                                     // violino (riga sotto E4) e basso (riga sotto G2)
    g.fillStyle = 'rgba(227,194,122,.75)'; g.font = '600 13px Inter, system-ui, sans-serif';
    g.fillText('RH', 14, y(38) - 6); g.fillText('LH', 14, y(26) - 6);
    // testina di lettura
    g.strokeStyle = 'rgba(244,213,141,.85)'; g.lineWidth = 1.6;
    g.beginPath(); g.moveTo(headX, 6); g.lineTo(headX, h - 6); g.stroke();
    const N = this.notes; if (!N || !N.length) return;
    const t0 = tv - headX / this.pps - 1, t1 = tv + (w - headX) / this.pps + 1;
    let i = 0;
    if (N === this._last && t0 >= this._lo) i = this._i;     // cache valida solo se il tempo non torna indietro
    this._last = N; this._lo = t0;
    while (i < N.length && N[i].start < t0) i++;
    this._i = i;
    for (; i < N.length && N[i].start < t1; i++) {
      const n = N[i];
      const x = X(n.start), dur = X(n.end) - x;
      const active = t >= n.start && t < n.end;
      const pos = diatonic(n.k - n.alt);       // la posizione è quella della nota scritta
      const base = pos < 28 ? 18 : 30;          // rigo di riferimento: basso sotto il Do centrale
      const yy = y(pos);
      // tagli addizionali (fuori dal pentagramma)
      g.strokeStyle = active ? 'rgba(255,236,190,.9)' : 'rgba(227,194,122,.4)';
      g.lineWidth = 1;
      for (let p = base - 2; p >= pos - 1; p -= 2) { g.beginPath(); g.moveTo(x - 7, y(p) + .5); g.lineTo(x + 7, y(p) + .5); g.stroke(); }
      for (let p = base + 10; p <= pos + 1; p += 2) { g.beginPath(); g.moveTo(x - 7, y(p) + .5); g.lineTo(x + 7, y(p) + .5); g.stroke(); }
      if (n.alt) { g.fillStyle = active ? '#ffeda0' : 'rgba(227,194,122,.6)'; g.font = '500 13px serif'; g.fillText(ACCS[n.alt], x - 16, yy + 5); }
      g.beginPath();
      g.ellipse(x, yy, 4.6, 3.4, -0.32, 0, 6.2832);
      g.fillStyle = active ? (this.song?.tracks?.[n.ti]?.color ?? '#ffeda0') : 'rgba(238,225,199,.66)';
      g.fill();
      if (dur > 0.1) {  // gambo
        g.strokeStyle = g.fillStyle; g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(x + 4.2, yy); g.lineTo(x + 4.2, yy - (pos >= 28 ? 13 : -13)); g.stroke();
      }
    }
  }
}
