/**
 * Procedural Web Audio sound effects — no audio files, works offline / on itch.io.
 * The AudioContext is created lazily on the first user gesture (browser autoplay rules).
 */
const MUTE_KEY = 'save-my-world-muted';

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private ambientTimer = 0;
  muted = false;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      this.muted = false;
    }
  }

  /** Call from a user gesture (e.g. the Play button). */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.55;
      this.master.connect(this.ctx.destination);
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.55, this.ctx.currentTime, 0.02);
    return this.muted;
  }

  // ---- primitives ----------------------------------------------------------
  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0): void {
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo !== undefined) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private noise(dur: number, vol: number, filter: BiquadFilterType, freq: number, q = 1, delay = 0, attack = 0.005): void {
    if (!this.ctx || !this.master || !this.noiseBuf) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = 0.8 + Math.random() * 0.4;
    const f = this.ctx.createBiquadFilter();
    f.type = filter;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
  }

  // ---- game sounds ---------------------------------------------------------
  crunch(): void {
    this.noise(0.09, 0.5, 'bandpass', 1800 + Math.random() * 900, 1.2);
    this.noise(0.06, 0.3, 'highpass', 3500, 0.7, 0.03);
    this.tone(220 + Math.random() * 60, 0.06, 'square', 0.05, 120);
  }

  gulp(): void {
    this.tone(500, 0.18, 'sine', 0.25, 160);
    this.tone(880, 0.12, 'triangle', 0.12, 1320, 0.12);
  }

  cluck(): void {
    for (let i = 0; i < 3; i++) {
      const f = 650 + Math.random() * 200;
      this.tone(f, 0.08, 'square', 0.12, f * 0.6, i * 0.11);
    }
    this.tone(1100, 0.25, 'sawtooth', 0.07, 600, 0.36);
  }

  alert(): void {
    this.tone(880, 0.12, 'triangle', 0.22);
    this.tone(1320, 0.18, 'triangle', 0.2, undefined, 0.1);
  }

  farmerHey(): void {
    this.tone(180, 0.25, 'sawtooth', 0.12, 140);
    this.tone(240, 0.2, 'sawtooth', 0.08, 170, 0.18);
  }

  windup(): void {
    this.tone(300, 0.6, 'sawtooth', 0.06, 900);
  }

  spray(): void {
    this.noise(1.3, 0.28, 'highpass', 4000, 0.5, 0, 0.05);
    this.noise(1.2, 0.12, 'bandpass', 7000, 2, 0.05, 0.1);
  }

  hurt(): void {
    this.tone(420, 0.15, 'square', 0.12, 200);
  }

  grabbed(): void {
    this.tone(700, 0.3, 'sawtooth', 0.12, 1200);
    this.noise(0.2, 0.25, 'bandpass', 1200, 2);
  }

  /** QTE press: pitch rises with the escape gauge (0..1). */
  struggle(fill = 0): void {
    const f = 380 + fill * 900;
    this.tone(f, 0.06, 'triangle', 0.12, f * 1.5);
    this.noise(0.04, 0.12, 'bandpass', 1500 + fill * 2000, 3);
  }

  /** Lost a heart. */
  heartLost(): void {
    this.tone(520, 0.12, 'square', 0.16, 260);
    this.tone(260, 0.3, 'sawtooth', 0.12, 110, 0.1);
    this.noise(0.18, 0.3, 'lowpass', 900, 1);
  }

  /** Soft warning heartbeat (lub-dub). */
  heartbeat(intensity: number): void {
    const v = 0.12 + intensity * 0.18;
    this.tone(70, 0.12, 'sine', v, 45);
    this.tone(62, 0.14, 'sine', v * 0.8, 40, 0.16);
  }

  /** Gacha: salt — silly sad trombone. */
  salt(): void {
    [392, 370, 349, 294].forEach((f, i) => this.tone(f, i === 3 ? 0.55 : 0.2, 'sawtooth', 0.08, f * 0.96, i * 0.2));
    this.noise(0.08, 0.15, 'highpass', 6000, 1);
  }

  /** Gacha: rolling blips. */
  rollBlip(i: number): void {
    this.tone(600 + i * 90, 0.04, 'square', 0.05);
  }

  /** Gacha: weapon crafted fanfare. */
  weapon(): void {
    [659, 784, 988, 1319].forEach((f, i) => this.tone(f, 0.22, 'triangle', 0.16, undefined, i * 0.07));
    for (let i = 0; i < 6; i++) this.tone(2000 + Math.random() * 1500, 0.12, 'sine', 0.06, undefined, 0.3 + i * 0.04);
  }

  /** Chicken purified: happy cluck + chime. */
  cure(): void {
    this.noise(0.2, 0.25, 'highpass', 3000, 0.7);
    [784, 988, 1175].forEach((f, i) => this.tone(f, 0.18, 'sine', 0.16, undefined, i * 0.06));
    for (let i = 0; i < 2; i++) this.tone(900, 0.07, 'square', 0.08, 1300, 0.25 + i * 0.1);
  }

  punch(heavy = false): void {
    this.noise(heavy ? 0.16 : 0.09, heavy ? 0.6 : 0.4, 'lowpass', heavy ? 1100 : 1600, 1);
    this.tone(heavy ? 140 : 190, heavy ? 0.16 : 0.08, 'square', heavy ? 0.18 : 0.12, 60);
    if (heavy) this.tone(1600, 0.08, 'triangle', 0.08, 900, 0.02);
  }

  whiff(): void {
    this.noise(0.08, 0.12, 'bandpass', 2500, 1.5);
  }

  slam(): void {
    this.tone(90, 0.5, 'sine', 0.35, 35);
    this.noise(0.45, 0.5, 'lowpass', 500, 0.8);
  }

  bossRoar(): void {
    this.tone(110, 0.9, 'sawtooth', 0.14, 70);
    this.tone(166, 0.9, 'sawtooth', 0.1, 90, 0.05);
    for (let i = 0; i < 6; i++) this.tone(400 + i * 120, 0.06, 'square', 0.04, undefined, 0.5 + i * 0.05);
  }

  /** Golden transformation shimmer. */
  transform(): void {
    for (let i = 0; i < 10; i++) this.tone(800 + i * 140, 0.25, 'sine', 0.07, undefined, i * 0.05);
    this.noise(0.6, 0.12, 'highpass', 5000, 0.5, 0, 0.2);
  }

  escape(): void {
    this.noise(0.25, 0.25, 'bandpass', 900, 0.8);
    [523, 659, 784].forEach((f, i) => this.tone(f, 0.15, 'triangle', 0.18, undefined, i * 0.06));
  }

  eaten(): void {
    this.tone(300, 0.15, 'square', 0.15, 120);
    this.noise(0.15, 0.4, 'lowpass', 800, 1, 0.12);
    this.tone(200, 0.6, 'sine', 0.2, 60, 0.25);
  }

  hatch(): void {
    this.noise(0.12, 0.35, 'bandpass', 2500, 2);
    [660, 880, 1100].forEach((f, i) => this.tone(f, 0.12, 'sine', 0.15, undefined, 0.08 + i * 0.07));
  }

  win(): void {
    const notes = [523, 659, 784, 1047, 1319, 1568];
    notes.forEach((f, i) => this.tone(f, 0.5, 'triangle', 0.18, undefined, i * 0.14));
    notes.forEach((f, i) => this.tone(f * 0.5, 0.6, 'sine', 0.1, undefined, i * 0.14 + 0.05));
  }

  sparkle(): void {
    for (let i = 0; i < 5; i++) this.tone(1500 + Math.random() * 1500, 0.15, 'sine', 0.07, undefined, i * 0.05);
  }

  lose(): void {
    [392, 349, 311, 262].forEach((f, i) => this.tone(f, 0.35, 'triangle', 0.18, f * 0.97, i * 0.22));
  }

  click(): void {
    this.tone(900, 0.05, 'sine', 0.12, 1200);
  }

  tick(): void {
    this.tone(1200, 0.04, 'square', 0.05);
  }

  /** Occasional bird chirps for cozy ambience. */
  ambient(dt: number): void {
    this.ambientTimer -= dt;
    if (this.ambientTimer > 0) return;
    this.ambientTimer = 4 + Math.random() * 6;
    const base = 2200 + Math.random() * 1200;
    const n = 2 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) this.tone(base, 0.07, 'sine', 0.035, base * 1.3, i * 0.11);
  }
}

export const sfx = new Sfx();
