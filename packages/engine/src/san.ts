import { FILES, fileOf, RANKS, rankOf, squareToAlgebraic } from './coords.js';
import type { Move } from './types.js';

export function formatUci(move: Move): string {
  const base = `${squareToAlgebraic(move.from)}${squareToAlgebraic(move.to)}`;
  return move.promotion !== undefined ? `${base}${move.promotion}` : base;
}

/**
 * Formats a move in Standard Algebraic Notation without check/checkmate suffix.
 */
export function formatSanBase(
  move: Move,
  legalMoves: readonly Move[],
): string {
  if (move.kind === 'castle-kingside') {
    return 'O-O';
  }
  if (move.kind === 'castle-queenside') {
    return 'O-O-O';
  }

  const isCapture = move.capturedPieceId !== undefined;
  const toAlg = squareToAlgebraic(move.to);

  if (move.pieceRole === 'p') {
    const filePrefix = isCapture ? `${FILES[fileOf(move.from)] ?? ''}x` : '';
    const promoSuffix =
      move.promotion !== undefined ? `=${move.promotion.toUpperCase()}` : '';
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
    const fromFile = fileOf(move.from);
    const fromRank = rankOf(move.from);
    const sameFile = ambiguous.some((other) => fileOf(other.from) === fromFile);
    const sameRank = ambiguous.some((other) => rankOf(other.from) === fromRank);
    if (!sameFile) {
      disambiguation = FILES[fromFile] ?? '';
    } else if (!sameRank) {
      disambiguation = RANKS[fromRank] ?? '';
    } else {
      disambiguation = `${FILES[fromFile] ?? ''}${RANKS[fromRank] ?? ''}`;
    }
  }

  const captureMark = isCapture ? 'x' : '';
  return `${pieceLetter}${disambiguation}${captureMark}${toAlg}`;
}

export function formatSan(
  move: Move,
  legalMoves: readonly Move[],
  givesCheck: boolean,
  isCheckmate: boolean,
): string {
  const base = formatSanBase(move, legalMoves);
  if (isCheckmate) {
    return `${base}#`;
  }
  if (givesCheck) {
    return `${base}+`;
  }
  return base;
}

/** Normalizes castling zeros and strips check/annotation suffixes for SAN matching. */
export function normalizeSanToken(token: string): string {
  const trimmed = token.trim().replace(/[+#!?]+$/g, '');
  if (trimmed === '0-0' || trimmed === '0-0-0') {
    return trimmed.replace(/0/g, 'O');
  }
  return trimmed;
}

export function matchSanMove(
  sanToken: string,
  legalMoves: readonly Move[],
): Move {
  const target = normalizeSanToken(sanToken);
  const matches = legalMoves.filter(
    (candidate) => formatSanBase(candidate, legalMoves) === target,
  );
  if (matches.length === 1 && matches[0] !== undefined) {
    return matches[0];
  }
  if (matches.length === 0) {
    throw new Error(`Illegal or unrecognized SAN move: "${sanToken}"`);
  }
  throw new Error(`Ambiguous SAN move: "${sanToken}"`);
}
