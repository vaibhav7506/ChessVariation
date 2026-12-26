import {
  getSharedSoundEngine,
  loadSoundEnabled,
  saveSoundEnabled,
  type SoundEventKind,
} from '../shared/audio/soundEngine.js';

export type SoundKind = 'move' | 'capture' | 'check' | 'reveal';

export function loadMutedPreference(): boolean {
  return !loadSoundEnabled();
}

export function saveMutedPreference(muted: boolean): void {
  saveSoundEnabled(!muted);
}

/**
 * Compatibility wrapper delegating to the procedural `ChessSoundEngine`.
 */
export function playChessSound(kind: SoundKind | SoundEventKind, muted: boolean): void {
  const engine = getSharedSoundEngine();
  engine.setEnabled(!muted);
  if (!muted) {
    engine.play(kind);
  }
}
