import {
  assertValidBoardDims,
  fileOfDims,
  formatUciDims,
  formatVariableFen,
  isLightSquareDims,
  isOnBoardDims,
  isStandard8x8StartPlacement,
  makeSquareDims,
  parseVariableFen,
  rankOfDims,
  squareCountOf,
  squareToAlgebraicDims,
  VAR_FILES,
  VAR_RANKS,
  type BoardDims,
} from './boardDims.js';
import { oppositeColor } from './coords.js';
import { normalizeSanToken } from './san.js';
import type {
  CastlingRights,
  Color,
  GameResult,
  Move,
  MoveInput,
  MoveRecord,
  Piece,
  PromotionRole,
  Square,
} from './types.js';
import { computeVariablePositionKey } from './variableZobrist.js';

export const NO_CASTLING: CastlingRights = {
  wK: false,
  wQ: false,
  bK: false,
  bQ: false,
};

const KNIGHT_OFFSETS: readonly (readonly [number, number])[] = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];

const KING_OFFSETS: readonly (readonly [number, number])[] = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1],           [0, 1],
  [1, -1],  [1, 0],  [1, 1],
];

const BISHOP_DIRS: readonly (readonly [number, number])[] = [
  [-1, -1], [-1, 1], [1, -1], [1, 1],
];

const ROOK_DIRS: readonly (readonly [number, number])[] = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
];

const PROMOTION_ROLES: readonly PromotionRole[] = ['q', 'r', 'b', 'n'];

export interface VariableGameState {
  readonly __kind: 'VariableGameState';
  readonly dims: BoardDims;
  readonly board: readonly (Piece | null)[];
  readonly turn: Color;
  readonly castling: CastlingRights;
  readonly enPassantSquare: Square | null;
  readonly halfMoveClock: number;
  readonly fullMoveNumber: number;
  readonly history: readonly MoveRecord[];
  readonly positionCounts: ReadonlyMap<bigint, number>;
  readonly capturedPieces: readonly Piece[];
  readonly status: GameResult;
  readonly startFen: string;
}

export function findVariableKingSquare(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  color: Color,
): Square | null {
  const count = squareCountOf(dims);
  for (let sq = 0; sq < count; sq++) {
    const piece = board[sq];
    if (piece?.color === color && piece.role === 'k') {
      return sq;
    }
  }
  return null;
}

export function isVariableSquareAttacked(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  target: Square,
  byColor: Color,
): boolean {
  const tf = fileOfDims(target, dims);
  const tr = rankOfDims(target, dims);

  // Pawns attack diagonally forward from their perspective.
  const pawnAttackRank = byColor === 'w' ? tr - 1 : tr + 1;
  if (pawnAttackRank >= 0 && pawnAttackRank < dims.height) {
    for (const df of [-1, 1]) {
      const pf = tf + df;
      if (pf >= 0 && pf < dims.width) {
        const piece = board[makeSquareDims(pf, pawnAttackRank, dims)];
        if (piece?.color === byColor && piece.role === 'p') {
          return true;
        }
      }
    }
  }

  // Knights
  for (const [df, dr] of KNIGHT_OFFSETS) {
    const f = tf + df;
    const r = tr + dr;
    if (isOnBoardDims(f, r, dims)) {
      const piece = board[makeSquareDims(f, r, dims)];
      if (piece?.color === byColor && piece.role === 'n') {
        return true;
      }
    }
  }

  // Kings
  for (const [df, dr] of KING_OFFSETS) {
    const f = tf + df;
    const r = tr + dr;
    if (isOnBoardDims(f, r, dims)) {
      const piece = board[makeSquareDims(f, r, dims)];
      if (piece?.color === byColor && piece.role === 'k') {
        return true;
      }
    }
  }

  // Bishops / Queens
  for (const [df, dr] of BISHOP_DIRS) {
    let f = tf + df;
    let r = tr + dr;
    while (isOnBoardDims(f, r, dims)) {
      const piece = board[makeSquareDims(f, r, dims)];
      if (piece !== null && piece !== undefined) {
        if (piece.color === byColor && (piece.role === 'b' || piece.role === 'q')) {
          return true;
        }
        break;
      }
      f += df;
      r += dr;
    }
  }

  // Rooks / Queens
  for (const [df, dr] of ROOK_DIRS) {
    let f = tf + df;
    let r = tr + dr;
    while (isOnBoardDims(f, r, dims)) {
      const piece = board[makeSquareDims(f, r, dims)];
      if (piece !== null && piece !== undefined) {
        if (piece.color === byColor && (piece.role === 'r' || piece.role === 'q')) {
          return true;
        }
        break;
      }
      f += df;
      r += dr;
    }
  }

  return false;
}

export function isVariableInCheck(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  color: Color,
): boolean {
  const kingSq = findVariableKingSquare(board, dims, color);
  if (kingSq === null) {
    return false;
  }
  return isVariableSquareAttacked(board, dims, kingSq, oppositeColor(color));
}

export function applyVariableMoveToBoard(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  move: Move,
): (Piece | null)[] {
  const next = board.slice();
  const moving = next[move.from];
  if (moving === null || moving === undefined) {
    throw new Error(`No piece on origin square ${move.from}`);
  }
  next[move.from] = null;

  if (move.kind === 'en-passant' && move.capturedSquare !== undefined) {
    next[move.capturedSquare] = null;
  }

  next[move.to] =
    move.promotion !== undefined
      ? { id: moving.id, color: moving.color, role: move.promotion }
      : moving;

  if (move.kind === 'castle-kingside') {
    const rankBase = rankOfDims(move.from, dims) * dims.width;
    const rook = next[rankBase + 7];
    next[rankBase + 7] = null;
    next[rankBase + 5] = rook ?? null;
  } else if (move.kind === 'castle-queenside') {
    const rankBase = rankOfDims(move.from, dims) * dims.width;
    const rook = next[rankBase];
    next[rankBase] = null;
    next[rankBase + 3] = rook ?? null;
  }

  return next;
}

function pushPromotions(
  moves: Move[],
  from: Square,
  to: Square,
  piece: Piece,
  captured: Piece | null,
): void {
  for (const promotion of PROMOTION_ROLES) {
    moves.push({
      from,
      to,
      pieceId: piece.id,
      pieceRole: piece.role,
      kind: 'promotion',
      promotion,
      ...(captured !== null
        ? {
            capturedPieceId: captured.id,
            capturedRole: captured.role,
            capturedSquare: to,
          }
        : {}),
    });
  }
}

function pushSliders(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  from: Square,
  piece: Piece,
  dirs: readonly (readonly [number, number])[],
  moves: Move[],
): void {
  const tf = fileOfDims(from, dims);
  const tr = rankOfDims(from, dims);
  for (const [df, dr] of dirs) {
    let f = tf + df;
    let r = tr + dr;
    while (isOnBoardDims(f, r, dims)) {
      const to = makeSquareDims(f, r, dims);
      const occ = board[to];
      if (occ === null || occ === undefined) {
        moves.push({
          from,
          to,
          pieceId: piece.id,
          pieceRole: piece.role,
          kind: 'normal',
        });
      } else {
        // Enemy king is never a legal capture target.
        if (occ.color !== piece.color && occ.role !== 'k') {
          moves.push({
            from,
            to,
            pieceId: piece.id,
            pieceRole: piece.role,
            kind: 'normal',
            capturedPieceId: occ.id,
            capturedRole: occ.role,
            capturedSquare: to,
          });
        }
        break;
      }
      f += df;
      r += dr;
    }
  }
}

export function generateVariablePseudoMoves(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  turn: Color,
  castling: CastlingRights,
  enPassantSquare: Square | null,
): Move[] {
  const moves: Move[] = [];
  const enemy = oppositeColor(turn);
  const count = squareCountOf(dims);
  const allowCastling = dims.width === 8 && dims.height === 8;

  for (let from = 0; from < count; from++) {
    const piece = board[from];
    if (piece === null || piece === undefined || piece.color !== turn) {
      continue;
    }
    const f = fileOfDims(from, dims);
    const r = rankOfDims(from, dims);

    switch (piece.role) {
      case 'p': {
        const dir = turn === 'w' ? 1 : -1;
        const startRank = turn === 'w' ? 1 : dims.height - 2;
        const promoRank = turn === 'w' ? dims.height - 1 : 0;
        const nextRank = r + dir;

        if (nextRank >= 0 && nextRank < dims.height) {
          const oneStep = makeSquareDims(f, nextRank, dims);
          if (board[oneStep] === null) {
            if (nextRank === promoRank) {
              pushPromotions(moves, from, oneStep, piece, null);
            } else {
              moves.push({
                from,
                to: oneStep,
                pieceId: piece.id,
                pieceRole: piece.role,
                kind: 'normal',
              });
              // Double-step only from the pawn's own 2nd row and strictly before promo row.
              const twoRank = r + 2 * dir;
              if (
                r === startRank &&
                dims.height >= 5 &&
                twoRank >= 0 &&
                twoRank < dims.height &&
                twoRank !== promoRank
              ) {
                const twoStep = makeSquareDims(f, twoRank, dims);
                if (board[twoStep] === null) {
                  moves.push({
                    from,
                    to: twoStep,
                    pieceId: piece.id,
                    pieceRole: piece.role,
                    kind: 'double-pawn',
                  });
                }
              }
            }
          }

          for (const df of [-1, 1]) {
            const cf = f + df;
            if (cf < 0 || cf >= dims.width) continue;
            const to = makeSquareDims(cf, nextRank, dims);
            const target = board[to];
            if (target !== null && target !== undefined) {
              if (target.color === enemy && target.role !== 'k') {
                if (nextRank === promoRank) {
                  pushPromotions(moves, from, to, piece, target);
                } else {
                  moves.push({
                    from,
                    to,
                    pieceId: piece.id,
                    pieceRole: piece.role,
                    kind: 'normal',
                    capturedPieceId: target.id,
                    capturedRole: target.role,
                    capturedSquare: to,
                  });
                }
              }
            } else if (enPassantSquare === to) {
              const capSq = makeSquareDims(cf, r, dims);
              const capPiece = board[capSq];
              if (capPiece?.color === enemy && capPiece.role === 'p') {
                moves.push({
                  from,
                  to,
                  pieceId: piece.id,
                  pieceRole: piece.role,
                  kind: 'en-passant',
                  capturedPieceId: capPiece.id,
                  capturedRole: capPiece.role,
                  capturedSquare: capSq,
                });
              }
            }
          }
        }
        break;
      }

      case 'n': {
        for (const [df, dr] of KNIGHT_OFFSETS) {
          const nf = f + df;
          const nr = r + dr;
          if (!isOnBoardDims(nf, nr, dims)) continue;
          const to = makeSquareDims(nf, nr, dims);
          const occ = board[to];
          if (occ === null || occ === undefined) {
            moves.push({ from, to, pieceId: piece.id, pieceRole: piece.role, kind: 'normal' });
          } else if (occ.color === enemy && occ.role !== 'k') {
            moves.push({
              from,
              to,
              pieceId: piece.id,
              pieceRole: piece.role,
              kind: 'normal',
              capturedPieceId: occ.id,
              capturedRole: occ.role,
              capturedSquare: to,
            });
          }
        }
        break;
      }

      case 'b':
        pushSliders(board, dims, from, piece, BISHOP_DIRS, moves);
        break;

      case 'r':
        pushSliders(board, dims, from, piece, ROOK_DIRS, moves);
        break;

      case 'q':
        pushSliders(board, dims, from, piece, BISHOP_DIRS, moves);
        pushSliders(board, dims, from, piece, ROOK_DIRS, moves);
        break;

      case 'k': {
        for (const [df, dr] of KING_OFFSETS) {
          const kf = f + df;
          const kr = r + dr;
          if (!isOnBoardDims(kf, kr, dims)) continue;
          const to = makeSquareDims(kf, kr, dims);
          const occ = board[to];
          if (occ === null || occ === undefined) {
            moves.push({ from, to, pieceId: piece.id, pieceRole: piece.role, kind: 'normal' });
          } else if (occ.color === enemy && occ.role !== 'k') {
            moves.push({
              from,
              to,
              pieceId: piece.id,
              pieceRole: piece.role,
              kind: 'normal',
              capturedPieceId: occ.id,
              capturedRole: occ.role,
              capturedSquare: to,
            });
          }
        }

        // Castling only applies on 8x8 boards with active castling rights.
        if (allowCastling) {
          const homeRank = turn === 'w' ? 0 : 7;
          const kingHome = makeSquareDims(4, homeRank, dims);
          if (from === kingHome && !isVariableSquareAttacked(board, dims, kingHome, enemy)) {
            const canK = turn === 'w' ? castling.wK : castling.bK;
            const canQ = turn === 'w' ? castling.wQ : castling.bQ;
            if (canK) {
              const rookSq = makeSquareDims(7, homeRank, dims);
              const rook = board[rookSq];
              const fSq = makeSquareDims(5, homeRank, dims);
              const gSq = makeSquareDims(6, homeRank, dims);
              if (
                rook?.color === turn &&
                rook.role === 'r' &&
                board[fSq] === null &&
                board[gSq] === null &&
                !isVariableSquareAttacked(board, dims, fSq, enemy) &&
                !isVariableSquareAttacked(board, dims, gSq, enemy)
              ) {
                moves.push({
                  from,
                  to: gSq,
                  pieceId: piece.id,
                  pieceRole: piece.role,
                  kind: 'castle-kingside',
                });
              }
            }
            if (canQ) {
              const rookSq = makeSquareDims(0, homeRank, dims);
              const rook = board[rookSq];
              const dSq = makeSquareDims(3, homeRank, dims);
              const cSq = makeSquareDims(2, homeRank, dims);
              const bSq = makeSquareDims(1, homeRank, dims);
              if (
                rook?.color === turn &&
                rook.role === 'r' &&
                board[dSq] === null &&
                board[cSq] === null &&
                board[bSq] === null &&
                !isVariableSquareAttacked(board, dims, dSq, enemy) &&
                !isVariableSquareAttacked(board, dims, cSq, enemy)
              ) {
                moves.push({
                  from,
                  to: cSq,
                  pieceId: piece.id,
                  pieceRole: piece.role,
                  kind: 'castle-queenside',
                });
              }
            }
          }
        }
        break;
      }
    }
  }

  return moves;
}

export function generateVariableLegalMoves(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  turn: Color,
  castling: CastlingRights,
  enPassantSquare: Square | null,
): Move[] {
  const pseudo = generateVariablePseudoMoves(board, dims, turn, castling, enPassantSquare);
  const legal: Move[] = [];
  for (const move of pseudo) {
    const nextBoard = applyVariableMoveToBoard(board, dims, move);
    if (!isVariableInCheck(nextBoard, dims, turn)) {
      legal.push(move);
    }
  }
  return legal;
}

export function updateVariableCastlingRights(
  castling: CastlingRights,
  dims: BoardDims,
  move: Move,
): CastlingRights {
  if (dims.width !== 8 || dims.height !== 8) {
    return NO_CASTLING;
  }
  let { wK, wQ, bK, bQ } = castling;
  if (!wK && !wQ && !bK && !bQ) {
    return castling;
  }
  if (move.pieceRole === 'k') {
    const mover = rankOfDims(move.from, dims) < 4 && move.from === 4 ? 'w' : move.from === 60 ? 'b' : null;
    if (mover === 'w') {
      wK = false;
      wQ = false;
    } else if (mover === 'b') {
      bK = false;
      bQ = false;
    }
  }
  if (move.from === 0 || move.to === 0) wQ = false;
  if (move.from === 7 || move.to === 7) wK = false;
  if (move.from === 56 || move.to === 56) bQ = false;
  if (move.from === 63 || move.to === 63) bK = false;
  return { wK, wQ, bK, bQ };
}

export function computeVariableEnPassantSquare(
  dims: BoardDims,
  move: Move,
): Square | null {
  if (move.kind !== 'double-pawn') {
    return null;
  }
  const f = fileOfDims(move.from, dims);
  const rFrom = rankOfDims(move.from, dims);
  const rTo = rankOfDims(move.to, dims);
  return makeSquareDims(f, (rFrom + rTo) / 2, dims);
}

/**
 * Returns `enPassantSquare` only when a legal en passant capture exists
 * (strict FIDE threefold-repetition semantics).
 */
export function getVariableEffectiveEnPassantSquare(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  turn: Color,
  enPassantSquare: Square | null,
): Square | null {
  if (enPassantSquare === null) {
    return null;
  }
  const epRank = rankOfDims(enPassantSquare, dims);
  const epFile = fileOfDims(enPassantSquare, dims);
  const pawnRank = turn === 'w' ? epRank - 1 : epRank + 1;
  if (pawnRank < 0 || pawnRank >= dims.height) {
    return null;
  }
  const capSq = makeSquareDims(epFile, pawnRank, dims);
  const capPiece = board[capSq];
  if (capPiece?.color !== oppositeColor(turn) || capPiece.role !== 'p') {
    return null;
  }
  for (const df of [-1, 1]) {
    const pf = epFile + df;
    if (pf < 0 || pf >= dims.width) continue;
    const from = makeSquareDims(pf, pawnRank, dims);
    const pawn = board[from];
    if (pawn?.color !== turn || pawn.role !== 'p') continue;
    const move: Move = {
      from,
      to: enPassantSquare,
      pieceId: pawn.id,
      pieceRole: 'p',
      kind: 'en-passant',
      capturedPieceId: capPiece.id,
      capturedRole: 'p',
      capturedSquare: capSq,
    };
    const nextBoard = applyVariableMoveToBoard(board, dims, move);
    if (!isVariableInCheck(nextBoard, dims, turn)) {
      return enPassantSquare;
    }
  }
  return null;
}

/**
 * Generalized insufficient-material check for variable-size boards:
 * - Any pawn, rook, or queen => NOT insufficient.
 * - K vs K, K+B vs K, K+N vs K => insufficient.
 * - K+B vs K+B on the same square color => insufficient.
 */
export function isVariableInsufficientMaterial(
  board: readonly (Piece | null)[],
  dims: BoardDims,
): boolean {
  const count = squareCountOf(dims);
  const minors: { color: Color; role: 'b' | 'n'; light: boolean }[] = [];

  for (let sq = 0; sq < count; sq++) {
    const piece = board[sq];
    if (piece === null || piece === undefined || piece.role === 'k') {
      continue;
    }
    if (piece.role === 'p' || piece.role === 'r' || piece.role === 'q') {
      return false;
    }
    minors.push({ color: piece.color, role: piece.role, light: isLightSquareDims(sq, dims) });
  }

  if (minors.length <= 1) {
    return true;
  }
  if (minors.length === 2) {
    const a = minors[0];
    const b = minors[1];
    if (
      a !== undefined &&
      b !== undefined &&
      a.role === 'b' &&
      b.role === 'b' &&
      a.color !== b.color &&
      a.light === b.light
    ) {
      return true;
    }
  }
  return false;
}

export function formatVariableSanBase(
  move: Move,
  legalMoves: readonly Move[],
  dims: BoardDims,
): string {
  if (move.kind === 'castle-kingside') return 'O-O';
  if (move.kind === 'castle-queenside') return 'O-O-O';

  const isCapture = move.capturedPieceId !== undefined;
  const toAlg = squareToAlgebraicDims(move.to, dims);
  if (move.pieceRole === 'p') {
    const filePrefix = isCapture ? `${VAR_FILES[fileOfDims(move.from, dims)] ?? ''}x` : '';
    const promoSuffix = move.promotion !== undefined ? `=${move.promotion.toUpperCase()}` : '';
    return `${filePrefix}${toAlg}${promoSuffix}`;
  }

  const pieceLetter = move.pieceRole.toUpperCase();
  const ambiguous = legalMoves.filter(
    (other) =>
      other.pieceRole === move.pieceRole &&
      other.to === move.to &&
      other.from !== move.from,
  );
  let disambiguation = '';
  if (ambiguous.length > 0) {
    const fromFile = fileOfDims(move.from, dims);
    const fromRank = rankOfDims(move.from, dims);
    const sameFile = ambiguous.some((o) => fileOfDims(o.from, dims) === fromFile);
    const sameRank = ambiguous.some((o) => rankOfDims(o.from, dims) === fromRank);
    if (!sameFile) {
      disambiguation = VAR_FILES[fromFile] ?? '';
    } else if (!sameRank) {
      disambiguation = VAR_RANKS[fromRank] ?? '';
    } else {
      disambiguation = `${VAR_FILES[fromFile] ?? ''}${VAR_RANKS[fromRank] ?? ''}`;
    }
  }
  return `${pieceLetter}${disambiguation}${isCapture ? 'x' : ''}${toAlg}`;
}

export function formatVariableSan(
  move: Move,
  legalMoves: readonly Move[],
  dims: BoardDims,
  givesCheck: boolean,
  isCheckmate: boolean,
): string {
  const base = formatVariableSanBase(move, legalMoves, dims);
  if (isCheckmate) return `${base}#`;
  if (givesCheck) return `${base}+`;
  return base;
}

function evaluateVariableResult(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  turn: Color,
  halfMoveClock: number,
  positionCounts: ReadonlyMap<bigint, number>,
  positionKey: bigint,
  legalCount: number,
): GameResult {
  if (legalCount === 0) {
    if (isVariableInCheck(board, dims, turn)) {
      return { status: 'checkmate', winner: oppositeColor(turn) };
    }
    return { status: 'draw', reason: 'stalemate' };
  }
  if (halfMoveClock >= 100) {
    return { status: 'draw', reason: 'fifty-move' };
  }
  if ((positionCounts.get(positionKey) ?? 0) >= 3) {
    return { status: 'draw', reason: 'threefold-repetition' };
  }
  if (isVariableInsufficientMaterial(board, dims)) {
    return { status: 'draw', reason: 'insufficient-material' };
  }
  return { status: 'ongoing' };
}

export interface CreateVariableGameOptions {
  readonly dims: BoardDims;
  readonly board: readonly (Piece | null)[];
  readonly turn?: Color;
  readonly castling?: CastlingRights;
  readonly enPassantSquare?: Square | null;
  readonly halfMoveClock?: number;
  readonly fullMoveNumber?: number;
}

/**
 * Creates a variable-size game state (4..12 x 4..12).
 * Castling is automatically disabled unless the board is literally the standard 8x8 start.
 */
export function createVariableGame(
  options: CreateVariableGameOptions,
): VariableGameState {
  assertValidBoardDims(options.dims);
  const expectedCount = squareCountOf(options.dims);
  if (options.board.length !== expectedCount) {
    throw new Error(
      `Board array length ${options.board.length} does not match ${options.dims.width}x${options.dims.height} (${expectedCount})`,
    );
  }
  const board = options.board.slice();
  const turn = options.turn ?? 'w';
  const isStdStart = isStandard8x8StartPlacement(board, options.dims);
  const castling = isStdStart ? (options.castling ?? { wK: true, wQ: true, bK: true, bQ: true }) : NO_CASTLING;
  const enPassantSquare = options.enPassantSquare ?? null;
  const halfMoveClock = options.halfMoveClock ?? 0;
  const fullMoveNumber = options.fullMoveNumber ?? 1;

  const effEp = getVariableEffectiveEnPassantSquare(board, options.dims, turn, enPassantSquare);
  const key = computeVariablePositionKey(board, options.dims, turn, castling, effEp);
  const positionCounts = new Map<bigint, number>([[key, 1]]);
  const legal = generateVariableLegalMoves(board, options.dims, turn, castling, enPassantSquare);
  const status = evaluateVariableResult(
    board,
    options.dims,
    turn,
    halfMoveClock,
    positionCounts,
    key,
    legal.length,
  );
  const startFen = formatVariableFen({
    dims: options.dims,
    board,
    turn,
    castling,
    enPassantSquare,
    halfMoveClock,
    fullMoveNumber,
  });

  return {
    __kind: 'VariableGameState',
    dims: options.dims,
    board,
    turn,
    castling,
    enPassantSquare,
    halfMoveClock,
    fullMoveNumber,
    history: [],
    positionCounts,
    capturedPieces: [],
    status,
    startFen,
  };
}

export function createVariableGameFromFen(fen: string): VariableGameState {
  const parsed = parseVariableFen(fen);
  const isStdStart = isStandard8x8StartPlacement(parsed.board, parsed.dims);
  return createVariableGame({
    dims: parsed.dims,
    board: parsed.board,
    turn: parsed.turn,
    castling: isStdStart ? parsed.castling : NO_CASTLING,
    enPassantSquare: parsed.enPassantSquare,
    halfMoveClock: parsed.halfMoveClock,
    fullMoveNumber: parsed.fullMoveNumber,
  });
}

export function getVariableLegalMoves(state: VariableGameState): Move[] {
  if (state.status.status !== 'ongoing') {
    return [];
  }
  return generateVariableLegalMoves(
    state.board,
    state.dims,
    state.turn,
    state.castling,
    state.enPassantSquare,
  );
}

function isSameMoveInput(move: Move, input: Move | MoveInput): boolean {
  return (
    move.from === input.from &&
    move.to === input.to &&
    (move.promotion ?? undefined) === (input.promotion ?? undefined)
  );
}

export function applyVariableMove(
  state: VariableGameState,
  input: Move | MoveInput,
): VariableGameState {
  if (state.status.status !== 'ongoing') {
    throw new Error('Cannot make a move: game is already over');
  }
  const legalMoves = generateVariableLegalMoves(
    state.board,
    state.dims,
    state.turn,
    state.castling,
    state.enPassantSquare,
  );
  const move = legalMoves.find((m) => isSameMoveInput(m, input));
  if (move === undefined) {
    throw new Error(`Illegal move: ${input.from} -> ${input.to}`);
  }

  const nextBoard = applyVariableMoveToBoard(state.board, state.dims, move);
  const nextTurn = oppositeColor(state.turn);
  const nextCastling = updateVariableCastlingRights(state.castling, state.dims, move);
  const nextEp = computeVariableEnPassantSquare(state.dims, move);
  const nextHalfMove =
    move.pieceRole === 'p' || move.capturedPieceId !== undefined
      ? 0
      : state.halfMoveClock + 1;
  const nextFullMove =
    state.turn === 'b' ? state.fullMoveNumber + 1 : state.fullMoveNumber;

  const capturedPieces =
    move.capturedSquare !== undefined
      ? (() => {
          const cap = state.board[move.capturedSquare];
          return cap !== null && cap !== undefined
            ? [...state.capturedPieces, cap]
            : state.capturedPieces;
        })()
      : state.capturedPieces;

  const effEp = getVariableEffectiveEnPassantSquare(nextBoard, state.dims, nextTurn, nextEp);
  const nextKey = computeVariablePositionKey(nextBoard, state.dims, nextTurn, nextCastling, effEp);
  const nextCounts = new Map(state.positionCounts);
  nextCounts.set(nextKey, (nextCounts.get(nextKey) ?? 0) + 1);

  const nextLegal = generateVariableLegalMoves(
    nextBoard,
    state.dims,
    nextTurn,
    nextCastling,
    nextEp,
  );
  const givesCheck = isVariableInCheck(nextBoard, state.dims, nextTurn);
  const nextStatus = evaluateVariableResult(
    nextBoard,
    state.dims,
    nextTurn,
    nextHalfMove,
    nextCounts,
    nextKey,
    nextLegal.length,
  );
  const san = formatVariableSan(
    move,
    legalMoves,
    state.dims,
    givesCheck,
    nextStatus.status === 'checkmate',
  );
  const fenAfterPublic = formatVariableFen({
    dims: state.dims,
    board: nextBoard,
    turn: nextTurn,
    castling: nextCastling,
    enPassantSquare: nextEp,
    halfMoveClock: nextHalfMove,
    fullMoveNumber: nextFullMove,
  });

  const record: MoveRecord = {
    move,
    san,
    uci: formatUciDims(move, state.dims),
    fenAfterPublic,
    positionKeyAfter: nextKey.toString(16).padStart(16, '0'),
    halfMoveClockBefore: state.halfMoveClock,
    castlingRightsBefore: state.castling,
    enPassantSquareBefore: state.enPassantSquare,
  };

  return {
    ...state,
    board: nextBoard,
    turn: nextTurn,
    castling: nextCastling,
    enPassantSquare: nextEp,
    halfMoveClock: nextHalfMove,
    fullMoveNumber: nextFullMove,
    history: [...state.history, record],
    positionCounts: nextCounts,
    capturedPieces,
    status: nextStatus,
  };
}

export function applyVariableSanMove(
  state: VariableGameState,
  sanToken: string,
): VariableGameState {
  const legal = getVariableLegalMoves(state);
  const target = normalizeSanToken(sanToken);
  const matches = legal.filter(
    (m) => formatVariableSanBase(m, legal, state.dims) === target,
  );
  if (matches.length === 1 && matches[0] !== undefined) {
    return applyVariableMove(state, matches[0]);
  }
  if (matches.length === 0) {
    throw new Error(`Illegal or unrecognized SAN move: "${sanToken}"`);
  }
  throw new Error(`Ambiguous SAN move: "${sanToken}"`);
}

export function resignVariableGame(
  state: VariableGameState,
  color: Color,
): VariableGameState {
  if (state.status.status !== 'ongoing') return state;
  return {
    ...state,
    status: { status: 'resigned', winner: oppositeColor(color) },
  };
}

export function drawVariableGameByAgreement(
  state: VariableGameState,
): VariableGameState {
  if (state.status.status !== 'ongoing') return state;
  return {
    ...state,
    status: { status: 'draw', reason: 'agreement' },
  };
}

export function variablePerft(state: VariableGameState, depth: number): number {
  if (depth === 0) return 1;
  const moves = generateVariableLegalMoves(
    state.board,
    state.dims,
    state.turn,
    state.castling,
    state.enPassantSquare,
  );
  if (depth === 1) return moves.length;
  let total = 0;
  for (const m of moves) {
    const nextBoard = applyVariableMoveToBoard(state.board, state.dims, m);
    const nextTurn = oppositeColor(state.turn);
    const nextCastling = updateVariableCastlingRights(state.castling, state.dims, m);
    const nextEp = computeVariableEnPassantSquare(state.dims, m);
    const sub: VariableGameState = {
      ...state,
      board: nextBoard,
      turn: nextTurn,
      castling: nextCastling,
      enPassantSquare: nextEp,
    };
    total += variablePerft(sub, depth - 1);
  }
  return total;
}
