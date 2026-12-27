import {
  algebraicToSquare,
  applySanMove,
  createGame,
  hiddenQueenRuleset,
  project,
  standardRuleset,
} from '@hidden-queen/engine';
import { describe, expect, it } from 'vitest';
import {
  createInitialControllerState,
  gameReducer,
  toPublicSnapshot,
} from '../src/game/gameReducer.js';
import {
  appendPremove,
  applyOptimisticPremoveToBoard,
  assertPlayerViewForPremove,
  buildVirtualPremoveView,
  isPremoveAvailable,
  isPromotionPremove,
  isPseudoLegalPremove,
  loadAskPremovePromotion,
  loadShowPremoveArrow,
  MAX_PREMOVE_CHAIN,
  PREMOVE_CANCELLED_MESSAGE,
  PREMOVE_SET_MESSAGE,
  saveAskPremovePromotion,
  saveShowPremoveArrow,
} from '../src/game/premove.js';

describe('premove pure helpers (PlayerView only)', () => {
  it('enforces availability rules (bot/online only, opponent turn, active live board)', () => {
    expect(
      isPremoveAvailable({
        opponentType: 'human',
        isOnline: false,
        setupPhase: 'active',
        reviewOpen: false,
        isFinished: false,
        isViewingLive: true,
        yourColor: 'w',
        turn: 'b',
      }),
    ).toBe(false);

    expect(
      isPremoveAvailable({
        opponentType: 'bot',
        setupPhase: 'active',
        reviewOpen: false,
        isFinished: false,
        isViewingLive: true,
        yourColor: 'w',
        turn: 'w',
      }),
    ).toBe(false);

    expect(
      isPremoveAvailable({
        opponentType: 'bot',
        setupPhase: 'active',
        reviewOpen: true,
        isFinished: false,
        isViewingLive: true,
        yourColor: 'w',
        turn: 'b',
      }),
    ).toBe(false);

    expect(
      isPremoveAvailable({
        opponentType: 'bot',
        setupPhase: 'active',
        reviewOpen: false,
        isFinished: false,
        isViewingLive: false,
        yourColor: 'w',
        turn: 'b',
      }),
    ).toBe(false);

    expect(
      isPremoveAvailable({
        opponentType: 'bot',
        setupPhase: 'active',
        reviewOpen: false,
        isFinished: false,
        isViewingLive: true,
        yourColor: 'w',
        turn: 'b',
      }),
    ).toBe(true);

    expect(
      isPremoveAvailable({
        opponentType: 'human',
        isOnline: true,
        setupPhase: 'active',
        reviewOpen: false,
        isFinished: false,
        isViewingLive: true,
        yourColor: 'b',
        turn: 'w',
      }),
    ).toBe(true);
  });

  it('rejects FullState input via runtime guard and allows pseudo-legal premoves from PlayerView', () => {
    const full = createGame(standardRuleset);
    expect(() => {
      assertPlayerViewForPremove(full as unknown as Parameters<typeof assertPlayerViewForPremove>[0]);
    }).toThrow(/non-PlayerView|FullState/i);

    const s = applySanMove(full, 'e4', standardRuleset);
    const view = project(s, 'w', standardRuleset);
    // Pawn can premove forward or diagonal (anticipating capture).
    expect(isPseudoLegalPremove(view, 'w', algebraicToSquare('e4'), algebraicToSquare('e5'))).toBe(true);
    expect(isPseudoLegalPremove(view, 'w', algebraicToSquare('e4'), algebraicToSquare('d5'))).toBe(true);
    // Own occupied square disallowed by default (click re-selects own piece),
    // but allowed when drag-to-premove requests recapture (`allowOwnTarget: true`).
    expect(isPseudoLegalPremove(view, 'w', algebraicToSquare('d1'), algebraicToSquare('d2'))).toBe(false);
    expect(
      isPseudoLegalPremove(view, 'w', algebraicToSquare('d1'), algebraicToSquare('d2'), {
        allowOwnTarget: true,
      }),
    ).toBe(true);
    // Knight move works.
    expect(isPseudoLegalPremove(view, 'w', algebraicToSquare('g1'), algebraicToSquare('f3'))).toBe(true);
  });

  it('detects promotion premoves for normal pawns but skips own unrevealed HQ secret pawn', () => {
    const promoState = createGame(standardRuleset, {
      fen: '4k3/P7/8/8/8/8/8/4K3 w - - 0 1',
    });
    const stdView = project(promoState, 'w', standardRuleset);
    expect(isPromotionPremove(stdView, 'w', algebraicToSquare('a7'), algebraicToSquare('a8'))).toBe(true);

    const hqBase = createGame(standardRuleset, {
      fen: '4k3/P7/8/8/8/8/p7/4K3 w - - 0 1',
    });
    const wPawn = hqBase.board[algebraicToSquare('a7')];
    const bPawn = hqBase.board[algebraicToSquare('a2')];
    expect(wPawn).not.toBeNull();
    expect(bPawn).not.toBeNull();
    if (wPawn === null || wPawn === undefined || bPawn === null || bPawn === undefined) return;
    const hqState = createGame(hiddenQueenRuleset, {
      fen: '4k3/P7/8/8/8/8/p7/4K3 w - - 0 1',
      setupConfig: {
        whiteSecretPieceId: wPawn.id,
        blackSecretPieceId: bPawn.id,
      },
    });
    const hqView = project(hqState, 'w', hiddenQueenRuleset);
    expect(isPromotionPremove(hqView, 'w', algebraicToSquare('a7'), algebraicToSquare('a8'))).toBe(false);
  });
});

describe('premove reducer behavior & Hidden Queen leak safety', () => {
  it('is disabled in pass-and-play and executes legal premove (with aria-live) in vs-bot', () => {
    let s = gameReducer(createInitialControllerState(), {
      type: 'start-game',
      mode: 'standard',
      opponentType: 'human',
      clockConfig: null,
    });
    s = gameReducer(s, { type: 'submit-san', san: 'e4', now: 100 });
    const ignored = gameReducer(s, {
      type: 'set-premove',
      premove: { from: algebraicToSquare('g1'), to: algebraicToSquare('f3') },
    });
    expect(ignored.premove).toBeNull();

    // vs Bot: White plays e4, queues Nf3 premove, bot plays e5, premove executes!
    let vsBot = gameReducer(createInitialControllerState(), {
      type: 'start-game',
      mode: 'standard',
      opponentType: 'bot',
      humanColor: 'w',
      clockConfig: null,
    });
    vsBot = gameReducer(vsBot, { type: 'submit-san', san: 'e4', now: 100 });
    vsBot = gameReducer(vsBot, {
      type: 'set-premove',
      premove: { from: algebraicToSquare('g1'), to: algebraicToSquare('f3') },
    });
    expect(vsBot.premove).toEqual({
      from: algebraicToSquare('g1'),
      to: algebraicToSquare('f3'),
    });
    expect(vsBot.announcement).toBe(PREMOVE_SET_MESSAGE);
    // Serialized premove contains NO secret IDs or PieceIds.
    const json = JSON.stringify(vsBot.premove);
    expect(json).not.toContain('w-p-');
    expect(json).not.toContain('b-p-');
    expect(json).not.toContain('pieceId');

    // Bot replies e5 -> premove Nf3 executes ATOMICALLY inside apply-bot-move (1 transition!)
    vsBot = gameReducer(vsBot, { type: 'apply-bot-move', uci: 'e7e5', now: 500 });
    expect(vsBot.premove).toBeNull();
    expect(vsBot.premoveNotice).toBeNull();
    const snap = toPublicSnapshot(vsBot);
    expect(snap.view.lastMove?.san).toBe('Nf3');
    expect(snap.view.moveCount).toBe(3);
  });

  it('cancels illegal premove silently with generic wording and works with promotions', () => {
    let vsBot = gameReducer(createInitialControllerState(), {
      type: 'start-game',
      mode: 'standard',
      opponentType: 'bot',
      humanColor: 'w',
      clockConfig: null,
    });
    vsBot = gameReducer(vsBot, { type: 'submit-san', san: 'e4', now: 100 });
    // Queue illegal diagonal pawn capture e4->d5 expecting a piece that never arrives
    vsBot = gameReducer(vsBot, {
      type: 'set-premove',
      premove: { from: algebraicToSquare('e4'), to: algebraicToSquare('d5') },
    });
    vsBot = gameReducer(vsBot, { type: 'apply-bot-move', uci: 'e7e5', now: 500 });
    vsBot = gameReducer(vsBot, { type: 'execute-premove', now: 600 });

    expect(vsBot.premove).toBeNull();
    expect(vsBot.premoveNotice).toBeNull();
    expect(vsBot.announcement).toBe(PREMOVE_CANCELLED_MESSAGE);
    expect(toPublicSnapshot(vsBot).view.turn).toBe('w');

    // Promotion premove stores promotion role cleanly and clears on resign/undo.
    vsBot = gameReducer(vsBot, { type: 'submit-san', san: 'd4', now: 700 });
    vsBot = gameReducer(vsBot, {
      type: 'set-premove',
      premove: { from: algebraicToSquare('e4'), to: algebraicToSquare('e5'), promotion: 'q' },
    });
    expect(vsBot.premove?.promotion).toBe('q');
    vsBot = gameReducer(vsBot, { type: 'request-resign' });
    vsBot = gameReducer(vsBot, { type: 'confirm-resign' });
    expect(vsBot.premove).toBeNull();
    expect(toPublicSnapshot(vsBot).premove).toBeNull();
  });

  it('Hidden Queen: self-check premove cancels silently WITHOUT revealing enemy secret queen; queen-move premove reveals at execution', () => {
    // Human plays Black vs Bot (White). Bot picked w-p-e2; Human picked b-p-d7.
    let s = gameReducer(createInitialControllerState(), {
      type: 'start-game',
      mode: 'hidden-queen',
      opponentType: 'bot',
      humanColor: 'b',
      clockConfig: null,
    });
    // Force bot White secret = w-p-e2, pick Black secret = b-p-d7
    s = {
      ...s,
      setupPhase: 'active',
      whiteSecretPick: 'w-p-e2' as never,
      blackSecretPick: 'b-p-d7' as never,
      activeState: {
        kind: 'hidden-queen',
        state: createGame(hiddenQueenRuleset, {
          setupConfig: {
            whiteSecretPieceId: 'w-p-e2' as never,
            blackSecretPieceId: 'b-p-d7' as never,
          },
        }),
      },
      legalMoves: [],
    };
    s = {
      ...s,
      legalMoves: toPublicSnapshot(s).view.board.length > 0
        ? (s.activeState.kind === 'hidden-queen'
            ? gameReducer(s, { type: 'undo' }).legalMoves
            : [])
        : [],
    };
    // Rebuild cleanly through apply-bot-move using real legal moves.
    const hqGame = createGame(hiddenQueenRuleset, {
      setupConfig: {
        whiteSecretPieceId: 'w-p-e2' as never,
        blackSecretPieceId: 'b-p-d7' as never,
      },
    });
    const after1e4 = applySanMove(hqGame, 'e4', hiddenQueenRuleset);
    const after1e5 = applySanMove(after1e4, 'e5', hiddenQueenRuleset);
    s = {
      ...s,
      activeState: { kind: 'hidden-queen', state: after1e5 },
      legalMoves: [],
    };
    // White to move (bot). Black queues premove e5xd4 (would expose Ke8 to White's hidden queen on e4!).
    s = gameReducer(s, {
      type: 'set-premove',
      premove: { from: algebraicToSquare('e5'), to: algebraicToSquare('d4') },
    });
    // Bot plays 2. d4 -> apply directly to state
    const after2d4 = applySanMove(after1e5, 'd4', hiddenQueenRuleset);
    s = { ...s, activeState: { kind: 'hidden-queen', state: after2d4 } };

    // Execute premove -> MUST cancel silently with generic message AND NEVER reveal White's queen!
    s = gameReducer(s, { type: 'execute-premove', now: 1000 });
    expect(s.premove).toBeNull();
    expect(s.premoveNotice).toBeNull();
    expect(s.announcement).toBe(PREMOVE_CANCELLED_MESSAGE);
    if (s.activeState.kind === 'hidden-queen') {
      expect(s.activeState.state.publicVariantState.revealed.w).toBe(false);
      expect(s.activeState.state.board[algebraicToSquare('e4')]?.role).toBe('p');
    }

    // Now test own secret-pawn queen-move premove (d7->d5->Wait: b-p-d7 sliding d7->d4 reveals on execute!).
    const hqReveal = applySanMove(hqGame, 'a3', hiddenQueenRuleset);
    const hqRev2 = applySanMove(hqReveal, 'a6', hiddenQueenRuleset);
    s = {
      ...s,
      activeState: { kind: 'hidden-queen', state: hqRev2 },
    };
    s = gameReducer(s, {
      type: 'set-premove',
      premove: { from: algebraicToSquare('d7'), to: algebraicToSquare('d4') },
    });
    const hqRev3 = applySanMove(hqRev2, 'b3', hiddenQueenRuleset);
    s = { ...s, activeState: { kind: 'hidden-queen', state: hqRev3 } };
    s = gameReducer(s, { type: 'execute-premove', now: 1200 });
    expect(s.premove).toBeNull();
    if (s.activeState.kind === 'hidden-queen') {
      expect(s.activeState.state.publicVariantState.revealed.b).toBe(true);
      expect(s.activeState.state.board[algebraicToSquare('d4')]?.role).toBe('q');
    }
  });

  it('supports premove chains up to 3 using a virtual PlayerView board and executes/invalidates atomically', () => {
    window.localStorage.clear();
    expect(loadAskPremovePromotion()).toBe(false);
    expect(loadShowPremoveArrow()).toBe(false);
    saveAskPremovePromotion(true);
    saveShowPremoveArrow(true);
    expect(loadAskPremovePromotion()).toBe(true);
    expect(loadShowPremoveArrow()).toBe(true);

    let s = gameReducer(createInitialControllerState(), {
      type: 'start-game',
      mode: 'standard',
      opponentType: 'bot',
      humanColor: 'w',
      clockConfig: null,
    });
    s = gameReducer(s, { type: 'submit-san', san: 'e4', now: 100 });
    const baseView = toPublicSnapshot(s).view;

    const p1 = { from: algebraicToSquare('g1'), to: algebraicToSquare('f3') };
    const p2 = { from: algebraicToSquare('f3'), to: algebraicToSquare('g5') };
    const p3 = { from: algebraicToSquare('f1'), to: algebraicToSquare('c4') };
    const p4 = { from: algebraicToSquare('d2'), to: algebraicToSquare('d3') };

    const v1 = buildVirtualPremoveView(baseView, [p1], 'w');
    expect(isPseudoLegalPremove(v1, 'w', p2.from, p2.to)).toBe(true);
    expect(v1.board[p2.from]?.role).toBe('n');
    expect(v1.board[p1.from]).toBeNull();

    // Queue 3 moves; 4th is ignored (MAX_PREMOVE_CHAIN = 3)
    s = gameReducer(s, { type: 'set-premove', premove: p1 });
    s = gameReducer(s, { type: 'set-premove', premove: p2 });
    s = gameReducer(s, { type: 'set-premove', premove: p3 });
    s = gameReducer(s, { type: 'set-premove', premove: p4 });
    expect(s.premoveQueue).toHaveLength(MAX_PREMOVE_CHAIN);
    expect(s.premove).toEqual(p1);

    // Optimistic board helper moves knight cleanly without mutating original
    const optBoard = applyOptimisticPremoveToBoard(baseView.board, p1);
    expect(optBoard[p1.to]?.role).toBe('n');
    expect(optBoard[p1.from]).toBeNull();
    expect(baseView.board[p1.from]?.role).toBe('n');

    // Opponent replies e5 -> p1 executes atomically; p2 & p3 remain armed!
    s = gameReducer(s, { type: 'apply-bot-move', uci: 'e7e5', now: 200 });
    expect(toPublicSnapshot(s).view.lastMove?.san).toBe('Nf3');
    expect(s.premoveQueue).toEqual([p2, p3]);
    expect(s.premove).toEqual(p2);

    // Opponent replies Nc6 -> p2 executes atomically; p3 remains armed!
    s = gameReducer(s, { type: 'apply-bot-move', uci: 'b8c6', now: 300 });
    expect(toPublicSnapshot(s).view.lastMove?.san).toBe('Ng5');
    expect(s.premoveQueue).toEqual([p3]);

    // Opponent replies d5 -> p3 executes atomically; queue is now empty!
    s = gameReducer(s, { type: 'apply-bot-move', uci: 'd7d5', now: 400 });
    expect(toPublicSnapshot(s).view.lastMove?.san).toBe('Bc4');
    expect(s.premoveQueue).toHaveLength(0);
    expect(s.premove).toBeNull();

    // Illegal head cancels the ENTIRE remaining chain silently!
    s = gameReducer(s, {
      type: 'set-premove',
      premove: { from: algebraicToSquare('c4'), to: algebraicToSquare('d5') },
    });
    s = gameReducer(s, {
      type: 'set-premove',
      premove: { from: algebraicToSquare('d2'), to: algebraicToSquare('d4') },
    });
    expect(s.premoveQueue).toHaveLength(2);
    s = gameReducer(s, { type: 'apply-bot-move', uci: 'd5c4', now: 500 });
    expect(s.premoveQueue).toHaveLength(0);
    expect(s.premove).toBeNull();
    expect(s.premoveNotice).toBeNull();
    expect(s.announcement).toBe(PREMOVE_CANCELLED_MESSAGE);

    // cancel-premove clears entire chain cleanly too (play a White move first so it's bot's turn)
    s = gameReducer(s, { type: 'submit-san', san: 'Nc3', now: 550 });
    s = gameReducer(s, { type: 'set-premove', premove: { from: algebraicToSquare('d2'), to: algebraicToSquare('d3') } });
    s = gameReducer(s, { type: 'set-premove', premove: { from: algebraicToSquare('d3'), to: algebraicToSquare('d4') } });
    expect(s.premoveQueue).toHaveLength(2);
    s = gameReducer(s, { type: 'cancel-premove' });
    expect(s.premoveQueue).toHaveLength(0);
    expect(s.premove).toBeNull();
    expect(appendPremove([p1, p2, p3], p4)).toHaveLength(3);
  });
});
