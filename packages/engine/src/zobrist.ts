import { fileOf, SQUARE_COUNT } from './coords.js';
import type { CastlingRights, Color, Piece, PieceRole, Square } from './types.js';

const MASK_64 = (1n << 64n) - 1n;

/**
 * Deterministic 64-bit SplitMix64 PRNG so Zobrist hashes match across all
 * runtimes (Node, browsers, Web Workers).
 */
function createSplitMix64(seed: bigint): () => bigint {
  let state = seed & MASK_64;
  return () => {
    state = (state + 0x9e3779b97f4a7c15n) & MASK_64;
    let z = state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK_64;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK_64;
    return (z ^ (z >> 31n)) & MASK_64;
  };
}

const ROLE_INDEX: Record<PieceRole, number> = {
  p: 0,
  n: 1,
  b: 2,
  r: 3,
  q: 4,
  k: 5,
};

function pieceIndex(color: Color, role: PieceRole): number {
  return (color === 'w' ? 0 : 6) + ROLE_INDEX[role];
}

const nextRand = createSplitMix64(0x68696464656e5f71n); // "hidden_q"

const PIECE_KEYS: readonly (readonly bigint[])[] = Array.from({ length: 12 }, () =>
  Array.from({ length: SQUARE_COUNT }, () => nextRand()),
);

const SIDE_TO_MOVE_KEY = nextRand();

const CASTLING_KEYS: readonly bigint[] = Array.from({ length: 16 }, () => nextRand());

const EN_PASSANT_FILE_KEYS: readonly bigint[] = Array.from({ length: 8 }, () => nextRand());

function castlingBitmask(castling: CastlingRights): number {
  return (
    (castling.wK ? 1 : 0) |
    (castling.wQ ? 2 : 0) |
    (castling.bK ? 4 : 0) |
    (castling.bQ ? 8 : 0)
  );
}

/**
 * Computes the Zobrist hash of the public position state.
 * Callers should pass `effectiveEnPassantSquare` (non-null only when a legal
 * en passant capture actually exists) for strict FIDE repetition semantics.
 */
export function computePositionKey(
  board: readonly (Piece | null)[],
  turn: Color,
  castling: CastlingRights,
  effectiveEnPassantSquare: Square | null,
): bigint {
  let key = 0n;
  for (let sq = 0; sq < SQUARE_COUNT; sq++) {
    const piece = board[sq];
    if (piece !== null && piece !== undefined) {
      const pIdx = pieceIndex(piece.color, piece.role);
      const row = PIECE_KEYS[pIdx];
      const sqKey = row?.[sq];
      if (sqKey !== undefined) {
        key ^= sqKey;
      }
    }
  }
  if (turn === 'b') {
    key ^= SIDE_TO_MOVE_KEY;
  }
  const cKey = CASTLING_KEYS[castlingBitmask(castling)];
  if (cKey !== undefined) {
    key ^= cKey;
  }
  if (effectiveEnPassantSquare !== null) {
    const epKey = EN_PASSANT_FILE_KEYS[fileOf(effectiveEnPassantSquare)];
    if (epKey !== undefined) {
      key ^= epKey;
    }
  }
  return key;
}
