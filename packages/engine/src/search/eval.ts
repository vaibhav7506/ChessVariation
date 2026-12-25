import { fileOf, rankOf, SQUARE_COUNT } from '../coords.js';
import type { Color, Piece, PieceRole } from '../types.js';

export const MATERIAL_CP: Record<PieceRole, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
};

// PeSTO-inspired tapered middlegame & endgame piece values (centipawns).
export const MG_VALUE: readonly number[] = [0, 82, 337, 365, 477, 1025, 0];
export const EG_VALUE: readonly number[] = [0, 94, 281, 297, 512, 936, 0];
export const PHASE_INC: readonly number[] = [0, 0, 1, 1, 2, 4, 0];

// Piece-square tables oriented from a8 (top, index 0) to h1 (bottom, index 63) for White.
// We flip vertically for White sq index (0=a1..63=h8 -> pstIdx = ((7-rank)<<3)|file).
const MG_PAWN_PST: readonly number[] = [
  0,   0,   0,   0,   0,   0,   0,   0,
  98, 134,  61,  95,  68, 126,  34, -11,
  -6,   7,  26,  31,  65,  56,  25, -20,
  -14,  13,   6,  21,  23,  12,  17, -23,
  -27,  -2,  -5,  12,  17,   6,  10, -25,
  -26,  -4,  -4, -10,   3,   3,  33, -12,
  -35,  -1, -20, -23, -15,  24,  38, -22,
  0,   0,   0,   0,   0,   0,   0,   0,
];

const EG_PAWN_PST: readonly number[] = [
  0,   0,   0,   0,   0,   0,   0,   0,
  178, 173, 158, 134, 147, 132, 165, 187,
  94, 100,  85,  67,  56,  53,  82,  84,
  32,  24,  13,   5,  -2,   4,  17,  17,
  13,   9,  -3,  -7,  -7,  -8,   3,  -1,
  4,   7,  -6,   1,   0,  -5,  -1,  -8,
  13,   8,   8,  10,  13,   0,   2,  -7,
  0,   0,   0,   0,   0,   0,   0,   0,
];

const MG_KNIGHT_PST: readonly number[] = [
  -167, -89, -34, -49,  61, -97, -15, -107,
  -73, -41,  72,  36,  23,  62,   7,  -17,
  -47,  60,  37,  65,  84, 129,  73,   44,
  -9,  17,  19,  53,  37,  69,  18,   22,
  -13,   4,  16,  13,  28,  19,  21,   -8,
  -23,  -9,  12,  10,  19,  17,  25,  -16,
  -29, -53, -12,  -3,  -1,  18, -14,  -19,
  -105, -21, -58, -33, -17, -28, -19,  -23,
];

const EG_KNIGHT_PST: readonly number[] = [
  -58, -38, -13, -28, -31, -27, -63, -99,
  -25,  -8, -25,  -2,  -9, -25, -24, -52,
  -24, -20,  10,   9,  -1,  -9, -19, -41,
  -17,   3,  22,  22,  22,  11,   8, -18,
  -18,  -6,  16,  25,  16,  17,   4, -18,
  -23,  -3,  -1,  15,  10,  -3, -20, -22,
  -42, -20, -10,  -5,  -2, -20, -23, -44,
  -29, -51, -23, -15, -22, -18, -50, -64,
];

const MG_BISHOP_PST: readonly number[] = [
  -29,   4, -82, -37, -25, -42,   7,  -8,
  -26,  16, -18, -13,  30,  59,  18, -47,
  -16,  37,  43,  40,  35,  50,  37,  -2,
  -4,   5,  19,  50,  37,  37,   7,  -2,
  -6,  13,  13,  26,  34,  12,  10,   4,
  0,  15,  15,  15,  14,  27,  18,  10,
  4,  15,  16,   0,   7,  21,  33,   1,
  -33,  -3, -14, -21, -13, -12, -39, -21,
];

const EG_BISHOP_PST: readonly number[] = [
  -14, -21, -11,  -8, -7,  -9, -17, -24,
  -8,  -4,   7, -12, -3, -13,  -4, -14,
  2,  -8,   0,  -1, -2,   6,   0,   4,
  -3,   9,  12,   9, 14,  10,   3,   2,
  -6,   3,  13,  19,  7,  10,  -3,  -9,
  -12,  -3,   8,  10, 13,   3,  -7, -15,
  -14, -18,  -7,  -1,  4,  -9, -15, -27,
  -23,  -9, -23,  -5, -9, -16,  -5, -17,
];

const MG_ROOK_PST: readonly number[] = [
  32,  42,  32,  51, 63,  9,  31,  43,
  27,  32,  58,  62, 80, 67,  26,  44,
  -5,  19,  26,  36, 17, 45,  61,  16,
  -24, -11,   7,  26, 24, 35,  -8, -20,
  -36, -26, -12,  -1,  9, -7,   6, -23,
  -45, -25, -16, -17,  3,  0,  -5, -33,
  -44, -16, -20,  -9, -1, 11,  -6, -71,
  -19, -13,   1,  17, 16,  7, -37, -26,
];

const EG_ROOK_PST: readonly number[] = [
  13, 10, 18, 15, 12,  12,   8,   5,
  11, 13, 13, 11, -3,   3,   8,   3,
  7,  7,  7,  5,  4,  -3,  -5,  -3,
  4,  3, 13,  1,  2,   1,  -1,   2,
  3,  5,  8,  4, -5,  -6,  -8, -11,
  -4,  0, -5, -1, -7, -12,  -8, -16,
  -6, -6,  0,  2, -9,  -9, -11,  -3,
  -9,  2,  3, -1, -5, -13,   4, -20,
];

const MG_QUEEN_PST: readonly number[] = [
  -28,   0,  29,  12,  59,  44,  43,  45,
  -24, -39,  -5,   1, -16,  57,  28,  54,
  -13, -17,   7,   8,  29,  56,  47,  57,
  -27, -27, -16, -16,  -1,  17,  -2,   1,
  -9, -26,  -9, -10,  -2,  -4,   3,  -3,
  -14,   2, -11,  -2,  -5,   2,  14,   5,
  -35,  -8,  11,   2,   8,  15,  -3,   1,
  -1, -18,  -9,  10, -15, -25, -31, -50,
];

const EG_QUEEN_PST: readonly number[] = [
  -9,  22,  22,  27,  27,  19,  10,  20,
  -17,  20,  32,  41,  58,  25,  30,   0,
  -20,   6,   9,  49,  47,  35,  19,   9,
  3,  22,  24,  45,  57,  40,  57,  36,
  -18,  28,  19,  47,  31,  34,  39,  23,
  -16, -27,  15,   6,   9,  17,  10,   5,
  -22, -23, -30, -16, -16, -23, -36, -32,
  -33, -28, -22, -43,  -5, -32, -20, -41,
];

const MG_KING_PST: readonly number[] = [
  -65,  23,  16, -15, -56, -34,   2,  13,
  29,  -1, -20,  -7,  -8,  -4, -38, -29,
  -9,  24,   2, -16, -20,   6,  22, -22,
  -17, -20, -12, -27, -30, -25, -14, -36,
  -49,  -1, -27, -39, -46, -44, -33, -51,
  -14, -14, -22, -46, -44, -30, -15, -27,
  1,   7,  -8, -64, -43, -16,   9,   8,
  -15,  36,  12, -54,   8, -28,  24,  14,
];

const EG_KING_PST: readonly number[] = [
  -74, -35, -18, -18, -11,  15,   4, -17,
  -12,  17,  14,  17,  17,  38,  23,  11,
  10,  17,  23,  15,  20,  45,  44,  13,
  -8,  22,  24,  27,  26,  33,  26,   3,
  -18,  -4,  21,  24,  27,  23,   9, -11,
  -19,  -3,  11,  21,  23,  16,   7,  -9,
  -27, -11,   4,  13,  14,   4,  -5, -17,
  -53, -34, -21, -11, -28, -14, -24, -43,
];

const MG_PST_BY_CODE: readonly (readonly number[])[] = [
  MG_PAWN_PST,
  MG_KNIGHT_PST,
  MG_BISHOP_PST,
  MG_ROOK_PST,
  MG_QUEEN_PST,
  MG_KING_PST,
];

const EG_PST_BY_CODE: readonly (readonly number[])[] = [
  EG_PAWN_PST,
  EG_KNIGHT_PST,
  EG_BISHOP_PST,
  EG_ROOK_PST,
  EG_QUEEN_PST,
  EG_KING_PST,
];

// Precomputed combined MG and EG tables indexed by [pieceCode][sq] (pieceCode 1..12).
// 1..6 = White P,N,B,R,Q,K; 7..12 = Black P,N,B,R,Q,K.
// Stored from White's perspective (positive for White, already flipped for Black).
export const MG_TABLE = new Int16Array(13 * 64);
export const EG_TABLE = new Int16Array(13 * 64);

for (let roleIdx = 1; roleIdx <= 6; roleIdx++) {
  const mgPst = MG_PST_BY_CODE[roleIdx - 1] ?? MG_PAWN_PST;
  const egPst = EG_PST_BY_CODE[roleIdx - 1] ?? EG_PAWN_PST;
  const mgVal = MG_VALUE[roleIdx] ?? 0;
  const egVal = EG_VALUE[roleIdx] ?? 0;

  for (let sq = 0; sq < 64; sq++) {
    const f = fileOf(sq);
    const r = rankOf(sq);
    const wIdx = ((7 - r) << 3) | f;
    const bIdx = (r << 3) | f;

    MG_TABLE[roleIdx * 64 + sq] = mgVal + (mgPst[wIdx] ?? 0);
    EG_TABLE[roleIdx * 64 + sq] = egVal + (egPst[wIdx] ?? 0);

    MG_TABLE[(roleIdx + 6) * 64 + sq] = mgVal + (mgPst[bIdx] ?? 0);
    EG_TABLE[(roleIdx + 6) * 64 + sq] = egVal + (egPst[bIdx] ?? 0);
  }
}

// Passed pawn bonuses by advance distance (index 0..7 = rank 1..8 for White).
const PASSED_PAWN_MG = [0, 5, 10, 18, 32, 58, 95, 0] as const;
const PASSED_PAWN_EG = [0, 10, 18, 34, 62, 108, 172, 0] as const;

// Mobility bonuses (MG, EG) per accessible square above baseline.
const KNIGHT_MOB_MG = 4;
const KNIGHT_MOB_EG = 4;
const BISHOP_MOB_MG = 4;
const BISHOP_MOB_EG = 5;
const ROOK_MOB_MG = 2;
const ROOK_MOB_EG = 3;
const QUEEN_MOB_MG = 1;
const QUEEN_MOB_EG = 2;

const ROLE_TO_CODE: Record<PieceRole, number> = {
  p: 1,
  n: 2,
  b: 3,
  r: 4,
  q: 5,
  k: 6,
};

const BISHOP_PAIR_MG = 32;
const BISHOP_PAIR_EG = 48;
const DOUBLED_PAWN_MG = -11;
const DOUBLED_PAWN_EG = -18;
const ISOLATED_PAWN_MG = -12;
const ISOLATED_PAWN_EG = -14;
const ROOK_OPEN_MG = 20;
const ROOK_OPEN_EG = 12;
const ROOK_SEMI_OPEN_MG = 10;
const ROOK_SEMI_OPEN_EG = 6;
const TEMPO_MG = 12;
const TEMPO_EG = 8;

const KNIGHT_DF = [-2, -2, -1, -1, 1, 1, 2, 2] as const;
const KNIGHT_DR = [-1, 1, -2, 2, -2, 2, -1, 1] as const;
const DIAG_DF = [1, 1, -1, -1] as const;
const DIAG_DR = [1, -1, 1, -1] as const;
const ORTHO_DF = [1, -1, 0, 0] as const;
const ORTHO_DR = [0, 0, 1, -1] as const;

// Reusable scratch arrays for zero-allocation pawn file stats.
const wPawnCountByFile = new Int8Array(8);
const bPawnCountByFile = new Int8Array(8);
const wPawnMaxRankByFile = new Int8Array(8); // highest rank (0..7) of white pawn
const bPawnMinRankByFile = new Int8Array(8); // lowest rank (0..7) of black pawn

export const DEFAULT_SECRECY_BONUS_CP = 0;

export interface SecretEvalOptions {
  readonly wSecretSq?: number;
  readonly bSecretSq?: number;
  /** Optional bonus (in cp) while a player's secret piece remains hidden. Default 0. */
  readonly secrecyBonusCp?: number;
}

/**
 * Fast tapered middlegame/endgame evaluation on a packed Int8Array(64) board.
 * Piece codes: 0=empty, 1..6=wP..wK, 7..12=bP..bK.
 * In Hidden Queen mode, unrevealed secret squares (`wSecretSq`, `bSecretSq`)
 * are valued as queens from the start so revealing never creates a material jump.
 * Returns centipawns from `turn`'s perspective.
 */
export function evaluateFast(
  cells: Int8Array,
  turn: 0 | 1, // 0 = white, 1 = black
  wKingSq: number,
  bKingSq: number,
  wSecretSq = -1,
  bSecretSq = -1,
  secrecyBonusCp = DEFAULT_SECRECY_BONUS_CP,
): number {
  let mg = 0;
  let eg = 0;
  let phase = 0;
  let wBishops = 0;
  let bBishops = 0;

  wPawnCountByFile.fill(0);
  bPawnCountByFile.fill(0);
  wPawnMaxRankByFile.fill(-1);
  bPawnMinRankByFile.fill(8);

  // Pass 1: material, PST, phase, bishop counts, pawn file statistics.
  for (let sq = 0; sq < 64; sq++) {
    const rawCode = cells[sq] ?? 0;
    if (rawCode === 0) continue;
    const isWhite = rawCode <= 6;
    const isSecret = sq === (isWhite ? wSecretSq : bSecretSq);
    const code = isSecret ? (isWhite ? 5 : 11) : rawCode;
    const role = isWhite ? code : code - 6;
    const offset = code * 64 + sq;

    if (isWhite) {
      mg += MG_TABLE[offset] ?? 0;
      eg += EG_TABLE[offset] ?? 0;
      if (role === 3) wBishops++;
      else if (role === 1) {
        const f = sq & 7;
        const r = sq >> 3;
        wPawnCountByFile[f] = (wPawnCountByFile[f] ?? 0) + 1;
        if (r > (wPawnMaxRankByFile[f] ?? -1)) wPawnMaxRankByFile[f] = r;
      }
    } else {
      mg -= MG_TABLE[offset] ?? 0;
      eg -= EG_TABLE[offset] ?? 0;
      if (role === 3) bBishops++;
      else if (role === 1) {
        const f = sq & 7;
        const r = sq >> 3;
        bPawnCountByFile[f] = (bPawnCountByFile[f] ?? 0) + 1;
        if (r < (bPawnMinRankByFile[f] ?? 8)) bPawnMinRankByFile[f] = r;
      }
    }
    phase += PHASE_INC[role] ?? 0;
  }

  if (wBishops >= 2) {
    mg += BISHOP_PAIR_MG;
    eg += BISHOP_PAIR_EG;
  }
  if (bBishops >= 2) {
    mg -= BISHOP_PAIR_MG;
    eg -= BISHOP_PAIR_EG;
  }

  // Doubled & isolated pawn evaluation.
  for (let f = 0; f < 8; f++) {
    const wc = wPawnCountByFile[f] ?? 0;
    if (wc > 0) {
      if (wc > 1) {
        mg += (wc - 1) * DOUBLED_PAWN_MG;
        eg += (wc - 1) * DOUBLED_PAWN_EG;
      }
      const wLeft = f > 0 ? (wPawnCountByFile[f - 1] ?? 0) : 0;
      const wRight = f < 7 ? (wPawnCountByFile[f + 1] ?? 0) : 0;
      if (wLeft === 0 && wRight === 0) {
        mg += ISOLATED_PAWN_MG;
        eg += ISOLATED_PAWN_EG;
      }
    }
    const bc = bPawnCountByFile[f] ?? 0;
    if (bc > 0) {
      if (bc > 1) {
        mg -= (bc - 1) * DOUBLED_PAWN_MG;
        eg -= (bc - 1) * DOUBLED_PAWN_EG;
      }
      const bLeft = f > 0 ? (bPawnCountByFile[f - 1] ?? 0) : 0;
      const bRight = f < 7 ? (bPawnCountByFile[f + 1] ?? 0) : 0;
      if (bLeft === 0 && bRight === 0) {
        mg -= ISOLATED_PAWN_MG;
        eg -= ISOLATED_PAWN_EG;
      }
    }
  }

  // Pass 2: passed pawns, rook open files, mobility (single fast scan).
  for (let sq = 0; sq < 64; sq++) {
    const rawCode = cells[sq] ?? 0;
    if (rawCode === 0) continue;
    const isWhite = rawCode <= 6;
    const isSecret = sq === (isWhite ? wSecretSq : bSecretSq);
    const code = isSecret ? (isWhite ? 5 : 11) : rawCode;
    const role = isWhite ? code : code - 6;
    if (role === 6) continue;
    const f = sq & 7;
    const r = sq >> 3;

    if (role === 1) {
      if (isWhite) {
        // Passed if no black pawn sits ahead on f-1, f, f+1
        let passed = true;
        const fMin = f > 0 ? f - 1 : 0;
        const fMax = f < 7 ? f + 1 : 7;
        for (let pf = fMin; pf <= fMax; pf++) {
          const bMinR = bPawnMinRankByFile[pf] ?? 8;
          if (bMinR < 8 && bMinR > r) {
            passed = false;
            break;
          }
        }
        if (passed) {
          mg += PASSED_PAWN_MG[r] ?? 0;
          eg += PASSED_PAWN_EG[r] ?? 0;
        }
      } else {
        let passed = true;
        const fMin = f > 0 ? f - 1 : 0;
        const fMax = f < 7 ? f + 1 : 7;
        for (let pf = fMin; pf <= fMax; pf++) {
          const wMaxR = wPawnMaxRankByFile[pf] ?? -1;
          if (wMaxR >= 0 && wMaxR < r) {
            passed = false;
            break;
          }
        }
        if (passed) {
          const adv = 7 - r;
          mg -= PASSED_PAWN_MG[adv] ?? 0;
          eg -= PASSED_PAWN_EG[adv] ?? 0;
        }
      }
    } else if (role === 2) {
      let mob = 0;
      for (let i = 0; i < 8; i++) {
        const nf = f + (KNIGHT_DF[i] ?? 0);
        const nr = r + (KNIGHT_DR[i] ?? 0);
        if (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
          const occ = cells[(nr << 3) | nf] ?? 0;
          if (occ === 0 || (isWhite ? occ > 6 : occ <= 6)) mob++;
        }
      }
      const d = mob - 4;
      if (isWhite) {
        mg += d * KNIGHT_MOB_MG;
        eg += d * KNIGHT_MOB_EG;
      } else {
        mg -= d * KNIGHT_MOB_MG;
        eg -= d * KNIGHT_MOB_EG;
      }
    } else if (role === 3) {
      let mob = 0;
      for (let i = 0; i < 4; i++) {
        const df = DIAG_DF[i] ?? 0;
        const dr = DIAG_DR[i] ?? 0;
        let nf = f + df;
        let nr = r + dr;
        while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
          const occ = cells[(nr << 3) | nf] ?? 0;
          if (occ === 0) {
            mob++;
          } else {
            if (isWhite ? occ > 6 : occ <= 6) mob++;
            break;
          }
          nf += df;
          nr += dr;
        }
      }
      const d = mob - 6;
      if (isWhite) {
        mg += d * BISHOP_MOB_MG;
        eg += d * BISHOP_MOB_EG;
      } else {
        mg -= d * BISHOP_MOB_MG;
        eg -= d * BISHOP_MOB_EG;
      }
    } else if (role === 4) {
      const ownPawns = isWhite ? (wPawnCountByFile[f] ?? 0) : (bPawnCountByFile[f] ?? 0);
      const enemyPawns = isWhite ? (bPawnCountByFile[f] ?? 0) : (wPawnCountByFile[f] ?? 0);
      if (ownPawns === 0) {
        const oMg = enemyPawns === 0 ? ROOK_OPEN_MG : ROOK_SEMI_OPEN_MG;
        const oEg = enemyPawns === 0 ? ROOK_OPEN_EG : ROOK_SEMI_OPEN_EG;
        if (isWhite) {
          mg += oMg;
          eg += oEg;
        } else {
          mg -= oMg;
          eg -= oEg;
        }
      }
      let mob = 0;
      for (let i = 0; i < 4; i++) {
        const df = ORTHO_DF[i] ?? 0;
        const dr = ORTHO_DR[i] ?? 0;
        let nf = f + df;
        let nr = r + dr;
        while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
          const occ = cells[(nr << 3) | nf] ?? 0;
          if (occ === 0) {
            mob++;
          } else {
            if (isWhite ? occ > 6 : occ <= 6) mob++;
            break;
          }
          nf += df;
          nr += dr;
        }
      }
      const d = mob - 7;
      if (isWhite) {
        mg += d * ROOK_MOB_MG;
        eg += d * ROOK_MOB_EG;
      } else {
        mg -= d * ROOK_MOB_MG;
        eg -= d * ROOK_MOB_EG;
      }
    } else if (role === 5) {
      let mob = 0;
      for (let i = 0; i < 4; i++) {
        const df = DIAG_DF[i] ?? 0;
        const dr = DIAG_DR[i] ?? 0;
        let nf = f + df;
        let nr = r + dr;
        while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
          const occ = cells[(nr << 3) | nf] ?? 0;
          if (occ === 0) mob++;
          else {
            if (isWhite ? occ > 6 : occ <= 6) mob++;
            break;
          }
          nf += df;
          nr += dr;
        }
      }
      for (let i = 0; i < 4; i++) {
        const df = ORTHO_DF[i] ?? 0;
        const dr = ORTHO_DR[i] ?? 0;
        let nf = f + df;
        let nr = r + dr;
        while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
          const occ = cells[(nr << 3) | nf] ?? 0;
          if (occ === 0) mob++;
          else {
            if (isWhite ? occ > 6 : occ <= 6) mob++;
            break;
          }
          nf += df;
          nr += dr;
        }
      }
      const d = mob - 13;
      if (isWhite) {
        mg += d * QUEEN_MOB_MG;
        eg += d * QUEEN_MOB_EG;
      } else {
        mg -= d * QUEEN_MOB_MG;
        eg -= d * QUEEN_MOB_EG;
      }
    }
  }

  // MG King pawn shield (castled king safety; secret queens are not pawns).
  if (wKingSq >= 0) {
    const wf = wKingSq & 7;
    const wr = wKingSq >> 3;
    if (wr === 0 && (wf <= 2 || wf >= 5)) {
      const fMin = wf > 0 ? wf - 1 : 0;
      const fMax = wf < 7 ? wf + 1 : 7;
      for (let pf = fMin; pf <= fMax; pf++) {
        const sq1 = (1 << 3) | pf;
        const sq2 = (2 << 3) | pf;
        const c1 = cells[sq1] ?? 0;
        const c2 = cells[sq2] ?? 0;
        if (c1 === 1 && sq1 !== wSecretSq) mg += 14;
        else if (c2 === 1 && sq2 !== wSecretSq) mg += 7;
        else mg -= 14;
      }
    }
  }
  if (bKingSq >= 0) {
    const bf = bKingSq & 7;
    const br = bKingSq >> 3;
    if (br === 7 && (bf <= 2 || bf >= 5)) {
      const fMin = bf > 0 ? bf - 1 : 0;
      const fMax = bf < 7 ? bf + 1 : 7;
      for (let pf = fMin; pf <= fMax; pf++) {
        const sq1 = (6 << 3) | pf;
        const sq2 = (5 << 3) | pf;
        const c1 = cells[sq1] ?? 0;
        const c2 = cells[sq2] ?? 0;
        if (c1 === 7 && sq1 !== bSecretSq) mg -= 14;
        else if (c2 === 7 && sq2 !== bSecretSq) mg -= 7;
        else mg += 14;
      }
    }
  }

  // Optional tunable secrecy term (default 0).
  if (secrecyBonusCp !== 0) {
    if (wSecretSq >= 0) {
      mg += secrecyBonusCp;
      eg += secrecyBonusCp;
    }
    if (bSecretSq >= 0) {
      mg -= secrecyBonusCp;
      eg -= secrecyBonusCp;
    }
  }

  if (phase > 24) phase = 24;
  const egPhase = 24 - phase;
  const whiteScore = Math.trunc((mg * phase + eg * egPhase) / 24);
  const tempo = Math.trunc((TEMPO_MG * phase + TEMPO_EG * egPhase) / 24);

  return turn === 0 ? whiteScore + tempo : -whiteScore + tempo;
}

const SCRATCH_CELLS = new Int8Array(64);

/**
 * Static board evaluation in centipawns from White's perspective.
 * In Hidden Queen mode, pass `options.wSecretSq` / `options.bSecretSq` so
 * unrevealed secret pieces are valued as queens from the start.
 */
export function evaluateBoardWhite(
  board: readonly (Piece | null)[],
  options?: SecretEvalOptions,
): number {
  let wKingSq = -1;
  let bKingSq = -1;
  for (let sq = 0; sq < SQUARE_COUNT; sq++) {
    const piece = board[sq];
    if (piece === null || piece === undefined) {
      SCRATCH_CELLS[sq] = 0;
    } else {
      const code = ROLE_TO_CODE[piece.role] + (piece.color === 'b' ? 6 : 0);
      SCRATCH_CELLS[sq] = code;
      if (code === 6) wKingSq = sq;
      else if (code === 12) bKingSq = sq;
    }
  }
  return evaluateFast(
    SCRATCH_CELLS,
    0,
    wKingSq,
    bKingSq,
    options?.wSecretSq ?? -1,
    options?.bSecretSq ?? -1,
    options?.secrecyBonusCp ?? DEFAULT_SECRECY_BONUS_CP,
  );
}

/** Static evaluation in centipawns from `turn`'s perspective. */
export function evaluateBoard(
  board: readonly (Piece | null)[],
  turn: Color,
  options?: SecretEvalOptions,
): number {
  let wKingSq = -1;
  let bKingSq = -1;
  for (let sq = 0; sq < SQUARE_COUNT; sq++) {
    const piece = board[sq];
    if (piece === null || piece === undefined) {
      SCRATCH_CELLS[sq] = 0;
    } else {
      const code = ROLE_TO_CODE[piece.role] + (piece.color === 'b' ? 6 : 0);
      SCRATCH_CELLS[sq] = code;
      if (code === 6) wKingSq = sq;
      else if (code === 12) bKingSq = sq;
    }
  }
  return evaluateFast(
    SCRATCH_CELLS,
    turn === 'w' ? 0 : 1,
    wKingSq,
    bKingSq,
    options?.wSecretSq ?? -1,
    options?.bSecretSq ?? -1,
    options?.secrecyBonusCp ?? DEFAULT_SECRECY_BONUS_CP,
  );
}

export { fileOf, rankOf };
