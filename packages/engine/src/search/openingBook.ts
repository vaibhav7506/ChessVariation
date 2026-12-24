import { getEffectiveEnPassantSquare } from '../position.js';
import type { FullState } from '../types.js';
import { computePositionKey } from '../zobrist.js';
import { MAGNUS_BOOK_DATA, type BookMoveTuple } from './magnusBookData.js';

export interface BookLookupResult {
  readonly uci: string;
  readonly scorePct: number;
  readonly games: number;
  readonly alternatives: number;
}

function entryScore(entry: BookMoveTuple): number {
  const [, w, d, l] = entry;
  const n = w + d + l;
  if (n === 0) return 0;
  return (w + 0.5 * d) / n;
}

/**
 * Looks up a position in the Magnus Carlsen online-games opening book.
 * Filters out poor-scoring outliers (score < 35% when stronger options exist)
 * and selects among top candidates weighted by `count * (score + 0.1)^2`.
 *
 * Pass a deterministic `rng` function in tests for reproducible selection.
 */
export function lookupMagnusBookMove(
  state: Pick<FullState, 'board' | 'turn' | 'castling' | 'enPassantSquare'>,
  rng: () => number = Math.random,
): BookLookupResult | null {
  const effEp = getEffectiveEnPassantSquare(
    state.board,
    state.turn,
    state.enPassantSquare,
  );
  const keyHex = computePositionKey(
    state.board,
    state.turn,
    state.castling,
    effEp,
  ).toString(16);

  const entries = MAGNUS_BOOK_DATA[keyHex];
  if (entries === undefined || entries.length === 0) {
    return null;
  }

  // Prefer moves with decent empirical score (avoid one-sided trap/blunder losses).
  const bestScore = Math.max(...entries.map(entryScore));
  const healthy = entries.filter((e) => {
    const s = entryScore(e);
    return s >= 0.35 || s >= bestScore - 0.15;
  });
  const pool = healthy.length > 0 ? healthy : entries;

  // Weight each candidate by frequency and squared empirical score so strong
  // mainlines dominate while still offering natural GM opening variety.
  const weights: number[] = [];
  let totalWeight = 0;
  for (const e of pool) {
    const [, w, d, l] = e;
    const n = w + d + l;
    const s = entryScore(e);
    const weight = n * Math.pow(s + 0.1, 2);
    weights.push(weight);
    totalWeight += weight;
  }

  if (totalWeight <= 0) {
    return null;
  }

  let pick = rng() * totalWeight;
  let chosen = pool[0];
  for (let i = 0; i < pool.length; i++) {
    const w = weights[i] ?? 0;
    const entry = pool[i];
    if (entry === undefined) continue;
    pick -= w;
    if (pick <= 0) {
      chosen = entry;
      break;
    }
  }

  if (chosen === undefined) {
    return null;
  }
  const [uci, w, d, l] = chosen;
  const games = w + d + l;
  return {
    uci,
    scorePct: Math.round(entryScore(chosen) * 1000) / 10,
    games,
    alternatives: pool.length,
  };
}
