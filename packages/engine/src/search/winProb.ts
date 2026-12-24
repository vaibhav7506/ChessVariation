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
  readonly analyzedMovesCount: number;
  readonly elo: number | null;
  readonly low: number | null;
  readonly high: number | null;
  readonly margin: number | null;
  readonly acpl: number | null;
  readonly accuracy: number | null;
  readonly tier: string | null;
  readonly blunders: number;
  readonly mistakes: number;
  readonly inaccuracies: number;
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

interface EloMoveSample {
  readonly color: 'w' | 'b';
  readonly evalAfterWhiteCp: number;
  readonly evalBeforeMoverCp?: number;
  readonly evalAfterMoverCp?: number;
  readonly cpLoss?: number;
  readonly winProbLoss: number;
  readonly classification?: MoveClassification;
}

/**
 * Computes a single-game Elo estimate strictly from analyzed move quality
 * (same-move centipawn loss, win-probability accuracy, and error counts).
 *
 * Positions that were already completely decided (|eval| >= 750 cp before the
 * move) are excluded when enough competitive moves remain so losing garbage-time
 * moves cannot artificially dilute ACPL to ~0. No artificial anchor pull toward
 * an opponent's rating is applied.
 */
export function estimateSingleGameElo(params: {
  readonly moves: readonly EloMoveSample[];
  readonly playerColor: 'w' | 'b';
  readonly outcome: 'win' | 'draw' | 'loss';
  readonly opponentElo?: number;
  readonly minMoves?: number;
}): EloEstimateResult {
  const minMoves = params.minMoves ?? 6;
  const allSamples: {
    beforeCp: number;
    cpLoss: number;
    wpLoss: number;
    classification: MoveClassification;
  }[] = [];

  for (let i = 0; i < params.moves.length; i++) {
    const move = params.moves[i];
    if (move === undefined || move.color !== params.playerColor) {
      continue;
    }

    const prevWhiteCp =
      i > 0 ? (params.moves[i - 1]?.evalAfterWhiteCp ?? 0) : 25;
    const beforeCp =
      move.evalBeforeMoverCp !== undefined
        ? move.evalBeforeMoverCp
        : params.playerColor === 'w'
          ? prevWhiteCp
          : -prevWhiteCp;
    const afterCp =
      move.evalAfterMoverCp !== undefined
        ? move.evalAfterMoverCp
        : params.playerColor === 'w'
          ? move.evalAfterWhiteCp
          : -move.evalAfterWhiteCp;

    const clampedBefore = Math.max(-1200, Math.min(1200, beforeCp));
    const clampedAfter = Math.max(-1200, Math.min(1200, afterCp));
    const cpLoss =
      move.cpLoss !== undefined
        ? Math.min(600, Math.max(0, move.cpLoss))
        : Math.min(600, Math.max(0, clampedBefore - clampedAfter));
    const wpLoss = Math.max(0, move.winProbLoss);
    const classification =
      move.classification ?? classifyMoveByWinProbLoss(wpLoss, wpLoss <= 2);

    allSamples.push({ beforeCp, cpLoss, wpLoss, classification });
  }

  const playerMovesCount = allSamples.length;
  if (playerMovesCount < minMoves) {
    return {
      sufficientMoves: false,
      playerMovesCount,
      analyzedMovesCount: 0,
      elo: null,
      low: null,
      high: null,
      margin: null,
      acpl: null,
      accuracy: null,
      tier: null,
      blunders: 0,
      mistakes: 0,
      inaccuracies: 0,
      reason: `Play at least ${minMoves} moves for a single-game Elo estimate.`,
    };
  }

  // Count error tags across the whole game for full transparency.
  let blunders = 0;
  let mistakes = 0;
  let inaccuracies = 0;
  for (const s of allSamples) {
    if (s.classification === 'blunder') blunders++;
    else if (s.classification === 'mistake') mistakes++;
    else if (s.classification === 'inaccuracy') inaccuracies++;
  }

  // Exclude already-decided garbage-time positions (|eval| >= 600cp before move)
  // so repeated post-blunder moves don't record ~0 wpLoss/cpLoss and inflate the rating.
  // Keep competitive moves even when fewer than minMoves remain (e.g., player hung
  // their queen on move 3 and played on); only fall back if zero moves were contested.
  const competitive = allSamples.filter((s) => Math.abs(s.beforeCp) < 600);
  const scored = competitive.length > 0 ? competitive : allSamples;

  let cpSum = 0;
  const wpLosses: number[] = [];
  for (const s of scored) {
    cpSum += s.cpLoss;
    wpLosses.push(s.wpLoss);
  }
  const acpl = Math.round(cpSum / scored.length);
  const accuracy = averageAccuracy(wpLosses);

  // Calibrated purely from move quality across the full beginner-to-master range:
  //   ACPL 0 -> ~2600, 20 -> ~2150, 35 -> ~1865, 55 -> ~1540, 80 -> ~1215, 110 -> ~915, 150 -> ~625
  const acplElo = 2600 * Math.exp(-0.0095 * acpl);
  //   Acc 100% -> ~2650, 90% -> ~2060, 80% -> ~1580, 70% -> ~1200, 60% -> ~900, 50% -> ~680
  const accElo = 350 + 2300 * Math.pow(accuracy / 100, 2.8);

  const resultNudge =
    params.outcome === 'win' ? 40 : params.outcome === 'draw' ? 0 : -40;
  const raw = 0.55 * acplElo + 0.45 * accElo + resultNudge;
  const rounded = Math.round(Math.max(400, Math.min(2700, raw)) / 10) * 10;
  const margin = Math.max(140, Math.round(250 - Math.min(scored.length, 32) * 3));
  const low = Math.max(300, rounded - margin);
  const high = Math.min(2800, rounded + margin);

  return {
    sufficientMoves: true,
    playerMovesCount,
    analyzedMovesCount: scored.length,
    elo: rounded,
    low,
    high,
    margin,
    acpl,
    accuracy,
    tier: eloTierLabel(rounded),
    blunders,
    mistakes,
    inaccuracies,
  };
}
