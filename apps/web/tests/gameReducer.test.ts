import {
  algebraicToSquare,
  asPieceId,
  createGame,
  getLegalMoves,
  hiddenQueenRuleset,
  standardRuleset,
} from '@hidden-queen/engine';
import { describe, expect, it } from 'vitest';
import {
  createInitialControllerState,
  gameReducer,
  toPublicSnapshot,
  type ControllerState,
} from '../src/game/gameReducer.js';
import type { ClockConfig } from '../src/game/gameTypes.js';

const BLITZ_3_2: ClockConfig = {
  id: '3+2',
  label: '3+2',
  baseMs: 180_000,
  incrementMs: 2_000,
};

describe('gameReducer controller', () => {
  it('starts a standard game and exposes only PlayerView in snapshot', () => {
    let s = createInitialControllerState();
    s = gameReducer(s, { type: 'start-game', clockConfig: null });
    const snap = toPublicSnapshot(s);

    expect(snap.screen).toBe('playing');
    expect(snap.view.__kind).toBe('PlayerView');
    expect('variantState' in snap.view).toBe(false);
    expect('fullState' in snap).toBe(false);
  });

  it('handles click-to-move, selection toggle, and invalid target reset', () => {
    let s = gameReducer(createInitialControllerState(), {
      type: 'start-game',
      clockConfig: null,
    });
    const e2 = algebraicToSquare('e2');
    const e4 = algebraicToSquare('e4');

    s = gameReducer(s, { type: 'square-click', square: e2, now: 1000 });
    expect(s.selectedSquare).toBe(e2);

    // Clicking selected square again deselects
    s = gameReducer(s, { type: 'square-click', square: e2, now: 1000 });
    expect(s.selectedSquare).toBeNull();

    s = gameReducer(s, { type: 'square-click', square: e2, now: 1000 });
    s = gameReducer(s, { type: 'square-click', square: e4, now: 1000 });
    expect(s.activeState.state.turn).toBe('b');
    expect(s.activeState.state.history[0]?.san).toBe('e4');
  });

  it('opens promotion picker and applies chosen promotion piece', () => {
    const promoState = createGame(standardRuleset, {
      fen: '7k/4P3/8/8/8/8/8/4K3 w - - 0 1',
    });
    let s: ControllerState = {
      ...createInitialControllerState(),
      screen: 'playing',
      activeState: { kind: 'standard', state: promoState },
      legalMoves: getLegalMoves(promoState, standardRuleset),
    };
    const e7 = algebraicToSquare('e7');
    const e8 = algebraicToSquare('e8');

    s = gameReducer(s, { type: 'square-click', square: e7, now: 1000 });
    s = gameReducer(s, { type: 'square-click', square: e8, now: 1000 });
    expect(s.pendingPromotion).toEqual({ from: e7, to: e8 });

    s = gameReducer(s, { type: 'choose-promotion', role: 'n', now: 1000 });
    expect(s.pendingPromotion).toBeNull();
    expect(s.activeState.state.board[e8]?.role).toBe('n');
  });

  it('tracks clock start on first move, increment, and timeout', () => {
    let s = gameReducer(createInitialControllerState(), {
      type: 'start-game',
      clockConfig: BLITZ_3_2,
    });
    expect(s.clock?.running).toBe(false);

    // First move starts Black's clock and gives White +2s increment
    s = gameReducer(s, { type: 'submit-san', san: 'e4', now: 1_000 });
    expect(s.clock?.running).toBe(true);
    expect(s.clock?.remainingMs.w).toBe(182_000);

    // Tick 10 seconds off Black's clock
    s = gameReducer(s, { type: 'clock-tick', now: 11_000 });
    expect(s.clock?.remainingMs.b).toBe(170_000);

    // Tick past zero -> White wins on time
    s = gameReducer(s, { type: 'clock-tick', now: 200_000 });
    expect(s.timeoutWinner).toBe('w');
    expect(s.clock?.running).toBe(false);
    expect(s.legalMoves).toHaveLength(0);
  });

  it('supports resign confirmation and draw offer lifecycle', () => {
    let s = gameReducer(createInitialControllerState(), {
      type: 'start-game',
      clockConfig: null,
    });
    s = gameReducer(s, { type: 'request-resign' });
    expect(s.confirmingResign).toBe(true);
    s = gameReducer(s, { type: 'cancel-resign' });
    expect(s.confirmingResign).toBe(false);

    s = gameReducer(s, { type: 'offer-draw' });
    expect(s.drawOfferFrom).toBe('w');
    s = gameReducer(s, { type: 'decline-draw' });
    expect(s.drawOfferFrom).toBeNull();

    s = gameReducer(s, { type: 'offer-draw' });
    s = gameReducer(s, { type: 'accept-draw' });
    expect(s.activeState.state.status).toEqual({ status: 'draw', reason: 'agreement' });
  });

  it('surfaces inline error for invalid SAN input', () => {
    let s = gameReducer(createInitialControllerState(), {
      type: 'start-game',
      clockConfig: null,
    });
    s = gameReducer(s, { type: 'submit-san', san: 'Qxd9', now: 1000 });
    expect(s.sanError).toMatch(/Illegal|unrecognized/i);
  });

  it('clears botError and bumps botRetryToken on retry-bot in active vs-bot games', () => {
    let s = gameReducer(createInitialControllerState(), {
      type: 'start-game',
      mode: 'standard',
      opponentType: 'bot',
      humanColor: 'w',
      clockConfig: null,
    });
    const prevToken = s.botRetryToken;
    s = gameReducer(s, { type: 'set-bot-error', message: 'Engine worker failed' });
    expect(s.botError).toBe('Engine worker failed');
    expect(s.botThinking).toBe(false);

    s = gameReducer(s, { type: 'retry-bot' });
    expect(s.botError).toBeNull();
    expect(s.botRetryToken).toBe(prevToken + 1);
  });

  it('stops clocks and clears bot retry on hidden-queen safety-net checkmate', () => {
    const mateFen = '5rk1/5pQ1/p7/1pp3B1/4P3/8/PP6/2KR4 b - - 0 27';
    const mateState = createGame(hiddenQueenRuleset, {
      fen: mateFen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-b2'),
        blackSecretPieceId: asPieceId('b-p-a6'),
      },
    });
    const syntheticOngoing = {
      ...mateState,
      status: { status: 'ongoing' as const },
    };
    let s = gameReducer(createInitialControllerState(), {
      type: 'start-game',
      mode: 'hidden-queen',
      opponentType: 'bot',
      humanColor: 'b',
      clockConfig: BLITZ_3_2,
    });
    s = {
      ...s,
      setupPhase: 'active',
      activeState: { kind: 'hidden-queen', state: syntheticOngoing },
      legalMoves: getLegalMoves(syntheticOngoing, hiddenQueenRuleset),
      clock: {
        config: BLITZ_3_2,
        remainingMs: { w: 180_000, b: 180_000 },
        running: true,
        lastTickAt: 1000,
      },
    };
    const prevToken = s.botRetryToken;
    s = gameReducer(s, { type: 'submit-san', san: 'Kxg7', now: 1200 });
    expect(toPublicSnapshot(s).view.status).toEqual({ status: 'checkmate', winner: 'w' });
    expect(s.clock?.running).toBe(false);
    expect(s.sanError).toBeNull();
    expect(s.botRetryToken).toBe(prevToken);
    expect(s.legalMoves).toHaveLength(0);
    expect(s.announcement).toContain("White's Secret Queen on b2 guarded g7.");
  });
});
