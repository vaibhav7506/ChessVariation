export type SoundKind = 'move' | 'capture' | 'check' | 'reveal';

const MUTE_KEY = 'hq-sound-muted';

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') {
    return null;
  }
  if (sharedCtx === null) {
    sharedCtx = new AudioContext();
  }
  if (sharedCtx.state === 'suspended') {
    void sharedCtx.resume().catch(() => {
      // Ignore autoplay errors before user gesture.
    });
  }
  return sharedCtx;
}

export function loadMutedPreference(): boolean {
  try {
    return window.localStorage.getItem(MUTE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveMutedPreference(muted: boolean): void {
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? '1' : '0');
  } catch {
    // Ignore storage errors.
  }
}

function playTone(
  ctx: AudioContext,
  opts: {
    readonly type: OscillatorType;
    readonly freqStart: number;
    readonly freqEnd?: number;
    readonly startOffset?: number;
    readonly duration: number;
    readonly gainPeak: number;
  },
): void {
  const now = ctx.currentTime + (opts.startOffset ?? 0);
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type;
  osc.frequency.setValueAtTime(opts.freqStart, now);
  if (opts.freqEnd !== undefined) {
    osc.frequency.exponentialRampToValueAtTime(opts.freqEnd, now + opts.duration);
  }
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(opts.gainPeak, now + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + opts.duration + 0.02);
}

/**
 * Plays one of 4 synthesized chess cues using the Web Audio API.
 * Zero external audio files, zero third-party license obligations.
 */
export function playChessSound(kind: SoundKind, muted: boolean): void {
  if (muted) {
    return;
  }
  const ctx = getAudioContext();
  if (ctx === null) {
    return;
  }

  switch (kind) {
    case 'move':
      playTone(ctx, {
        type: 'triangle',
        freqStart: 320,
        freqEnd: 170,
        duration: 0.065,
        gainPeak: 0.14,
      });
      break;
    case 'capture':
      playTone(ctx, {
        type: 'triangle',
        freqStart: 250,
        freqEnd: 95,
        duration: 0.085,
        gainPeak: 0.2,
      });
      playTone(ctx, {
        type: 'sine',
        freqStart: 520,
        freqEnd: 260,
        startOffset: 0.02,
        duration: 0.06,
        gainPeak: 0.08,
      });
      break;
    case 'check':
      playTone(ctx, {
        type: 'sine',
        freqStart: 660,
        duration: 0.11,
        gainPeak: 0.14,
      });
      playTone(ctx, {
        type: 'sine',
        freqStart: 880,
        startOffset: 0.055,
        duration: 0.14,
        gainPeak: 0.11,
      });
      break;
    case 'reveal':
      // Rising harmonic triad shimmer when a Hidden Queen reveals.
      playTone(ctx, {
        type: 'triangle',
        freqStart: 392,
        duration: 0.24,
        gainPeak: 0.12,
      });
      playTone(ctx, {
        type: 'triangle',
        freqStart: 493.88,
        startOffset: 0.07,
        duration: 0.26,
        gainPeak: 0.13,
      });
      playTone(ctx, {
        type: 'sine',
        freqStart: 587.33,
        startOffset: 0.14,
        duration: 0.34,
        gainPeak: 0.14,
      });
      break;
  }
}
