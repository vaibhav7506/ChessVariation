import {
  fileOfDims,
  MAX_BOARD_DIM,
  squareCountOf,
  type BoardDims,
} from './boardDims.js';
import type { CastlingRights, Color, Piece, PieceRole, Square } from './types.js';

const MASK_64 = (1n << 64n) - 1n;
const MAX_SQUARES = MAX_BOARD_DIM * MAX_BOARD_DIM; // 144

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

// Separate deterministic seed so Standard/Hidden Queen Zobrist keys are untouched.
const nextRand = createSplitMix64(0x637573746f6d5f62n); // "custom_b"

const VAR_PIECE_KEYS: readonly (readonly bigint[])[] = Array.from(
  { length: 12 },
  () => Array.from({ length: MAX_SQUARES }, () => nextRand()),
);
const VAR_SIDE_KEY = nextRand();
const VAR_CASTLE_KEYS: readonly bigint[] = Array.from({ length: 16 }, () => nextRand());
const VAR_EP_FILE_KEYS: readonly bigint[] = Array.from(
  { length: MAX_BOARD_DIM },
  () => nextRand(),
);
const VAR_WIDTH_KEYS: readonly bigint[] = Array.from(
  { length: MAX_BOARD_DIM + 1 },
  () => nextRand(),
);
const VAR_HEIGHT_KEYS: readonly bigint[] = Array.from(
  { length: MAX_BOARD_DIM + 1 },
  () => nextRand(),
);

function castlingBitmask(castling: CastlingRights): number {
  return (
    (castling.wK ? 1 : 0) |
    (castling.wQ ? 2 : 0) |
    (castling.bK ? 4 : 0) |
    (castling.bQ ? 8 : 0)
  );
}

/**
 * Computes a deterministic 64-bit Zobrist hash for a variable-size board (4..12 x 4..12).
 * Mixes board dimensions, piece placement, turn, castling rights, and effective EP file.
 */
export function computeVariablePositionKey(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  turn: Color,
  castling: CastlingRights,
  effectiveEnPassantSquare: Square | null,
): bigint {
  let key = (VAR_WIDTH_KEYS[dims.width] ?? 0n) ^ (VAR_HEIGHT_KEYS[dims.height] ?? 0n);
  const count = squareCountOf(dims);
  for (let sq = 0; sq < count; sq++) {
    const piece = board[sq];
    if (piece !== null && piece !== undefined) {
      const sqKey = VAR_PIECE_KEYS[pieceIndex(piece.color, piece.role)]?.[sq];
      if (sqKey !== undefined) {
        key ^= sqKey;
      }
    }
  }
  if (turn === 'b') {
    key ^= VAR_SIDE_KEY;
  }
  const cKey = VAR_CASTLE_KEYS[castlingBitmask(castling)];
  if (cKey !== undefined) {
    key ^= cKey;
  }
  if (effectiveEnPassantSquare !== null) {
    const epKey = VAR_EP_FILE_KEYS[fileOfDims(effectiveEnPassantSquare, dims)];
    if (epKey !== undefined) {
      key ^= epKey;
    }
  }
  return key;
}
