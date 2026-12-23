import { describe, expect, it } from 'vitest';
import {
  createGame,
  findKingSquare,
  getLegalMoves,
  hiddenQueenRuleset,
  standardRuleset,
  tryApplyMove,
  type PieceId,
} from '../src/index.js';

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

const WHITE_PAWNS: readonly string[] = [
  'w-p-a2',
  'w-p-b2',
  'w-p-c2',
  'w-p-d2',
  'w-p-e2',
  'w-p-f2',
  'w-p-g2',
  'w-p-h2',
];
const BLACK_PAWNS: readonly string[] = [
  'b-p-a7',
  'b-p-b7',
  'b-p-c7',
  'b-p-d7',
  'b-p-e7',
  'b-p-f7',
  'b-p-g7',
  'b-p-h7',
];

function assertKingsIntact(
  board: ReturnType<typeof createGame>['board'],
  captured: ReturnType<typeof createGame>['capturedPieces'],
  label: string,
): void {
  if (findKingSquare(board, 'w') === -1 || findKingSquare(board, 'b') === -1) {
    throw new Error(`${label}: missing king on board`);
  }
  for (const piece of captured) {
    if (piece.role === 'k') {
      throw new Error(`${label}: king was captured`);
    }
  }
}

describe('1000-game seeded fuzz tests (king is never captured)', () => {
  it('never captures a king across 1,000 Standard chess games', () => {
    const rng = createRng(1337);
    const numGames = 1000;
    const maxPlies = 40;
    let totalPlies = 0;

    for (let g = 0; g < numGames; g++) {
      let state = createGame(standardRuleset);

      for (let ply = 0; ply < maxPlies; ply++) {
        if (state.status.status !== 'ongoing') break;
        const moves = getLegalMoves(state, standardRuleset);
        for (const m of moves) {
          if (m.capturedRole === 'k') {
            throw new Error(`Standard game ${g} ply ${ply}: king capture generated`);
          }
        }
        const move = moves[Math.floor(rng() * moves.length)];
        if (move === undefined) break;

        const res = tryApplyMove(state, move, standardRuleset);
        if (!res.ok) {
          throw new Error(`Standard game ${g} ply ${ply}: rejected legal move`);
        }
        state = res.state;
        assertKingsIntact(state.board, state.capturedPieces, `Standard g=${g} ply=${ply}`);
        totalPlies++;
      }
    }

    expect(totalPlies).toBeGreaterThan(20_000);
  }, 180_000);

  it('never captures a king and cleanly rejects/reveals self-checks across 1,000 Hidden Queen games', () => {
    const rng = createRng(9001);
    const numGames = 1000;
    const maxPlies = 40;
    let totalPlies = 0;
    let rejectionsObserved = 0;

    for (let g = 0; g < numGames; g++) {
      const wPick = WHITE_PAWNS[Math.floor(rng() * WHITE_PAWNS.length)] ?? 'w-p-e2';
      const bPick = BLACK_PAWNS[Math.floor(rng() * BLACK_PAWNS.length)] ?? 'b-p-e7';
      let state = createGame(hiddenQueenRuleset, {
        setupConfig: {
          whiteSecretPieceId: wPick as PieceId,
          blackSecretPieceId: bPick as PieceId,
        },
      });

      for (let ply = 0; ply < maxPlies; ply++) {
        if (state.status.status !== 'ongoing') break;
        const moves = getLegalMoves(state, hiddenQueenRuleset);
        for (const m of moves) {
          if (m.capturedRole === 'k') {
            throw new Error(`Hidden Queen game ${g} ply ${ply}: king capture generated`);
          }
        }
        if (moves.length === 0) break;

        const move = moves[Math.floor(rng() * moves.length)];
        if (move === undefined) break;

        const res = tryApplyMove(state, move, hiddenQueenRuleset);
        if (!res.ok) {
          if (res.reason !== 'hidden-queen-check' || res.revealedPieceId === undefined) {
            throw new Error(`Hidden Queen game ${g} ply ${ply}: unexpected rejection ${res.reason}`);
          }
          if (res.state.turn !== state.turn || res.state.history.length !== state.history.length) {
            throw new Error(`Hidden Queen game ${g} ply ${ply}: rejection mutated turn/history`);
          }
          rejectionsObserved++;
          state = res.state;
        } else {
          state = res.state;
          totalPlies++;
        }

        assertKingsIntact(state.board, state.capturedPieces, `HQ g=${g} ply=${ply}`);
      }
    }

    expect(totalPlies).toBeGreaterThan(20_000);
    expect(rejectionsObserved).toBeGreaterThan(0);
  }, 180_000);
});
