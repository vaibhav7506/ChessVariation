import { describe, expect, it } from 'vitest';
import {
  createGame,
  perft,
  perftDivide,
  standardRuleset,
  START_FEN,
} from '../src/index.js';

describe('perft validation (standard chess)', () => {
  it('start position depths 1-4 match exact reference counts', () => {
    const state = createGame(standardRuleset, { fen: START_FEN });
    expect(perft(state, 1, standardRuleset)).toBe(20);
    expect(perft(state, 2, standardRuleset)).toBe(400);
    expect(perft(state, 3, standardRuleset)).toBe(8902);
    expect(perft(state, 4, standardRuleset)).toBe(197281);
  });

  it('Kiwipete (Position 2) depths 1-3', () => {
    const fen = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
    const state = createGame(standardRuleset, { fen });
    expect(perft(state, 1, standardRuleset)).toBe(48);
    expect(perft(state, 2, standardRuleset)).toBe(2039);
    expect(perft(state, 3, standardRuleset)).toBe(97862);
  });

  it('Position 3 (en passant and pins) depths 1-4', () => {
    const fen = '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1';
    const state = createGame(standardRuleset, { fen });
    expect(perft(state, 1, standardRuleset)).toBe(14);
    expect(perft(state, 2, standardRuleset)).toBe(191);
    expect(perft(state, 3, standardRuleset)).toBe(2812);
    expect(perft(state, 4, standardRuleset)).toBe(43238);
  });

  it('Position 4 (promotions, checks, castling rights) depths 1-3', () => {
    const fen = 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1';
    const state = createGame(standardRuleset, { fen });
    expect(perft(state, 1, standardRuleset)).toBe(6);
    expect(perft(state, 2, standardRuleset)).toBe(264);
    expect(perft(state, 3, standardRuleset)).toBe(9467);
  });

  it('Position 5 (TalkChess tricky position) depths 1-3', () => {
    const fen = 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8';
    const state = createGame(standardRuleset, { fen });
    expect(perft(state, 1, standardRuleset)).toBe(44);
    expect(perft(state, 2, standardRuleset)).toBe(1486);
    expect(perft(state, 3, standardRuleset)).toBe(62379);
  });

  it('Position 6 (symmetric middlegame) depths 1-3', () => {
    const fen = 'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10';
    const state = createGame(standardRuleset, { fen });
    expect(perft(state, 1, standardRuleset)).toBe(46);
    expect(perft(state, 2, standardRuleset)).toBe(2079);
    expect(perft(state, 3, standardRuleset)).toBe(89890);
  });

  it('perftDivide sums to perft at the same depth', () => {
    const state = createGame(standardRuleset, { fen: START_FEN });
    const divided = perftDivide(state, 3, standardRuleset);
    let sum = 0;
    for (const count of divided.values()) {
      sum += count;
    }
    expect(divided.size).toBe(20);
    expect(sum).toBe(8902);
  });
});
