import {
  cpToWinProb,
  MATE_SCORE,
  type Color,
  type GameResult,
} from '@hidden-queen/engine';

/** Matches MATE_BOUND in engine search.ts (MATE_SCORE - 256). */
const MATE_BOUND = MATE_SCORE - 256;

export interface EvalBarDisplay {
  /** White win probability in [0, 1]. */
  readonly whiteWinProb: number;
  /** Short label rendered inside the bar (e.g. "+1.4", "-0.6", "M3", "1-0", "½-½"). */
  readonly label: string;
  /** Optional search depth used to produce the evaluation. */
  readonly depth?: number;
  /** True when showing a terminal game result rather than an engine eval. */
  readonly isGameOver?: boolean;
  /** In Hidden Queen review, optional Truth evaluation marker in [0, 1]. */
  readonly truthWinProb?: number;
  /** In Hidden Queen review, optional Truth evaluation label (e.g. "+1.4"). */
  readonly truthLabel?: string;
  /** True when main fill represents Hidden Queen Belief rather than Truth. */
  readonly isBeliefMain?: boolean;
}

export function clampWinProb(value: number): number {
  if (!Number.isFinite(value)) {
    return 0.5;
  }
  return Math.max(0, Math.min(1, value));
}

export function isMateScore(cp: number): boolean {
  return Math.abs(cp) >= MATE_BOUND;
}

/**
 * Maps a White-perspective centipawn score to White win probability in [0, 1]
 * using the engine's existing `cpToWinProb` formula. Mate scores map to 1 or 0.
 */
export function cpToWhiteWinProb01(cp: number): number {
  if (Number.isNaN(cp)) {
    return 0.5;
  }
  if (cp >= MATE_BOUND) {
    return 1;
  }
  if (cp <= -MATE_BOUND) {
    return 0;
  }
  return clampWinProb(cpToWinProb(cp) / 100);
}

/**
 * Formats a White-perspective centipawn score into a short bar label.
 * Mate scores render as "M3" (White mating) or "-M3" (Black mating).
 */
export function formatEvalLabel(cp: number): string {
  if (!Number.isFinite(cp)) {
    return '0.0';
  }
  if (cp >= MATE_BOUND) {
    const ply = Math.max(0, MATE_SCORE - Math.round(cp));
    const moves = Math.max(1, Math.ceil(ply / 2));
    return ply === 0 ? '1-0' : `M${moves}`;
  }
  if (cp <= -MATE_BOUND) {
    const ply = Math.max(0, MATE_SCORE - Math.round(Math.abs(cp)));
    const moves = Math.max(1, Math.ceil(ply / 2));
    return ply === 0 ? '0-1' : `-M${moves}`;
  }
  const pawns = cp / 100;
  if (Math.abs(pawns) < 0.05) {
    return '0.0';
  }
  return `${pawns > 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export function cpToEvalBarDisplay(
  cpWhite: number,
  depth?: number,
): EvalBarDisplay {
  return {
    whiteWinProb: cpToWhiteWinProb01(cpWhite),
    label: formatEvalLabel(cpWhite),
    ...(depth !== undefined ? { depth } : {}),
  };
}

export function gameResultToEvalBar(
  status: GameResult,
  timeoutWinner: Color | null,
): EvalBarDisplay | null {
  if (timeoutWinner !== null) {
    return {
      whiteWinProb: timeoutWinner === 'w' ? 1 : 0,
      label: timeoutWinner === 'w' ? '1-0' : '0-1',
      isGameOver: true,
    };
  }
  if (status.status === 'ongoing') {
    return null;
  }
  if (status.status === 'draw') {
    return {
      whiteWinProb: 0.5,
      label: '½-½',
      isGameOver: true,
    };
  }
  return {
    whiteWinProb: status.winner === 'w' ? 1 : 0,
    label: status.winner === 'w' ? '1-0' : '0-1',
    isGameOver: true,
  };
}

export function getAdvantagedSide(whiteWinProb: number): Color {
  return clampWinProb(whiteWinProb) >= 0.5 ? 'w' : 'b';
}

export function formatWinSummary(whiteWinProb: number): string {
  const wp = clampWinProb(whiteWinProb);
  const whitePct = Math.round(wp * 100);
  const blackPct = 100 - whitePct;
  if (whitePct === 50) {
    return 'Even (50% each)';
  }
  return whitePct > 50
    ? `White ${whitePct}% to win`
    : `Black ${blackPct}% to win`;
}

export function buildEvalAriaLabel(params: {
  readonly whiteWinProb: number;
  readonly label?: string;
  readonly depth?: number;
  readonly isGameOver?: boolean;
  readonly isBeliefMain?: boolean;
  readonly truthWinProb?: number;
  readonly truthLabel?: string;
}): string {
  const parts: string[] = [];
  if (params.isGameOver === true) {
    parts.push('Game over');
    if (params.label !== undefined) {
      parts.push(
        params.label === '1-0'
          ? 'White wins (1-0)'
          : params.label === '0-1'
            ? 'Black wins (0-1)'
            : 'Draw (½-½)',
      );
    }
    return parts.join(', ');
  }

  const winText = formatWinSummary(params.whiteWinProb);
  parts.push(params.isBeliefMain === true ? `${winText} (belief)` : winText);

  if (params.label !== undefined && params.label.length > 0) {
    parts.push(`eval ${params.label}`);
  }
  if (params.truthLabel !== undefined && params.truthLabel.length > 0) {
    const truthSummary =
      params.truthWinProb !== undefined
        ? `, ${formatWinSummary(params.truthWinProb)}`
        : '';
    parts.push(`truth marker ${params.truthLabel}${truthSummary}`);
  }
  if (params.depth !== undefined && params.depth > 0) {
    parts.push(`approx., depth ${params.depth}`);
  }
  return parts.join(', ');
}
