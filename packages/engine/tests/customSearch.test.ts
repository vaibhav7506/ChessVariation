import { describe, expect, it } from 'vitest';
import {
  applyVariableMove,
  createGameFromCustomSetup,
  createVariableGameFromFen,
  CUSTOM_SETUP_PRESETS,
  evaluateVariableCpWhite,
  getVariableLegalMoves,
  reviewCustomGame,
  searchCustomBestMove,
} from '../src/index.js';

describe('Custom generic eval, capped search & relative review (C4)', () => {
  it('evaluates material, pawn advancement, and centralization generically without 8x8 PST', () => {
    const equal6 = createVariableGameFromFen('2k3/6/6/6/6/2K3 w - - 0 1');
    expect(evaluateVariableCpWhite(equal6)).toBe(0);

    // Extra queen gives a strong positive relative evaluation
    const upQueen = createVariableGameFromFen('2k3/6/6/6/3Q2/2K3 w - - 0 1');
    expect(evaluateVariableCpWhite(upQueen)).toBeGreaterThan(850);

    // Advanced pawn scores higher than home-row pawn on a 10x10 board
    const backPawn = createVariableGameFromFen('4k5/10/10/10/10/10/10/10/P9/4K5 w - - 0 1');
    const advPawn = createVariableGameFromFen('4k5/10/P9/10/10/10/10/10/10/4K5 w - - 0 1');
    expect(evaluateVariableCpWhite(advPawn)).toBeGreaterThan(evaluateVariableCpWhite(backPawn));

    // Central knight scores higher than corner knight on a 10x10 board (add pawns so not K+N vs K draw)
    const cornerN = createVariableGameFromFen('4k5/10/p9/10/10/10/10/P9/10/N3K5 w - - 0 1');
    const centerN = createVariableGameFromFen('4k5/10/p9/10/10/4N5/10/P9/10/4K5 w - - 0 1');
    expect(evaluateVariableCpWhite(centerN)).toBeGreaterThan(evaluateVariableCpWhite(cornerN));
  });

  it('clamps search depth to 1..12 and returns a legal move on large boards under node/time caps', () => {
    const preset40 = CUSTOM_SETUP_PRESETS.find((p) => p.presetId === 'queen-rooks-vs-40-pawns');
    expect(preset40).toBeDefined();
    if (preset40 === undefined) return;

    const state = createGameFromCustomSetup(preset40);
    const legal = getVariableLegalMoves(state);
    const res = searchCustomBestMove(state, {
      maxDepth: 20, // must clamp to 12
      maxNodes: 2500,
      timeLimitMs: 500,
    });
    expect(res.bestMove).not.toBeNull();
    expect(res.depth).toBeLessThanOrEqual(12);
    expect(res.nodes).toBeLessThanOrEqual(3600);
    if (res.bestMove !== null) {
      expect(legal.some((m) => m.from === res.bestMove?.from && m.to === res.bestMove.to)).toBe(true);
    }
  });

  it('finds a mate in 1 and wins a hanging queen with quiescence on a 6x6 board', () => {
    // Forced undefended queen capture
    const pos = createVariableGameFromFen('2k3/6/2q3/6/2R3/2K3 w - - 0 1');
    const res = searchCustomBestMove(pos, { maxDepth: 3 });
    expect(res.bestMoveUci).toBe('c2c4');

    // Back-rank mate in 1 on 6x6: White Ra1->a6# vs Black Kf6 with pawns blocking f5/e5
    const matePos = createVariableGameFromFen('5k/4pp/6/6/6/R4K w - - 0 1');
    const mateRes = searchCustomBestMove(matePos, { maxDepth: 2 });
    expect(mateRes.bestMoveUci).toBe('a1a6');
    expect(mateRes.relativeEvalCpWhite).toBeGreaterThan(20_000);
  });

  it('reviews a short custom game with relative evals and no standard accuracy claim', () => {
    const preset6 = CUSTOM_SETUP_PRESETS.find((p) => p.presetId === 'small-6x6-skirmish');
    expect(preset6).toBeDefined();
    if (preset6 === undefined) return;

    let s = createGameFromCustomSetup(preset6);
    const ucis: string[] = [];
    for (let i = 0; i < 4; i++) {
      const m = getVariableLegalMoves(s)[0];
      if (m === undefined) break;
      s = applyVariableMove(s, m);
      ucis.push(s.history[s.history.length - 1]?.uci ?? '');
    }

    const report = reviewCustomGame(preset6, ucis, { maxDepth: 1 });
    expect(report.moves.length).toBe(4);
    expect(report.searchDepth).toBe(1);
    expect(report.note).toMatch(/Relative evaluation/i);
    expect(report.note).toMatch(/accuracy/i);
  });
});
