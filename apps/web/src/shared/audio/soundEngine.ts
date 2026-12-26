export type SoundEventKind =
  | 'move'
  | 'capture'
  | 'castle'
  | 'promotion'
  | 'check'
  | 'reveal'
  | 'capture-hidden-queen'
  | 'gameover-win'
  | 'gameover-draw';

export const SOUND_ENABLED_KEY = 'hq:sound-enabled';
export const SOUND_VOLUME_KEY = 'hq:sound-volume';
const LEGACY_MUTE_KEY = 'hq-sound-muted';

export function loadSoundEnabled(): boolean {
  try {
    const saved = window.localStorage.getItem(SOUND_ENABLED_KEY);
    if (saved === '1' || saved === 'true') return true;
    if (saved === '0' || saved === 'false') return false;
    // Honour legacy mute key if user already muted previously.
    if (window.localStorage.getItem(LEGACY_MUTE_KEY) === '1') return false;
  } catch {
    // Ignore storage errors (private mode / quota).
  }
  return true;
}

export function saveSoundEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(SOUND_ENABLED_KEY, enabled ? '1' : '0');
    window.localStorage.setItem(LEGACY_MUTE_KEY, enabled ? '0' : '1');
  } catch {
    // Ignore storage errors.
  }
}

export function loadSoundVolume(): number {
  try {
    const raw = window.localStorage.getItem(SOUND_VOLUME_KEY);
    if (raw !== null) {
      const parsed = Number(raw);
      if (Number.isFinite(parsed)) {
        return Math.max(0, Math.min(1, parsed));
      }
    }
  } catch {
    // Ignore storage errors.
  }
  return 0.78;
}

export function saveSoundVolume(volume: number): void {
  try {
    const clamped = Math.max(0, Math.min(1, volume));
    window.localStorage.setItem(SOUND_VOLUME_KEY, String(clamped));
  } catch {
    // Ignore storage errors.
  }
}

interface AudioCtorContainer {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

function getAudioContextCtor(): (typeof AudioContext) | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as AudioCtorContainer;
  if (typeof win.AudioContext === 'function') {
    return win.AudioContext;
  }
  if (typeof win.webkitAudioContext === 'function') {
    return win.webkitAudioContext;
  }
  return null;
}

export interface SoundEngineOptions {
  readonly enabled?: boolean;
  readonly volume?: number;
}

/**
 * Pure, zero-dependency procedural Web Audio API synthesizer for Hidden Queen.
 * Routes all voices through a master `GainNode` and subtle `DynamicsCompressorNode`
 * to prevent clipping. Falls back silently when `AudioContext` is absent.
 */
export class ChessSoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled: boolean;
  private volume: number;
  private jitterCounter = 0;

  public constructor(options: SoundEngineOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.volume = Math.max(0, Math.min(1, options.volume ?? 0.78));
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public getVolume(): number {
    return this.volume;
  }

  public setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (this.masterGain !== null && this.ctx !== null) {
      this.masterGain.gain.setTargetAtTime(
        enabled ? this.volume : 0,
        this.ctx.currentTime,
        0.012,
      );
    }
  }

  public setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.masterGain !== null && this.ctx !== null) {
      this.masterGain.gain.setTargetAtTime(
        this.enabled ? this.volume : 0,
        this.ctx.currentTime,
        0.012,
      );
    }
  }

  /** Lazily initializes and resumes the AudioContext on a user gesture. */
  public unlock(): boolean {
    const Ctor = getAudioContextCtor();
    if (Ctor === null) {
      return false;
    }
    try {
      if (this.ctx === null) {
        const ctx = new Ctor();
        const master = ctx.createGain();
        const comp = ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.knee.value = 18;
        comp.ratio.value = 4;
        comp.attack.value = 0.005;
        comp.release.value = 0.14;

        master.gain.value = this.enabled ? this.volume : 0;
        master.connect(comp);
        comp.connect(ctx.destination);

        this.ctx = ctx;
        this.masterGain = master;
        this.noiseBuffer = this.buildNoiseBuffer(ctx);
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {
          // Swallow autoplay rejections cleanly.
        });
      }
      return true;
    } catch {
      return false;
    }
  }

  private buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.18));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Deterministic PRNG keeps unit tests predictable and crisp.
    let seed = 0x73e2a1b5;
    for (let i = 0; i < length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      data[i] = (seed / 0xffffffff) * 2 - 1;
    }
    return buffer;
  }

  private nextPitchJitter(): number {
    // Organic ±4% pitch variation across consecutive moves.
    const seq = [0.96, 1.02, 0.985, 1.035, 0.975, 1.01, 1.04, 0.965] as const;
    const val = seq[this.jitterCounter % seq.length] ?? 1;
    this.jitterCounter++;
    return val;
  }

  private ensureOutput(): { ctx: AudioContext; out: AudioNode } | null {
    if (!this.enabled || this.volume <= 0.001) {
      return null;
    }
    if (this.ctx === null || this.masterGain === null) {
      if (!this.unlock()) {
        return null;
      }
    }
    if (this.ctx === null || this.masterGain === null) {
      return null;
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {
        // Ignore autoplay rejection prior to gesture.
      });
    }
    return { ctx: this.ctx, out: this.masterGain };
  }

  private scheduleTone(
    ctx: AudioContext,
    out: AudioNode,
    opts: {
      readonly type: OscillatorType;
      readonly freqStart: number;
      readonly freqEnd?: number;
      readonly startOffset?: number;
      readonly attack?: number;
      readonly duration: number;
      readonly gainPeak: number;
      readonly filterType?: BiquadFilterType;
      readonly filterStart?: number;
      readonly filterEnd?: number;
      readonly filterQ?: number;
    },
  ): void {
    const start = ctx.currentTime + (opts.startOffset ?? 0);
    const attack = opts.attack ?? 0.006;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = opts.type;
    osc.frequency.setValueAtTime(Math.max(20, opts.freqStart), start);
    if (opts.freqEnd !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(
        Math.max(20, opts.freqEnd),
        start + opts.duration,
      );
    }
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(opts.gainPeak, start + attack);
    env.gain.exponentialRampToValueAtTime(0.0001, start + opts.duration);

    let tail: AudioNode = osc;
    if (opts.filterType !== undefined && opts.filterStart !== undefined) {
      const filter = ctx.createBiquadFilter();
      filter.type = opts.filterType;
      filter.Q.value = opts.filterQ ?? 1.0;
      filter.frequency.setValueAtTime(opts.filterStart, start);
      if (opts.filterEnd !== undefined) {
        filter.frequency.exponentialRampToValueAtTime(
          Math.max(40, opts.filterEnd),
          start + opts.duration,
        );
      }
      tail.connect(filter);
      tail = filter;
    }

    tail.connect(env);
    env.connect(out);
    osc.start(start);
    osc.stop(start + opts.duration + 0.025);
  }

  private scheduleNoise(
    ctx: AudioContext,
    out: AudioNode,
    opts: {
      readonly startOffset?: number;
      readonly duration: number;
      readonly gainPeak: number;
      readonly filterType: BiquadFilterType;
      readonly freqStart: number;
      readonly freqEnd?: number;
      readonly q?: number;
    },
  ): void {
    if (this.noiseBuffer === null) return;
    const start = ctx.currentTime + (opts.startOffset ?? 0);
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = opts.filterType;
    filter.Q.value = opts.q ?? 1.8;
    filter.frequency.setValueAtTime(opts.freqStart, start);
    if (opts.freqEnd !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(
        Math.max(60, opts.freqEnd),
        start + opts.duration,
      );
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, start);
    env.gain.linearRampToValueAtTime(opts.gainPeak, start + 0.003);
    env.gain.exponentialRampToValueAtTime(0.0001, start + opts.duration);

    src.connect(filter);
    filter.connect(env);
    env.connect(out);
    src.start(start);
    src.stop(start + opts.duration + 0.02);
  }

  private playWoodThud(
    ctx: AudioContext,
    out: AudioNode,
    offset = 0,
    heavier = false,
  ): void {
    const jitter = this.nextPitchJitter();
    const peak = heavier ? 0.28 : 0.22;
    this.scheduleTone(ctx, out, {
      type: 'triangle',
      freqStart: (heavier ? 148 : 155) * jitter,
      freqEnd: (heavier ? 52 : 58) * jitter,
      startOffset: offset,
      attack: 0.004,
      duration: heavier ? 0.11 : 0.095,
      gainPeak: peak,
      filterType: 'lowpass',
      filterStart: heavier ? 390 : 420,
      filterQ: 0.9,
    });
    this.scheduleNoise(ctx, out, {
      startOffset: offset,
      duration: 0.018,
      gainPeak: heavier ? 0.16 : 0.12,
      filterType: 'bandpass',
      freqStart: 700 * jitter,
      q: 2.2,
    });
  }

  private playCaptureClack(ctx: AudioContext, out: AudioNode, offset = 0): void {
    const jitter = this.nextPitchJitter();
    this.scheduleNoise(ctx, out, {
      startOffset: offset,
      duration: 0.025,
      gainPeak: 0.22,
      filterType: 'bandpass',
      freqStart: 2050 * jitter,
      freqEnd: 1700 * jitter,
      q: 5.5,
    });
    this.scheduleTone(ctx, out, {
      type: 'sine',
      freqStart: 1920 * jitter,
      freqEnd: 940 * jitter,
      startOffset: offset,
      attack: 0.002,
      duration: 0.028,
      gainPeak: 0.06,
    });
  }

  public play(kind: SoundEventKind): boolean {
    const ready = this.ensureOutput();
    if (ready === null) {
      return false;
    }
    const { ctx, out } = ready;

    switch (kind) {
      case 'move':
        this.playWoodThud(ctx, out, 0, false);
        break;

      case 'capture':
        this.playCaptureClack(ctx, out, 0);
        this.playWoodThud(ctx, out, 0.02, true);
        break;

      case 'castle':
        this.playWoodThud(ctx, out, 0, false);
        this.playWoodThud(ctx, out, 0.085, true);
        break;

      case 'promotion':
        this.playWoodThud(ctx, out, 0, false);
        this.scheduleTone(ctx, out, {
          type: 'sine',
          freqStart: 523.25,
          startOffset: 0.03,
          duration: 0.18,
          gainPeak: 0.1,
        });
        this.scheduleTone(ctx, out, {
          type: 'sine',
          freqStart: 659.25,
          startOffset: 0.09,
          duration: 0.22,
          gainPeak: 0.09,
        });
        break;

      case 'check':
        // Subtle resonant wood-and-chime ping (A5 harmonic overtone)
        this.scheduleTone(ctx, out, {
          type: 'sine',
          freqStart: 880,
          freqEnd: 874,
          duration: 0.28,
          gainPeak: 0.11,
        });
        this.scheduleTone(ctx, out, {
          type: 'triangle',
          freqStart: 1760,
          duration: 0.16,
          gainPeak: 0.04,
        });
        break;

      case 'reveal': {
        // Phase A1 (0–180ms): crystalline ignition sweep
        this.scheduleNoise(ctx, out, {
          startOffset: 0,
          duration: 0.19,
          gainPeak: 0.09,
          filterType: 'bandpass',
          freqStart: 1400,
          freqEnd: 4200,
          q: 3.0,
        });
        // Phase A2 (180–550ms): warm brass/triangle major-9th swell (D4, A4, E5, F#5)
        const chord = [293.66, 440.0, 659.25, 739.99] as const;
        for (let i = 0; i < chord.length; i++) {
          const freq = chord[i] ?? 440;
          this.scheduleTone(ctx, out, {
            type: i < 2 ? 'sawtooth' : 'triangle',
            freqStart: freq,
            startOffset: 0.18,
            attack: 0.22,
            duration: 1.55,
            gainPeak: i < 2 ? 0.042 : 0.036,
            filterType: 'lowpass',
            filterStart: 450,
            filterEnd: 2600,
            filterQ: 1.2,
          });
        }
        // Phase B (550–1550ms): resonant golden bell chime impact right at 550ms
        this.scheduleTone(ctx, out, {
          type: 'sine',
          freqStart: 587.33,
          startOffset: 0.55,
          attack: 0.008,
          duration: 1.05,
          gainPeak: 0.14,
        });
        this.scheduleTone(ctx, out, {
          type: 'sine',
          freqStart: 1174.66,
          startOffset: 0.55,
          attack: 0.006,
          duration: 0.72,
          gainPeak: 0.06,
        });
        // Phase C (1550–1900ms): gentle taper + weighted placement lock click
        this.playWoodThud(ctx, out, 1.84, true);
        break;
      }

      case 'capture-hidden-queen':
        this.playCaptureClack(ctx, out, 0);
        this.playWoodThud(ctx, out, 0.02, true);
        // Short descending golden glass/chime decay (~350ms)
        this.scheduleTone(ctx, out, {
          type: 'sine',
          freqStart: 1318.5,
          freqEnd: 587.33,
          startOffset: 0.03,
          duration: 0.32,
          gainPeak: 0.12,
        });
        this.scheduleTone(ctx, out, {
          type: 'triangle',
          freqStart: 987.77,
          freqEnd: 440,
          startOffset: 0.07,
          duration: 0.28,
          gainPeak: 0.07,
        });
        break;

      case 'gameover-win':
        // Calm two-note resolved chord
        this.scheduleTone(ctx, out, {
          type: 'triangle',
          freqStart: 392.0,
          duration: 0.42,
          gainPeak: 0.12,
          filterType: 'lowpass',
          filterStart: 1200,
        });
        this.scheduleTone(ctx, out, {
          type: 'sine',
          freqStart: 587.33,
          startOffset: 0.14,
          duration: 0.58,
          gainPeak: 0.12,
        });
        break;

      case 'gameover-draw':
        // Neutral muted interval
        this.scheduleTone(ctx, out, {
          type: 'sine',
          freqStart: 329.63,
          duration: 0.36,
          gainPeak: 0.09,
        });
        this.scheduleTone(ctx, out, {
          type: 'sine',
          freqStart: 392.0,
          startOffset: 0.12,
          duration: 0.42,
          gainPeak: 0.08,
        });
        break;
    }

    return true;
  }

  public dispose(): void {
    if (this.ctx !== null) {
      void this.ctx.close().catch(() => {
        // Ignore close errors.
      });
      this.ctx = null;
    }
    this.masterGain = null;
    this.noiseBuffer = null;
  }
}

let sharedEngine: ChessSoundEngine | null = null;

export function getSharedSoundEngine(): ChessSoundEngine {
  sharedEngine ??= new ChessSoundEngine({
    enabled: loadSoundEnabled(),
    volume: loadSoundVolume(),
  });
  return sharedEngine;
}
