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
  getCandidateEnemyPawns,
  hiddenQueenRuleset,
  pickBotSecretPawn,
  project,
  reviewHiddenQueenGame,
  reviewStandardGame,
  searchBestMove,
  searchHiddenQueenFromView,
  standardRuleset,
  START_FEN,
} from '../src/index.js';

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
