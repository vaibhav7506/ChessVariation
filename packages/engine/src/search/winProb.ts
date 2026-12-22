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
