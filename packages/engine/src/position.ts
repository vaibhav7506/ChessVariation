import {
  fileOf,
  isLightSquare,
  isOnBoard,
  makeSquare,
  oppositeColor,
  rankOf,
  SQUARE_COUNT,
} from './coords.js';
import type {
  CastlingRights,
  Color,
  Move,
  Piece,
  PromotionRole,
  Square,
} from './types.js';

const KNIGHT_OFFSETS: readonly (readonly [number, number])[] = [
  [-2, -1],
  [-2, 1],
  [-1, -2],
  [-1, 2],
  [1, -2],
  [1, 2],
  [2, -1],
  [2, 1],
];

const KING_OFFSETS: readonly (readonly [number, number])[] = [
  [-1, -1],
  [-1, 0],
  [-1, 1],
  [0, -1],
  [0, 1],
  [1, -1],
  [1, 0],
  [1, 1],
];

const ORTHO_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

const DIAG_DIRS: readonly (readonly [number, number])[] = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

const PROMOTION_ROLES: readonly PromotionRole[] = ['q', 'r', 'b', 'n'];

export function cloneBoard(board: readonly (Piece | null)[]): (Piece | null)[] {
  return board.slice();
}

export function findKingSquare(
  board: readonly (Piece | null)[],
  color: Color,
): Square {
  for (let sq = 0; sq < SQUARE_COUNT; sq++) {
    const piece = board[sq];
    if (piece !== null && piece !== undefined && piece.color === color && piece.role === 'k') {
      return sq;
    }
  }
  return -1;
}

export function isSquareAttacked(
  board: readonly (Piece | null)[],
  target: Square,
  byColor: Color,
): boolean {
  const tf = fileOf(target);
  const tr = rankOf(target);

  // Pawn attacks (a pawn of `byColor` sitting behind target along capture diagonals)
  const pawnAttackRank = byColor === 'w' ? tr - 1 : tr + 1;
  if (pawnAttackRank >= 0 && pawnAttackRank < 8) {
    for (const df of [-1, 1]) {
      const pf = tf + df;
      if (pf >= 0 && pf < 8) {
        const piece = board[makeSquare(pf, pawnAttackRank)];
        if (piece?.color === byColor && piece.role === 'p') {
          return true;
        }
      }
    }
  }

  // Knight attacks
  for (const [df, dr] of KNIGHT_OFFSETS) {
    const f = tf + df;
    const r = tr + dr;
    if (isOnBoard(f, r)) {
      const piece = board[makeSquare(f, r)];
      if (piece?.color === byColor && piece.role === 'n') {
        return true;
      }
    }
  }

  // King attacks
  for (const [df, dr] of KING_OFFSETS) {
    const f = tf + df;
    const r = tr + dr;
    if (isOnBoard(f, r)) {
      const piece = board[makeSquare(f, r)];
      if (piece?.color === byColor && piece.role === 'k') {
        return true;
      }
    }
  }

  // Orthogonal sliding attacks (rook, queen)
  for (const [df, dr] of ORTHO_DIRS) {
    let f = tf + df;
    let r = tr + dr;
    while (isOnBoard(f, r)) {
      const piece = board[makeSquare(f, r)];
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

  // Diagonal sliding attacks (bishop, queen)
  for (const [df, dr] of DIAG_DIRS) {
    let f = tf + df;
    let r = tr + dr;
    while (isOnBoard(f, r)) {
      const piece = board[makeSquare(f, r)];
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

  return false;
}

export function isInCheck(board: readonly (Piece | null)[], color: Color): boolean {
  const kingSq = findKingSquare(board, color);
  if (kingSq === -1) {
    return false;
  }
  return isSquareAttacked(board, kingSq, oppositeColor(color));
}

export function applyMoveToBoardMut(
  board: (Piece | null)[],
  move: Move,
): void {
  const moving = board[move.from];
  if (moving === null || moving === undefined) {
    throw new Error(`No piece on source square ${move.from}`);
  }
  board[move.from] = null;

  if (move.kind === 'en-passant' && move.capturedSquare !== undefined) {
    board[move.capturedSquare] = null;
  }

  if (move.kind === 'promotion' && move.promotion !== undefined) {
    board[move.to] = { id: moving.id, color: moving.color, role: move.promotion };
  } else {
    board[move.to] = moving;
  }

  if (move.kind === 'castle-kingside') {
    const rankBase = rankOf(move.from) * 8;
    const rook = board[rankBase + 7];
    board[rankBase + 7] = null;
    board[rankBase + 5] = rook ?? null;
  } else if (move.kind === 'castle-queenside') {
    const rankBase = rankOf(move.from) * 8;
    const rook = board[rankBase];
    board[rankBase] = null;
    board[rankBase + 3] = rook ?? null;
  }
}

export function applyMoveToBoard(
  board: readonly (Piece | null)[],
  move: Move,
): (Piece | null)[] {
  const next = cloneBoard(board);
  applyMoveToBoardMut(next, move);
  return next;
}

function pushPromotionMoves(
  out: Move[],
  from: Square,
  to: Square,
  piece: Piece,
  captured: Piece | null,
): void {
  for (const promotion of PROMOTION_ROLES) {
    if (captured !== null) {
      out.push({
        from,
        to,
        pieceId: piece.id,
        pieceRole: piece.role,
        kind: 'promotion',
        promotion,
        capturedPieceId: captured.id,
        capturedRole: captured.role,
        capturedSquare: to,
      });
    } else {
      out.push({
        from,
        to,
        pieceId: piece.id,
        pieceRole: piece.role,
        kind: 'promotion',
        promotion,
      });
    }
  }
}

function generateSlidingMoves(
  out: Move[],
  board: readonly (Piece | null)[],
  from: Square,
  piece: Piece,
  dirs: readonly (readonly [number, number])[],
): void {
  const tf = fileOf(from);
  const tr = rankOf(from);
  for (const [df, dr] of dirs) {
    let f = tf + df;
    let r = tr + dr;
    while (isOnBoard(f, r)) {
      const to = makeSquare(f, r);
      const occupant = board[to];
      if (occupant === null || occupant === undefined) {
        out.push({
          from,
          to,
          pieceId: piece.id,
          pieceRole: piece.role,
          kind: 'normal',
        });
      } else {
        if (occupant.color !== piece.color) {
          out.push({
            from,
            to,
            pieceId: piece.id,
            pieceRole: piece.role,
            kind: 'normal',
            capturedPieceId: occupant.id,
            capturedRole: occupant.role,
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

export function generatePseudoLegalMoves(
  board: readonly (Piece | null)[],
  turn: Color,
  castling: CastlingRights,
  enPassantSquare: Square | null,
): Move[] {
  const moves: Move[] = [];
  const enemy = oppositeColor(turn);

  for (let from = 0; from < SQUARE_COUNT; from++) {
    const piece = board[from];
    if (piece === null || piece === undefined || piece.color !== turn) {
      continue;
    }
    const f = fileOf(from);
    const r = rankOf(from);

    switch (piece.role) {
      case 'p': {
        const dir = turn === 'w' ? 1 : -1;
        const startRank = turn === 'w' ? 1 : 6;
        const promoRank = turn === 'w' ? 7 : 0;
        const nextRank = r + dir;

        // Forward single & double push
        if (nextRank >= 0 && nextRank < 8) {
          const oneStep = makeSquare(f, nextRank);
          if (board[oneStep] === null) {
            if (nextRank === promoRank) {
              pushPromotionMoves(moves, from, oneStep, piece, null);
            } else {
              moves.push({
                from,
                to: oneStep,
                pieceId: piece.id,
                pieceRole: piece.role,
                kind: 'normal',
              });
              if (r === startRank) {
                const twoStep = makeSquare(f, r + 2 * dir);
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

          // Diagonal captures & en passant
          for (const df of [-1, 1]) {
            const cf = f + df;
            if (cf < 0 || cf >= 8) {
              continue;
            }
            const to = makeSquare(cf, nextRank);
            const target = board[to];
            if (target !== null && target !== undefined && target.color === enemy) {
              if (nextRank === promoRank) {
                pushPromotionMoves(moves, from, to, piece, target);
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
            } else if (enPassantSquare !== null && to === enPassantSquare) {
              const capSq = makeSquare(cf, r);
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
          if (!isOnBoard(nf, nr)) {
            continue;
          }
          const to = makeSquare(nf, nr);
          const occupant = board[to];
          if (occupant === null || occupant === undefined) {
            moves.push({
              from,
              to,
              pieceId: piece.id,
              pieceRole: piece.role,
              kind: 'normal',
            });
          } else if (occupant.color === enemy) {
            moves.push({
              from,
              to,
              pieceId: piece.id,
              pieceRole: piece.role,
              kind: 'normal',
              capturedPieceId: occupant.id,
              capturedRole: occupant.role,
              capturedSquare: to,
            });
          }
        }
        break;
      }

      case 'b':
        generateSlidingMoves(moves, board, from, piece, DIAG_DIRS);
        break;

      case 'r':
        generateSlidingMoves(moves, board, from, piece, ORTHO_DIRS);
        break;

      case 'q':
        generateSlidingMoves(moves, board, from, piece, ORTHO_DIRS);
        generateSlidingMoves(moves, board, from, piece, DIAG_DIRS);
        break;

      case 'k': {
        for (const [df, dr] of KING_OFFSETS) {
          const kf = f + df;
          const kr = r + dr;
          if (!isOnBoard(kf, kr)) {
            continue;
          }
          const to = makeSquare(kf, kr);
          const occupant = board[to];
          if (occupant === null || occupant === undefined) {
            moves.push({
              from,
              to,
              pieceId: piece.id,
              pieceRole: piece.role,
              kind: 'normal',
            });
          } else if (occupant.color === enemy) {
            moves.push({
              from,
              to,
              pieceId: piece.id,
              pieceRole: piece.role,
              kind: 'normal',
              capturedPieceId: occupant.id,
              capturedRole: occupant.role,
              capturedSquare: to,
            });
          }
        }

        // Castling
        const homeRank = turn === 'w' ? 0 : 7;
        const kingHome = makeSquare(4, homeRank);
        if (from === kingHome && !isSquareAttacked(board, kingHome, enemy)) {
          const canK = turn === 'w' ? castling.wK : castling.bK;
          const canQ = turn === 'w' ? castling.wQ : castling.bQ;

          if (canK) {
            const rookSq = makeSquare(7, homeRank);
            const rook = board[rookSq];
            const fSq = makeSquare(5, homeRank);
            const gSq = makeSquare(6, homeRank);
            if (
              rook?.color === turn &&
              rook.role === 'r' &&
              board[fSq] === null &&
              board[gSq] === null &&
              !isSquareAttacked(board, fSq, enemy) &&
              !isSquareAttacked(board, gSq, enemy)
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
            const rookSq = makeSquare(0, homeRank);
            const rook = board[rookSq];
            const dSq = makeSquare(3, homeRank);
            const cSq = makeSquare(2, homeRank);
            const bSq = makeSquare(1, homeRank);
            if (
              rook?.color === turn &&
              rook.role === 'r' &&
              board[dSq] === null &&
              board[cSq] === null &&
              board[bSq] === null &&
              !isSquareAttacked(board, dSq, enemy) &&
              !isSquareAttacked(board, cSq, enemy)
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
        break;
      }
    }
  }

  return moves;
}

export function isLegalMoveOnBoard(
  board: readonly (Piece | null)[],
  turn: Color,
  move: Move,
): boolean {
  const testBoard = applyMoveToBoard(board, move);
  return !isInCheck(testBoard, turn);
}

export function generateStandardLegalMoves(
  board: readonly (Piece | null)[],
  turn: Color,
  castling: CastlingRights,
  enPassantSquare: Square | null,
): Move[] {
  const pseudo = generatePseudoLegalMoves(board, turn, castling, enPassantSquare);
  const legal: Move[] = [];
  for (const move of pseudo) {
    if (isLegalMoveOnBoard(board, turn, move)) {
      legal.push(move);
    }
  }
  return legal;
}

export function updateCastlingRights(
  castling: CastlingRights,
  move: Move,
): CastlingRights {
  let { wK, wQ, bK, bQ } = castling;

  if (move.pieceRole === 'k') {
    if (move.from === 4) {
      wK = false;
      wQ = false;
    } else if (move.from === 60) {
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

export function computeEnPassantSquare(move: Move): Square | null {
  if (move.kind !== 'double-pawn') {
    return null;
  }
  return (move.from + move.to) / 2;
}

/**
 * Returns the en passant square if and only if the side to move has at least
 * one *legal* en passant capture onto it (used for FIDE threefold repetition).
 */
export function getEffectiveEnPassantSquare(
  board: readonly (Piece | null)[],
  turn: Color,
  enPassantSquare: Square | null,
): Square | null {
  if (enPassantSquare === null) {
    return null;
  }
  const epRank = rankOf(enPassantSquare);
  const epFile = fileOf(enPassantSquare);
  const pawnRank = turn === 'w' ? epRank - 1 : epRank + 1;
  const enemy = oppositeColor(turn);
  const capSq = makeSquare(epFile, pawnRank);
  const capPiece = board[capSq];
  if (capPiece?.color !== enemy || capPiece.role !== 'p') {
    return null;
  }
  for (const df of [-1, 1]) {
    const pf = epFile + df;
    if (pf < 0 || pf >= 8) {
      continue;
    }
    const from = makeSquare(pf, pawnRank);
    const pawn = board[from];
    if (pawn?.color === turn && pawn.role === 'p') {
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
      if (isLegalMoveOnBoard(board, turn, move)) {
        return enPassantSquare;
      }
    }
  }
  return null;
}

/**
 * Standard insufficient material check (aligned with FIDE dead-position basics):
 * - K vs K
 * - K+B vs K or K+N vs K
 * - K+B vs K+B when all bishops are on the same square color
 */
export function isInsufficientMaterial(board: readonly (Piece | null)[]): boolean {
  const minors: { color: Color; role: 'b' | 'n'; light: boolean }[] = [];

  for (let sq = 0; sq < SQUARE_COUNT; sq++) {
    const piece = board[sq];
    if (piece === null || piece === undefined || piece.role === 'k') {
      continue;
    }
    if (piece.role === 'p' || piece.role === 'r' || piece.role === 'q') {
      return false;
    }
    minors.push({ color: piece.color, role: piece.role, light: isLightSquare(sq) });
  }

  if (minors.length <= 1) {
    return true;
  }

  if (minors.length === 2) {
    const first = minors[0];
    const second = minors[1];
    if (
      first !== undefined &&
      second !== undefined &&
      first.role === 'b' &&
      second.role === 'b' &&
      first.color !== second.color &&
      first.light === second.light
    ) {
      return true;
    }
  }

  return false;
}
