import { describe, expect, it } from 'vitest';
import {
  algebraicToSquare,
  applyMove,
  applySanMove,
  asPieceId,
  averageAccuracy,
  classifyMoveByWinProbLoss,
  cpToWinProb,
  createGame,
  estimateSingleGameElo,
  evaluateRootMoves,
  getCandidateEnemyPawns,
  hiddenQueenRuleset,
  lookupMagnusBookMove,
  MAGNUS_BOOK_META,
  pickBotSecretPawn,
  project,
  reviewHiddenQueenGame,
  reviewStandardGame,
  searchBestMove,
  searchHiddenQueenFromView,
  standardRuleset,
  START_FEN,
} from '../src/index.js';
import { FastPosition } from '../src/search/fastBoard.js';

describe('search engine & evaluation', () => {
  it('finds forced mate in 1', () => {
    // Scholar's mate setup: Qf7# wins immediately
    let s = createGame(standardRuleset);
    for (const san of ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6']) {
      s = applySanMove(s, san, standardRuleset);
    }
    const res = searchBestMove(s, standardRuleset, {
      maxDepth: 2,
      timeLimitMs: 1000,
    });
    expect(res.bestMoveUci).toBe('h5f7');
    expect(res.scoreCp).toBeGreaterThan(25_000);
  });

  it('captures an undefended hanging queen', () => {
    const fen = '4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1';
    const s = createGame(standardRuleset, { fen });
    const res = searchBestMove(s, standardRuleset, {
      maxDepth: 2,
      timeLimitMs: 800,
    });
    expect(res.bestMoveUci).toBe('d2d5');
  });

  it('respects shouldCancel callback', () => {
    const s = createGame(standardRuleset);
    let calls = 0;
    const res = searchBestMove(s, standardRuleset, {
      maxDepth: 5,
      timeLimitMs: 5000,
      useBook: false,
      shouldCancel: () => {
        calls++;
        return calls >= 2;
      },
    });
    expect(res.timedOut).toBe(true);
  });
});

describe('Hidden Queen determinized bot (PlayerView only)', () => {
  it('enumerates candidate enemy pawns and picks a legal move using only PlayerView', () => {
    const s = createGame(hiddenQueenRuleset, {
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-d7'),
      },
    });
    const view = project(s, 'w', hiddenQueenRuleset);
    const candidates = getCandidateEnemyPawns(view, 'b');
    expect(candidates).toHaveLength(8);

    const botResult = searchHiddenQueenFromView(view, {
      maxDepth: 1,
      sampleCount: 3,
      timeLimitMs: 800,
      seed: 123,
    });
    expect(botResult.bestMove).not.toBeNull();
    expect(botResult.sampleCount).toBe(3);
    expect(botResult.candidateCount).toBe(8);

    // @ts-expect-error Determinized bot must NEVER accept FullState
    searchHiddenQueenFromView(s, { maxDepth: 1 });
  });

  it('bot secret pawn picker always selects a valid pawn of the requested color', () => {
    const s = createGame(standardRuleset);
    const pick = pickBotSecretPawn(s.board, 'b', 42);
    expect(pick.startsWith('b-p-')).toBe(true);
  });

  it('loads Hidden Queen secret pawn squares into FastPosition and escapes revealed discovered checks', () => {
    const s = createGame(hiddenQueenRuleset, {
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-d7'),
      },
    });
    const fp = new FastPosition();
    fp.loadFromFullState(s, true);
    expect(fp.wSecretSq).toBe(algebraicToSquare('e2'));
    expect(fp.bSecretSq).toBe(algebraicToSquare('d7'));

    // White's secret e2 pawn reveals as a queen giving discovered check when Be4 moves away.
    let disc = createGame(hiddenQueenRuleset, {
      fen: '4k3/p7/8/8/4B3/8/4P3/4K3 w - - 0 1',
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-a7'),
      },
    });
    disc = applyMove(
      disc,
      { from: algebraicToSquare('e4'), to: algebraicToSquare('d5') },
      hiddenQueenRuleset,
    );
    expect(disc.variantState.revealed.w).toBe(true);
    expect(disc.board[algebraicToSquare('e2')]?.role).toBe('q');

    const fpAfter = new FastPosition();
    fpAfter.loadFromFullState(disc, true);
    expect(fpAfter.wSecretSq).toBe(-1);

    const botView = project(disc, 'b', hiddenQueenRuleset);
    const res = searchHiddenQueenFromView(botView, {
      maxDepth: 2,
      timeLimitMs: 400,
      sampleCount: 1,
    });
    expect(res.bestMoveUci).not.toBeNull();
    // Black can either step off the e-file or brilliantly reveal its own secret a7 pawn to block with Qa7-e7.
    expect(['e8d8', 'e8f8', 'e8d7', 'e8f7', 'a7e7']).toContain(res.bestMoveUci);
  });

  it('never marks PVS fail-low blunders as exact ties and evaluates HQ candidates with full windows', () => {
    let m = createGame(hiddenQueenRuleset, {
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-d7'),
      },
    });
    for (const [f, t] of [
      ['e2', 'e4'],
      ['c7', 'c5'],
      ['g1', 'f3'],
      ['b8', 'c6'],
      ['d2', 'd4'],
      ['c5', 'd4'],
      ['f3', 'd4'],
      ['e7', 'e6'],
      ['b1', 'c3'],
      ['g8', 'f6'],
    ] as const) {
      m = applyMove(
        m,
        { from: algebraicToSquare(f), to: algebraicToSquare(t) },
        hiddenQueenRuleset,
      );
    }

    const r = searchBestMove(m, hiddenQueenRuleset, {
      maxDepth: 4,
      timeLimitMs: 1200,
    });
    const e4e6 = r.rootScores.find((sm) => sm.uci === 'e4e6');
    // Fail-low bound must never masquerade as an exact best score.
    if (e4e6 !== undefined) {
      expect(e4e6.exact).toBe(false);
    }

    const exactCheck = evaluateRootMoves(m, hiddenQueenRuleset, ['e4e6', 'd4c6'], {
      maxDepth: 4,
      timeLimitMs: 1000,
    });
    const exactE4E6 = exactCheck.scores.find((s) => s.uci === 'e4e6');
    expect(exactE4E6?.exact).toBe(true);
    expect(exactE4E6?.scoreCp ?? 0).toBeLessThan(-200);
  });
});

describe('win-probability, accuracy, and game review', () => {
  it('computes monotonic win probability and move classifications', () => {
    expect(cpToWinProb(0)).toBeCloseTo(50, 1);
    expect(cpToWinProb(300)).toBeGreaterThan(cpToWinProb(0));
    expect(cpToWinProb(-300)).toBeLessThan(cpToWinProb(0));
    expect(classifyMoveByWinProbLoss(0, true)).toBe('best');
    expect(classifyMoveByWinProbLoss(4, false)).toBe('good');
    expect(classifyMoveByWinProbLoss(8, false)).toBe('inaccuracy');
    expect(classifyMoveByWinProbLoss(15, false)).toBe('mistake');
    expect(classifyMoveByWinProbLoss(25, false)).toBe('blunder');
    expect(averageAccuracy([0, 0, 0])).toBe(100);
    expect(averageAccuracy([30, 25])).toBeLessThan(60);
  });

  it('estimates single-game Elo with range and minimum-moves guard', () => {
    const tooShort = estimateSingleGameElo({
      moves: [{ color: 'w', evalAfterWhiteCp: 30, winProbLoss: 0 }],
      playerColor: 'w',
      outcome: 'win',
      opponentElo: 1800,
    });
    expect(tooShort.sufficientMoves).toBe(false);
    expect(tooShort.elo).toBeNull();

    const strongMoves: { color: 'w' | 'b'; evalAfterWhiteCp: number; winProbLoss: number }[] =
      Array.from({ length: 24 }, (_, idx) => ({
        color: idx % 2 === 0 ? 'w' : 'b',
        evalAfterWhiteCp: 25 + idx * 10,
        winProbLoss: 0.5,
      }));
    const weakMoves: { color: 'w' | 'b'; evalAfterWhiteCp: number; winProbLoss: number }[] =
      Array.from({ length: 24 }, (_, idx) => ({
        color: idx % 2 === 0 ? 'w' : 'b',
        evalAfterWhiteCp: idx % 2 === 0 ? -150 * Math.ceil((idx + 1) / 2) : -150 * Math.ceil(idx / 2),
        winProbLoss: 18,
      }));

    const strongEst = estimateSingleGameElo({
      moves: strongMoves,
      playerColor: 'w',
      outcome: 'win',
      opponentElo: 1800,
    });
    const weakEst = estimateSingleGameElo({
      moves: weakMoves,
      playerColor: 'w',
      outcome: 'loss',
      opponentElo: 1800,
    });

    expect(strongEst.sufficientMoves).toBe(true);
    expect(weakEst.sufficientMoves).toBe(true);
    expect(strongEst.elo ?? 0).toBeGreaterThanOrEqual(2000);
    expect(weakEst.elo ?? 0).toBeLessThan(1000);
    expect(strongEst.elo ?? 0).toBeGreaterThan((weakEst.elo ?? 0) + 1000);
    expect(strongEst.low ?? 0).toBeLessThan(strongEst.elo ?? 0);
    expect(strongEst.high ?? 0).toBeGreaterThan(strongEst.elo ?? 0);
    expect(strongEst.tier).not.toBeNull();

    // Early blunder followed by 10 garbage-time moves at -1000 must NOT inflate ACPL to ~2100.
    const dilutedMoves = Array.from({ length: 32 }, (_, idx) => {
      const isW = idx % 2 === 0;
      const moveNum = Math.floor(idx / 2);
      const before = moveNum < 4 ? 0 : moveNum === 4 ? 0 : -1000;
      const after = moveNum < 4 ? -90 : moveNum === 4 ? -1000 : -1000;
      return {
        color: isW ? ('w' as const) : ('b' as const),
        evalAfterWhiteCp: after,
        evalBeforeMoverCp: isW ? before : -before,
        evalAfterMoverCp: isW ? after : -after,
        cpLoss: moveNum < 4 ? 90 : moveNum === 4 ? 600 : 0,
        winProbLoss: moveNum < 4 ? 11 : moveNum === 4 ? 48 : 0,
      };
    });
    const blunderEst = estimateSingleGameElo({
      moves: dilutedMoves,
      playerColor: 'w',
      outcome: 'loss',
    });
    expect(blunderEst.sufficientMoves).toBe(true);
    expect(blunderEst.analyzedMovesCount).toBe(5);
    expect(blunderEst.elo ?? 9999).toBeLessThan(1000);

    // Club-level game (~65 cp loss, ~9% wpLoss) lands around 1000-1600, not 1700-2100.
    const clubMoves = Array.from({ length: 24 }, (_, idx) => ({
      color: idx % 2 === 0 ? ('w' as const) : ('b' as const),
      evalAfterWhiteCp: 0,
      evalBeforeMoverCp: 20,
      evalAfterMoverCp: -45,
      cpLoss: 65,
      winProbLoss: 7.5,
      classification: idx % 6 === 0 ? ('mistake' as const) : ('inaccuracy' as const),
    }));
    const clubEst = estimateSingleGameElo({
      moves: clubMoves,
      playerColor: 'w',
      outcome: 'draw',
    });
    expect(clubEst.elo ?? 0).toBeGreaterThanOrEqual(1000);
    expect(clubEst.elo ?? 9999).toBeLessThanOrEqual(1600);
    expect(clubEst.mistakes).toBe(4);
    expect(clubEst.inaccuracies).toBe(8);
  });

  it('reviews a standard game with eval curve, accuracy, and depth', () => {
    let s = createGame(standardRuleset);
    for (const san of ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#']) {
      s = applySanMove(s, san, standardRuleset);
    }
    const report = reviewStandardGame(s.history, START_FEN, {
      depth: 1,
      timePerPlyMs: 300,
    });
    expect(report.rulesetId).toBe('standard');
    expect(report.searchDepth).toBe(1);
    expect(report.moves).toHaveLength(7);
    expect(report.accuracy.w).toBeGreaterThan(report.accuracy.b);
    expect(report.moves[6]?.evalAfterWhiteCp).toBeGreaterThan(25_000);
    expect(report.moves[0]?.evalBeforeMoverCp).toBeDefined();
    expect(report.moves[0]?.evalAfterMoverCp).toBeDefined();
    expect(report.moves[0]?.cpLoss).toBeGreaterThanOrEqual(0);
  });

  it('reviews a Hidden Queen game with belief vs truth evals and reveal/secret notes', () => {
    const setupConfig = {
      whiteSecretPieceId: asPieceId('w-p-e2'),
      blackSecretPieceId: asPieceId('b-p-d7'),
    };
    let s = createGame(hiddenQueenRuleset, { setupConfig });
    s = applyMove(
      s,
      { from: algebraicToSquare('e2'), to: algebraicToSquare('e5') },
      hiddenQueenRuleset,
    );
    s = applyMove(
      s,
      { from: algebraicToSquare('b8'), to: algebraicToSquare('c6') },
      hiddenQueenRuleset,
    );

    const report = reviewHiddenQueenGame(s.history, setupConfig, START_FEN, {
      depth: 1,
      timePerPlyMs: 300,
      sampleCount: 2,
    });
    expect(report.rulesetId).toBe('hidden-queen');
    expect(report.moves).toHaveLength(2);
    expect(report.moves[0]?.revealedOnThisMove).toBe(true);
    expect(report.moves[0]?.beliefEvalAfterWhiteCp).toBeDefined();
    expect(report.secretNotes).toHaveLength(2);
    expect(report.revealTimingNotes).toHaveLength(2);
  });
});

describe('Magnus Carlsen opening book', () => {
  it('hits the starting position deterministically and respects useBook: false', () => {
    expect(MAGNUS_BOOK_META.gamesAnalyzed).toBeGreaterThanOrEqual(1000);
    expect(MAGNUS_BOOK_META.positions).toBeGreaterThan(500);

    const s = createGame(standardRuleset);
    const hit = lookupMagnusBookMove(s, () => 0);
    expect(hit).not.toBeNull();
    expect(hit?.games).toBeGreaterThan(0);

    const withBook = searchBestMove(s, standardRuleset, {
      maxDepth: 4,
      timeLimitMs: 500,
    });
    expect(withBook.depth).toBe(0);
    expect(withBook.bestMoveUci).not.toBeNull();

    const withoutBook = searchBestMove(s, standardRuleset, {
      maxDepth: 2,
      timeLimitMs: 500,
      useBook: false,
    });
    expect(withoutBook.depth).toBe(2);
  });

  it('never triggers opening book in Hidden Queen mode', () => {
    const s = createGame(hiddenQueenRuleset, {
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-d7'),
      },
    });
    const res = searchBestMove(s, hiddenQueenRuleset, {
      maxDepth: 2,
      timeLimitMs: 500,
    });
    expect(res.depth).toBe(2);
  });
});
