import {
  fileOfDims,
  rankOfDims,
  squareCountOf,
} from '../boardDims.js';
import type { PieceRole } from '../types.js';
import type { VariableGameState } from '../variablePosition.js';

export const CUSTOM_MATE_SCORE = 30_000;

const PIECE_VALUE: Record<PieceRole, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
};

/**
 * Dimension-agnostic evaluation for variable-size boards (no 8x8 PST):
 * - Material balance
 * - Normalized centralization scaled to `width` and `height`
 * - Normalized pawn advancement toward the opponent's back rank
 * - Small bishop-pair bonus
 *
 * Returns a **relative evaluation** in centipawn-like units from White's perspective.
 */
export function evaluateVariableCpWhite(state: VariableGameState): number {
  if (state.status.status === 'checkmate') {
    return state.status.winner === 'w' ? CUSTOM_MATE_SCORE : -CUSTOM_MATE_SCORE;
  }
  if (state.status.status === 'draw') {
    return 0;
  }
  if (state.status.status === 'resigned') {
    return state.status.winner === 'w' ? CUSTOM_MATE_SCORE : -CUSTOM_MATE_SCORE;
  }

  const { dims, board } = state;
  const count = squareCountOf(dims);
  const centerF = (dims.width - 1) / 2;
  const centerR = (dims.height - 1) / 2;
  const maxDist = Math.max(1, centerF + centerR);
  const maxRankStep = Math.max(1, dims.height - 2);

  let score = 0;
  let wBishops = 0;
  let bBishops = 0;

  for (let sq = 0; sq < count; sq++) {
    const piece = board[sq];
    if (piece === null || piece === undefined) continue;
    const sign = piece.color === 'w' ? 1 : -1;
    const mat = PIECE_VALUE[piece.role];
    const f = fileOfDims(sq, dims);
    const r = rankOfDims(sq, dims);

    // Normalized closeness to board center [0..1]
    const dist = Math.abs(f - centerF) + Math.abs(r - centerR);
    const centrality = 1 - dist / maxDist;

    let posBonus = 0;
    switch (piece.role) {
      case 'p': {
        const progress =
          piece.color === 'w'
            ? Math.max(0, r - 1) / maxRankStep
            : Math.max(0, dims.height - 2 - r) / maxRankStep;
        // Encourage pawns to advance steadily and occupy central files slightly.
        posBonus = progress * 55 + centrality * 12;
        break;
      }
      case 'n':
        posBonus = centrality * 32;
        break;
      case 'b':
        posBonus = centrality * 22;
        if (piece.color === 'w') wBishops++;
        else bBishops++;
        break;
      case 'r':
        posBonus = centrality * 10;
        break;
      case 'q':
        posBonus = centrality * 14;
        break;
      case 'k':
        // Mild safety nudge toward edges/back when heavy pieces exist; kept tiny.
        posBonus = -centrality * 6;
        break;
    }

    score += sign * (mat + posBonus);
  }

  if (wBishops >= 2) score += 28;
  if (bBishops >= 2) score -= 28;

  return Math.round(score);
}

/** Relative evaluation from the side-to-move perspective (for negamax). */
export function evaluateVariableForTurn(state: VariableGameState): number {
  const whiteCp = evaluateVariableCpWhite(state);
  return state.turn === 'w' ? whiteCp : -whiteCp;
}
