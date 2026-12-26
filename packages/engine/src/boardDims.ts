import { pieceSymbol, START_FEN } from './coords.js';
import {
  asPieceId,
  type CastlingRights,
  type Color,
  type Move,
  type Piece,
  type PieceRole,
  type PromotionRole,
  type Square,
} from './types.js';

export const MIN_BOARD_DIM = 4;
export const MAX_BOARD_DIM = 12;

export interface BoardDims {
  readonly width: number;
  readonly height: number;
}

export const DEFAULT_BOARD_DIMS: BoardDims = { width: 8, height: 8 };

export const VAR_FILES = [
  'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l',
] as const;

export const VAR_RANKS = [
  '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12',
] as const;

export function isValidBoardDims(dims: BoardDims): boolean {
  return (
    Number.isInteger(dims.width) &&
    Number.isInteger(dims.height) &&
    dims.width >= MIN_BOARD_DIM &&
    dims.width <= MAX_BOARD_DIM &&
    dims.height >= MIN_BOARD_DIM &&
    dims.height <= MAX_BOARD_DIM
  );
}

export function assertValidBoardDims(dims: BoardDims): void {
  if (!isValidBoardDims(dims)) {
    throw new RangeError(
      `Invalid board dimensions ${dims.width}x${dims.height}: each must be an integer in ${MIN_BOARD_DIM}..${MAX_BOARD_DIM}`,
    );
  }
}

export function squareCountOf(dims: BoardDims): number {
  return dims.width * dims.height;
}

export function makeSquareDims(file: number, rank: number, dims: BoardDims): Square {
  return rank * dims.width + file;
}

export function fileOfDims(sq: Square, dims: BoardDims): number {
  return sq % dims.width;
}

export function rankOfDims(sq: Square, dims: BoardDims): number {
  return Math.floor(sq / dims.width);
}

export function isOnBoardDims(file: number, rank: number, dims: BoardDims): boolean {
  return file >= 0 && file < dims.width && rank >= 0 && rank < dims.height;
}

export function isValidSquareDims(sq: number, dims: BoardDims): sq is Square {
  return Number.isInteger(sq) && sq >= 0 && sq < dims.width * dims.height;
}

export function isLightSquareDims(sq: Square, dims: BoardDims): boolean {
  return ((fileOfDims(sq, dims) + rankOfDims(sq, dims)) & 1) === 1;
}

export function squareToAlgebraicDims(sq: Square, dims: BoardDims): string {
  const file = VAR_FILES[fileOfDims(sq, dims)];
  const rank = VAR_RANKS[rankOfDims(sq, dims)];
  if (file === undefined || rank === undefined) {
    throw new RangeError(`Invalid square index ${sq} for ${dims.width}x${dims.height} board`);
  }
  return `${file}${rank}`;
}

const ALG_SQUARE_RE = /^([a-l])(1[0-2]|[1-9])$/;

export function algebraicToSquareDims(text: string, dims: BoardDims): Square {
  const m = ALG_SQUARE_RE.exec(text);
  if (m === null || m[1] === undefined || m[2] === undefined) {
    throw new Error(`Invalid algebraic square: "${text}"`);
  }
  const file = m[1].charCodeAt(0) - 97;
  const rank = Number.parseInt(m[2], 10) - 1;
  if (!isOnBoardDims(file, rank, dims)) {
    throw new Error(
      `Square "${text}" is out of bounds for ${dims.width}x${dims.height} board`,
    );
  }
  return makeSquareDims(file, rank, dims);
}

const UCI_RE = /^([a-l])(1[0-2]|[1-9])([a-l])(1[0-2]|[1-9])([qrbn])?$/;

export interface ParsedUciMove {
  readonly from: Square;
  readonly to: Square;
  readonly promotion?: PromotionRole;
}

export function formatUciDims(move: Move, dims: BoardDims): string {
  const base = `${squareToAlgebraicDims(move.from, dims)}${squareToAlgebraicDims(move.to, dims)}`;
  return move.promotion !== undefined ? `${base}${move.promotion}` : base;
}

/** Regex-safe UCI parser supporting ranks 1..12 (e.g. `a10a11q` and `e2e4`). */
export function parseUciDims(uci: string, dims: BoardDims): ParsedUciMove {
  const m = UCI_RE.exec(uci.trim());
  if (
    m === null ||
    m[1] === undefined ||
    m[2] === undefined ||
    m[3] === undefined ||
    m[4] === undefined
  ) {
    throw new Error(`Invalid UCI move: "${uci}"`);
  }
  const from = algebraicToSquareDims(`${m[1]}${m[2]}`, dims);
  const to = algebraicToSquareDims(`${m[3]}${m[4]}`, dims);
  const promo = m[5] as PromotionRole | undefined;
  return promo !== undefined ? { from, to, promotion: promo } : { from, to };
}

const ROLE_CHARS: Record<string, PieceRole> = {
  p: 'p',
  n: 'n',
  b: 'b',
  r: 'r',
  q: 'q',
  k: 'k',
};

const START_PLACEMENT_8X8 = START_FEN.split(' ')[0] ?? '';

export function formatVariablePlacement(
  board: readonly (Piece | null)[],
  dims: BoardDims,
): string {
  const rows: string[] = [];
  for (let rank = dims.height - 1; rank >= 0; rank--) {
    let empty = 0;
    let row = '';
    for (let file = 0; file < dims.width; file++) {
      const piece = board[makeSquareDims(file, rank, dims)];
      if (piece === null || piece === undefined) {
        empty++;
      } else {
        if (empty > 0) {
          row += String(empty);
          empty = 0;
        }
        row += pieceSymbol(piece.color, piece.role);
      }
    }
    if (empty > 0) {
      row += String(empty);
    }
    rows.push(row);
  }
  return rows.join('/');
}

/** True iff the board is literally the standard 8x8 starting piece placement. */
export function isStandard8x8StartPlacement(
  board: readonly (Piece | null)[],
  dims: BoardDims,
): boolean {
  if (dims.width !== 8 || dims.height !== 8) {
    return false;
  }
  return formatVariablePlacement(board, dims) === START_PLACEMENT_8X8;
}

export interface ParsedVariableFen {
  readonly dims: BoardDims;
  readonly board: (Piece | null)[];
  readonly turn: Color;
  readonly castling: CastlingRights;
  readonly enPassantSquare: Square | null;
  readonly halfMoveClock: number;
  readonly fullMoveNumber: number;
}

/**
 * Formats a variable-size board position into a generalized FEN string
 * (identical to standard FEN on 8x8; supports empty runs 10..12 and ranks 10..12).
 */
export function formatVariableFen(state: {
  readonly dims: BoardDims;
  readonly board: readonly (Piece | null)[];
  readonly turn: Color;
  readonly castling: CastlingRights;
  readonly enPassantSquare: Square | null;
  readonly halfMoveClock: number;
  readonly fullMoveNumber: number;
}): string {
  const placement = formatVariablePlacement(state.board, state.dims);
  let castling = '';
  if (state.castling.wK) castling += 'K';
  if (state.castling.wQ) castling += 'Q';
  if (state.castling.bK) castling += 'k';
  if (state.castling.bQ) castling += 'q';
  if (castling.length === 0) castling = '-';
  const ep =
    state.enPassantSquare !== null
      ? squareToAlgebraicDims(state.enPassantSquare, state.dims)
      : '-';
  return `${placement} ${state.turn} ${castling} ${ep} ${state.halfMoveClock} ${state.fullMoveNumber}`;
}

/**
 * Parses a generalized FEN string for any board size in 4..12 x 4..12.
 * Infers board dimensions from rank count and file sum (validated equal across all ranks).
 */
export function parseVariableFen(fen: string): ParsedVariableFen {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 4 || parts.length > 6) {
    throw new Error(`Invalid FEN: expected 4-6 fields, got ${parts.length}`);
  }
  const placement = parts[0] ?? '';
  const turnRaw = parts[1] ?? '';
  const castlingRaw = parts[2] ?? '-';
  const epRaw = parts[3] ?? '-';
  const halfMoveRaw = parts[4] ?? '0';
  const fullMoveRaw = parts[5] ?? '1';

  const rankStrings = placement.split('/');
  const height = rankStrings.length;
  if (height < MIN_BOARD_DIM || height > MAX_BOARD_DIM) {
    throw new Error(
      `Invalid FEN: board height ${height} must be in ${MIN_BOARD_DIM}..${MAX_BOARD_DIM}`,
    );
  }

  let width = -1;
  const parsedRanks: (({ color: Color; role: PieceRole } | null)[])[] = [];
  for (let i = 0; i < height; i++) {
    const rankStr = rankStrings[i] ?? '';
    const cells: ({ color: Color; role: PieceRole } | null)[] = [];
    let j = 0;
    while (j < rankStr.length) {
      const ch = rankStr[j];
      if (ch === undefined) break;
      if (ch >= '0' && ch <= '9') {
        let numStr = ch;
        while (
          j + 1 < rankStr.length &&
          (rankStr[j + 1] ?? '') >= '0' &&
          (rankStr[j + 1] ?? '') <= '9'
        ) {
          j++;
          numStr += rankStr[j] ?? '';
        }
        const run = Number.parseInt(numStr, 10);
        if (run < 1 || run > MAX_BOARD_DIM) {
          throw new Error(`Invalid FEN empty run "${numStr}" in rank ${height - i}`);
        }
        for (let k = 0; k < run; k++) {
          cells.push(null);
        }
      } else {
        const lower = ch.toLowerCase();
        const role = ROLE_CHARS[lower];
        if (role === undefined) {
          throw new Error(`Invalid FEN piece character: "${ch}"`);
        }
        const color: Color = ch === lower ? 'b' : 'w';
        cells.push({ color, role });
      }
      j++;
    }
    if (width === -1) {
      width = cells.length;
    } else if (cells.length !== width) {
      throw new Error(
        `Invalid FEN: rank ${height - i} has ${cells.length} files, expected ${width}`,
      );
    }
    parsedRanks.push(cells);
  }

  const dims: BoardDims = { width, height };
  assertValidBoardDims(dims);

  const board: (Piece | null)[] = Array.from({ length: width * height }, () => null);
  for (let i = 0; i < height; i++) {
    const rank = height - 1 - i;
    const cells = parsedRanks[i] ?? [];
    for (let file = 0; file < width; file++) {
      const item = cells[file];
      if (item !== null && item !== undefined) {
        const sq = makeSquareDims(file, rank, dims);
        const id = asPieceId(
          `${item.color}-${item.role}-${squareToAlgebraicDims(sq, dims)}`,
        );
        board[sq] = { id, color: item.color, role: item.role };
      }
    }
  }

  if (turnRaw !== 'w' && turnRaw !== 'b') {
    throw new Error(`Invalid FEN side to move: "${turnRaw}"`);
  }

  let wK = false;
  let wQ = false;
  let bK = false;
  let bQ = false;
  if (castlingRaw !== '-') {
    for (const ch of castlingRaw) {
      if (ch === 'K') wK = true;
      else if (ch === 'Q') wQ = true;
      else if (ch === 'k') bK = true;
      else if (ch === 'q') bQ = true;
      else throw new Error(`Invalid FEN castling token: "${castlingRaw}"`);
    }
  }

  const enPassantSquare =
    epRaw === '-' ? null : algebraicToSquareDims(epRaw, dims);

  const halfMoveClock = Number.parseInt(halfMoveRaw, 10);
  const fullMoveNumber = Number.parseInt(fullMoveRaw, 10);
  if (!Number.isInteger(halfMoveClock) || halfMoveClock < 0) {
    throw new Error(`Invalid FEN halfmove clock: "${halfMoveRaw}"`);
  }
  if (!Number.isInteger(fullMoveNumber) || fullMoveNumber < 1) {
    throw new Error(`Invalid FEN fullmove number: "${fullMoveRaw}"`);
  }

  return {
    dims,
    board,
    turn: turnRaw,
    castling: { wK, wQ, bK, bQ },
    enPassantSquare,
    halfMoveClock,
    fullMoveNumber,
  };
}
