import {
  algebraicToSquare,
  makeSquare,
  pieceSymbol,
  rankOf,
  squareToAlgebraic,
  SQUARE_COUNT,
} from './coords.js';
import {
  asPieceId,
  type CastlingRights,
  type Color,
  type Piece,
  type PieceRole,
  type Square,
} from './types.js';

export interface ParsedFen {
  readonly board: (Piece | null)[];
  readonly turn: Color;
  readonly castling: CastlingRights;
  readonly enPassantSquare: Square | null;
  readonly halfMoveClock: number;
  readonly fullMoveNumber: number;
}

const VALID_ROLES = new Set<string>(['p', 'n', 'b', 'r', 'q', 'k']);

export function parseFen(fen: string): ParsedFen {
  const parts = fen.trim().split(/\s+/);
  if (parts.length !== 6) {
    throw new Error(`Invalid FEN: expected 6 fields, got ${parts.length}`);
  }
  const [placement, activeColor, castlingStr, epStr, halfMoveStr, fullMoveStr] = parts;
  if (
    placement === undefined ||
    activeColor === undefined ||
    castlingStr === undefined ||
    epStr === undefined ||
    halfMoveStr === undefined ||
    fullMoveStr === undefined
  ) {
    throw new Error('Invalid FEN: missing fields');
  }

  const ranks = placement.split('/');
  if (ranks.length !== 8) {
    throw new Error(`Invalid FEN: expected 8 ranks, got ${ranks.length}`);
  }

  const board: (Piece | null)[] = Array.from({ length: SQUARE_COUNT }, () => null);
  let whiteKings = 0;
  let blackKings = 0;

  for (let i = 0; i < 8; i++) {
    const rankStr = ranks[i];
    if (rankStr === undefined) {
      throw new Error(`Invalid FEN: missing rank ${8 - i}`);
    }
    const rank = 7 - i;
    let file = 0;
    for (let j = 0; j < rankStr.length; j++) {
      const ch = rankStr[j];
      if (ch === undefined) {
        continue;
      }
      if (ch >= '1' && ch <= '8') {
        file += ch.charCodeAt(0) - 48;
      } else {
        const lower = ch.toLowerCase();
        if (!VALID_ROLES.has(lower)) {
          throw new Error(`Invalid FEN piece character: "${ch}"`);
        }
        if (file >= 8) {
          throw new Error(`Invalid FEN: too many squares in rank ${rank + 1}`);
        }
        const color: Color = ch === lower ? 'b' : 'w';
        const role = lower as PieceRole;
        const sq = makeSquare(file, rank);
        if (role === 'k') {
          if (color === 'w') whiteKings++;
          else blackKings++;
        }
        // Initial-square-based stable ID: unique at setup and never changes when piece moves.
        board[sq] = {
          id: asPieceId(`${color}-${role}-${squareToAlgebraic(sq)}`),
          color,
          role,
        };
        file++;
      }
    }
    if (file !== 8) {
      throw new Error(`Invalid FEN: rank ${rank + 1} has ${file} files instead of 8`);
    }
  }

  if (whiteKings !== 1 || blackKings !== 1) {
    throw new Error(
      `Invalid FEN: expected 1 king per side, got white=${whiteKings}, black=${blackKings}`,
    );
  }

  if (activeColor !== 'w' && activeColor !== 'b') {
    throw new Error(`Invalid FEN active color: "${activeColor}"`);
  }

  const castling = parseCastling(castlingStr);
  const enPassantSquare = parseEnPassant(epStr, activeColor);
  const halfMoveClock = parseNonNegativeInt(halfMoveStr, 'halfmove clock');
  const fullMoveNumber = parsePositiveInt(fullMoveStr, 'fullmove number');

  return {
    board,
    turn: activeColor,
    castling,
    enPassantSquare,
    halfMoveClock,
    fullMoveNumber,
  };
}

function parseCastling(str: string): CastlingRights {
  if (str === '-') {
    return { wK: false, wQ: false, bK: false, bQ: false };
  }
  const seen = new Set<string>();
  let wK = false;
  let wQ = false;
  let bK = false;
  let bQ = false;
  for (const ch of str) {
    if (seen.has(ch)) {
      throw new Error(`Invalid FEN castling rights: duplicate "${ch}"`);
    }
    seen.add(ch);
    switch (ch) {
      case 'K':
        wK = true;
        break;
      case 'Q':
        wQ = true;
        break;
      case 'k':
        bK = true;
        break;
      case 'q':
        bQ = true;
        break;
      default:
        throw new Error(`Invalid FEN castling rights: "${str}"`);
    }
  }
  return { wK, wQ, bK, bQ };
}

function parseEnPassant(str: string, turn: Color): Square | null {
  if (str === '-') {
    return null;
  }
  const sq = algebraicToSquare(str);
  const r = rankOf(sq);
  const expectedRank = turn === 'w' ? 5 : 2;
  if (r !== expectedRank) {
    throw new Error(
      `Invalid FEN en passant square "${str}" for side "${turn}"`,
    );
  }
  return sq;
}

function parseNonNegativeInt(str: string, label: string): number {
  if (!/^\d+$/.test(str)) {
    throw new Error(`Invalid FEN ${label}: "${str}"`);
  }
  return Number.parseInt(str, 10);
}

function parsePositiveInt(str: string, label: string): number {
  if (!/^\d+$/.test(str)) {
    throw new Error(`Invalid FEN ${label}: "${str}"`);
  }
  const value = Number.parseInt(str, 10);
  if (value < 1) {
    throw new Error(`Invalid FEN ${label}: must be >= 1, got ${value}`);
  }
  return value;
}

export interface FenSerializableState {
  readonly board: readonly (Piece | null)[];
  readonly turn: Color;
  readonly castling: CastlingRights;
  readonly enPassantSquare: Square | null;
  readonly halfMoveClock: number;
  readonly fullMoveNumber: number;
}

export function formatFen(state: FenSerializableState): string {
  const ranks: string[] = [];
  for (let rank = 7; rank >= 0; rank--) {
    let empty = 0;
    let row = '';
    for (let file = 0; file < 8; file++) {
      const piece = state.board[makeSquare(file, rank)];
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
    ranks.push(row);
  }

  let castling = '';
  if (state.castling.wK) castling += 'K';
  if (state.castling.wQ) castling += 'Q';
  if (state.castling.bK) castling += 'k';
  if (state.castling.bQ) castling += 'q';
  if (castling === '') castling = '-';

  const ep =
    state.enPassantSquare === null
      ? '-'
      : squareToAlgebraic(state.enPassantSquare);

  return `${ranks.join('/')} ${state.turn} ${castling} ${ep} ${state.halfMoveClock} ${state.fullMoveNumber}`;
}
