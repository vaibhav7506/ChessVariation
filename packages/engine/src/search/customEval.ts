import {
  fileOfDims,
  isOnBoardDims,
  makeSquareDims,
  rankOfDims,
  squareCountOf,
} from '../boardDims.js';
import type { Color, PieceRole } from '../types.js';
import type { VariableGameState } from '../variablePosition.js';

export const CUSTOM_MATE_SCORE = 30_000;

const PIECE_VALUE: Record<PieceRole, number> = {
  p: 100,
  n: 320,
  b: 335,
  r: 500,
  q: 920,
  k: 0,
};

const KNIGHT_DIRS: readonly (readonly [number, number])[] = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];

/**
 * Dimension-agnostic tactical & positional evaluation for variable-size boards:
 * - Material balance (with bishop pair)
 * - Passed pawns (exponential bonus scaled by promotion progress)
 * - Protected pawn chains & doubled pawn penalties
 * - Rook open & semi-open files
 * - Lightweight piece mobility (N, B, R, Q)
 * - Tapered king safety (edge/shield in middlegame, centralization in endgame)
 *
 * Returns centipawn-like relative evaluation from White's perspective.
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
  const { width, height } = dims;
  const count = squareCountOf(dims);
  const centerF = (width - 1) / 2;
  const centerR = (height - 1) / 2;
  const maxDist = Math.max(1, centerF + centerR);
  const maxRankStep = Math.max(1, height - 2);

  // Per-file pawn aggregates for passed/doubled/open-file detection
  const wPawnsOnFile = new Int16Array(width);
  const bPawnsOnFile = new Int16Array(width);
  const wMaxPawnRank = new Int16Array(width).fill(-1);
  const bMinPawnRank = new Int16Array(width).fill(height);

  let nonPawnMaterial = 0;
  let wBishops = 0;
  let bBishops = 0;
  let score = 0;

  for (let sq = 0; sq < count; sq++) {
    const p = board[sq];
    if (p === null || p === undefined) continue;
    const f = fileOfDims(sq, dims);
    const r = rankOfDims(sq, dims);
    if (p.role === 'p') {
      if (p.color === 'w') {
        wPawnsOnFile[f] = (wPawnsOnFile[f] ?? 0) + 1;
        if (r > (wMaxPawnRank[f] ?? -1)) wMaxPawnRank[f] = r;
      } else {
        bPawnsOnFile[f] = (bPawnsOnFile[f] ?? 0) + 1;
        if (r < (bMinPawnRank[f] ?? height)) bMinPawnRank[f] = r;
      }
    } else if (p.role !== 'k') {
      nonPawnMaterial += PIECE_VALUE[p.role];
    }
  }

  const endgameBlend = 1 - Math.min(1, nonPawnMaterial / 3600);

  for (let sq = 0; sq < count; sq++) {
    const p = board[sq];
    if (p === null || p === undefined) continue;
    const sign = p.color === 'w' ? 1 : -1;
    const f = fileOfDims(sq, dims);
    const r = rankOfDims(sq, dims);
    const dist = Math.abs(f - centerF) + Math.abs(r - centerR);
    const centrality = 1 - dist / maxDist;
    let pieceScore = PIECE_VALUE[p.role];

    switch (p.role) {
      case 'p': {
        const progress =
          p.color === 'w'
            ? Math.max(0, r - 1) / maxRankStep
            : Math.max(0, height - 2 - r) / maxRankStep;
        pieceScore += progress * 48 + centrality * 14;

        // Passed pawn bonus (huge on Horde / 40-pawn boards)
        let passed = true;
        for (let df = -1; df <= 1; df++) {
          const cf = f + df;
          if (cf < 0 || cf >= width) continue;
          if (p.color === 'w') {
            if ((bMinPawnRank[cf] ?? height) > r && (bPawnsOnFile[cf] ?? 0) > 0) {
              // Check if any black pawn stands ahead of this white pawn
              for (let rr = r + 1; rr < height; rr++) {
                const occ = board[makeSquareDims(cf, rr, dims)];
                if (occ?.color === 'b' && occ.role === 'p') {
                  passed = false;
                  break;
                }
              }
            }
          } else if ((wMaxPawnRank[cf] ?? -1) < r && (wPawnsOnFile[cf] ?? 0) > 0) {
            for (let rr = r - 1; rr >= 0; rr--) {
              const occ = board[makeSquareDims(cf, rr, dims)];
              if (occ?.color === 'w' && occ.role === 'p') {
                passed = false;
                break;
              }
            }
          }
          if (!passed) break;
        }
        if (passed) {
          pieceScore += 22 + Math.round(progress * progress * 145);
        }

        // Defended pawn chain bonus
        const backR = p.color === 'w' ? r - 1 : r + 1;
        if (backR >= 0 && backR < height) {
          for (const df of [-1, 1]) {
            const pf = f + df;
            if (pf < 0 || pf >= width) continue;
            const sup = board[makeSquareDims(pf, backR, dims)];
            if (sup?.color === p.color && sup.role === 'p') {
              pieceScore += 14;
              break;
            }
          }
        }
        break;
      }

      case 'n': {
        pieceScore += centrality * 38;
        let mob = 0;
        for (const [df, dr] of KNIGHT_DIRS) {
          const nf = f + df;
          const nr = r + dr;
          if (!isOnBoardDims(nf, nr, dims)) continue;
          const occ = board[makeSquareDims(nf, nr, dims)];
          if (occ === null || occ === undefined || occ.color !== p.color) mob++;
        }
        pieceScore += mob * 4;
        break;
      }

      case 'b': {
        if (p.color === 'w') wBishops++;
        else bBishops++;
        pieceScore += centrality * 26;
        let mob = 0;
        for (const [df, dr] of [[-1, -1], [-1, 1], [1, -1], [1, 1]] as const) {
          let nf = f + df;
          let nr = r + dr;
          while (isOnBoardDims(nf, nr, dims)) {
            const occ = board[makeSquareDims(nf, nr, dims)];
            if (occ === null || occ === undefined) {
              mob++;
            } else {
              if (occ.color !== p.color) mob++;
              break;
            }
            nf += df;
            nr += dr;
          }
        }
        pieceScore += mob * 3.5;
        break;
      }

      case 'r': {
        pieceScore += centrality * 12;
        const ownP = p.color === 'w' ? (wPawnsOnFile[f] ?? 0) : (bPawnsOnFile[f] ?? 0);
        const enemyP = p.color === 'w' ? (bPawnsOnFile[f] ?? 0) : (wPawnsOnFile[f] ?? 0);
        if (ownP === 0 && enemyP === 0) pieceScore += 28;
        else if (ownP === 0) pieceScore += 14;
        // 2nd-to-last rank (pig) bonus
        if ((p.color === 'w' && r === height - 2) || (p.color === 'b' && r === 1)) {
          pieceScore += 22;
        }
        break;
      }

      case 'q': {
        pieceScore += centrality * 18;
        let mob = 0;
        for (const [df, dr] of [
          [-1, -1], [-1, 1], [1, -1], [1, 1],
          [-1, 0], [1, 0], [0, -1], [0, 1],
        ] as const) {
          let nf = f + df;
          let nr = r + dr;
          while (isOnBoardDims(nf, nr, dims)) {
            const occ = board[makeSquareDims(nf, nr, dims)];
            if (occ === null || occ === undefined) {
              mob++;
            } else {
              if (occ.color !== p.color) mob++;
              break;
            }
            nf += df;
            nr += dr;
          }
        }
        pieceScore += mob * 1.5;
        break;
      }

      case 'k': {
        // Tapered: safer near own back edge in middlegame, centralized in endgame
        const shieldR = p.color === 'w' ? r + 1 : r - 1;
        let shield = 0;
        if (shieldR >= 0 && shieldR < height) {
          for (let df = -1; df <= 1; df++) {
            const sf = f + df;
            if (sf < 0 || sf >= width) continue;
            const occ = board[makeSquareDims(sf, shieldR, dims)];
            if (occ?.color === p.color && occ.role === 'p') shield++;
          }
        }
        const mgSafety = -centrality * 28 + shield * 14;
        const egCenter = centrality * 42;
        pieceScore += mgSafety * (1 - endgameBlend) + egCenter * endgameBlend;
        break;
      }
    }

    score += sign * pieceScore;
  }

  // Doubled pawn penalties
  for (let f = 0; f < width; f++) {
    const wp = wPawnsOnFile[f] ?? 0;
    const bp = bPawnsOnFile[f] ?? 0;
    if (wp > 1) score -= (wp - 1) * 14;
    if (bp > 1) score += (bp - 1) * 14;
  }

  if (wBishops >= 2) score += 35;
  if (bBishops >= 2) score -= 35;

  // Mild tempo bonus keeps side-to-move slightly proactive
  const tempoColor: Color = state.turn;
  score += tempoColor === 'w' ? 8 : -8;

  return Math.round(score);
}

/** Relative evaluation from the side-to-move perspective (for negamax). */
export function evaluateVariableForTurn(state: VariableGameState): number {
  const whiteCp = evaluateVariableCpWhite(state);
  return state.turn === 'w' ? whiteCp : -whiteCp;
}
