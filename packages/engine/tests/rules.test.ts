import { describe, expect, it } from 'vitest';
import {
  algebraicToSquare,
  applyMove,
  applySanMove,
  createGame,
  drawByAgreement,
  formatFen,
  getLegalMoves,
  isInsufficientMaterial,
  resign,
  standardRuleset,
} from '../src/index.js';

describe('standard chess rules', () => {
  it('detects Fool’s mate and Scholar’s mate', () => {
    let g = createGame(standardRuleset);
    g = applySanMove(g, 'f3', standardRuleset);
    g = applySanMove(g, 'e5', standardRuleset);
    g = applySanMove(g, 'g4', standardRuleset);
    g = applySanMove(g, 'Qh4#', standardRuleset);
    expect(g.status).toEqual({ status: 'checkmate', winner: 'b' });
    expect(getLegalMoves(g, standardRuleset)).toHaveLength(0);

    let s = createGame(standardRuleset);
    for (const san of ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#']) {
      s = applySanMove(s, san, standardRuleset);
    }
    expect(s.status).toEqual({ status: 'checkmate', winner: 'w' });
  });

  it('detects stalemate', () => {
    const fen = '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1';
    const state = createGame(standardRuleset, { fen });
    expect(state.status).toEqual({ status: 'draw', reason: 'stalemate' });
    expect(getLegalMoves(state, standardRuleset)).toHaveLength(0);
  });

  it('enforces castling legality (rights, transit check, in-check, rook capture)', () => {
    // Transit square f1 attacked by black bishop on c4
    const transitAttacked = '4k3/8/8/8/2b5/8/8/R3K2R w KQ - 0 1';
    const s1 = createGame(standardRuleset, { fen: transitAttacked });
    const moves1 = getLegalMoves(s1, standardRuleset).map((m) => m.kind);
    expect(moves1).not.toContain('castle-kingside');
    expect(moves1).toContain('castle-queenside');

    // Currently in check -> neither castle allowed
    const inCheckFen = '4k3/8/8/8/8/8/4r3/R3K2R w KQ - 0 1';
    const s2 = createGame(standardRuleset, { fen: inCheckFen });
    const moves2 = getLegalMoves(s2, standardRuleset).map((m) => m.kind);
    expect(moves2).not.toContain('castle-kingside');
    expect(moves2).not.toContain('castle-queenside');

    // Capturing h1 rook revokes white kingside castling right
    const rookCapFen = 'r3k2r/8/8/8/8/8/7n/R3K2R b KQkq - 0 1';
    const s3 = createGame(standardRuleset, { fen: rookCapFen });
    const afterCap = applyMove(
      s3,
      { from: algebraicToSquare('h2'), to: algebraicToSquare('f1') },
      standardRuleset,
    );
    expect(afterCap.castling.wK).toBe(true);
    const rookCapFen2 = 'r3k2r/8/8/8/8/6n1/8/R3K2R b KQkq - 0 1';
    const s4 = createGame(standardRuleset, { fen: rookCapFen2 });
    const afterRookTaken = applyMove(
      s4,
      { from: algebraicToSquare('g3'), to: algebraicToSquare('h1') },
      standardRuleset,
    );
    expect(afterRookTaken.castling.wK).toBe(false);
    expect(afterRookTaken.castling.wQ).toBe(true);
  });

  it('prevents horizontal en passant capture that exposes own king to rook check', () => {
    // Classic EP horizontal pin: White K on e5, White P on d5, Black P on c5 (just double-stepped), Black R on a5
    const fen = '8/8/8/r2pPK2/8/8/8/4k3 w - d6 0 1';
    const state = createGame(standardRuleset, { fen });
    const epMoves = getLegalMoves(state, standardRuleset).filter(
      (m) => m.kind === 'en-passant',
    );
    expect(epMoves).toHaveLength(0);
  });

  it('supports promotions to all four pieces (quiet and capture)', () => {
    const fen = '3r3k/4P3/8/8/8/8/8/4K3 w - - 0 1';
    const state = createGame(standardRuleset, { fen });
    const promos = getLegalMoves(state, standardRuleset).filter(
      (m) => m.kind === 'promotion',
    );
    // 4 quiet promotions on e8 + 4 capture promotions on d8
    expect(promos).toHaveLength(8);
    const after = applySanMove(state, 'exd8=N', standardRuleset);
    expect(after.board[algebraicToSquare('d8')]?.role).toBe('n');
  });

  it('enforces fifty-move rule and resets halfmove clock on pawn move or capture', () => {
    const fen = '4k3/8/8/8/8/8/P7/4K2R w - - 99 50';
    const state = createGame(standardRuleset, { fen });
    const drawState = applySanMove(state, 'Rh2', standardRuleset);
    expect(drawState.halfMoveClock).toBe(100);
    expect(drawState.status).toEqual({ status: 'draw', reason: 'fifty-move' });

    const resetState = applySanMove(state, 'a3', standardRuleset);
    expect(resetState.halfMoveClock).toBe(0);
    expect(resetState.status).toEqual({ status: 'ongoing' });
  });

  it('detects threefold repetition', () => {
    let state = createGame(standardRuleset);
    const sequence = ['Nf3', 'Nf6', 'Ng1', 'Ng8', 'Nf3', 'Nf6', 'Ng1', 'Ng8'];
    for (const san of sequence) {
      state = applySanMove(state, san, standardRuleset);
    }
    expect(state.status).toEqual({
      status: 'draw',
      reason: 'threefold-repetition',
    });
  });

  it('ignores non-legal en passant square for repetition keys (FIDE rule)', () => {
    // 1. e4 gives ep square e3, but no black pawn can capture -> position matches once repeated without ep square
    let state = createGame(standardRuleset);
    state = applySanMove(state, 'e4', standardRuleset);
    state = applySanMove(state, 'Nf6', standardRuleset);
    state = applySanMove(state, 'Nf3', standardRuleset);
    state = applySanMove(state, 'Ng8', standardRuleset);
    state = applySanMove(state, 'Ng1', standardRuleset);
    state = applySanMove(state, 'Nf6', standardRuleset);
    state = applySanMove(state, 'Nf3', standardRuleset);
    state = applySanMove(state, 'Ng8', standardRuleset);
    state = applySanMove(state, 'Ng1', standardRuleset);
    expect(state.status).toEqual({
      status: 'draw',
      reason: 'threefold-repetition',
    });
  });

  it('detects insufficient material correctly', () => {
    const cases: [string, boolean][] = [
      ['4k3/8/8/8/8/8/8/4K3 w - - 0 1', true],
      ['4k3/8/8/8/8/8/5B2/4K3 w - - 0 1', true],
      ['4k3/8/8/8/8/8/5N2/4K3 w - - 0 1', true],
      // Same-color bishops (c1 dark, f8? a3=dark, c5=dark -> wait: f1 light, c4 light)
      ['4k3/8/8/8/2b5/8/8/4KB2 w - - 0 1', true],
      // Opposite-color bishops
      ['4k3/8/8/8/3b4/8/8/4KB2 w - - 0 1', false],
      // Single pawn is sufficient
      ['4k3/8/8/8/8/8/4P3/4K3 w - - 0 1', false],
    ];
    for (const [fen, expected] of cases) {
      const s = createGame(standardRuleset, { fen });
      expect(isInsufficientMaterial(s.board)).toBe(expected);
    }
  });

  it('preserves stable piece IDs across moves, castling, and promotions', () => {
    let s = createGame(standardRuleset);
    const e2PawnId = s.board[algebraicToSquare('e2')]?.id;
    expect(e2PawnId).toBeDefined();

    s = applySanMove(s, 'e4', standardRuleset);
    expect(s.board[algebraicToSquare('e4')]?.id).toBe(e2PawnId);

    s = applySanMove(s, 'd5', standardRuleset);
    s = applySanMove(s, 'exd5', standardRuleset);
    expect(s.board[algebraicToSquare('d5')]?.id).toBe(e2PawnId);

    // Promote e-pawn and ensure ID persists
    const promo = createGame(standardRuleset, {
      fen: '4k3/P7/8/8/8/8/8/4K3 w - - 0 1',
    });
    const pawnId = promo.board[algebraicToSquare('a7')]?.id;
    const afterPromo = applySanMove(promo, 'a8=Q+', standardRuleset);
    expect(afterPromo.board[algebraicToSquare('a8')]?.id).toBe(pawnId);
    expect(afterPromo.board[algebraicToSquare('a8')]?.role).toBe('q');
  });

  it('rejects Qh5 when the f3 knight blocks d1-h5 (audit note regression check)', () => {
    let s = createGame(standardRuleset);
    for (const san of ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6']) {
      s = applySanMove(s, san, standardRuleset);
    }
    expect(() => applySanMove(s, 'Qh5', standardRuleset)).toThrow(/Qh5/);

    // Without Nf3, Qh5 is legal along d1-h5.
    let open = createGame(standardRuleset);
    open = applySanMove(open, 'e4', standardRuleset);
    open = applySanMove(open, 'e5', standardRuleset);
    expect(() => applySanMove(open, 'Qh5', standardRuleset)).not.toThrow();
  });

  it('supports resign and draw by agreement', () => {
    const start = createGame(standardRuleset);
    expect(resign(start, 'w').status).toEqual({ status: 'resigned', winner: 'b' });
    expect(drawByAgreement(start).status).toEqual({
      status: 'draw',
      reason: 'agreement',
    });
    expect(formatFen(start)).toBe(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    );
  });
});
