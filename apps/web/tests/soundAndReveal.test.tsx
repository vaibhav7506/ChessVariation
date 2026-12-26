import { asPieceId, type MoveRecord, type RevealEvent } from '@hidden-queen/engine';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  computeRevealTimelineState,
  getRevealTeamTarget,
  REDUCED_CROSSFADE_MS,
  REDUCED_HOLD_MS,
  REDUCED_TOTAL_MS,
  REVEAL_GOLD_HOLD_MS,
  REVEAL_PHASE_A_END_MS,
  REVEAL_PHASE_B_END_MS,
  REVEAL_SETTLE_MS,
  REVEAL_TOTAL_MS,
} from '../src/features/board3d/vfx/revealController.js';
import {
  ChessSoundEngine,
  loadSoundEnabled,
  loadSoundVolume,
  saveSoundEnabled,
  saveSoundVolume,
  SOUND_ENABLED_KEY,
} from '../src/shared/audio/soundEngine.js';
import { resolveBoardSoundCues } from '../src/shared/audio/useBoardSounds.js';

function makeMoveRecord(overrides: Partial<MoveRecord> & { san: string; uci: string }): MoveRecord {
  return {
    move: {
      from: 12,
      to: 28,
      pieceId: asPieceId('w-p-e2'),
      pieceRole: 'p',
      kind: 'double-pawn',
    },
    fenAfterPublic: 'start',
    positionKeyAfter: '0000000000000000',
    halfMoveClockBefore: 0,
    castlingRightsBefore: { wK: true, wQ: true, bK: true, bQ: true },
    enPassantSquareBefore: null,
    ...overrides,
  };
}

describe('Procedural Web Audio soundEngine', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('acts as a silent no-op when AudioContext is absent and when muted', () => {
    const engine = new ChessSoundEngine({ enabled: true, volume: 0.8 });
    // jsdom has no AudioContext / webkitAudioContext
    expect(engine.unlock()).toBe(false);
    expect(engine.play('move')).toBe(false);
    expect(engine.play('reveal')).toBe(false);
    expect(engine.play('capture-hidden-queen')).toBe(false);

    engine.setEnabled(false);
    expect(engine.isEnabled()).toBe(false);
    expect(engine.play('check')).toBe(false);
    engine.dispose();
  });

  it('persists sound enabled (default ON) and volume in localStorage', () => {
    expect(loadSoundEnabled()).toBe(true);
    saveSoundEnabled(false);
    expect(window.localStorage.getItem(SOUND_ENABLED_KEY)).toBe('0');
    expect(loadSoundEnabled()).toBe(false);

    saveSoundVolume(0.45);
    expect(loadSoundVolume()).toBeCloseTo(0.45, 2);
  });

  it('maps quiet moves, captures, castles, promotions, checks, reveals, hidden captures, and game-over cleanly', () => {
    const ongoing = { status: 'ongoing' as const };

    expect(
      resolveBoardSoundCues({
        lastMove: makeMoveRecord({ san: 'e4', uci: 'e2e4' }),
        latestRevealEvent: null,
        status: ongoing,
        timeoutWinner: null,
        isNewMove: true,
        isNewGameOver: false,
      }),
    ).toEqual(['move']);

    expect(
      resolveBoardSoundCues({
        lastMove: makeMoveRecord({
          san: 'exd5',
          uci: 'e4d5',
          move: {
            from: 28,
            to: 35,
            pieceId: asPieceId('w-p-e2'),
            pieceRole: 'p',
            kind: 'normal',
            capturedPieceId: asPieceId('b-p-d7'),
            capturedRole: 'p',
            capturedSquare: 35,
          },
        }),
        latestRevealEvent: null,
        status: ongoing,
        timeoutWinner: null,
        isNewMove: true,
        isNewGameOver: false,
      }),
    ).toEqual(['capture']);

    expect(
      resolveBoardSoundCues({
        lastMove: makeMoveRecord({
          san: 'O-O',
          uci: 'e1g1',
          move: {
            from: 4,
            to: 6,
            pieceId: asPieceId('w-k-e1'),
            pieceRole: 'k',
            kind: 'castle-kingside',
          },
        }),
        latestRevealEvent: null,
        status: ongoing,
        timeoutWinner: null,
        isNewMove: true,
        isNewGameOver: false,
      }),
    ).toEqual(['castle']);

    expect(
      resolveBoardSoundCues({
        lastMove: makeMoveRecord({
          san: 'Bb5+',
          uci: 'f1b5',
        }),
        latestRevealEvent: null,
        status: ongoing,
        timeoutWinner: null,
        isNewMove: true,
        isNewGameOver: false,
      }),
    ).toEqual(['move', 'check']);

    const revealEv: RevealEvent = {
      ply: 3,
      color: 'w',
      pieceId: asPieceId('w-p-e2'),
      square: 36,
      reason: 'queen-move',
    };
    expect(
      resolveBoardSoundCues({
        lastMove: makeMoveRecord({
          san: 'Qe5+',
          uci: 'e2e5',
          revealedPieceId: asPieceId('w-p-e2'),
        }),
        latestRevealEvent: revealEv,
        status: ongoing,
        timeoutWinner: null,
        isNewMove: true,
        isNewGameOver: false,
      }),
    ).toEqual(['reveal', 'check']);

    const capHiddenEv: RevealEvent = {
      ply: 6,
      color: 'b',
      pieceId: asPieceId('b-p-d7'),
      square: 35,
      reason: 'captured',
    };
    expect(
      resolveBoardSoundCues({
        lastMove: makeMoveRecord({
          san: 'Qxd5',
          uci: 'd1d5',
          revealedPieceId: asPieceId('b-p-d7'),
        }),
        latestRevealEvent: capHiddenEv,
        status: ongoing,
        timeoutWinner: null,
        isNewMove: true,
        isNewGameOver: false,
      }),
    ).toEqual(['capture-hidden-queen']);

    expect(
      resolveBoardSoundCues({
        lastMove: makeMoveRecord({ san: 'Qh7#', uci: 'd3h7' }),
        latestRevealEvent: null,
        status: { status: 'checkmate', winner: 'w' },
        timeoutWinner: null,
        isNewMove: true,
        isNewGameOver: true,
      }),
    ).toEqual(['move', 'check', 'gameover-win']);

    expect(
      resolveBoardSoundCues({
        lastMove: null,
        latestRevealEvent: null,
        status: { status: 'draw', reason: 'stalemate' },
        timeoutWinner: null,
        isNewMove: false,
        isNewGameOver: true,
      }),
    ).toEqual(['gameover-draw']);
  });
});

describe('Secret Queen reveal 1000ms Sovereign Gold Hold timeline', () => {
  it('holds radiant 24k gold for a full 1000ms (550->1550ms) before 350ms team settle (1550->1900ms)', () => {
    expect(REVEAL_PHASE_A_END_MS).toBe(550);
    expect(REVEAL_GOLD_HOLD_MS).toBe(1000);
    expect(REVEAL_PHASE_B_END_MS).toBe(1550);
    expect(REVEAL_SETTLE_MS).toBe(350);
    expect(REVEAL_TOTAL_MS).toBe(1900);

    // Phase A1 ignition
    expect(computeRevealTimelineState(90, false).phase).toBe('ignition');
    expect(computeRevealTimelineState(90, false).teamBlend).toBe(0);

    // Phase A2 morph
    expect(computeRevealTimelineState(350, false).phase).toBe('morph');
    expect(computeRevealTimelineState(350, false).teamBlend).toBe(0);

    // Phase B full 1000ms Sovereign Gold Hold (White AND Black both use identical hold timing)
    for (const ms of [550, 750, 1050, 1549]) {
      const s = computeRevealTimelineState(ms, false);
      expect(s.phase).toBe('gold-hold');
      expect(s.goldAmount).toBe(1);
      expect(s.teamBlend).toBe(0);
    }

    // Phase C smooth team-color settle
    const midSettle = computeRevealTimelineState(1725, false);
    expect(midSettle.phase).toBe('team-settle');
    expect(midSettle.teamBlend).toBeGreaterThan(0);
    expect(midSettle.teamBlend).toBeLessThan(1);

    const end = computeRevealTimelineState(1900, false);
    expect(end.done).toBe(true);
    expect(end.goldAmount).toBe(0);
    expect(end.teamBlend).toBe(1);

    // Distinct owning team settle targets (White = Ivory Marble, Black = Grained Ebony)
    expect(getRevealTeamTarget('w')).toEqual({
      colorHex: 0xe6dac4,
      metalness: 0.02,
      roughness: 0.30,
    });
    expect(getRevealTeamTarget('b')).toEqual({
      colorHex: 0x3b3f46,
      metalness: 0.05,
      roughness: 0.32,
    });
  });

  it('honors prefers-reduced-motion: 1000ms static gold hold then 250ms crossfade', () => {
    expect(REDUCED_HOLD_MS).toBe(1000);
    expect(REDUCED_CROSSFADE_MS).toBe(250);
    expect(REDUCED_TOTAL_MS).toBe(1250);

    expect(computeRevealTimelineState(0, true)).toEqual({
      phase: 'gold-hold',
      goldAmount: 1,
      teamBlend: 0,
      done: false,
    });
    expect(computeRevealTimelineState(999, true)).toEqual({
      phase: 'gold-hold',
      goldAmount: 1,
      teamBlend: 0,
      done: false,
    });

    const fade = computeRevealTimelineState(1125, true);
    expect(fade.phase).toBe('team-settle');
    expect(fade.teamBlend).toBeCloseTo(0.5, 2);

    expect(computeRevealTimelineState(1250, true)).toEqual({
      phase: 'done',
      goldAmount: 0,
      teamBlend: 1,
      done: true,
    });
  });
});
