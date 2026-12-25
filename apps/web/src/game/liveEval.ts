import type { Color } from '@hidden-queen/engine';
import type { GameModeId, OpponentType } from './gameTypes.js';

export const SHOW_EVAL_STORAGE_KEY = 'hq-show-eval';

export interface LiveEvalAvailability {
  readonly available: boolean;
  readonly reason: string | null;
}

export interface LiveEvalProfile {
  readonly minDepth: number;
  readonly maxDepth: number;
  readonly timeLimitMs: number;
  readonly debounceMs: number;
  readonly sampleCount: number;
}

export interface LiveEvalState {
  /** White-perspective centipawn evaluation. */
  readonly scoreCpWhite: number;
  /** Completed search depth for the currently displayed evaluation. */
  readonly depth: number;
  /** True when the displayed value came from Hidden Queen Belief (PlayerView). */
  readonly isBelief: boolean;
  /** True while a newer position is being analyzed (previous value stays shown). */
  readonly pending: boolean;
  /** History length (ply) at which this evaluation was computed. */
  readonly ply: number;
}

/**
 * Enforces live evaluation availability rules in code (not only in UI):
 * - Online rooms: unavailable (anti-cheat).
 * - Standard (pass-and-play or vs bot): available.
 * - Hidden Queen vs bot: available (PlayerView-only Belief eval).
 * - Hidden Queen pass-and-play: unavailable (both players see the screen).
 */
export function getLiveEvalAvailability(params: {
  readonly mode: GameModeId;
  readonly opponentType: OpponentType;
  readonly isOnline?: boolean;
}): LiveEvalAvailability {
  if (params.isOnline === true) {
    return {
      available: false,
      reason: 'Live evaluation is disabled in online rooms (anti-cheat).',
    };
  }
  if (params.mode === 'hidden-queen' && params.opponentType === 'human') {
    return {
      available: false,
      reason:
        'Live evaluation is unavailable in Hidden Queen pass-and-play because both players share the screen.',
    };
  }
  return { available: true, reason: null };
}

/**
 * Determines whether a live-eval worker search should run for the current state.
 * In Hidden Queen vs bot, `searchHiddenQueenFromView` assumes `view.turn === view.viewer`,
 * so we only analyze on the human's turn and hold the previous value during the bot's turn.
 */
export function shouldComputeLiveEval(params: {
  readonly enabled: boolean;
  readonly screen: 'mode-select' | 'playing';
  readonly setupPhase: string;
  readonly mode: GameModeId;
  readonly opponentType: OpponentType;
  readonly isOnline?: boolean;
  readonly reviewOpen: boolean;
  readonly isFinished: boolean;
  readonly turn: Color;
  readonly humanColor: Color;
}): boolean {
  if (!params.enabled) return false;
  if (params.screen !== 'playing') return false;
  if (params.setupPhase !== 'active') return false;
  if (params.reviewOpen) return false;
  if (params.isFinished) return false;

  const availability = getLiveEvalAvailability({
    mode: params.mode,
    opponentType: params.opponentType,
    ...(params.isOnline !== undefined ? { isOnline: params.isOnline } : {}),
  });
  if (!availability.available) return false;

  if (params.mode === 'hidden-queen' && params.turn !== params.humanColor) {
    return false;
  }

  return true;
}

export function isMobileViewport(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(max-width: 767px)').matches;
}

export function getLiveEvalProfile(
  mode: GameModeId,
  mobile: boolean,
): LiveEvalProfile {
  if (mode === 'hidden-queen') {
    return mobile
      ? { minDepth: 2, maxDepth: 2, timeLimitMs: 450, debounceMs: 400, sampleCount: 2 }
      : { minDepth: 2, maxDepth: 3, timeLimitMs: 700, debounceMs: 180, sampleCount: 2 };
  }
  return mobile
    ? { minDepth: 2, maxDepth: 4, timeLimitMs: 450, debounceMs: 350, sampleCount: 1 }
    : { minDepth: 3, maxDepth: 6, timeLimitMs: 900, debounceMs: 120, sampleCount: 1 };
}

export function loadShowEvalPreference(): boolean {
  try {
    return window.localStorage.getItem(SHOW_EVAL_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function saveShowEvalPreference(enabled: boolean): void {
  try {
    window.localStorage.setItem(SHOW_EVAL_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage errors.
  }
}
