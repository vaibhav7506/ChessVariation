import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import {
  applyMove,
  createGame,
  formatFen,
  formatUci,
  getEffectiveEnPassantSquare,
  getLegalMoves,
  isInCheck,
  standardRuleset,
  START_FEN,
} from '../src/index.js';

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * chess.js 1.x emits '-' for the en passant FEN field when no legal EP capture
 * exists; our engine preserves standard FEN (double-push target square).
 */
function normalizeFenForChessJs(
  state: ReturnType<typeof createGame>,
): string {
  const effEp = getEffectiveEnPassantSquare(
    state.board,
    state.turn,
    state.enPassantSquare,
  );
  return formatFen({ ...state, enPassantSquare: effEp });
}

function chessJsUciMoves(chess: Chess): string[] {
  return chess
    .moves({ verbose: true })
    .map((m) => `${m.from}${m.to}${m.promotion ?? ''}`)
    .sort();
}

describe('chess.js cross-check (test-only reference)', () => {
  it('matches legal moves and state across tricky FENs', () => {
    const fens = [
      START_FEN,
      'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
      '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
      'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
      'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
      'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
      '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1',
      '8/8/8/R2pPk1K/8/8/8/8 w - d6 0 1',
      '8/8/8/8/k1pP2R1/8/8/4K3 b - d3 0 1',
    ];

    for (const fen of fens) {
      const ours = createGame(standardRuleset, { fen });
      const ref = new Chess(fen);
      const ourMoves = getLegalMoves(ours, standardRuleset).map(formatUci).sort();
      const refMoves = chessJsUciMoves(ref);
      expect(ourMoves).toEqual(refMoves);
      expect(isInCheck(ours.board, ours.turn)).toBe(ref.inCheck());
    }
  });

  it('matches legal moves, SAN, check, and game-over states across random playouts', () => {
    const rng = createRng(42);
    const numGames = 10;
    const maxPlies = 80;

    for (let g = 0; g < numGames; g++) {
      let ours = createGame(standardRuleset);
      const ref = new Chess();

      for (let ply = 0; ply < maxPlies; ply++) {
        const ourMoves = getLegalMoves(ours, standardRuleset);
        const ourUcis = ourMoves.map(formatUci).sort();
        const refMoves = ref.moves({ verbose: true });
        const refUcis = refMoves
          .map((m) => `${m.from}${m.to}${m.promotion ?? ''}`)
          .sort();

        expect(normalizeFenForChessJs(ours)).toBe(ref.fen());
        expect(isInCheck(ours.board, ours.turn)).toBe(ref.inCheck());

        if (ref.isGameOver()) {
          if (ref.isCheckmate()) {
            expect(ours.status.status).toBe('checkmate');
          } else if (ref.isStalemate()) {
            expect(ours.status).toEqual({ status: 'draw', reason: 'stalemate' });
          } else if (ref.isThreefoldRepetition()) {
            expect(ours.status).toEqual({
              status: 'draw',
              reason: 'threefold-repetition',
            });
          } else if (ref.isInsufficientMaterial()) {
            expect(ours.status).toEqual({
              status: 'draw',
              reason: 'insufficient-material',
            });
          } else if (ref.isDrawByFiftyMoves()) {
            expect(ours.status).toEqual({ status: 'draw', reason: 'fifty-move' });
          }
          break;
        }

        // Only compare full move lists while game is ongoing in our engine too.
        if (ours.status.status !== 'ongoing') {
          break;
        }
        expect(ourUcis).toEqual(refUcis);

        const idx = Math.floor(rng() * ourMoves.length);
        const chosen = ourMoves[idx];
        if (chosen === undefined) {
          throw new Error('Unexpected missing random move');
        }
        const chosenUci = formatUci(chosen);
        const refMatch = refMoves.find(
          (m) => `${m.from}${m.to}${m.promotion ?? ''}` === chosenUci,
        );
        if (refMatch === undefined) {
          throw new Error(`Reference chess.js missing move ${chosenUci}`);
        }

        ours = applyMove(ours, chosen, standardRuleset);
        ref.move(refMatch);

        const lastRecord = ours.history[ours.history.length - 1];
        expect(lastRecord?.san).toBe(refMatch.san);
      }
    }
  }, 30_000);
});
