/**
 * Hybrid audio for "Save Me Plz".
 *
 * 14 named sounds (see SOUND_FILES) are looked up in `public/audio/` as `<name>.mp3` or `<name>.wav`
 * and loaded with a *relative* URL (`./audio/...`) so the build works from any sub-folder (itch.io).
 * Any sound whose file is missing / undecodable silently falls back to a layered Web Audio synth
 * (filtered noise + formant filters + envelopes + harmonics), so the game always has full audio
 * with zero errors. The build writes `audio/manifest.json` (see vite.config.ts) listing the files that
 * really exist, so missing files are never even requested; without a manifest we probe each name.
 *
 * The AudioContext is created / resumed on the first user gesture (Play button) — browser autoplay rules.
 */
const MUTE_KEY = 'save-my-world-muted';
/**
 * ▶ Session 14 MIX — signal flow:
 *   SFX voices / files ─► sfxBus (SFX_VOL) ─┐
 *   BGM notes / file ─► trackGain ─► musicBus (fades) ─► musicDuck (ducking) ─┴► compressor ─► master (MASTER_VOL, mute) ─► limiter ─► speakers
 * The compressor glues stacked hits together (punch + zap + cluck at once) and the brick-wall limiter after the
 * make-up gain guarantees no clipping. Each BGM track gets its own `trackGain`, so dropping it silences every
 * note it already scheduled (no bleed between phases / restarts).
 */
const MASTER_VOL = 1.25;
const SFX_VOL = 0.6;
/** BGM level (sits under the SFX) and while paused. */
const MUSIC_VOL = 0.14;
const MUSIC_PAUSED_VOL = 0.05;
/** BGM cross-phase fade-out (s). */
const MUSIC_FADE = 0.25;

/** The 14 replaceable sounds: drop `<name>.mp3` (or `.wav`) into public/audio/ to override the synth. */
export const SOUND_FILES = [
  'bgm_phase1',
  'bgm_phase2',
  'bgm_phase3',
  'eat',
  'bat_hit_chicken',
  'chicken_cluck',
  'chicken_peck',
  'farmer_spray',
  'punch',
  'evo_levelup',
  'caterpillar_walk',
  'victory',
  'gameover',
  'item_get',
] as const;
export type SoundKey = (typeof SOUND_FILES)[number];
const AUDIO_EXTS = ['.mp3', '.wav'] as const;

/** 0 = silence, 1..3 = per-phase BGM. */
export type MusicTrack = 0 | 1 | 2 | 3;
const BGM_KEY: Record<1 | 2 | 3, SoundKey> = { 1: 'bgm_phase1', 2: 'bgm_phase2', 3: 'bgm_phase3' };

// ---------------------------------------------------------------------------
// Synth BGM data
// ---------------------------------------------------------------------------
interface TrackDef {
  bpm: number;
  /** MIDI notes per 16th step (0 = rest); arrays may have different lengths and loop independently. */
  bass: number[];
  bassType: OscillatorType;
  bassVol: number;
  /** Bass note length in steps. */
  bassLen: number;
  bassCutoff: number;
  /** Melody: note + length (steps) per onset step. */
  lead: number[];
  leadLens: number[];
  leadType: OscillatorType;
  leadVol: number;
  leadCutoff: number;
  /** Vibrato depth (cents) on long lead notes. */
  leadVibrato: number;
  /** Optional 8th-note arpeggio layer. */
  arp: number[];
  arpType: OscillatorType;
  arpVol: number;
  /** One chord per bar (16 steps), played as a soft sustained pad. */
  pad: number[][];
  padType: OscillatorType;
  padVol: number;
  padCutoff: number;
  /** 16-step drum strings: x = hit, o = soft hit, . = rest. */
  kick: string;
  snare: string;
  hat: string;
  /** Crash cymbal on the first step of every N bars (0 = never). */
  crashEvery: number;
}

const midi = (n: number): number => 440 * Math.pow(2, (n - 69) / 12);

/** Expand [note, steps] pairs into parallel onset arrays (0 = rest). */
function melody(events: Array<[number, number]>): { notes: number[]; lens: number[] } {
  const notes: number[] = [];
  const lens: number[] = [];
  for (const [n, len] of events) {
    notes.push(n);
    lens.push(len);
    for (let i = 1; i < len; i++) {
      notes.push(0);
      lens.push(0);
    }
  }
  return { notes, lens };
}

/** One bar per root, using `pattern` (step -> semitone offset from the root). */
function bassLine(roots: number[], pattern: Record<number, number>): number[] {
  const out: number[] = [];
  for (const r of roots) for (let i = 0; i < 16; i++) out.push(pattern[i] !== undefined ? r + pattern[i] : 0);
  return out;
}

/** 8th-note up/down arpeggio over one chord per bar. */
function arpLine(chords: number[][]): number[] {
  return chords.flatMap((c) => [c[0], 0, c[1], 0, c[2], 0, c[3], 0, c[2], 0, c[1], 0, c[2], 0, c[3], 0]);
}

// Phase 1 — warm, cozy farm tune in G major (soft whistle lead + warm pad + plucked bass).
const P1_CHORDS = [
  [55, 59, 62],
  [55, 60, 64],
  [54, 57, 62],
  [55, 59, 62],
  [52, 55, 59],
  [52, 55, 60],
  [54, 57, 62],
  [55, 59, 62],
];
const P1_LEAD = melody([
  [71, 4], [74, 4], [79, 6], [0, 2],
  [76, 4], [74, 2], [72, 2], [76, 8],
  [74, 4], [69, 4], [66, 4], [69, 4],
  [67, 12], [0, 4],
  [71, 4], [74, 4], [76, 4], [79, 4],
  [79, 2], [76, 2], [74, 4], [72, 8],
  [74, 4], [76, 2], [74, 2], [69, 8],
  [71, 6], [67, 6], [0, 4],
]);
// Phase 2 — brighter, bouncier pop in C major (still sunny and light).
const P2_CHORDS = [
  [60, 64, 67, 72],
  [59, 62, 67, 71],
  [57, 60, 64, 69],
  [57, 60, 65, 69],
];
const P2_LEAD = melody([
  [76, 2], [79, 2], [84, 4], [83, 2], [79, 2], [76, 4],
  [74, 2], [79, 2], [83, 4], [81, 2], [79, 2], [74, 4],
  [72, 2], [76, 2], [81, 4], [79, 2], [76, 2], [72, 4],
  [77, 4], [76, 2], [74, 2], [72, 6], [0, 2],
  [76, 2], [76, 2], [79, 2], [84, 2], [83, 4], [79, 4],
  [79, 2], [81, 2], [83, 2], [86, 2], [83, 4], [79, 4],
  [81, 4], [79, 2], [76, 2], [77, 4], [76, 4],
  [74, 4], [77, 4], [79, 8],
]);
// Phase 3 — driving boss battle in D minor (sawtooth bass, double kick, aggressive riff).
const P3_LEAD = melody([
  [74, 3], [74, 1], [77, 2], [74, 2], [81, 4], [79, 2], [77, 2],
  [77, 3], [77, 1], [74, 2], [77, 2], [82, 4], [81, 2], [77, 2],
  [79, 3], [79, 1], [76, 2], [79, 2], [84, 4], [82, 2], [79, 2],
  [81, 4], [80, 4], [76, 4], [73, 4],
]);

const TRACKS: Record<1 | 2 | 3, TrackDef> = {
  1: {
    bpm: 92,
    bass: bassLine([43, 48, 50, 43, 40, 48, 50, 43], { 0: 0, 6: 7, 8: 0, 12: 7 }),
    bassType: 'triangle',
    bassVol: 0.22,
    bassLen: 2.2,
    bassCutoff: 700,
    lead: P1_LEAD.notes,
    leadLens: P1_LEAD.lens,
    leadType: 'sine',
    leadVol: 0.075,
    leadCutoff: 3000,
    leadVibrato: 14,
    arp: [],
    arpType: 'triangle',
    arpVol: 0,
    pad: P1_CHORDS,
    padType: 'triangle',
    padVol: 0.03,
    padCutoff: 1300,
    kick: 'o.......o.......',
    snare: '....o.......o...',
    hat: '..o...o...o...o.',
    crashEvery: 0,
  },
  2: {
    bpm: 126,
    bass: bassLine([36, 43, 45, 41], { 0: 0, 2: 12, 4: 0, 6: 12, 8: 0, 10: 12, 12: 7, 14: 12 }),
    bassType: 'triangle',
    bassVol: 0.24,
    bassLen: 1.4,
    bassCutoff: 900,
    lead: P2_LEAD.notes,
    leadLens: P2_LEAD.lens,
    leadType: 'triangle',
    leadVol: 0.085,
    leadCutoff: 4200,
    leadVibrato: 8,
    arp: arpLine(P2_CHORDS),
    arpType: 'square',
    arpVol: 0.022,
    pad: P2_CHORDS.map((c) => c.slice(0, 3)),
    padType: 'sawtooth',
    padVol: 0.012,
    padCutoff: 1600,
    kick: 'x...x...x...x...',
    snare: '....x.......x...',
    hat: 'o.x.o.x.o.x.o.x.',
    crashEvery: 4,
  },
  3: {
    bpm: 156,
    bass: bassLine([38, 34, 36, 33], { 0: 0, 1: 0, 2: 12, 3: 0, 4: 0, 5: 12, 6: 0, 7: 0, 8: 0, 9: 0, 10: 12, 11: 0, 12: 0, 13: 12, 14: 10, 15: 12 }),
    bassType: 'sawtooth',
    bassVol: 0.12,
    bassLen: 0.8,
    bassCutoff: 900,
    lead: P3_LEAD.notes,
    leadLens: P3_LEAD.lens,
    leadType: 'square',
    leadVol: 0.05,
    leadCutoff: 3600,
    leadVibrato: 18,
    arp: [],
    arpType: 'square',
    arpVol: 0,
    pad: [
      [62, 65, 69],
      [62, 65, 70],
      [64, 67, 72],
      [61, 64, 69],
    ],
    padType: 'sawtooth',
    padVol: 0.016,
    padCutoff: 1900,
    kick: 'x..xx...x..xx.x.',
    snare: '....x.......x..o',
    hat: 'xoxoxoxoxoxoxoxo',
    crashEvery: 2,
  },
};

// ---------------------------------------------------------------------------
// Synth voice options
// ---------------------------------------------------------------------------
interface VoiceOpts {
  freq: number;
  dur: number;
  type?: OscillatorType;
  vol?: number;
  /** Pitch glide target (reached at `slideAt` × dur). */
  slideTo?: number;
  slideAt?: number;
  delay?: number;
  attack?: number;
  /** Fraction of dur held at full volume before the release tail. */
  hold?: number;
  /** Parallel band-pass formants [freq, Q, gain]. */
  formants?: Array<[number, number, number]>;
  lowpass?: number;
  /** [rate Hz, depth Hz]. */
  vibrato?: [number, number];
  detune?: number;
  dest?: AudioNode;
}

interface NoiseOpts {
  dur: number;
  vol: number;
  type?: BiquadFilterType;
  freq?: number;
  /** Filter frequency sweep target over the sound. */
  freqTo?: number;
  q?: number;
  delay?: number;
  attack?: number;
  hold?: number;
  rate?: number;
  dest?: AudioNode;
}

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private musicBus: GainNode | null = null;
  /** Session 14: SFX bus, music ducking stage and the per-track gain (see the MIX note at the top). */
  private sfxBus: GainNode | null = null;
  private mixIn: AudioNode | null = null;
  private musicDuck: GainNode | null = null;
  private trackGain: GainNode | null = null;
  /** Rotates the munch variant so rapid bites don't sound identical. */
  private biteVariant = 0;
  /** Decoded audio files from public/audio/ (missing keys use the synth fallback). */
  private readonly buffers = new Map<SoundKey, AudioBuffer>();
  private loadStarted = false;
  // music state
  private track: MusicTrack = 0;
  /** Track requested while the old one fades out. */
  private pendingTrack: MusicTrack | null = null;
  private switchAt = 0;
  private step = 0;
  private nextStep = 0;
  private ducked = false;
  private musicSrc: AudioBufferSourceNode | null = null;
  /** True while the current track is streaming from a real file (no sequencer / synth ambience). */
  private musicFromFile = false;
  // ambience
  private birdTimer = 3;
  private roosterTimer = 7;
  private stepFlip = false;
  muted = false;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === '1';
    } catch {
      this.muted = false;
    }
    // Safety net: any gesture (re)unlocks audio, e.g. if the browser suspended the context.
    const gesture = (): void => {
      if (this.ctx) this.unlock();
    };
    window.addEventListener('pointerdown', gesture, { passive: true });
    window.addEventListener('keydown', gesture, { passive: true });
    window.addEventListener('touchend', gesture, { passive: true });
  }

  /** Call from a user gesture (e.g. the Play button). Creates/resumes the AudioContext. */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
      } catch {
        return;
      }
      const ctx = this.ctx;
      // glue compressor on the full mix…
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 8;
      comp.ratio.value = 3;
      comp.attack.value = 0.005; // lets the punch transient through; the limiter catches the peak
      comp.release.value = 0.18;
      // …make-up / volume / mute…
      this.master = ctx.createGain();
      this.master.gain.value = this.muted ? 0 : MASTER_VOL;
      // …then a brick-wall limiter so stacked hits never clip
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1.5;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.001;
      limiter.release.value = 0.08;
      comp.connect(this.master).connect(limiter).connect(ctx.destination);
      this.mixIn = comp;
      this.sfxBus = this.makeSfxBus();
      this.musicDuck = ctx.createGain();
      this.musicDuck.connect(comp);
      this.musicBus = ctx.createGain();
      this.musicBus.gain.value = 0;
      this.musicBus.connect(this.musicDuck);
      const len = this.ctx.sampleRate * 2;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      // iOS/Safari: playing a silent buffer inside the gesture fully unlocks output
      try {
        const s = this.ctx.createBufferSource();
        s.buffer = this.ctx.createBuffer(1, 1, 22050);
        s.connect(this.ctx.destination);
        s.start(0);
      } catch {
        /* ignore */
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
    if (!this.loadStarted) {
      this.loadStarted = true;
      void this.loadFiles();
    }
  }

  private makeSfxBus(): GainNode {
    const g = this.ctx!.createGain();
    g.gain.value = SFX_VOL;
    g.connect(this.mixIn!);
    return g;
  }

  /**
   * Session 14: instantly silence every SFX still ringing (spray hiss, QTE pecks, heartbeat, tails…) by
   * swapping in a fresh SFX bus; the old voices finish into a disconnected node and are garbage-collected.
   */
  cutSfx(): void {
    if (!this.ctx || !this.sfxBus) return;
    this.sfxBus.disconnect();
    this.sfxBus = this.makeSfxBus();
  }

  /**
   * Session 14: hard stop for Restart / Play Again — kills all SFX in flight, the BGM file source, every synth
   * note the sequencer already scheduled (drops the track's gain node) and any pending track switch / duck.
   */
  stopAll(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    this.cutSfx();
    this.stopMusicSrc();
    this.dropTrackGain();
    this.track = 0;
    this.pendingTrack = null;
    const now = ctx.currentTime;
    this.musicBus.gain.cancelScheduledValues(now);
    this.musicBus.gain.setValueAtTime(0, now);
    if (this.musicDuck) {
      this.musicDuck.gain.cancelScheduledValues(now);
      this.musicDuck.gain.setValueAtTime(1, now);
    }
  }

  /**
   * Session 14: duck the BGM under an important SFX — dip to `depth` (0..1) in 50 ms, hold, recover over
   * `release` s. Overlapping ducks just re-trigger from the current level.
   */
  duck(depth: number, hold: number, release = 0.6): void {
    const ctx = this.ctx;
    const g = this.musicDuck?.gain;
    if (!ctx || !g) return;
    const now = ctx.currentTime;
    g.cancelScheduledValues(now);
    g.setValueAtTime(Math.max(0.0001, g.value), now);
    g.linearRampToValueAtTime(depth, now + 0.05);
    g.setValueAtTime(depth, now + 0.05 + hold);
    g.linearRampToValueAtTime(1, now + 0.05 + hold + release);
  }

  toggleMute(): boolean {
    this.muted = !this.muted;
    try {
      localStorage.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      /* ignore */
    }
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : MASTER_VOL, this.ctx.currentTime, 0.02);
    return this.muted;
  }

  // ---- file loading ----------------------------------------------------------
  /** Load every available file from ./audio/. Never throws; missing sounds keep the synth. */
  private async loadFiles(): Promise<void> {
    let candidates: string[] | null = null;
    try {
      const res = await fetch('./audio/manifest.json', { cache: 'no-cache' });
      if (res.ok && (res.headers.get('content-type') ?? '').includes('json')) {
        const j = (await res.json()) as { files?: unknown };
        if (Array.isArray(j.files)) candidates = j.files.filter((f): f is string => typeof f === 'string');
      }
    } catch {
      candidates = null;
    }
    await Promise.all(
      SOUND_FILES.map(async (key) => {
        for (const ext of AUDIO_EXTS) {
          const file = key + ext;
          if (candidates && !candidates.includes(file)) continue;
          const buf = await this.fetchDecode(`./audio/${file}`);
          if (buf) {
            this.buffers.set(key, buf);
            return;
          }
        }
      }),
    );
  }

  private async fetchDecode(url: string): Promise<AudioBuffer | null> {
    const ctx = this.ctx;
    if (!ctx) return null;
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      // dev servers answer unknown paths with index.html — that's not audio
      if ((res.headers.get('content-type') ?? '').includes('text/html')) return null;
      const data = await res.arrayBuffer();
      if (data.byteLength < 64) return null;
      return await new Promise<AudioBuffer | null>((resolve) => {
        try {
          const p = ctx.decodeAudioData(
            data,
            (b) => resolve(b),
            () => resolve(null),
          );
          if (p && typeof p.catch === 'function') p.catch(() => resolve(null));
        } catch {
          resolve(null);
        }
      });
    } catch {
      return null;
    }
  }

  /** Play a loaded file if there is one. Returns false when the synth fallback should play instead. */
  private file(key: SoundKey, vol = 0.85, rate = 1, delay = 0): boolean {
    const buf = this.buffers.get(key);
    if (!buf || !this.ctx || !this.sfxBus) return false;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = vol;
    src.connect(g).connect(this.sfxBus);
    src.start(t);
    return true;
  }

  // ---- primitives ------------------------------------------------------------
  /** Simple oscillator blip (kept for the many small UI / combat sounds). */
  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0): void {
    this.voice({ freq, dur, type, vol, slideTo, delay, attack: 0.012 });
  }

  /** Oscillator with optional glide, vibrato, formant filters and a hold-then-release envelope. */
  private voice(o: VoiceOpts): void {
    const ctx = this.ctx;
    const dest = o.dest ?? this.sfxBus;
    if (!ctx || !dest) return;
    const t = ctx.currentTime + (o.delay ?? 0);
    const dur = Math.max(0.02, o.dur);
    const vol = o.vol ?? 0.1;
    const attack = Math.min(o.attack ?? 0.008, dur * 0.5);
    const osc = ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.freq, t);
    if (o.detune) osc.detune.value = o.detune;
    if (o.slideTo !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.slideTo), t + dur * (o.slideAt ?? 1));
    }
    if (o.vibrato) {
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = o.vibrato[0];
      lg.gain.value = o.vibrato[1];
      lfo.connect(lg).connect(osc.frequency);
      lfo.start(t);
      lfo.stop(t + dur + 0.05);
    }
    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.linearRampToValueAtTime(vol, t + attack);
    const holdEnd = t + attack + (dur - attack) * (o.hold ?? 0);
    if (holdEnd > t + attack) env.gain.setValueAtTime(vol, holdEnd);
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node: AudioNode = osc;
    if (o.lowpass) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = o.lowpass;
      node.connect(lp);
      node = lp;
    }
    if (o.formants && o.formants.length) {
      const sum = ctx.createGain();
      for (const [f, q, g] of o.formants) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = f;
        bp.Q.value = q;
        const fg = ctx.createGain();
        fg.gain.value = g;
        node.connect(bp).connect(fg).connect(sum);
      }
      node = sum;
    }
    node.connect(env).connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  private noise(dur: number, vol: number, filter: BiquadFilterType, freq: number, q = 1, delay = 0, attack = 0.005): void {
    this.noiseV({ dur, vol, type: filter, freq, q, delay, attack });
  }

  /** Filtered noise with optional filter sweep and a hold-then-release envelope. */
  private noiseV(o: NoiseOpts): void {
    const ctx = this.ctx;
    const dest = o.dest ?? this.sfxBus;
    if (!ctx || !dest || !this.noiseBuf) return;
    const t = ctx.currentTime + (o.delay ?? 0);
    const dur = Math.max(0.01, o.dur);
    const attack = Math.min(o.attack ?? 0.005, dur * 0.5);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.playbackRate.value = o.rate ?? 0.85 + Math.random() * 0.3;
    const f = ctx.createBiquadFilter();
    f.type = o.type ?? 'bandpass';
    f.frequency.setValueAtTime(o.freq ?? 1000, t);
    if (o.freqTo !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqTo), t + dur);
    f.Q.value = o.q ?? 1;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(o.vol, t + attack);
    const holdEnd = t + attack + (dur - attack) * (o.hold ?? 0);
    if (holdEnd > t + attack) g.gain.setValueAtTime(o.vol, holdEnd);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 1.5);
    src.stop(t + dur + 0.05);
  }

  /** Bell / chime: fundamental + inharmonic partials with staggered decays. */
  private bell(freq: number, dur: number, vol: number, delay = 0, dest?: AudioNode): void {
    this.voice({ freq, dur, vol, delay, attack: 0.003, dest });
    this.voice({ freq: freq * 2.01, dur: dur * 0.6, vol: vol * 0.35, delay, attack: 0.003, dest });
    this.voice({ freq: freq * 3.02, dur: dur * 0.35, vol: vol * 0.18, delay, attack: 0.002, dest });
    this.voice({ freq: freq * 4.2, dur: dur * 0.2, vol: vol * 0.08, delay, attack: 0.002, dest });
  }

  /** Bright "brass" note: detuned saw pair through a soft low-pass + triangle body. */
  private brass(freq: number, dur: number, vol: number, delay = 0, hold = 0.6, dest?: AudioNode): void {
    const lp = Math.min(6000, freq * 6);
    this.voice({ freq, dur, type: 'sawtooth', vol: vol * 0.5, delay, attack: 0.02, hold, lowpass: lp, detune: -7, dest });
    this.voice({ freq, dur, type: 'sawtooth', vol: vol * 0.5, delay, attack: 0.02, hold, lowpass: lp, detune: 7, dest });
    this.voice({ freq, dur, type: 'triangle', vol: vol * 0.7, delay, attack: 0.01, hold, dest });
  }

  /** One chicken syllable: buzzy saw through beak/throat formants + a beak click. */
  private chickenSyllable(f0: number, f1: number, dur: number, vol: number, delay: number, rough = 0): void {
    this.voice({
      freq: f0,
      slideTo: f1,
      dur,
      type: 'sawtooth',
      vol,
      delay,
      attack: 0.006,
      hold: 0.3,
      formants: [
        [1100, 4, 1],
        [2400, 5, 0.6],
        [3600, 6, 0.25],
      ],
      vibrato: rough > 0 ? [38, rough] : undefined,
    });
    this.noiseV({ dur: 0.018, vol: vol * 0.7, type: 'bandpass', freq: 2800, q: 2, delay });
  }

  // ---- the 14 named sounds -----------------------------------------------------
  /**
   * #4 eat — Session 14: crisp, bright leafy CRUNCH + cute "jub" munch. Every bite gets its own small random
   * pitch (±9 %) and rotates through 3 munch variants so rapid clicking never sounds like a loop;
   * `combo` (consecutive fast bites) still raises the pitch.
   */
  crunch(combo = 0): void {
    const k = (1 + Math.min(combo, 14) * 0.06) * (0.91 + Math.random() * 0.18);
    this.biteVariant = (this.biteVariant + 1) % 3;
    if (this.file('eat', 0.8, k)) return;
    // the snap: an instant bright transient so the bite reads as "crisp"
    this.noiseV({ dur: 0.014, vol: 0.5, type: 'highpass', freq: 3600 * k, q: 0.7, attack: 0.001 });
    // crackles: 4-6 tiny dry bursts of leaf fibres tearing, irregular spacing
    const n = 4 + Math.floor(Math.random() * 3);
    let d = 0.004;
    for (let i = 0; i < n; i++) {
      this.noiseV({ dur: 0.012 + Math.random() * 0.018, vol: 0.3 + Math.random() * 0.18, type: 'bandpass', freq: (2800 + Math.random() * 3800) * k, q: 2.4, delay: d, attack: 0.001 });
      d += 0.012 + Math.random() * 0.014;
    }
    // airy crispy sizzle over the top
    this.noiseV({ dur: 0.06, vol: 0.12, type: 'highpass', freq: 6500 * k, q: 0.5, delay: 0.008 });
    // body thump of the jaws closing
    this.voice({ freq: 210 * k, slideTo: 95 * k, dur: 0.06, type: 'sine', vol: 0.2 });
    // wet, cute "jub" munch (3 variants)
    const [j0, j1, f] = ([[300, 620, 800], [340, 700, 950], [270, 540, 720]] as const)[this.biteVariant];
    this.voice({ freq: j0 * k, slideTo: j1 * k, dur: 0.06, type: 'sine', vol: 0.1, delay: 0.065, formants: [[f, 2, 1.4]] });
    this.noiseV({ dur: 0.05, vol: 0.1, type: 'lowpass', freq: 700, q: 1, delay: 0.07 });
    if (combo >= 3) this.voice({ freq: 620 * k, slideTo: 930 * k, dur: 0.07, type: 'triangle', vol: 0.05, delay: 0.03 });
  }

  /**
   * #5 bat_hit_chicken — Session 14: a heavier, solid BONK (sharp wooden crack + hollow wood knock + sub-bass
   * punch) then a shrill, goofy two-part "EH-GGK!" squawk and an indignant little "bawk".
   */
  bonk(): void {
    if (this.file('bat_hit_chicken', 0.9)) return;
    // wooden crack: very short, bright and loud
    this.noiseV({ dur: 0.035, vol: 0.9, type: 'bandpass', freq: 2100, q: 3, attack: 0.001 });
    this.noiseV({ dur: 0.02, vol: 0.45, type: 'highpass', freq: 6000, q: 0.8, attack: 0.001 });
    // hollow wood "tok" resonance of the bat
    this.voice({ freq: 1050, slideTo: 640, dur: 0.07, type: 'triangle', vol: 0.16, attack: 0.001 });
    this.voice({ freq: 640, slideTo: 380, dur: 0.09, type: 'sine', vol: 0.14, attack: 0.001 });
    // weight: sub punch + chesty thud
    this.voice({ freq: 165, slideTo: 42, dur: 0.32, type: 'sine', vol: 0.6, attack: 0.002 });
    this.voice({ freq: 95, slideTo: 40, dur: 0.24, type: 'sine', vol: 0.3, delay: 0.005 });
    this.noiseV({ dur: 0.18, vol: 0.32, type: 'lowpass', freq: 900, q: 0.8, delay: 0.005 });
    // springy cartoon boing
    this.voice({ freq: 330, slideTo: 540, dur: 0.22, type: 'sine', vol: 0.05, delay: 0.08, vibrato: [18, 25] });
    this.squawk(0.07);
    // indignant "bawk!" afterthought
    this.chickenSyllable(560, 420, 0.08, 0.1, 0.42);
  }

  /** Shrill startled chicken squawk — Session 14: a sharp "EH" yelp that cracks into a raspy "GGK!". */
  private squawk(delay = 0): void {
    const formants: Array<[number, number, number]> = [
      [1500, 3, 1],
      [3100, 4, 0.8],
      [4300, 6, 0.3],
    ];
    // "EH" — fast upward yelp
    this.voice({ freq: 950, slideTo: 1750, slideAt: 0.5, dur: 0.1, type: 'sawtooth', vol: 0.18, delay, attack: 0.004, hold: 0.4, formants });
    // "GGK!" — cracking, gargled fall with a rough flutter
    this.voice({
      freq: 1600,
      slideTo: 760,
      dur: 0.24,
      type: 'sawtooth',
      vol: 0.17,
      delay: delay + 0.09,
      attack: 0.004,
      hold: 0.3,
      formants,
      vibrato: [46, 120],
    });
    this.noiseV({ dur: 0.2, vol: 0.07, type: 'bandpass', freq: 2700, q: 3, delay: delay + 0.09, hold: 0.4 });
    // glottal click at the break
    this.noiseV({ dur: 0.012, vol: 0.18, type: 'highpass', freq: 3000, q: 1, delay: delay + 0.088, attack: 0.001 });
  }

  /** #6 chicken_cluck — short "buk-buk-buk" (chicken spots you). */
  cluck(): void {
    if (this.file('chicken_cluck', 0.85)) return;
    const n = 3 + Math.floor(Math.random() * 2);
    let t = 0;
    for (let i = 0; i < n; i++) {
      const f = 400 + Math.random() * 80;
      this.chickenSyllable(f, f * 0.72, 0.07, 0.16, t);
      t += 0.085 + Math.random() * 0.03;
    }
    // rising "bu-GAWK" tail
    this.chickenSyllable(520, 760, 0.2, 0.14, t + 0.02, 18);
  }

  /** #7 chicken_peck — rapid pecking + frantic "buk-buk" during the grab QTE. */
  peck(): void {
    if (this.file('chicken_peck', 0.75)) return;
    for (let i = 0; i < 5; i++) {
      const d = i * 0.065;
      // beak tap
      this.noiseV({ dur: 0.022, vol: 0.32, type: 'highpass', freq: 2800, q: 1, delay: d });
      this.voice({ freq: 900, slideTo: 400, dur: 0.025, type: 'triangle', vol: 0.06, delay: d });
      if (i % 2 === 0) this.chickenSyllable(470 + Math.random() * 60, 340, 0.05, 0.1, d + 0.015);
    }
  }

  /** #8 farmer_spray — long pressurised nozzle hiss "tsssshhh". */
  spray(): void {
    if (this.file('farmer_spray', 0.8)) return;
    // valve "pssh" onset
    this.noiseV({ dur: 0.08, vol: 0.3, type: 'bandpass', freq: 2500, q: 1.2 });
    // main hiss: bright, sustained, slight filter drift
    this.noiseV({ dur: 1.35, vol: 0.26, type: 'highpass', freq: 3800, freqTo: 4600, q: 0.6, attack: 0.05, hold: 0.75 });
    this.noiseV({ dur: 1.3, vol: 0.14, type: 'bandpass', freq: 7200, freqTo: 6200, q: 1.8, delay: 0.03, attack: 0.08, hold: 0.7 });
    this.noiseV({ dur: 1.25, vol: 0.06, type: 'bandpass', freq: 1100, q: 1, delay: 0.04, attack: 0.1, hold: 0.6 });
  }

  /**
   * #9 punch — heavy meaty "PWAHHH!" hit. Session 14: extra sub weight; `heavy` = landed while the boss is
   * Vulnerable → adds a crackling electric zap (it's a robot!) even when a punch file is used.
   * The "whoosh" before the impact is punchSwing(), played when the wind-up starts.
   */
  punch(heavy = false): void {
    if (heavy) this.electricZap(0.015);
    if (this.file('punch', heavy ? 1 : 0.8, heavy ? 0.92 : 1 + Math.random() * 0.08)) return;
    const v = heavy ? 1 : 0.75;
    // transient crack
    this.noiseV({ dur: 0.05, vol: 0.65 * v, type: 'lowpass', freq: 2600, q: 0.8, attack: 0.001 });
    this.noiseV({ dur: 0.02, vol: 0.3 * v, type: 'highpass', freq: 4500, q: 0.7, attack: 0.001 });
    // body thump + sub weight
    this.voice({ freq: heavy ? 150 : 180, slideTo: 40, dur: heavy ? 0.3 : 0.2, type: 'sine', vol: 0.5 * v, attack: 0.002 });
    this.voice({ freq: 80, slideTo: 34, dur: 0.22, type: 'sine', vol: 0.3 * v, delay: 0.004 });
    this.voice({ freq: 320, slideTo: 110, dur: 0.1, type: 'square', vol: 0.12 * v, formants: [[900, 1.5, 1.4]] });
    // whooshing "waaah" tail
    this.noiseV({ dur: heavy ? 0.45 : 0.28, vol: 0.2 * v, type: 'bandpass', freq: 1400, freqTo: 260, q: 2.2, delay: 0.02, attack: 0.02 });
    if (heavy) this.voice({ freq: 1600, slideTo: 900, dur: 0.08, type: 'triangle', vol: 0.08, delay: 0.02 });
  }

  /** Session 14: short air "whoosh" of the fist cutting through the air (start of every punch wind-up). */
  punchSwing(): void {
    const r = 0.92 + Math.random() * 0.16;
    this.noiseV({ dur: 0.13, vol: 0.24, type: 'bandpass', freq: 520 * r, freqTo: 2600 * r, q: 1.5, attack: 0.04 });
    this.noiseV({ dur: 0.09, vol: 0.09, type: 'highpass', freq: 3500 * r, q: 0.6, delay: 0.04, attack: 0.03 });
  }

  /** Session 14: crackling electric zap — fast buzzy saw blips, a 2-step mains buzz and bright spark noise. */
  private electricZap(delay = 0): void {
    for (let i = 0; i < 4; i++) {
      const f = 1100 + Math.random() * 1500;
      const d = delay + i * 0.028 + Math.random() * 0.01;
      this.voice({ freq: f, slideTo: f * 0.3, dur: 0.045, type: 'sawtooth', vol: 0.06, delay: d, attack: 0.001 });
      this.noiseV({ dur: 0.03, vol: 0.16, type: 'bandpass', freq: 4500 + Math.random() * 3000, q: 2.5, delay: d, attack: 0.001 });
    }
    this.voice({ freq: 120, dur: 0.14, type: 'square', vol: 0.05, delay, lowpass: 1800, vibrato: [60, 30] });
  }

  /** #10 evo_levelup — bright, triumphant RPG level-up "ta-ta-TAAAA!" with shimmer. */
  evoLevelUp(): void {
    this.duck(0.3, 1.8, 1.0);
    if (this.file('evo_levelup', 0.95)) return;
    const seq = [72, 76, 79];
    seq.forEach((n, i) => {
      this.bell(midi(n + 12), 0.35, 0.12, i * 0.09);
      this.brass(midi(n), 0.16, 0.1, i * 0.09, 0.4);
    });
    const at = 0.3;
    // the big held chord
    for (const n of [72, 76, 79, 84]) this.brass(midi(n), 1.3, 0.07, at, 0.55);
    this.bell(midi(96), 1.4, 0.12, at);
    this.bell(midi(91), 1.2, 0.08, at + 0.04);
    this.voice({ freq: midi(48), dur: 1.3, type: 'triangle', vol: 0.2, delay: at, hold: 0.5 });
    // rising shimmer + sparkles
    this.noiseV({ dur: 1.0, vol: 0.1, type: 'highpass', freq: 3000, freqTo: 9000, q: 0.6, attack: 0.3 });
    for (let i = 0; i < 12; i++) this.bell(2000 + Math.random() * 3000, 0.25, 0.035, at + 0.05 + i * 0.07);
    // Session 14: the glorious finish — a bright bell chord rings out over a sparkling glockenspiel cascade
    const end = at + 0.85;
    for (const [n, v] of [[96, 0.11], [100, 0.08], [103, 0.07], [108, 0.05]] as const) this.bell(midi(n), 1.8, v, end);
    [108, 103, 100, 96, 103, 100, 96, 91].forEach((n, i) => this.bell(midi(n), 0.35, 0.045, end + 0.08 + i * 0.055));
    // fast shimmering trill on top + an airy swell that blooms then fades
    for (let i = 0; i < 10; i++) this.voice({ freq: midi(i % 2 ? 100 : 103), dur: 0.09, vol: 0.03, delay: end + 0.5 + i * 0.045, attack: 0.002 });
    this.noiseV({ dur: 1.4, vol: 0.07, type: 'highpass', freq: 7000, freqTo: 11000, q: 0.5, delay: end - 0.1, attack: 0.25, hold: 0.2 });
  }

  /** #11 caterpillar_walk — soft cute "dib" per crawl step (alternating pitch). */
  caterpillarStep(): void {
    this.stepFlip = !this.stepFlip;
    if (this.file('caterpillar_walk', 0.35, this.stepFlip ? 1 : 1.08)) return;
    const f = this.stepFlip ? 620 : 720;
    this.voice({ freq: f, slideTo: f * 1.3, dur: 0.05, type: 'sine', vol: 0.035, lowpass: 2200 });
    this.voice({ freq: f * 1.25, slideTo: f * 1.55, dur: 0.045, type: 'sine', vol: 0.025, delay: 0.07, lowpass: 2200 });
    this.noiseV({ dur: 0.02, vol: 0.015, type: 'bandpass', freq: 1500, q: 2 });
  }

  /** #12 victory — proud fanfare "ta-ta-ta-TAAAA!" (Session 14: optional `delay` so it follows the boss power-down). */
  win(delay = 0): void {
    this.duck(0.25, 2.2 + delay, 1.2);
    if (this.file('victory', 0.95, 1, delay)) return;
    const notes: Array<[number, number, number]> = [
      [67, 0, 0.13],
      [67, 0.15, 0.13],
      [67, 0.3, 0.13],
      [72, 0.45, 1.2],
    ];
    for (const [n, d, len] of notes) {
      this.brass(midi(n), len, 0.13, d + delay, 0.6);
      this.brass(midi(n - 5), len, 0.06, d + delay, 0.6);
      this.bell(midi(n + 12), Math.min(0.6, len), 0.05, d + delay);
    }
    // closing chord + bass
    for (const n of [64, 67, 72]) this.brass(midi(n), 1.1, 0.05, 0.47 + delay, 0.6);
    this.voice({ freq: midi(48), dur: 0.15, type: 'triangle', vol: 0.22, delay });
    this.voice({ freq: midi(43), dur: 0.15, type: 'triangle', vol: 0.22, delay: 0.3 + delay });
    this.voice({ freq: midi(36), dur: 1.2, type: 'triangle', vol: 0.26, delay: 0.45 + delay, hold: 0.5 });
    this.noiseV({ dur: 1.0, vol: 0.12, type: 'highpass', freq: 6000, q: 0.6, delay: 0.45 + delay, attack: 0.01 });
  }

  /** #13 gameover — classic descending "tee-tuu-tuu-tuuuuu" wah-wah. */
  lose(): void {
    this.duck(0.25, 1.8, 1.0);
    if (this.file('gameover', 0.9)) return;
    const notes: Array<[number, number, number]> = [
      [71, 0, 0.2],
      [70, 0.24, 0.2],
      [69, 0.48, 0.2],
      [68, 0.72, 1.1],
    ];
    for (const [n, d, len] of notes) {
      const long = len > 0.5;
      this.voice({
        freq: midi(n),
        slideTo: long ? midi(n - 1) : undefined,
        dur: len,
        type: 'square',
        vol: 0.07,
        delay: d,
        attack: 0.01,
        hold: 0.5,
        lowpass: 1800,
        vibrato: long ? [5.5, 9] : undefined,
      });
      this.voice({ freq: midi(n - 12), dur: len, type: 'triangle', vol: 0.12, delay: d, hold: 0.5, vibrato: long ? [5.5, 4] : undefined });
    }
  }

  /** #14 item_get — single crisp "PING!". */
  itemGet(): void {
    if (this.file('item_get', 0.85)) return;
    this.voice({ freq: 1900, slideTo: 2000, slideAt: 0.15, dur: 0.16, type: 'sine', vol: 0.2, attack: 0.002 });
    this.voice({ freq: 3950, dur: 0.1, type: 'sine', vol: 0.06, attack: 0.002 });
    this.voice({ freq: 5900, dur: 0.05, type: 'triangle', vol: 0.025, attack: 0.001 });
  }

  // ---- Phase 2 lunge telegraph ------------------------------------------------------
  /** Wind-up warning: a sharp rising angry squawk + a red-alert ping. */
  chickenWarn(): void {
    this.chickenSyllable(520, 1050, 0.24, 0.15, 0, 30);
    this.voice({ freq: 1320, dur: 0.09, type: 'triangle', vol: 0.09, delay: 0.02 });
    this.voice({ freq: 1760, dur: 0.12, type: 'triangle', vol: 0.08, delay: 0.12 });
  }

  /** Lunge dash whoosh. */
  lungeWhoosh(): void {
    this.noiseV({ dur: 0.35, vol: 0.28, type: 'bandpass', freq: 500, freqTo: 2600, q: 1.6, attack: 0.03 });
    this.noiseV({ dur: 0.08, vol: 0.12, type: 'lowpass', freq: 500, q: 1 });
  }

  /** Session 9: Flutter Dodge — soft double wing "fwump" (synth only, leaves the 14 file sounds untouched). */
  flutter(): void {
    this.noiseV({ dur: 0.16, vol: 0.2, type: 'bandpass', freq: 1800, freqTo: 600, q: 1.2, attack: 0.01 });
    this.noiseV({ dur: 0.14, vol: 0.14, type: 'bandpass', freq: 1500, freqTo: 500, q: 1.2, attack: 0.01, delay: 0.07 });
    this.voice({ freq: 620, slideTo: 1240, dur: 0.12, type: 'sine', vol: 0.05, delay: 0.02 });
  }

  /** Dazed: thud into the dirt + little tweety birds circling. */
  dizzy(): void {
    this.voice({ freq: 140, slideTo: 60, dur: 0.18, type: 'sine', vol: 0.25 });
    this.noiseV({ dur: 0.12, vol: 0.2, type: 'lowpass', freq: 800, q: 0.8 });
    for (let i = 0; i < 4; i++) {
      const f = i % 2 ? 1900 : 1500;
      this.voice({ freq: f, slideTo: f * 1.25, dur: 0.09, type: 'sine', vol: 0.05, delay: 0.15 + i * 0.13 });
    }
  }

  // ---- other game sounds (synth only) -----------------------------------------------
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

  /**
   * Session 14: the AI Farmer dies — the machine powers down (a falling electric whine + dying mains hum),
   * sparks fizzling out with thinning density, a final relay "clunk" and a hiss of escaping smoke.
   * ~1.5 s long; the victory fanfare is scheduled to follow it.
   */
  bossPowerDown(): void {
    this.duck(0.2, 1.6, 0.8);
    // power-down whine sliding to nothing as the low-pass closes
    this.voice({ freq: 1100, slideTo: 45, dur: 1.4, type: 'sawtooth', vol: 0.09, attack: 0.01, hold: 0.15, lowpass: 2200 });
    this.voice({ freq: 560, slideTo: 28, dur: 1.5, type: 'square', vol: 0.05, attack: 0.01, hold: 0.1, lowpass: 1100 });
    // mains hum dying out
    this.voice({ freq: 120, slideTo: 35, dur: 1.25, type: 'sine', vol: 0.26, attack: 0.005, hold: 0.25 });
    // spark fizzles: dense at first, thinning out
    for (let i = 0; i < 16; i++) {
      const d = Math.pow(i / 16, 1.6) * 1.5;
      const v = 1 - i / 20;
      const f = 3000 + Math.random() * 4000;
      this.noiseV({ dur: 0.02 + Math.random() * 0.035, vol: 0.2 * v, type: 'bandpass', freq: f, q: 3, delay: d, attack: 0.001 });
      if (i % 2 === 0) this.voice({ freq: f * 0.3, slideTo: f * 0.09, dur: 0.05, type: 'sawtooth', vol: 0.045 * v, delay: d, attack: 0.001 });
    }
    // final relay clunk: the lights go out
    this.voice({ freq: 180, slideTo: 60, dur: 0.12, type: 'square', vol: 0.1, delay: 1.35, lowpass: 800 });
    this.noiseV({ dur: 0.08, vol: 0.3, type: 'lowpass', freq: 1200, q: 0.8, delay: 1.35, attack: 0.001 });
    // smoke hiss
    this.noiseV({ dur: 1.2, vol: 0.06, type: 'highpass', freq: 5000, freqTo: 3500, q: 0.6, delay: 0.3, attack: 0.25, hold: 0.3 });
  }

  gulp(): void {
    this.tone(500, 0.18, 'sine', 0.25, 160);
    this.tone(880, 0.12, 'triangle', 0.12, 1320, 0.12);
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

  hurt(): void {
    this.tone(420, 0.15, 'square', 0.12, 200);
  }

  grabbed(): void {
    this.duck(0.4, 0.5, 0.8);
    this.squawk();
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
    this.duck(0.55, 0.25, 0.5);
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

  /** Chicken purified: happy cluck + chime. */
  cure(): void {
    this.noise(0.2, 0.25, 'highpass', 3000, 0.7);
    [784, 988, 1175].forEach((f, i) => this.tone(f, 0.18, 'sine', 0.16, undefined, i * 0.06));
    for (let i = 0; i < 2; i++) this.tone(900, 0.07, 'square', 0.08, 1300, 0.25 + i * 0.1);
  }

  /** Session 15: the oversized bat cutting the air — a fast, heavy "WHOOSH" the instant you click. */
  batSwing(): void {
    const r = 0.94 + Math.random() * 0.12;
    this.noiseV({ dur: 0.14, vol: 0.32, type: 'bandpass', freq: 380 * r, freqTo: 2200 * r, q: 1.3, attack: 0.02 });
    this.noiseV({ dur: 0.1, vol: 0.12, type: 'highpass', freq: 3000 * r, q: 0.6, delay: 0.03, attack: 0.02 });
    this.voice({ freq: 160 * r, slideTo: 90, dur: 0.1, type: 'sine', vol: 0.08, delay: 0.02 });
  }

  whiff(): void {
    this.noise(0.08, 0.12, 'bandpass', 2500, 1.5);
  }

  slam(): void {
    this.tone(90, 0.5, 'sine', 0.35, 35);
    this.noise(0.45, 0.5, 'lowpass', 500, 0.8);
  }

  /**
   * Session 12: boss ground slam — deep sub-bass boom + punchy transient, a falling low-pass rumble,
   * cracking stone / splitting earth, and a scatter of dirt clods landing after.
   */
  groundSlam(): void {
    // body: sub thump + chest punch + long rumble tail
    this.tone(72, 0.65, 'sine', 0.42, 26);
    this.tone(150, 0.14, 'triangle', 0.26, 48);
    this.voice({ freq: 46, dur: 1.1, type: 'sine', vol: 0.2, slideTo: 30, delay: 0.04, attack: 0.03, hold: 0.2 });
    // earth burst: low-passed noise sweeping down
    this.noiseV({ dur: 0.8, vol: 0.5, type: 'lowpass', freq: 1400, freqTo: 110, q: 0.8, attack: 0.003 });
    // stone cracking: a sharp snap, then fast splintering crackles
    this.noiseV({ dur: 0.06, vol: 0.3, type: 'highpass', freq: 2200, q: 0.7, attack: 0.001 });
    for (let i = 0; i < 6; i++) {
      this.noise(0.03 + Math.random() * 0.04, 0.1 + Math.random() * 0.08, 'bandpass', 1500 + Math.random() * 2600, 2.5, 0.02 + i * 0.035 + Math.random() * 0.02, 0.001);
    }
    // gravelly grind of the ground splitting
    this.noiseV({ dur: 0.45, vol: 0.12, type: 'bandpass', freq: 650, freqTo: 300, q: 1.4, delay: 0.05, attack: 0.02 });
    // dirt clods / pebbles landing around the crater
    for (let i = 0; i < 7; i++) {
      this.noise(0.04, 0.05 + Math.random() * 0.05, 'bandpass', 600 + Math.random() * 900, 1.8, 0.45 + Math.random() * 0.45, 0.002);
    }
  }

  bossRoar(): void {
    this.tone(110, 0.9, 'sawtooth', 0.14, 70);
    this.tone(166, 0.9, 'sawtooth', 0.1, 90, 0.05);
    for (let i = 0; i < 6; i++) this.tone(400 + i * 120, 0.06, 'square', 0.04, undefined, 0.5 + i * 0.05);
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

  sparkle(): void {
    for (let i = 0; i < 5; i++) this.tone(1500 + Math.random() * 1500, 0.15, 'sine', 0.07, undefined, i * 0.05);
  }

  click(): void {
    this.tone(900, 0.05, 'sine', 0.12, 1200);
  }

  tick(): void {
    this.tone(1200, 0.04, 'square', 0.05);
  }

  // ---- BGM (#1-#3) -------------------------------------------------------------------
  /**
   * Switch background music (fades out the old track first). 0 = stop. Only one track source ever exists
   * (startTrack stops the previous one), so tracks never overlap. `restart` = replay from the top even if
   * `t` is already playing (Play Again / Restart).
   */
  setMusic(t: MusicTrack, restart = false): void {
    if (!this.ctx || !this.musicBus) return;
    const target = this.pendingTrack ?? this.track;
    if (t === target && !restart) return;
    const now = this.ctx.currentTime;
    if (this.track === 0) {
      this.startTrack(t);
      return;
    }
    // Session 14: smooth ~0.25 s fade of the old track, then the new one fades in from silence
    const g = this.musicBus.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.linearRampToValueAtTime(0, now + MUSIC_FADE);
    this.pendingTrack = t;
    this.switchAt = now + MUSIC_FADE + 0.02;
  }

  /** Quieter music while paused. */
  duckMusic(on: boolean): void {
    this.ducked = on;
    if (this.ctx && this.musicBus && this.track !== 0 && this.pendingTrack === null) {
      this.musicBus.gain.setTargetAtTime(this.musicLevel(), this.ctx.currentTime, 0.15);
    }
  }

  private musicLevel(): number {
    return this.ducked ? MUSIC_PAUSED_VOL : MUSIC_VOL;
  }

  private stopMusicSrc(): void {
    if (!this.musicSrc) return;
    try {
      this.musicSrc.stop();
    } catch {
      /* already stopped */
    }
    this.musicSrc.disconnect();
    this.musicSrc = null;
  }

  /** Disconnect the current track's gain: every note it already scheduled goes silent at once. */
  private dropTrackGain(): void {
    if (!this.trackGain) return;
    this.trackGain.disconnect();
    this.trackGain = null;
  }

  private startTrack(t: MusicTrack): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    this.stopMusicSrc();
    // fresh gain per track, so leftover look-ahead notes of the old track can't bleed into the new one
    this.dropTrackGain();
    this.trackGain = ctx.createGain();
    this.trackGain.connect(this.musicBus);
    this.musicBus.gain.cancelScheduledValues(ctx.currentTime);
    this.musicBus.gain.setValueAtTime(0, ctx.currentTime);
    this.track = t;
    this.pendingTrack = null;
    this.step = 0;
    this.nextStep = ctx.currentTime + 0.08;
    this.musicFromFile = false;
    this.birdTimer = 3 + Math.random() * 3;
    this.roosterTimer = 5 + Math.random() * 5;
    if (t === 0) return;
    const buf = this.buffers.get(BGM_KEY[t]);
    if (buf) {
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      src.connect(this.trackGain);
      src.start(ctx.currentTime + 0.02);
      this.musicSrc = src;
      this.musicFromFile = true;
    }
    this.musicBus.gain.cancelScheduledValues(ctx.currentTime);
    this.musicBus.gain.setTargetAtTime(this.musicLevel(), ctx.currentTime, 0.25);
  }

  /** Lookahead step sequencer (synth fallback); call every frame. */
  updateMusic(): void {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus) return;
    const now = ctx.currentTime;
    if (this.pendingTrack !== null && now >= this.switchAt) this.startTrack(this.pendingTrack);
    if (this.track === 0 || !this.trackGain) return;
    // a BGM file finished loading after the synth version started: switch over to the real track
    if (!this.musicFromFile && this.pendingTrack === null && this.buffers.has(BGM_KEY[this.track])) {
      this.startTrack(this.track);
      return;
    }
    if (this.musicFromFile) return;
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
    if (b) this.mNote(t, midi(b), sd * d.bassLen, d.bassType, d.bassVol, d.bassCutoff);
    const li = step % d.lead.length;
    const l = d.lead[li];
    if (l) {
      const len = sd * d.leadLens[li] * 0.92;
      this.mNote(t, midi(l), len, d.leadType, d.leadVol, d.leadCutoff, len > 0.35 ? d.leadVibrato : 0);
    }
    if (d.arp.length) {
      const a = d.arp[step % d.arp.length];
      if (a) this.mNote(t, midi(a + 12), sd * 0.8, d.arpType, d.arpVol, 3800);
    }
    const i = step % 16;
    if (i === 0 && d.pad.length && d.padVol > 0) {
      const chord = d.pad[Math.floor(step / 16) % d.pad.length];
      for (const n of chord) this.mPad(t, midi(n), sd * 16, d.padType, d.padVol, d.padCutoff);
    }
    if (i === 0 && d.crashEvery > 0 && Math.floor(step / 16) % d.crashEvery === 0) {
      this.mNoise(t, 0.9, 0.09, 'highpass', 5000, 0.5);
    }
    const k = d.kick[i];
    if (k !== '.') this.mKick(t, k === 'x' ? 0.5 : 0.22);
    const sn = d.snare[i];
    if (sn !== '.') {
      this.mNoise(t, 0.12, sn === 'x' ? 0.3 : 0.14, 'bandpass', 1800, 0.9);
      if (sn === 'x') this.mNote(t, 190, 0.07, 'triangle', 0.1, 2000);
    }
    const h = d.hat[i];
    if (h !== '.') this.mNoise(t, 0.03, h === 'x' ? 0.12 : 0.06, 'highpass', 7500, 0.8);
  }

  private mNote(t: number, freq: number, dur: number, type: OscillatorType, vol: number, cutoff: number, vibCents = 0): void {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (vibCents > 0) {
      // delayed vibrato for a warm "whistled" sustain
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = 5.2;
      lg.gain.setValueAtTime(0, t);
      lg.gain.linearRampToValueAtTime(vibCents, t + Math.min(0.3, dur * 0.5));
      lfo.connect(lg).connect(o.detune);
      lfo.start(t);
      lfo.stop(t + dur + 0.05);
    }
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.008);
    g.gain.setValueAtTime(vol, t + Math.max(0.01, dur * 0.4));
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.04, dur));
    o.connect(f).connect(g).connect(this.trackGain!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** Slow-attack sustained chord tone (two slightly detuned oscillators). */
  private mPad(t: number, freq: number, dur: number, type: OscillatorType, vol: number, cutoff: number): void {
    const ctx = this.ctx!;
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + Math.min(0.35, dur * 0.3));
    g.gain.setValueAtTime(vol, t + dur * 0.75);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    f.connect(g).connect(this.trackGain!);
    for (const det of [-6, 6]) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = freq;
      o.detune.value = det;
      o.connect(f);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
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
    o.connect(g).connect(this.trackGain!);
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
    src.connect(f).connect(g).connect(this.trackGain!);
    src.start(t, Math.random() * 0.8);
    src.stop(t + dur + 0.05);
  }

  // ---- ambience ------------------------------------------------------------------------
  /**
   * Farm ambience layered on the synth BGM: occasional rooster crows + soft bird song in Phase 1,
   * the odd bird in Phase 2. Skipped while a real BGM file is playing (it carries its own ambience).
   */
  ambient(dt: number): void {
    if (!this.ctx || !this.trackGain || this.track === 0 || this.musicFromFile || this.track === 3) return;
    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      this.birdTimer = this.track === 1 ? 5 + Math.random() * 7 : 9 + Math.random() * 9;
      this.birdSong();
    }
    if (this.track === 1) {
      this.roosterTimer -= dt;
      if (this.roosterTimer <= 0) {
        this.roosterTimer = 24 + Math.random() * 18;
        this.roosterCrow();
      }
    }
  }

  /** A short warble of 2-5 chirps (FM-ish sine sweeps), quiet and a little "far away". */
  private birdSong(): void {
    const dest = this.trackGain!;
    const base = 2300 + Math.random() * 1400;
    const n = 2 + Math.floor(Math.random() * 4);
    const style = Math.random();
    for (let i = 0; i < n; i++) {
      const up = style < 0.5 ? base * 1.35 : base * 0.75;
      this.voice({
        freq: base * (1 + (Math.random() - 0.5) * 0.08),
        slideTo: up,
        dur: 0.06 + Math.random() * 0.04,
        vol: 0.06,
        delay: i * (0.1 + Math.random() * 0.05),
        attack: 0.01,
        vibrato: [32, base * 0.04],
        dest,
      });
    }
  }

  /** "Cock-a-doodle-doo!" — 4 formant-filtered syllables, the last one long with vibrato. */
  private roosterCrow(): void {
    const dest = this.trackGain!;
    const syl: Array<[number, number, number]> = [
      [0.13, 480, 620],
      [0.11, 600, 660],
      [0.15, 660, 760],
      [0.62, 780, 540],
    ];
    let d = 0;
    for (let i = 0; i < syl.length; i++) {
      const [dur, f0, f1] = syl[i];
      const last = i === syl.length - 1;
      this.voice({
        freq: f0,
        slideTo: f1,
        slideAt: last ? 1 : 0.6,
        dur,
        type: 'sawtooth',
        vol: 0.1,
        delay: d,
        attack: 0.02,
        hold: last ? 0.45 : 0.3,
        formants: [
          [1250, 3, 1],
          [2600, 4, 0.55],
        ],
        vibrato: last ? [7, 16] : [26, 10],
        lowpass: 3600,
        dest,
      });
      this.noiseV({ dur, vol: 0.02, type: 'bandpass', freq: 2200, q: 3, delay: d, attack: 0.02, hold: 0.3, dest });
      d += dur + 0.035;
    }
  }
}

export const sfx = new Sfx();
