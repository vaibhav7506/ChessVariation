import { describe, expect, it } from 'vitest';
import {
  algebraicToSquare,
  applyMove,
  applySanMove,
  asPieceId,
  createGame,
  DEFAULT_SECRECY_BONUS_CP,
  ENGINE_VERSION,
  evaluateBoardWhite,
  formatTerminalSecretGuard,
  formatUci,
  getLegalMoves,
  hasAnyTrueLegalMoveHQ,
  hiddenQueenRuleset,
  isInCheck,
  perft,
  pickBotSecretPawn,
  project,
  reviewHiddenQueenGame,
  searchHiddenQueenFromView,
  standardRuleset,
  START_FEN,
  tryApplyMove,
} from '../src/index.js';

describe('Hidden Queen ruleset', () => {
  it('regression: Standard perft depths 1-4 remain unchanged', () => {
    const state = createGame(standardRuleset, { fen: START_FEN });
    expect(perft(state, 1, standardRuleset)).toBe(20);
    expect(perft(state, 2, standardRuleset)).toBe(400);
    expect(perft(state, 3, standardRuleset)).toBe(8902);
    expect(perft(state, 4, standardRuleset)).toBe(197281);
  });

  it('rejects invalid secret pawn choices during setup', () => {
    expect(() =>
      createGame(hiddenQueenRuleset, {
        setupConfig: {
          whiteSecretPieceId: asPieceId('w-q-d1'),
          blackSecretPieceId: asPieceId('b-p-e7'),
        },
      }),
    ).toThrow(/pawn/i);
  });

  it('does NOT reveal on normal 1-step, 2-step, normal capture, or en passant by secret pawn', () => {
    let s = createGame(hiddenQueenRuleset, {
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-a7'),
      },
    });
    // Double step
    s = applyMove(
      s,
      { from: algebraicToSquare('e2'), to: algebraicToSquare('e4') },
      hiddenQueenRuleset,
    );
    expect(s.variantState.revealed.w).toBe(false);
    expect(s.board[algebraicToSquare('e4')]?.role).toBe('p');

    // Black plays d5
    s = applyMove(
      s,
      { from: algebraicToSquare('d7'), to: algebraicToSquare('d5') },
      hiddenQueenRuleset,
    );
    // Normal diagonal capture
    s = applyMove(
      s,
      { from: algebraicToSquare('e4'), to: algebraicToSquare('d5') },
      hiddenQueenRuleset,
    );
    expect(s.variantState.revealed.w).toBe(false);
    expect(s.board[algebraicToSquare('d5')]?.role).toBe('p');

    // Black plays c7->c5; White captures en passant? (White pawn is on d5, so e5 needed)
    let epState = createGame(hiddenQueenRuleset, {
      fen: '4k3/8/8/3pP3/8/8/p7/4K3 w - d6 0 1',
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e5'),
        blackSecretPieceId: asPieceId('b-p-a2'),
      },
    });
    epState = applyMove(
      epState,
      { from: algebraicToSquare('e5'), to: algebraicToSquare('d6') },
      hiddenQueenRuleset,
    );
    expect(epState.variantState.revealed.w).toBe(false);
    expect(epState.board[algebraicToSquare('d6')]?.role).toBe('p');
  });

  it('reveals on multi-square slide, sideways, backwards, diagonal-empty, and straight capture', () => {
    // Position: White secret pawn e4, Black pawn e5 (straight ahead), Black pawn a7
    const fen = '7k/p7/8/4p3/4P3/8/8/4K3 w - - 12 10';
    const start = createGame(hiddenQueenRuleset, {
      fen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e4'),
        blackSecretPieceId: asPieceId('b-p-a7'),
      },
    });

    // Sideways move e4 -> d4 reveals and resets halfmove clock to 0
    const sideways = applyMove(
      start,
      { from: algebraicToSquare('e4'), to: algebraicToSquare('d4') },
      hiddenQueenRuleset,
    );
    expect(sideways.variantState.revealed.w).toBe(true);
    expect(sideways.board[algebraicToSquare('d4')]?.role).toBe('q');
    expect(sideways.halfMoveClock).toBe(0);
    expect(sideways.publicVariantState.revealEvents[0]?.reason).toBe('queen-move');
    expect(sideways.history[0]?.revealedPieceId).toBe('w-p-e4');

    // Backwards move e4 -> e2 reveals
    const backwards = applyMove(
      start,
      { from: algebraicToSquare('e4'), to: algebraicToSquare('e2') },
      hiddenQueenRuleset,
    );
    expect(backwards.variantState.revealed.w).toBe(true);
    expect(backwards.board[algebraicToSquare('e2')]?.role).toBe('q');

    // Diagonal to empty square e4 -> f5 reveals
    const diagEmpty = applyMove(
      start,
      { from: algebraicToSquare('e4'), to: algebraicToSquare('f5') },
      hiddenQueenRuleset,
    );
    expect(diagEmpty.variantState.revealed.w).toBe(true);
    expect(diagEmpty.board[algebraicToSquare('f5')]?.role).toBe('q');

    // Straight-ahead capture e4 -> e5 reveals
    const straightCap = applyMove(
      start,
      { from: algebraicToSquare('e4'), to: algebraicToSquare('e5') },
      hiddenQueenRuleset,
    );
    expect(straightCap.variantState.revealed.w).toBe(true);
    expect(straightCap.board[algebraicToSquare('e5')]?.role).toBe('q');
    expect(straightCap.capturedPieces[0]?.role).toBe('p');
  });

  it('reveals when a normal pawn move gives check (resulting check is a queen check)', () => {
    // White secret pawn d6 moves to d7 (normal pawn push) giving check to Ke8 -> reveals immediately as queen!
    const fen = '4k3/p7/3P4/8/8/8/8/4K3 w - - 0 1';
    let s = createGame(hiddenQueenRuleset, {
      fen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-d6'),
        blackSecretPieceId: asPieceId('b-p-a7'),
      },
    });
    s = applyMove(
      s,
      { from: algebraicToSquare('d6'), to: algebraicToSquare('d7') },
      hiddenQueenRuleset,
    );
    expect(s.variantState.revealed.w).toBe(true);
    expect(s.board[algebraicToSquare('d7')]?.role).toBe('q');
    expect(s.publicVariantState.revealEvents[0]?.reason).toBe('check');
    expect(isInCheck(s.board, 'b')).toBe(true);
    // King on e8 cannot capture d7? Oh wait d7 is unprotected so Kxd7 is legal,
    // but moving to d8/f8/e7 is illegal because d7 is now a QUEEN!
    const blackMoves = getLegalMoves(s, hiddenQueenRuleset).map((m) => m.to);
    expect(blackMoves).not.toContain(algebraicToSquare('d8'));
    expect(blackMoves).not.toContain(algebraicToSquare('f7'));
  });

  it('reveals and gives queen check on discovered attack through a hidden secret pawn', () => {
    // White secret pawn on e2, White knight on e4, Black king on e8.
    // Moving the knight away opens the e-file -> MUST reveal e2 as a Queen and give check!
    const fen = '4k3/p7/8/8/4N3/8/4P3/4K3 w - - 0 1';
    let s = createGame(hiddenQueenRuleset, {
      fen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-a7'),
      },
    });
    s = applySanMove(s, 'Nc3', hiddenQueenRuleset);
    expect(s.variantState.revealed.w).toBe(true);
    expect(s.board[algebraicToSquare('e2')]?.role).toBe('q');
    expect(s.publicVariantState.revealEvents[0]?.reason).toBe('check');
    expect(s.publicVariantState.revealEvents[0]?.square).toBe(
      algebraicToSquare('e2'),
    );
    expect(isInCheck(s.board, 'b')).toBe(true);
    expect(s.history[0]?.san).toBe('Nc3+');

    // Black king MUST respond to the revealed queen check on the e-file
    const kingMoves = getLegalMoves(s, hiddenQueenRuleset)
      .filter((m) => m.pieceRole === 'k')
      .map((m) => m.to);
    expect(kingMoves).not.toContain(algebraicToSquare('e7'));
  });

  it('rejects a move leaving own king in check from a hidden secret pawn, reveals it, and keeps the turn', () => {
    // White secret pawn on e2 (hidden); Black king on e8; Black rook on e7 blocking the e-file.
    // Black tries to move e7->b7 (exposing Ke8 to hidden queen e2) -> REJECT, reveal e2, keep turn = 'b'!
    const fen = '4k3/p3r3/8/8/8/8/4P3/4K3 b - - 0 1';
    const s = createGame(hiddenQueenRuleset, {
      fen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-a7'),
      },
    });

    const rejected = tryApplyMove(
      s,
      { from: algebraicToSquare('e7'), to: algebraicToSquare('b7') },
      hiddenQueenRuleset,
    );
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.reason).toBe('hidden-queen-check');
      expect(rejected.revealedPieceId).toBe('w-p-e2');
      // Move was NOT applied: rook still on e7, still Black's turn, history unchanged
      expect(rejected.state.turn).toBe('b');
      expect(rejected.state.board[algebraicToSquare('e7')]?.role).toBe('r');
      expect(rejected.state.history).toHaveLength(0);
      // Enemy secret pawn IS now publicly revealed as a Queen on e2
      expect(rejected.state.variantState.revealed.w).toBe(true);
      expect(rejected.state.board[algebraicToSquare('e2')]?.role).toBe('q');
      expect(rejected.state.publicVariantState.revealEvents[0]?.reason).toBe(
        'king-safety',
      );

      // Now Black can immediately pick a legal move (moving Re7 off e-file is no longer even legal)
      const nextLegal = getLegalMoves(rejected.state, hiddenQueenRuleset);
      expect(
        nextLegal.some(
          (m) =>
            m.from === algebraicToSquare('e7') &&
            m.to === algebraicToSquare('b7'),
        ),
      ).toBe(false);
      const validReply = tryApplyMove(
        rejected.state,
        { from: algebraicToSquare('e8'), to: algebraicToSquare('d8') },
        hiddenQueenRuleset,
      );
      expect(validReply.ok).toBe(true);
    }
  });

  it('rejects castling through a hidden secret pawn queen line and reveals it', () => {
    // Black hidden secret pawn on f7 attacks f1 (transit square for White O-O).
    const fen = '4k3/5p2/8/8/8/8/P7/R3K2R w KQ - 0 1';
    const s = createGame(hiddenQueenRuleset, {
      fen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-a2'),
        blackSecretPieceId: asPieceId('b-p-f7'),
      },
    });
    const res = tryApplyMove(
      s,
      { from: algebraicToSquare('e1'), to: algebraicToSquare('g1') },
      hiddenQueenRuleset,
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('hidden-queen-check');
      expect(res.revealedPieceId).toBe('b-p-f7');
      expect(res.state.turn).toBe('w');
      expect(res.state.board[algebraicToSquare('e1')]?.role).toBe('k');
      expect(res.state.board[algebraicToSquare('f7')]?.role).toBe('q');
      expect(res.state.publicVariantState.revealEvents[0]?.reason).toBe(
        'king-safety',
      );
    }
  });

  it('never generates the enemy king as a capture target', () => {
    // Even if a hidden secret pawn sits right along a queen line to the enemy king
    const fen = '4k3/p7/8/8/8/8/4P3/4K3 w - - 0 1';
    const s = createGame(hiddenQueenRuleset, {
      fen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-a7'),
      },
    });
    const moves = getLegalMoves(s, hiddenQueenRuleset);
    expect(moves.some((m) => m.capturedRole === 'k')).toBe(false);
  });

  it('reveals a hidden secret pawn when captured (normal or en passant) and scores it as a queen', () => {
    // Normal capture
    const capFen = '4k3/3p4/8/8/8/8/4P2q/4K3 b - - 0 1';
    let s = createGame(hiddenQueenRuleset, {
      fen: capFen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-d7'),
      },
    });
    s = applyMove(
      s,
      { from: algebraicToSquare('h2'), to: algebraicToSquare('e2') },
      hiddenQueenRuleset,
    );
    expect(s.variantState.revealed.w).toBe(true);
    expect(s.publicVariantState.revealEvents[0]?.reason).toBe('captured');
    expect(s.capturedPieces[0]?.role).toBe('q');

    // En passant capture of Black's hidden secret pawn
    const epFen = '4k3/8/8/3pP3/8/8/P7/4K3 w - d6 0 1';
    let sEp = createGame(hiddenQueenRuleset, {
      fen: epFen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-a2'),
        blackSecretPieceId: asPieceId('b-p-d5'),
      },
    });
    sEp = applyMove(
      sEp,
      { from: algebraicToSquare('e5'), to: algebraicToSquare('d6') },
      hiddenQueenRuleset,
    );
    expect(sEp.variantState.revealed.b).toBe(true);
    expect(sEp.publicVariantState.revealEvents[0]?.reason).toBe('captured');
    expect(sEp.capturedPieces[0]?.role).toBe('q');
  });

  it('reveals both pieces when a queen-style reveal move captures the opponent hidden pawn', () => {
    const fen = '4k3/8/8/4p3/4P3/8/8/4K3 w - - 0 1';
    let s = createGame(hiddenQueenRuleset, {
      fen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e4'),
        blackSecretPieceId: asPieceId('b-p-e5'),
      },
    });
    s = applyMove(
      s,
      { from: algebraicToSquare('e4'), to: algebraicToSquare('e5') },
      hiddenQueenRuleset,
    );
    expect(s.variantState.revealed.w).toBe(true);
    expect(s.variantState.revealed.b).toBe(true);
    expect(s.board[algebraicToSquare('e5')]?.role).toBe('q');
    expect(s.capturedPieces[0]?.role).toBe('q');
    expect(s.publicVariantState.revealEvents).toHaveLength(2);
  });

  it('auto-reveals secret pawn on promotion with NO promotion choice', () => {
    const fen = '7k/4P3/8/8/8/8/p7/4K3 w - - 0 1';
    const s = createGame(hiddenQueenRuleset, {
      fen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e7'),
        blackSecretPieceId: asPieceId('b-p-a2'),
      },
    });
    const promoMoves = getLegalMoves(s, hiddenQueenRuleset).filter(
      (m) => m.from === algebraicToSquare('e7') && m.to === algebraicToSquare('e8'),
    );
    expect(promoMoves).toHaveLength(1);
    expect(promoMoves[0]?.promotion).toBe('q');

    const after = applyMove(
      s,
      { from: algebraicToSquare('e7'), to: algebraicToSquare('e8'), promotion: 'q' },
      hiddenQueenRuleset,
    );
    expect(after.variantState.revealed.w).toBe(true);
    expect(after.publicVariantState.revealEvents[0]?.reason).toBe('promotion');
    expect(after.board[algebraicToSquare('e8')]?.role).toBe('q');
  });

  it('forbids reveal moves that leave the owner king in check', () => {
    // White king e1, White secret pawn e2, Black rook e8 -> e2 CANNOT move sideways!
    const fen = '4r2k/p7/8/8/8/8/4P3/4K3 w - - 0 1';
    const s = createGame(hiddenQueenRuleset, {
      fen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-a7'),
      },
    });
    const secretTargets = getLegalMoves(s, hiddenQueenRuleset)
      .filter((m) => m.from === algebraicToSquare('e2'))
      .map((m) => m.to);
    expect(secretTargets).not.toContain(algebraicToSquare('d2'));
    expect(secretTargets).not.toContain(algebraicToSquare('f3'));
    // Moving along the pin file IS legal
    expect(secretTargets).toContain(algebraicToSquare('e5'));
  });

  it('never leaks opponent unrevealed secret id in PlayerView (including JSON serialization)', () => {
    const s = createGame(hiddenQueenRuleset, {
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-c2'),
        blackSecretPieceId: asPieceId('b-p-f7'),
      },
    });
    const whiteView = project(s, 'w', hiddenQueenRuleset);
    const blackView = project(s, 'b', hiddenQueenRuleset);
    const spectatorView = project(s, 'spectator', hiddenQueenRuleset);

    expect(whiteView.viewerSecret?.ownSecretPieceId).toBe('w-p-c2');
    expect(JSON.stringify(whiteView.viewerSecret)).not.toContain('b-p-f7');
    expect(JSON.stringify(whiteView.publicVariantState)).not.toContain('b-p-f7');
    expect(JSON.stringify(whiteView.publicVariantState)).not.toContain('w-p-c2');
    expect('variantState' in whiteView).toBe(false);

    expect(blackView.viewerSecret?.ownSecretPieceId).toBe('b-p-f7');
    expect(JSON.stringify(blackView.viewerSecret)).not.toContain('w-p-c2');

    expect(spectatorView.viewerSecret).toBeNull();
    expect(JSON.stringify(spectatorView.publicVariantState)).not.toContain('w-p-c2');
    expect(JSON.stringify(spectatorView.publicVariantState)).not.toContain('b-p-f7');
  });

  it('values unrevealed secret pawns as queens so a pure reveal has zero material jump', () => {
    expect(DEFAULT_SECRECY_BONUS_CP).toBe(0);
    const s0 = createGame(hiddenQueenRuleset, {
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-d7'),
      },
    });
    const e2 = algebraicToSquare('e2');
    const d7 = algebraicToSquare('d7');

    // Pure reveal in place: hidden secret pawn on e2 vs revealed queen on e2.
    const hiddenEval = evaluateBoardWhite(s0.board, { wSecretSq: e2, bSecretSq: d7 });
    const revealedInPlace = s0.board.slice();
    const e2Piece = s0.board[e2];
    expect(e2Piece).not.toBeNull();
    if (e2Piece === null || e2Piece === undefined) return;
    revealedInPlace[e2] = { ...e2Piece, role: 'q' };
    const revealedEval = evaluateBoardWhite(revealedInPlace, { wSecretSq: -1, bSecretSq: d7 });
    expect(revealedEval - hiddenEval).toBe(0);

    // Optional tunable secrecy bonus adds exact configured cp when non-zero.
    const withBonus = evaluateBoardWhite(s0.board, {
      wSecretSq: e2,
      bSecretSq: -1,
      secrecyBonusCp: 15,
    });
    const withoutBonus = evaluateBoardWhite(s0.board, {
      wSecretSq: e2,
      bSecretSq: -1,
      secrecyBonusCp: 0,
    });
    expect(withBonus - withoutBonus).toBe(15);

    // Non-capturing reveal move e2e5 shifts only by positional queen value, never +800cp.
    const e2e5 = getLegalMoves(s0, hiddenQueenRuleset).find((m) => formatUci(m) === 'e2e5');
    expect(e2e5).toBeDefined();
    if (e2e5 === undefined) return;
    const s1 = applyMove(s0, e2e5, hiddenQueenRuleset);
    const afterE2E5 = evaluateBoardWhite(s1.board, { wSecretSq: -1, bSecretSq: d7 });
    expect(Math.abs(afterE2E5 - hiddenEval)).toBeLessThan(100);
  });

  it('known game review no longer recommends a ply-1 reveal and bumps ENGINE_VERSION', () => {
    expect(ENGINE_VERSION).toBe('2.2.0');
    const setupConfig = {
      whiteSecretPieceId: asPieceId('w-p-e2'),
      blackSecretPieceId: asPieceId('b-p-d7'),
    };
    let g = createGame(hiddenQueenRuleset, { setupConfig });
    for (const san of ['e4', 'e5', 'Nf3', 'Nc6']) {
      g = applySanMove(g, san, hiddenQueenRuleset);
    }
    const report = reviewHiddenQueenGame(g.history, setupConfig, START_FEN, {
      depth: 2,
      timePerPlyMs: 400,
      sampleCount: 2,
    });
    expect(report.engineVersion).toBe(ENGINE_VERSION);
    const ply1 = report.moves[0];
    expect(ply1).toBeDefined();
    // Ply-1 best move must NOT be a queen-style reveal of the e2 secret pawn.
    expect(ply1?.bestMoveUci?.startsWith('e2')).not.toBe(true);
    // White's secret was never revealed; ply 1/3 swings are small so reveal note does not push a ply-1 reveal.
    expect(report.revealTimingNotes?.[0]?.note).not.toMatch(/e2e5|Qe5/i);
  });

  it('across 50 seeded bot games (depths 1-3), reveals are not clustered at ply 1-4 and are mostly tactical', () => {
    let ply1Reveals = 0;
    let earlyReveals = 0;
    let earlyNonTactical = 0;
    let totalReveals = 0;
    let tacticalReveals = 0;

    for (let game = 0; game < 50; game++) {
      const depth = (game % 3) + 1;
      const base = createGame(standardRuleset);
      const wSec = pickBotSecretPawn(base.board, 'w', game * 97 + 3);
      const bSec = pickBotSecretPawn(base.board, 'b', game * 131 + 11);
      let st = createGame(hiddenQueenRuleset, {
        setupConfig: { whiteSecretPieceId: wSec, blackSecretPieceId: bSec },
      });
      let firstReveal: { ply: number; tactical: boolean } | null = null;

      for (let ply = 1; ply <= 16 && st.status.status === 'ongoing'; ply++) {
        let applied = false;
        for (let retry = 0; retry < 5 && !applied; retry++) {
          const view = project(st, st.turn, hiddenQueenRuleset);
          const res = searchHiddenQueenFromView(view, {
            maxDepth: depth,
            timeLimitMs: 120,
            sampleCount: 2,
            seed: game * 37 + ply * 7 + retry,
          });
          if (res.bestMove === null) break;
          const beforeEvents = st.publicVariantState.revealEvents.length;
          const r = tryApplyMove(st, res.bestMove, hiddenQueenRuleset);
          st = r.state;
          if (st.publicVariantState.revealEvents.length > beforeEvents && firstReveal === null) {
            const ev = st.publicVariantState.revealEvents[st.publicVariantState.revealEvents.length - 1];
            const isCap = r.ok && res.bestMove.capturedPieceId !== undefined;
            const tactical =
              isCap ||
              ev?.reason === 'check' ||
              ev?.reason === 'captured' ||
              ev?.reason === 'king-safety';
            firstReveal = { ply, tactical };
          }
          applied = r.ok;
        }
        if (!applied) break;
      }

      if (firstReveal !== null) {
        totalReveals++;
        if (firstReveal.tactical) tacticalReveals++;
        if (firstReveal.ply === 1) ply1Reveals++;
        if (firstReveal.ply <= 4) {
          earlyReveals++;
          if (!firstReveal.tactical) earlyNonTactical++;
        }
      }
    }

    expect(ply1Reveals).toBe(0);
    expect(earlyNonTactical).toBe(0);
    expect(earlyReveals).toBeLessThan(20);
    expect(tacticalReveals).toBeGreaterThan(totalReveals * 0.5);
  }, 30_000);

  it('detects immediate checkmate when unrevealed secret queen guards the only escape (no soft-lock)', () => {
    // Exact reconstructed position from bug report screenshot:
    // White's hidden secret queen on b2 guards g7 along the b2-g7 diagonal.
    const mateFen = '5rk1/5pQ1/p7/1pp3B1/4P3/8/PP6/2KR4 b - - 0 27';
    const mateState = createGame(hiddenQueenRuleset, {
      fen: mateFen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-b2'),
        blackSecretPieceId: asPieceId('b-p-a6'),
      },
    });
    expect(mateState.status).toEqual({ status: 'checkmate', winner: 'w' });
    expect(getLegalMoves(mateState, hiddenQueenRuleset)).toHaveLength(0);

    // Game-over PlayerView reveals both secrets and reports the guarding secret queen.
    const blackView = project(mateState, 'b', hiddenQueenRuleset);
    expect(blackView.publicVariantState.revealed).toEqual({ w: true, b: true });
    expect(blackView.board[algebraicToSquare('b2')]?.role).toBe('q');
    expect(blackView.publicVariantState.gameOverSecrets?.w.pieceId).toBe('w-p-b2');
    expect(blackView.publicVariantState.gameOverSecrets?.b.pieceId).toBe('b-p-a6');
    const guard = blackView.publicVariantState.terminalSecretGuard;
    expect(guard).toBeDefined();
    if (guard !== undefined) {
      expect(formatTerminalSecretGuard(guard)).toBe(
        "White's Secret Queen on b2 guarded g7.",
      );
    }

    // Playing Qh6->g7 from the move before ends in checkmate immediately with SAN "#",
    // and review records checkmate cleanly.
    const preMateFen = '5rk1/5p2/p6Q/1pp3B1/4P3/8/PP6/2KR4 w - - 0 27';
    const preMate = createGame(hiddenQueenRuleset, {
      fen: preMateFen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-b2'),
        blackSecretPieceId: asPieceId('b-p-a6'),
      },
    });
    expect(preMate.status).toEqual({ status: 'ongoing' });
    const afterQg7 = applyMove(
      preMate,
      { from: algebraicToSquare('h6'), to: algebraicToSquare('g7') },
      hiddenQueenRuleset,
    );
    expect(afterQg7.status).toEqual({ status: 'checkmate', winner: 'w' });
    expect(afterQg7.history[0]?.san).toMatch(/g7#$/);

    const review = reviewHiddenQueenGame(
      afterQg7.history,
      {
        whiteSecretPieceId: asPieceId('w-p-b2'),
        blackSecretPieceId: asPieceId('b-p-a6'),
      },
      preMateFen,
      { depth: 1, timePerPlyMs: 150, sampleCount: 1 },
    );
    expect(review.moves[0]?.san).toMatch(/g7#$/);
    expect(review.moves[0]?.evalAfterWhiteCp).toBeGreaterThan(20_000);

    // Safety net: even if a synthetic ongoing state reaches validateMove directly,
    // reject+reveal re-runs terminal detection and ends the game in checkmate.
    const syntheticOngoing = {
      ...mateState,
      status: { status: 'ongoing' as const },
    };
    const kxg7 = getLegalMoves(syntheticOngoing, hiddenQueenRuleset).find(
      (m) => formatUci(m) === 'g8g7',
    );
    expect(kxg7).toBeDefined();
    if (kxg7 === undefined || hiddenQueenRuleset.validateMove === undefined) return;
    const rej = hiddenQueenRuleset.validateMove(syntheticOngoing, kxg7);
    expect(rej.allowed).toBe(false);
    expect(rej.state?.status).toEqual({ status: 'checkmate', winner: 'w' });
    expect(rej.state?.board[algebraicToSquare('b2')]?.role).toBe('q');
    expect(rej.message).toContain("White's Secret Queen on b2 guarded g7.");
  });

  it('detects immediate stalemate twin when unrevealed secret queen blocks the only non-check move', () => {
    // 1. Rxh7 captures Black's hidden secret pawn on h7. Afterwards Black's king
    // on a8 is NOT in check, a7/b7 are attacked by Ka6/Rh7, and b8 is guarded
    // ONLY by White's unrevealed secret queen on b2 along the open b-file -> stalemate!
    const preStaleFen = 'k7/7p/K7/8/8/8/1P5R/8 w - - 0 1';
    const s0 = createGame(hiddenQueenRuleset, {
      fen: preStaleFen,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-b2'),
        blackSecretPieceId: asPieceId('b-p-h7'),
      },
    });
    expect(s0.status).toEqual({ status: 'ongoing' });

    const s1 = applySanMove(s0, 'Rxh7', hiddenQueenRuleset);
    expect(s1.status).toEqual({ status: 'draw', reason: 'stalemate' });
    expect(isInCheck(s1.board, 'b')).toBe(false);
    expect(getLegalMoves(s1, hiddenQueenRuleset)).toHaveLength(0);

    const view = project(s1, 'b', hiddenQueenRuleset);
    expect(view.publicVariantState.revealed).toEqual({ w: true, b: true });
    expect(view.board[algebraicToSquare('b2')]?.role).toBe('q');
    expect(view.publicVariantState.terminalSecretGuard).toBeDefined();
    if (view.publicVariantState.terminalSecretGuard !== undefined) {
      expect(formatTerminalSecretGuard(view.publicVariantState.terminalSecretGuard)).toBe(
        "White's Secret Queen on b2 guarded b8.",
      );
    }
  });

  it('maintains the no-soft-lock invariant across random games and probing every publicly legal move', () => {
    let seed = 0x51a7c3d1;
    const nextRand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    for (let g = 0; g < 20; g++) {
      const base = createGame(standardRuleset);
      const wSec = pickBotSecretPawn(base.board, 'w', g * 101 + 7);
      const bSec = pickBotSecretPawn(base.board, 'b', g * 199 + 13);
      let s = createGame(hiddenQueenRuleset, {
        setupConfig: { whiteSecretPieceId: wSec, blackSecretPieceId: bSec },
      });

      for (let ply = 0; ply < 30 && s.status.status === 'ongoing'; ply++) {
        // Invariant: while ongoing, at least one TRUE legal move must exist.
        expect(hasAnyTrueLegalMoveHQ(s)).toBe(true);

        const candidates = getLegalMoves(s, hiddenQueenRuleset);
        expect(candidates.length).toBeGreaterThan(0);

        // Targeted probe: test EVERY publicly legal move's reject+reveal result.
        for (const cand of candidates) {
          const probe = tryApplyMove(s, cand, hiddenQueenRuleset);
          if (probe.ok) {
            if (probe.state.status.status === 'ongoing') {
              expect(hasAnyTrueLegalMoveHQ(probe.state)).toBe(true);
            }
          } else {
            expect(probe.reason).toBe('hidden-queen-check');
            // Safety-net invariant after reject+reveal:
            if (probe.state.status.status === 'ongoing') {
              expect(hasAnyTrueLegalMoveHQ(probe.state)).toBe(true);
            } else {
              expect(
                probe.state.status.status === 'checkmate' ||
                  (probe.state.status.status === 'draw' &&
                    probe.state.status.reason === 'stalemate'),
              ).toBe(true);
            }
          }
        }

        // Advance using a random candidate (keeping turn on reject+reveal).
        const pick = candidates[Math.floor(nextRand() * candidates.length)];
        if (pick === undefined) break;
        const step = tryApplyMove(s, pick, hiddenQueenRuleset);
        s = step.state;
      }
    }
  }, 30_000);
});
