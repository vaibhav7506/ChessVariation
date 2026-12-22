import { describe, expect, it } from 'vitest';
import {
  applySanMove,
  createGame,
  exportPgn,
  formatFen,
  importPgn,
  parseFen,
  standardRuleset,
  START_FEN,
} from '../src/index.js';

describe('FEN parsing and formatting', () => {
  it('round-trips valid FENs', () => {
    const fens = [
      START_FEN,
      'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
      '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
      'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
    ];
    for (const fen of fens) {
      expect(formatFen(parseFen(fen))).toBe(fen);
    }
  });

  it('rejects malformed FENs', () => {
    expect(() => parseFen('too few fields')).toThrow();
    expect(() => parseFen('8/8/8/8/8/8/8 w - - 0 1')).toThrow();
    expect(() => parseFen('8/8/8/8/8/8/8/9 w - - 0 1')).toThrow();
    expect(() => parseFen('8/8/8/8/8/8/8/4K3 w - - 0 1')).toThrow();
    expect(() => parseFen('4k3/8/8/8/8/8/8/4K3 x - - 0 1')).toThrow();
    expect(() => parseFen('4k3/8/8/8/8/8/8/4K3 w KK - 0 1')).toThrow();
    expect(() => parseFen('4k3/8/8/8/8/8/8/4K3 w - e4 0 1')).toThrow();
    expect(() => parseFen('4k3/8/8/8/8/8/8/4K3 w - - -1 1')).toThrow();
    expect(() => parseFen('4k3/8/8/8/8/8/8/4K3 w - - 0 0')).toThrow();
  });
});

describe('SAN disambiguation and PGN import/export', () => {
  it('disambiguates moves by file, rank, and both file+rank', () => {
    // 3 white queens: a1, a5, e1 all attacking e5 (also giving check to Kh8) -> Qa1 needs full "Qa1e5+"
    const fen = '7k/8/8/Q7/8/8/8/Q3Q2K w - - 0 1';
    const state = createGame(standardRuleset, { fen });
    const after = applySanMove(state, 'Qa1e5', standardRuleset);
    expect(after.history[0]?.san).toBe('Qa1e5+');

    const byRank = applySanMove(state, 'Q5e5', standardRuleset);
    expect(byRank.history[0]?.san).toBe('Q5e5+');

    const byFile = applySanMove(state, 'Qee5', standardRuleset);
    expect(byFile.history[0]?.san).toBe('Qee5+');
  });

  it('round-trips a full PGN with headers', () => {
    const pgn = `[Event "Test Match"]
[Site "Local"]
[Date "2026.12.22"]
[Round "1"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]

1. e4 e5 {King's pawn opening} 2. Qh5 (2. Nf3 Nc6) 2... Nc6 $1 3. Bc4 Nf6 ; threatening Qh5
4. Qxf7# 1-0
`;
    const imported = importPgn(pgn, standardRuleset);
    expect(imported.headers['White']).toBe('Alice');
    expect(imported.result).toBe('1-0');
    expect(imported.state.status).toEqual({ status: 'checkmate', winner: 'w' });
    expect(imported.state.history.map((h) => h.san)).toEqual([
      'e4',
      'e5',
      'Qh5',
      'Nc6',
      'Bc4',
      'Nf6',
      'Qxf7#',
    ]);

    const exported = exportPgn(imported.state, imported.headers);
    const reimported = importPgn(exported, standardRuleset);
    expect(formatFen(reimported.state)).toBe(formatFen(imported.state));
    expect(reimported.state.status).toEqual(imported.state.status);
  });

  it('imports and exports PGN starting from a custom FEN', () => {
    const startFen = '4k3/8/8/8/8/8/4R3/4K3 w - - 0 10';
    let s = createGame(standardRuleset, { fen: startFen });
    s = applySanMove(s, 'Kd2', standardRuleset);
    s = applySanMove(s, 'Kd7', standardRuleset);
    const pgn = exportPgn(s, { Event: 'Endgame' }, startFen);
    expect(pgn).toContain('[SetUp "1"]');
    expect(pgn).toContain(`[FEN "${startFen}"]`);
    const reimported = importPgn(pgn, standardRuleset);
    expect(formatFen(reimported.state)).toBe(formatFen(s));
  });
});
