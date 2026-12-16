/**
 * Procedural Web Audio sound effects — no audio files, works offline / on itch.io.
 * The AudioContext is created lazily on the first user gesture (browser autoplay rules).
 */
const MUTE_KEY = 'save-my-world-muted';

/** 0 = silence, 1..3 = per-phase BGM. */
export type MusicTrack = 0 | 1 | 2 | 3;

interface TrackDef {
  bpm: number;
  /** MIDI notes per 16th step (0 = rest). */
  bass: number[];
  lead: number[];
  bassType: OscillatorType;
  leadType: OscillatorType;
  bassVol: number;
  leadVol: number;
  /** Note length in steps. */
  bassLen: number;
  leadLen: number;
  /** 16-step drum strings: x = hit, o = soft hit, . = rest. */
  kick: string;
  snare: string;
  hat: string;
}

const midi = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);

/** Arpeggiate chord tones over 8 steps with a bouncy rest pattern. */
const arp = (chords: number[][]): number[] =>
  chords.flatMap((c) => [c[0], 0, c[1], c[2], 0, c[3], c[2], 0]);

const TRACKS: Record<1 | 2 | 3, TrackDef> = {
  // Phase 1 — sneaky tip-toe pizzicato in A minor.
  1: {
    bpm: 96,
    bass: [45, 0, 0, 0, 52, 0, 0, 0, 45, 0, 48, 0, 47, 0, 44, 0, 45, 0, 0, 0, 52, 0, 0, 0, 50, 0, 48, 0, 47, 0, 52, 0],
    lead: [0, 0, 0, 0, 0, 0, 76, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 79, 0, 0, 0, 77, 0, 76, 0, 0, 0],
    bassType: 'triangle',
    leadType: 'sine',
    bassVol: 0.22,
    leadVol: 0.09,
    bassLen: 0.7,
    leadLen: 1.5,
    kick: 'o.......o.......',
    snare: '................',
    hat: '..o...o...o...o.',
  },
  // Phase 2 — bright, bouncy, exciting (C major pop).
  2: {
    bpm: 124,
    bass: [36, 0, 48, 0, 36, 0, 48, 0, 41, 0, 53, 0, 41, 0, 53, 0, 45, 0, 57, 0, 45, 0, 57, 0, 43, 0, 55, 0, 43, 0, 55, 0],
    lead: arp([
      [72, 76, 79, 84],
      [77, 81, 84, 81],
      [76, 81, 84, 88],
      [74, 79, 83, 86],
    ]),
    bassType: 'triangle',
    leadType: 'square',
    bassVol: 0.24,
    leadVol: 0.035,
    bassLen: 1.4,
    leadLen: 0.9,
    kick: 'x...x...x...x...',
    snare: '....o.......o...',
    hat: '..x.o.x.o.x.o.x.',
  },
  // Phase 3 — driving boss-battle rock in D minor.
  3: {
    bpm: 150,
    bass: [
      38, 38, 50, 38, 38, 50, 38, 38, 41, 41, 53, 41, 36, 36, 48, 37,
      38, 38, 50, 38, 38, 50, 38, 38, 46, 46, 58, 46, 45, 45, 57, 44,
    ],
    lead: [
      74, 0, 0, 74, 0, 0, 77, 0, 0, 76, 0, 0, 72, 0, 73, 0,
      74, 0, 0, 74, 0, 0, 81, 0, 0, 79, 0, 77, 76, 0, 73, 0,
    ],
    bassType: 'sawtooth',
    leadType: 'square',
    bassVol: 0.1,
    leadVol: 0.045,
    bassLen: 0.8,
    leadLen: 1.6,
    kick: 'x...x...x...x.x.',
    snare: '....x.......x...',
    hat: 'oxoxoxoxoxoxoxox',
  },
};

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private ambientTimer = 0;
  private musicBus: GainNode | null = null;
  private track: MusicTrack = 0;
  /** Track requested while the old one fades out. */
  private pendingTrack: MusicTrack | null = null;
  private switchAt = 0;
  private step = 0;
  private nextStep = 0;
  private ducked = false;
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
      this.musicBus = this.ctx.createGain();
      this.musicBus.gain.value = 0;
      this.musicBus.connect(this.master);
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
  /** Bite crunch; `combo` (consecutive fast bites) pushes the pitch up. */
  crunch(combo = 0): void {
    const k = 1 + Math.min(combo, 14) * 0.075;
    this.noise(0.09, 0.5, 'bandpass', (1800 + Math.random() * 900) * k, 1.2);
    this.noise(0.06, 0.3, 'highpass', 3500 * k, 0.7, 0.03);
    this.tone((220 + Math.random() * 60) * k, 0.06, 'square', 0.05, 120 * k);
    if (combo >= 3) this.tone(520 * k, 0.07, 'triangle', 0.06, 780 * k, 0.02);
  }

  /** Soft "you're safe" pop (HIDDEN badge). */
  pop(): void {
    this.tone(520, 0.09, 'sine', 0.16, 1040);
    this.tone(1040, 0.08, 'sine', 0.06, 1560, 0.05);
  }

  /** Heavy hit used for QTE breakouts / shockwaves. */
  impact(): void {
    this.tone(160, 0.32, 'sine', 0.35, 45);
    this.noise(0.22, 0.45, 'lowpass', 1400, 0.8);
    this.noise(0.08, 0.2, 'highpass', 4000, 0.7, 0.01);
  }

  /** Silly "pbbt" splat for a salt result. */
  plop(): void {
    this.tone(340, 0.14, 'square', 0.1, 70);
    this.noise(0.12, 0.3, 'lowpass', 600, 2);
    this.tone(150, 0.1, 'sawtooth', 0.07, 90, 0.08);
  }

  /** Bright crit "ting!" for a weapon result. */
  critTing(): void {
    this.tone(2637, 0.4, 'sine', 0.14);
    this.tone(3520, 0.35, 'sine', 0.08, undefined, 0.04);
    this.tone(5274, 0.2, 'triangle', 0.04, undefined, 0.02);
    this.noise(0.12, 0.15, 'highpass', 7000, 0.7);
  }

  /** Mind-control aura breaking apart. */
  shatter(): void {
    this.noise(0.35, 0.35, 'highpass', 3500, 0.6);
    for (let i = 0; i < 6; i++) this.tone(1800 + Math.random() * 2600, 0.09, 'triangle', 0.05, undefined, i * 0.035);
    this.tone(300, 0.3, 'sawtooth', 0.06, 80);
  }

  /** Electric zap (AI farmer getting hit / shorting out). */
  zap(): void {
    const f = 900 + Math.random() * 600;
    this.tone(f, 0.08, 'sawtooth', 0.07, f * 0.35);
    this.tone(f * 1.5, 0.05, 'square', 0.04, f * 2.2, 0.02);
    this.noise(0.07, 0.22, 'bandpass', 5000, 1.5);
  }

  /** Big electrical blow-out for the boss defeat. */
  shortCircuit(): void {
    for (let i = 0; i < 8; i++) {
      const f = 400 + Math.random() * 1400;
      this.tone(f, 0.1, 'sawtooth', 0.06, f * 0.3, i * 0.06);
      this.noise(0.06, 0.18, 'bandpass', 3000 + Math.random() * 3000, 2, i * 0.06);
    }
    this.tone(120, 0.9, 'sine', 0.3, 30, 0.1);
    this.noise(0.8, 0.4, 'lowpass', 900, 0.7, 0.1);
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

  /** Heavy cartoon "BONK!" — spiked bat landing on a chicken (deep thump + wooden crack + boing). */
  bonk(): void {
    this.tone(210, 0.28, 'sine', 0.42, 48);
    this.tone(120, 0.18, 'square', 0.14, 55);
    this.noise(0.05, 0.6, 'bandpass', 1300, 2.5);
    this.noise(0.18, 0.4, 'lowpass', 900, 0.8, 0.005);
    this.tone(720, 0.12, 'triangle', 0.1, 330, 0.01);
    this.tone(330, 0.22, 'sine', 0.08, 520, 0.06); // springy boing tail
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

  // ---- BGM -----------------------------------------------------------------
  /** Switch background music (fades out the old track first). 0 = stop. */
  setMusic(t: MusicTrack): void {
    if (!this.ctx || !this.musicBus) return;
    const target = this.pendingTrack ?? this.track;
    if (t === target) return;
    const now = this.ctx.currentTime;
    this.musicBus.gain.cancelScheduledValues(now);
    this.musicBus.gain.setTargetAtTime(0, now, 0.12);
    if (this.track === 0) {
      this.startTrack(t);
      return;
    }
    this.pendingTrack = t;
    this.switchAt = now + 0.45;
  }

  /** Quieter music while paused. */
  duckMusic(on: boolean): void {
    this.ducked = on;
    if (this.ctx && this.musicBus && this.track !== 0 && this.pendingTrack === null) {
      this.musicBus.gain.setTargetAtTime(this.musicLevel(), this.ctx.currentTime, 0.15);
    }
  }

  private musicLevel(): number {
    return this.ducked ? 0.12 : 0.34;
  }

  private startTrack(t: MusicTrack): void {
    if (!this.ctx || !this.musicBus) return;
    this.track = t;
    this.pendingTrack = null;
    this.step = 0;
    this.nextStep = this.ctx.currentTime + 0.08;
    if (t !== 0) this.musicBus.gain.setTargetAtTime(this.musicLevel(), this.ctx.currentTime, 0.25);
  }

  /** Lookahead step sequencer; call every frame. */
  updateMusic(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    const now = ctx.currentTime;
    if (this.pendingTrack !== null && now >= this.switchAt) this.startTrack(this.pendingTrack);
    if (this.track === 0) return;
    const def = TRACKS[this.track];
    const stepDur = 60 / def.bpm / 4;
    // tab was hidden / frame hitch: don't fire a backlog of notes
    if (this.nextStep < now - 0.1) this.nextStep = now + 0.05;
    while (this.nextStep < now + 0.12) {
      this.playStep(def, this.step, this.nextStep, stepDur);
      this.step++;
      this.nextStep += stepDur;
    }
  }

  private playStep(d: TrackDef, step: number, t: number, sd: number): void {
    const b = d.bass[step % d.bass.length];
    if (b) this.mNote(t, midi(b), sd * d.bassLen, d.bassType, d.bassVol, 600);
    const l = d.lead[step % d.lead.length];
    if (l) this.mNote(t, midi(l), sd * d.leadLen, d.leadType, d.leadVol, 3200);
    const i = step % 16;
    const k = d.kick[i];
    if (k !== '.') this.mKick(t, k === 'x' ? 0.5 : 0.22);
    const sn = d.snare[i];
    if (sn !== '.') this.mNoise(t, 0.12, sn === 'x' ? 0.32 : 0.16, 'bandpass', 1800, 0.9);
    const h = d.hat[i];
    if (h !== '.') this.mNoise(t, 0.03, h === 'x' ? 0.12 : 0.06, 'highpass', 7500, 0.8);
  }

  private mNote(t: number, freq: number, dur: number, type: OscillatorType, vol: number, cutoff: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.04, dur));
    o.connect(f).connect(g).connect(this.musicBus!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private mKick(t: number, vol: number): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(140, t);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    o.connect(g).connect(this.musicBus!);
    o.start(t);
    o.stop(t + 0.22);
  }

  private mNoise(t: number, dur: number, vol: number, type: BiquadFilterType, freq: number, q: number): void {
    const ctx = this.ctx!;
    if (!this.noiseBuf) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.musicBus!);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.05);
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
