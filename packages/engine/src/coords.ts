import type { Color, PieceRole, Square } from './types.js';

export const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
export const RANKS = ['1', '2', '3', '4', '5', '6', '7', '8'] as const;

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const SQUARE_COUNT = 64;

export function makeSquare(file: number, rank: number): Square {
  return rank * 8 + file;
}

export function fileOf(sq: Square): number {
  return sq & 7;
}

export function rankOf(sq: Square): number {
  return sq >> 3;
}

export function isOnBoard(file: number, rank: number): boolean {
  return file >= 0 && file < 8 && rank >= 0 && rank < 8;
}

export function isValidSquare(sq: number): sq is Square {
  return Number.isInteger(sq) && sq >= 0 && sq < SQUARE_COUNT;
}

export function squareToAlgebraic(sq: Square): string {
  const file = FILES[fileOf(sq)];
  const rank = RANKS[rankOf(sq)];
  if (file === undefined || rank === undefined) {
    throw new RangeError(`Invalid square index: ${sq}`);
  }
  return `${file}${rank}`;
}

export function algebraicToSquare(text: string): Square {
  if (text.length !== 2) {
    throw new Error(`Invalid algebraic square: "${text}"`);
  }
  const fileChar = text.charCodeAt(0) - 97; // 'a'
  const rankChar = text.charCodeAt(1) - 49; // '1'
  if (!isOnBoard(fileChar, rankChar)) {
    throw new Error(`Invalid algebraic square: "${text}"`);
  }
  return makeSquare(fileChar, rankChar);
}

export function oppositeColor(color: Color): Color {
  return color === 'w' ? 'b' : 'w';
}

export function isLightSquare(sq: Square): boolean {
  return ((fileOf(sq) + rankOf(sq)) & 1) === 1;
}

export function pieceSymbol(color: Color, role: PieceRole): string {
  return color === 'w' ? role.toUpperCase() : role;
}
