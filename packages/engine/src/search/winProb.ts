import { MATE_SCORE } from './search.js';

export type MoveClassification =
  | 'best'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder';

/**
 * Converts a centipawn evaluation (from a player's perspective) to win
 * probability in [0, 100] using the logistic curve popularized by Lichess.
 */
export function cpToWinProb(cp: number): number {
  if (cp >= MATE_SCORE - 100) return 100;
  if (cp <= -(MATE_SCORE - 100)) return 0;
  const clamped = Math.max(-2000, Math.min(2000, cp));
  const prob = 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
  return Math.max(0, Math.min(100, prob));
}

export function classifyMoveByWinProbLoss(
  loss: number,
  isEngineBest: boolean,
): MoveClassification {
  if (isEngineBest || loss <= 2) {
    return 'best';
  }
  if (loss <= 5) {
    return 'good';
  }
  if (loss <= 10) {
    return 'inaccuracy';
  }
  if (loss <= 20) {
    return 'mistake';
  }
  return 'blunder';
}

export function moveAccuracyFromLoss(loss: number): number {
  const clampedLoss = Math.max(0, loss);
  const acc = 103.1668 * Math.exp(-0.04354 * clampedLoss) - 3.1669;
  return Math.max(0, Math.min(100, acc));
}

export function averageAccuracy(losses: readonly number[]): number {
  if (losses.length === 0) {
    return 100;
  }
  let sum = 0;
  for (const loss of losses) {
    sum += moveAccuracyFromLoss(loss);
  }
  return Math.round((sum / losses.length) * 10) / 10;
}

export interface EloEstimateResult {
  readonly sufficientMoves: boolean;
  readonly playerMovesCount: number;
  readonly elo: number | null;
  readonly low: number | null;
  readonly high: number | null;
  readonly margin: number | null;
  readonly acpl: number | null;
  readonly accuracy: number | null;
  readonly tier: string | null;
  readonly reason?: string;
}

export function eloTierLabel(elo: number): string {
  if (elo >= 2200) return 'Master-level game';
  if (elo >= 1900) return 'Expert / Candidate';
  if (elo >= 1600) return 'Strong club player';
  if (elo >= 1300) return 'Club / Intermediate';
  if (elo >= 1000) return 'Casual player';
  if (elo >= 700) return 'Beginner';
  return 'New to chess';
}

/**
 * Computes a rough single-game Elo estimate from reviewed moves (ACPL + accuracy)
 * blended with the game outcome against an anchored opponent rating.
 * Single-game estimates carry wide uncertainty; always present [low, high].
 */
export function estimateSingleGameElo(params: {
  readonly moves: readonly {
    readonly color: 'w' | 'b';
    readonly evalAfterWhiteCp: number;
    readonly winProbLoss: number;
  }[];
  readonly playerColor: 'w' | 'b';
  readonly outcome: 'win' | 'draw' | 'loss';
  readonly opponentElo: number;
  readonly minMoves?: number;
}): EloEstimateResult {
  const minMoves = params.minMoves ?? 6;
  const cpLosses: number[] = [];
  const wpLosses: number[] = [];

  for (let i = 0; i < params.moves.length; i++) {
    const move = params.moves[i];
    if (move === undefined || move.color !== params.playerColor) {
      continue;
    }
    const prevWhiteCp =
      i > 0 ? (params.moves[i - 1]?.evalAfterWhiteCp ?? 0) : 25;
    const beforeCp =
      params.playerColor === 'w' ? prevWhiteCp : -prevWhiteCp;
    const afterCp =
      params.playerColor === 'w'
        ? move.evalAfterWhiteCp
        : -move.evalAfterWhiteCp;

    // Clamp extreme mate swings so a single missed mate does not skew the entire game.
    const clampedBefore = Math.max(-1000, Math.min(1000, beforeCp));
    const clampedAfter = Math.max(-1000, Math.min(1000, afterCp));
    const cpLoss = Math.min(500, Math.max(0, clampedBefore - clampedAfter));
    cpLosses.push(cpLoss);
    wpLosses.push(move.winProbLoss);
  }

  const playerMovesCount = cpLosses.length;
  if (playerMovesCount < minMoves) {
    return {
      sufficientMoves: false,
      playerMovesCount,
      elo: null,
      low: null,
      high: null,
      margin: null,
      acpl: null,
      accuracy: null,
      tier: null,
      reason: `Play at least ${minMoves} moves for a single-game Elo estimate.`,
    };
  }

  let cpSum = 0;
  for (const loss of cpLosses) {
    cpSum += loss;
  }
  const acpl = Math.round(cpSum / playerMovesCount);
  const accuracy = averageAccuracy(wpLosses);

  // Smooth exponential ACPL -> Elo mapping calibrated to typical online game ratings.
  const acplElo = 2600 * Math.exp(-0.0085 * acpl);
  const resultDelta =
    params.outcome === 'win' ? 140 : params.outcome === 'draw' ? 0 : -110;
  const resultAnchor = params.opponentElo + resultDelta;

  const blended = 0.7 * acplElo + 0.3 * resultAnchor;
  const rounded = Math.round(Math.max(400, Math.min(2700, blended)) / 10) * 10;
  const margin = Math.max(140, Math.round(240 - Math.min(playerMovesCount, 30) * 3));
  const low = Math.max(300, rounded - margin);
  const high = Math.min(2800, rounded + margin);

  return {
    sufficientMoves: true,
    playerMovesCount,
    elo: rounded,
    low,
    high,
    margin,
    acpl,
    accuracy,
    tier: eloTierLabel(rounded),
  };
}
