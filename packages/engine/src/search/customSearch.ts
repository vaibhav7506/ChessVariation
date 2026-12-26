import { formatUciDims, parseUciDims, squareCountOf, type BoardDims } from '../boardDims.js';
import { createGameFromCustomSetup, type CustomSetup } from '../customSetup.js';
import { standardRuleset } from '../rulesets/standard.js';
import type { Color, FullState, Move, PieceRole } from '../types.js';
import {
  applyVariableMove,
  getVariableLegalMoves,
  type VariableGameState,
} from '../variablePosition.js';
import { CUSTOM_MATE_SCORE, evaluateVariableCpWhite } from './customEval.js';
import { searchBestMove } from './search.js';

export const DEFAULT_CUSTOM_MAX_DEPTH = 5;
export const DEFAULT_CUSTOM_MAX_NODES = 1_500_000;
export const DEFAULT_CUSTOM_TIME_LIMIT_MS = 1800;

export interface CustomSearchOptions {
  /** Supports depth 1..12 (identical range to Standard mode). */
  readonly maxDepth?: number;
  readonly maxNodes?: number;
  readonly timeLimitMs?: number;
  readonly shouldCancel?: () => boolean;
}

export interface CustomSearchResult {
  readonly bestMove: Move | null;
  readonly bestMoveUci: string | null;
  readonly relativeEvalCpWhite: number;
  readonly depth: number;
  readonly nodes: number;
  readonly timedOut: boolean;
  readonly nodeCapped: boolean;
}

// Piece codes for FastVarBoard (0=empty, 1..6=wPNBRQK, 7..12=bPNBRQK)
const VP = 1;
const VN = 2;
const VB = 3;
const VR = 4;
const VQ = 5;
const VK = 6;

const ROLE_TO_CODE: Record<PieceRole, number> = {
  p: 1,
  n: 2,
  b: 3,
  r: 4,
  q: 5,
  k: 6,
};

const CODE_TO_PROMO: readonly (PieceRole | undefined)[] = [
  undefined,
  undefined,
  'n',
  'b',
  'r',
  'q',
];

const PIECE_VAL = [0, 100, 320, 335, 500, 920, 0, 100, 320, 335, 500, 920, 0] as const;
const MVV_VAL = [0, 100, 320, 335, 500, 920, 20000, 100, 320, 335, 500, 920, 20000] as const;

const KNIGHT_DF = [-2, -2, -1, -1, 1, 1, 2, 2] as const;
const KNIGHT_DR = [-1, 1, -2, 2, -2, 2, -1, 1] as const;
const KING_DF = [-1, -1, -1, 0, 0, 1, 1, 1] as const;
const KING_DR = [-1, 0, 1, -1, 1, -1, 0, 1] as const;
const BISHOP_DF = [-1, -1, 1, 1] as const;
const BISHOP_DR = [-1, 1, -1, 1] as const;
const ROOK_DF = [-1, 1, 0, 0] as const;
const ROOK_DR = [0, 0, -1, 1] as const;

// Packed move layout (fits 144 squares in 8 bits each):
//   bits  0..7 : from (0..143)
//   bits  8..15: to   (0..143)
//   bits 16..18: promo (0=none, 2=N, 3=B, 4=R, 5=Q)
//   bits 19..20: flag (0=normal, 1=ep, 2=doublePawn)
//   bits 21..24: captured code (0..12)
const FLAG_NORMAL = 0;
const FLAG_EP = 1;
const FLAG_DOUBLE_PAWN = 2;

function packMove(from: number, to: number, promo: number, flag: number, captured: number): number {
  return from | (to << 8) | (promo << 16) | (flag << 19) | (captured << 21);
}
function mFrom(m: number): number {
  return m & 255;
}
function mTo(m: number): number {
  return (m >> 8) & 255;
}
function mPromo(m: number): number {
  return (m >> 16) & 7;
}
function mFlag(m: number): number {
  return (m >> 19) & 3;
}
function mCap(m: number): number {
  return (m >> 21) & 15;
}

// Deterministic 32-bit split Zobrist keys for up to 144 squares (zero BigInt GC)
const MAX_SQ = 144;
const Z_PIECE_LO = new Uint32Array(13 * MAX_SQ);
const Z_PIECE_HI = new Uint32Array(13 * MAX_SQ);
const Z_EP_LO = new Uint32Array(13);
const Z_EP_HI = new Uint32Array(13);

let zSeed = 0xa341316c;
function nextZ(): number {
  zSeed = (zSeed + 0x6d2b79f5) | 0;
  let t = zSeed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}
for (let i = 0; i < 13 * MAX_SQ; i++) {
  Z_PIECE_LO[i] = nextZ();
  Z_PIECE_HI[i] = nextZ();
}
const Z_SIDE_LO = nextZ();
const Z_SIDE_HI = nextZ();
for (let i = 0; i < 13; i++) {
  Z_EP_LO[i] = nextZ();
  Z_EP_HI[i] = nextZ();
}

// Flat typed-array TT (262,144 entries, zero GC)
const TT_SIZE = 1 << 18;
const TT_MASK = TT_SIZE - 1;
const TT_NONE = 0;
const TT_EXACT = 1;
const TT_LOWER = 2;
const TT_UPPER = 3;
const MAX_PLY = 64;
const MAX_Q_PLY = 8;
const INF = 1_000_000;
const MATE_BOUND = CUSTOM_MATE_SCORE - 256;

const VAR_TT_KEY_LO = new Uint32Array(TT_SIZE);
const VAR_TT_KEY_HI = new Uint32Array(TT_SIZE);
const VAR_TT_MOVE = new Int32Array(TT_SIZE);
const VAR_TT_SCORE = new Int32Array(TT_SIZE);
const VAR_TT_DEPTH = new Int8Array(TT_SIZE);
const VAR_TT_FLAG = new Uint8Array(TT_SIZE);
const VAR_KILLERS_0 = new Int32Array(MAX_PLY);
const VAR_KILLERS_1 = new Int32Array(MAX_PLY);
const VAR_HISTORY = new Int32Array(2 * MAX_SQ * MAX_SQ);
const VAR_MOVE_BUFS = Array.from({ length: MAX_PLY }, () => new Int32Array(512));
const VAR_SCORE_BUFS = Array.from({ length: MAX_PLY }, () => new Int32Array(512));

interface VarUndo {
  epSq: number;
  halfMove: number;
  hLo: number;
  hHi: number;
  wKingSq: number;
  bKingSq: number;
  movedCode: number;
  capturedCode: number;
  capSq: number;
}

/**
 * Zero-allocation mutable board for fast alpha-beta search on variable-size
 * boards (4x4..12x12). Mirrors variablePosition.ts legality (no castling on
 * non-8x8 boards).
 */
class FastVarBoard {
  public readonly cells = new Uint8Array(MAX_SQ);
  public w = 8;
  public h = 8;
  public count = 64;
  public turn = 0; // 0 = white, 1 = black
  public epSq = -1;
  public halfMove = 0;
  public wKingSq = -1;
  public bKingSq = -1;
  public hLo = 0;
  public hHi = 0;
  public nonPawnCount = 0;

  // Scratch arrays for zero-alloc eval
  private readonly wPawnsOnFile = new Int16Array(12);
  private readonly bPawnsOnFile = new Int16Array(12);
  private readonly wMaxPawnRank = new Int16Array(12);
  private readonly bMinPawnRank = new Int16Array(12);

  private readonly undoStack: VarUndo[] = Array.from({ length: 128 }, () => ({
    epSq: -1,
    halfMove: 0,
    hLo: 0,
    hHi: 0,
    wKingSq: -1,
    bKingSq: -1,
    movedCode: 0,
    capturedCode: 0,
    capSq: -1,
  }));
  private undoTop = 0;

  public loadFromState(state: VariableGameState): void {
    this.w = state.dims.width;
    this.h = state.dims.height;
    this.count = squareCountOf(state.dims);
    this.cells.fill(0);
    this.wKingSq = -1;
    this.bKingSq = -1;
    this.nonPawnCount = 0;
    this.undoTop = 0;

    for (let sq = 0; sq < this.count; sq++) {
      const p = state.board[sq];
      if (p === null || p === undefined) continue;
      const role = ROLE_TO_CODE[p.role];
      const code = p.color === 'w' ? role : role + 6;
      this.cells[sq] = code;
      if (code === VK) this.wKingSq = sq;
      else if (code === VK + 6) this.bKingSq = sq;
      else if (role >= VN && role <= VQ) this.nonPawnCount++;
    }

    this.turn = state.turn === 'w' ? 0 : 1;
    this.epSq = state.enPassantSquare ?? -1;
    this.halfMove = state.halfMoveClock;
    this.recomputeHash();
  }

  private recomputeHash(): void {
    let lo = 0;
    let hi = 0;
    for (let sq = 0; sq < this.count; sq++) {
      const c = this.cells[sq] ?? 0;
      if (c !== 0) {
        const idx = c * MAX_SQ + sq;
        lo ^= Z_PIECE_LO[idx] ?? 0;
        hi ^= Z_PIECE_HI[idx] ?? 0;
      }
    }
    if (this.turn === 1) {
      lo ^= Z_SIDE_LO;
      hi ^= Z_SIDE_HI;
    }
    if (this.epSq >= 0) {
      const f = this.epSq % this.w;
      lo ^= Z_EP_LO[f] ?? 0;
      hi ^= Z_EP_HI[f] ?? 0;
    }
    this.hLo = lo >>> 0;
    this.hHi = hi >>> 0;
  }

  public isAttacked(sq: number, bySide: number): boolean {
    const w = this.w;
    const h = this.h;
    const f = sq % w;
    const r = (sq / w) | 0;
    const cells = this.cells;
    const enemyOffset = bySide * 6;
    const eP = VP + enemyOffset;
    const eN = VN + enemyOffset;
    const eB = VB + enemyOffset;
    const eR = VR + enemyOffset;
    const eQ = VQ + enemyOffset;
    const eK = VK + enemyOffset;

    // Pawns
    const pawnR = bySide === 0 ? r - 1 : r + 1;
    if (pawnR >= 0 && pawnR < h) {
      const rowBase = pawnR * w;
      if (f > 0 && (cells[rowBase + f - 1] ?? 0) === eP) return true;
      if (f + 1 < w && (cells[rowBase + f + 1] ?? 0) === eP) return true;
    }

    // Knights
    for (let i = 0; i < 8; i++) {
      const nf = f + (KNIGHT_DF[i] ?? 0);
      const nr = r + (KNIGHT_DR[i] ?? 0);
      if (nf >= 0 && nf < w && nr >= 0 && nr < h) {
        if ((cells[nr * w + nf] ?? 0) === eN) return true;
      }
    }

    // Kings
    for (let i = 0; i < 8; i++) {
      const kf = f + (KING_DF[i] ?? 0);
      const kr = r + (KING_DR[i] ?? 0);
      if (kf >= 0 && kf < w && kr >= 0 && kr < h) {
        if ((cells[kr * w + kf] ?? 0) === eK) return true;
      }
    }

    // Diagonals (B, Q)
    for (let d = 0; d < 4; d++) {
      const df = BISHOP_DF[d] ?? 0;
      const dr = BISHOP_DR[d] ?? 0;
      let nf = f + df;
      let nr = r + dr;
      while (nf >= 0 && nf < w && nr >= 0 && nr < h) {
        const c = cells[nr * w + nf] ?? 0;
        if (c !== 0) {
          if (c === eB || c === eQ) return true;
          break;
        }
        nf += df;
        nr += dr;
      }
    }

    // Orthogonals (R, Q)
    for (let d = 0; d < 4; d++) {
      const df = ROOK_DF[d] ?? 0;
      const dr = ROOK_DR[d] ?? 0;
      let nf = f + df;
      let nr = r + dr;
      while (nf >= 0 && nf < w && nr >= 0 && nr < h) {
        const c = cells[nr * w + nf] ?? 0;
        if (c !== 0) {
          if (c === eR || c === eQ) return true;
          break;
        }
        nf += df;
        nr += dr;
      }
    }

    return false;
  }

  public isInCheck(side: number): boolean {
    const kSq = side === 0 ? this.wKingSq : this.bKingSq;
    return kSq >= 0 && this.isAttacked(kSq, side ^ 1);
  }

  public makeMove(move: number): void {
    const from = mFrom(move);
    const to = mTo(move);
    const promo = mPromo(move);
    const flag = mFlag(move);
    const cells = this.cells;
    const moved = cells[from] ?? 0;
    const side = this.turn;
    const undo = this.undoStack[this.undoTop++];
    if (undo === undefined) return;

    undo.epSq = this.epSq;
    undo.halfMove = this.halfMove;
    undo.hLo = this.hLo;
    undo.hHi = this.hHi;
    undo.wKingSq = this.wKingSq;
    undo.bKingSq = this.bKingSq;
    undo.movedCode = moved;

    let lo = this.hLo;
    let hi = this.hHi;
    if (this.epSq >= 0) {
      const ef = this.epSq % this.w;
      lo ^= Z_EP_LO[ef] ?? 0;
      hi ^= Z_EP_HI[ef] ?? 0;
    }

    let capSq = to;
    let captured = cells[to] ?? 0;
    if (flag === FLAG_EP) {
      capSq = side === 0 ? to - this.w : to + this.w;
      captured = cells[capSq] ?? 0;
      cells[capSq] = 0;
    }
    undo.capSq = capSq;
    undo.capturedCode = captured;

    if (captured !== 0) {
      const ci = captured * MAX_SQ + capSq;
      lo ^= Z_PIECE_LO[ci] ?? 0;
      hi ^= Z_PIECE_HI[ci] ?? 0;
      const cRole = captured > 6 ? captured - 6 : captured;
      if (cRole >= VN && cRole <= VQ) this.nonPawnCount--;
    }

    const fi = moved * MAX_SQ + from;
    lo ^= Z_PIECE_LO[fi] ?? 0;
    hi ^= Z_PIECE_HI[fi] ?? 0;
    cells[from] = 0;

    let placed = moved;
    if (promo !== 0) {
      placed = side === 0 ? promo : promo + 6;
      if (promo >= VN && promo <= VQ) this.nonPawnCount++;
    }
    const ti = placed * MAX_SQ + to;
    lo ^= Z_PIECE_LO[ti] ?? 0;
    hi ^= Z_PIECE_HI[ti] ?? 0;
    cells[to] = placed;

    if (moved === VK) this.wKingSq = to;
    else if (moved === VK + 6) this.bKingSq = to;

    const movedRole = moved > 6 ? moved - 6 : moved;
    this.halfMove = movedRole === VP || captured !== 0 ? 0 : this.halfMove + 1;

    if (flag === FLAG_DOUBLE_PAWN) {
      const mid = side === 0 ? from + this.w : from - this.w;
      this.epSq = mid;
      const mf = mid % this.w;
      lo ^= Z_EP_LO[mf] ?? 0;
      hi ^= Z_EP_HI[mf] ?? 0;
    } else {
      this.epSq = -1;
    }

    this.turn = side ^ 1;
    lo ^= Z_SIDE_LO;
    hi ^= Z_SIDE_HI;
    this.hLo = lo >>> 0;
    this.hHi = hi >>> 0;
  }

  public unmakeMove(move: number): void {
    const from = mFrom(move);
    const to = mTo(move);
    const promo = mPromo(move);
    const undo = this.undoStack[--this.undoTop];
    if (undo === undefined) return;
    const cells = this.cells;

    if (promo >= VN && promo <= VQ) this.nonPawnCount--;
    cells[from] = undo.movedCode;
    cells[to] = 0;
    if (undo.capturedCode !== 0) {
      cells[undo.capSq] = undo.capturedCode;
      const cRole = undo.capturedCode > 6 ? undo.capturedCode - 6 : undo.capturedCode;
      if (cRole >= VN && cRole <= VQ) this.nonPawnCount++;
    }

    this.turn ^= 1;
    this.epSq = undo.epSq;
    this.halfMove = undo.halfMove;
    this.hLo = undo.hLo;
    this.hHi = undo.hHi;
    this.wKingSq = undo.wKingSq;
    this.bKingSq = undo.bKingSq;
  }

  public makeNullMove(): number {
    const prevEp = this.epSq;
    if (prevEp >= 0) {
      const ef = prevEp % this.w;
      this.hLo = (this.hLo ^ (Z_EP_LO[ef] ?? 0)) >>> 0;
      this.hHi = (this.hHi ^ (Z_EP_HI[ef] ?? 0)) >>> 0;
      this.epSq = -1;
    }
    this.turn ^= 1;
    this.hLo = (this.hLo ^ Z_SIDE_LO) >>> 0;
    this.hHi = (this.hHi ^ Z_SIDE_HI) >>> 0;
    return prevEp;
  }

  public unmakeNullMove(prevEp: number): void {
    this.turn ^= 1;
    this.hLo = (this.hLo ^ Z_SIDE_LO) >>> 0;
    this.hHi = (this.hHi ^ Z_SIDE_HI) >>> 0;
    if (prevEp >= 0) {
      this.epSq = prevEp;
      const ef = prevEp % this.w;
      this.hLo = (this.hLo ^ (Z_EP_LO[ef] ?? 0)) >>> 0;
      this.hHi = (this.hHi ^ (Z_EP_HI[ef] ?? 0)) >>> 0;
    }
  }

  public generatePseudoMoves(out: Int32Array, tacticalOnly: boolean): number {
    let n = 0;
    const w = this.w;
    const h = this.h;
    const count = this.count;
    const cells = this.cells;
    const side = this.turn;
    const ownMin = side === 0 ? 1 : 7;
    const ownMax = side === 0 ? 6 : 12;
    const enemyMin = side === 0 ? 7 : 1;
    const enemyMax = side === 0 ? 12 : 6;
    const dir = side === 0 ? 1 : -1;
    const startRank = side === 0 ? 1 : h - 2;
    const promoRank = side === 0 ? h - 1 : 0;
    const maxLen = out.length;

    const push = (m: number) => {
      if (n < maxLen) out[n++] = m;
    };

    for (let sq = 0; sq < count; sq++) {
      const c = cells[sq] ?? 0;
      if (c < ownMin || c > ownMax) continue;
      const role = side === 0 ? c : c - 6;
      const f = sq % w;
      const r = (sq / w) | 0;

      if (role === VP) {
        const nr = r + dir;
        if (nr < 0 || nr >= h) continue;
        // Forward quiet / promo
        const f1 = nr * w + f;
        if ((cells[f1] ?? 0) === 0) {
          if (nr === promoRank) {
            push(packMove(sq, f1, VQ, FLAG_NORMAL, 0));
            if (!tacticalOnly) {
              push(packMove(sq, f1, VR, FLAG_NORMAL, 0));
              push(packMove(sq, f1, VB, FLAG_NORMAL, 0));
              push(packMove(sq, f1, VN, FLAG_NORMAL, 0));
            }
          } else if (!tacticalOnly) {
            push(packMove(sq, f1, 0, FLAG_NORMAL, 0));
            if (r === startRank) {
              const nr2 = r + dir * 2;
              if (nr2 >= 0 && nr2 < h) {
                const f2 = nr2 * w + f;
                if ((cells[f2] ?? 0) === 0) {
                  push(packMove(sq, f2, 0, FLAG_DOUBLE_PAWN, 0));
                }
              }
            }
          }
        }
        // Captures + EP
        for (let df = -1; df <= 1; df += 2) {
          const nf = f + df;
          if (nf < 0 || nf >= w) continue;
          const cap = nr * w + nf;
          const target = cells[cap] ?? 0;
          if (target >= enemyMin && target <= enemyMax) {
            if (nr === promoRank) {
              push(packMove(sq, cap, VQ, FLAG_NORMAL, target));
              if (!tacticalOnly) {
                push(packMove(sq, cap, VR, FLAG_NORMAL, target));
                push(packMove(sq, cap, VB, FLAG_NORMAL, target));
                push(packMove(sq, cap, VN, FLAG_NORMAL, target));
              }
            } else {
              push(packMove(sq, cap, 0, FLAG_NORMAL, target));
            }
          } else if (cap === this.epSq) {
            push(packMove(sq, cap, 0, FLAG_EP, side === 0 ? VP + 6 : VP));
          }
        }
      } else if (role === VN) {
        for (let i = 0; i < 8; i++) {
          const nf = f + (KNIGHT_DF[i] ?? 0);
          const nr = r + (KNIGHT_DR[i] ?? 0);
          if (nf < 0 || nf >= w || nr < 0 || nr >= h) continue;
          const to = nr * w + nf;
          const target = cells[to] ?? 0;
          if (target === 0) {
            if (!tacticalOnly) push(packMove(sq, to, 0, FLAG_NORMAL, 0));
          } else if (target >= enemyMin && target <= enemyMax) {
            push(packMove(sq, to, 0, FLAG_NORMAL, target));
          }
        }
      } else if (role === VK) {
        for (let i = 0; i < 8; i++) {
          const nf = f + (KING_DF[i] ?? 0);
          const nr = r + (KING_DR[i] ?? 0);
          if (nf < 0 || nf >= w || nr < 0 || nr >= h) continue;
          const to = nr * w + nf;
          const target = cells[to] ?? 0;
          if (target === 0) {
            if (!tacticalOnly) push(packMove(sq, to, 0, FLAG_NORMAL, 0));
          } else if (target >= enemyMin && target <= enemyMax) {
            push(packMove(sq, to, 0, FLAG_NORMAL, target));
          }
        }
      } else {
        // Sliders (B, R, Q)
        if (role === VB || role === VQ) {
          for (let d = 0; d < 4; d++) {
            const df = BISHOP_DF[d] ?? 0;
            const dr = BISHOP_DR[d] ?? 0;
            let nf = f + df;
            let nr = r + dr;
            while (nf >= 0 && nf < w && nr >= 0 && nr < h) {
              const to = nr * w + nf;
              const target = cells[to] ?? 0;
              if (target === 0) {
                if (!tacticalOnly) push(packMove(sq, to, 0, FLAG_NORMAL, 0));
              } else {
                if (target >= enemyMin && target <= enemyMax) {
                  push(packMove(sq, to, 0, FLAG_NORMAL, target));
                }
                break;
              }
              nf += df;
              nr += dr;
            }
          }
        }
        if (role === VR || role === VQ) {
          for (let d = 0; d < 4; d++) {
            const df = ROOK_DF[d] ?? 0;
            const dr = ROOK_DR[d] ?? 0;
            let nf = f + df;
            let nr = r + dr;
            while (nf >= 0 && nf < w && nr >= 0 && nr < h) {
              const to = nr * w + nf;
              const target = cells[to] ?? 0;
              if (target === 0) {
                if (!tacticalOnly) push(packMove(sq, to, 0, FLAG_NORMAL, 0));
              } else {
                if (target >= enemyMin && target <= enemyMax) {
                  push(packMove(sq, to, 0, FLAG_NORMAL, target));
                }
                break;
              }
              nf += df;
              nr += dr;
            }
          }
        }
      }
    }
    return n;
  }

  public evaluateForTurn(): number {
    const w = this.w;
    const h = this.h;
    const count = this.count;
    const cells = this.cells;
    const centerF = (w - 1) * 0.5;
    const centerR = (h - 1) * 0.5;
    const maxDist = Math.max(1, centerF + centerR);
    const maxRankStep = Math.max(1, h - 2);

    const wPawns = this.wPawnsOnFile;
    const bPawns = this.bPawnsOnFile;
    const wMaxR = this.wMaxPawnRank;
    const bMinR = this.bMinPawnRank;
    for (let f = 0; f < w; f++) {
      wPawns[f] = 0;
      bPawns[f] = 0;
      wMaxR[f] = -1;
      bMinR[f] = h;
    }

    let nonPawnMat = 0;
    let wBishops = 0;
    let bBishops = 0;
    let score = 0;

    for (let sq = 0; sq < count; sq++) {
      const c = cells[sq] ?? 0;
      if (c === 0) continue;
      const role = c > 6 ? c - 6 : c;
      if (role === VP) {
        const f = sq % w;
        const r = (sq / w) | 0;
        if (c <= 6) {
          wPawns[f] = (wPawns[f] ?? 0) + 1;
          if (r > (wMaxR[f] ?? -1)) wMaxR[f] = r;
        } else {
          bPawns[f] = (bPawns[f] ?? 0) + 1;
          if (r < (bMinR[f] ?? h)) bMinR[f] = r;
        }
      } else if (role !== VK) {
        nonPawnMat += PIECE_VAL[c] ?? 0;
      }
    }

    const endgameBlend = 1 - Math.min(1, nonPawnMat / 3600);

    for (let sq = 0; sq < count; sq++) {
      const c = cells[sq] ?? 0;
      if (c === 0) continue;
      const isWhite = c <= 6;
      const role = isWhite ? c : c - 6;
      const sign = isWhite ? 1 : -1;
      const f = sq % w;
      const r = (sq / w) | 0;
      const dist = Math.abs(f - centerF) + Math.abs(r - centerR);
      const centrality = 1 - dist / maxDist;
      let ps = PIECE_VAL[c] ?? 0;

      if (role === VP) {
        const progress = isWhite
          ? Math.max(0, r - 1) / maxRankStep
          : Math.max(0, h - 2 - r) / maxRankStep;
        ps += progress * 48 + centrality * 14;

        // Passed pawn bonus
        let blocked = false;
        const fStart = f > 0 ? f - 1 : 0;
        const fEnd = f + 1 < w ? f + 1 : w - 1;
        if (isWhite) {
          for (let ef = fStart; ef <= fEnd; ef++) {
            if ((bPawns[ef] ?? 0) > 0 && (bMinR[ef] ?? h) > r) {
              blocked = true;
              break;
            }
          }
        } else {
          for (let ef = fStart; ef <= fEnd; ef++) {
            if ((wPawns[ef] ?? 0) > 0 && (wMaxR[ef] ?? -1) < r) {
              blocked = true;
              break;
            }
          }
        }
        if (!blocked) ps += 20 + progress * progress * 95;

        // Doubled pawn penalty
        if ((isWhite ? wPawns[f] ?? 0 : bPawns[f] ?? 0) > 1) ps -= 16;

        // Protected chain
        const supR = isWhite ? r - 1 : r + 1;
        if (supR >= 0 && supR < h) {
          const rowBase = supR * w;
          if (
            (f > 0 && (cells[rowBase + f - 1] ?? 0) === c) ||
            (f + 1 < w && (cells[rowBase + f + 1] ?? 0) === c)
          ) {
            ps += 10;
          }
        }
      } else if (role === VN) {
        ps += centrality * 42;
      } else if (role === VB) {
        if (isWhite) wBishops++;
        else bBishops++;
        ps += centrality * 28;
      } else if (role === VR) {
        const ownOnFile = isWhite ? wPawns[f] ?? 0 : bPawns[f] ?? 0;
        const oppOnFile = isWhite ? bPawns[f] ?? 0 : wPawns[f] ?? 0;
        if (ownOnFile === 0) ps += oppOnFile === 0 ? 28 : 14;
        if ((isWhite && r === h - 2) || (!isWhite && r === 1)) ps += 22;
        ps += centrality * 12;
      } else if (role === VQ) {
        ps += centrality * 20;
      } else if (role === VK) {
        const egKing = centrality * 42;
        const edgePref = Math.min(f, w - 1 - f) === 0 ? -6 : (1 - centrality) * 18;
        ps += egKing * endgameBlend + edgePref * (1 - endgameBlend);
        if (endgameBlend < 0.7) {
          const shieldR = isWhite ? r + 1 : r - 1;
          if (shieldR >= 0 && shieldR < h) {
            const ownP = isWhite ? VP : VP + 6;
            let shield = 0;
            const rowBase = shieldR * w;
            for (let df = -1; df <= 1; df++) {
              const sf = f + df;
              if (sf >= 0 && sf < w && (cells[rowBase + sf] ?? 0) === ownP) shield++;
            }
            ps += shield * 12 * (1 - endgameBlend);
          }
        }
      }

      score += sign * ps;
    }

    if (wBishops >= 2) score += 35;
    if (bBishops >= 2) score -= 35;
    const whiteScore = Math.round(score);
    return this.turn === 0 ? whiteScore + 8 : -whiteScore + 8;
  }
}

interface VarSearchCtx {
  readonly board: FastVarBoard;
  nodes: number;
  readonly maxNodes: number;
  readonly deadline: number;
  readonly shouldCancel: (() => boolean) | undefined;
  aborted: boolean;
  timedOut: boolean;
  nodeCapped: boolean;
}

function checkStop(ctx: VarSearchCtx): boolean {
  if (ctx.aborted) return true;
  if (ctx.nodes >= ctx.maxNodes) {
    ctx.aborted = true;
    ctx.nodeCapped = true;
    return true;
  }
  if ((ctx.nodes & 1023) === 0) {
    if (ctx.shouldCancel?.() === true) {
      ctx.aborted = true;
      return true;
    }
    if (Date.now() >= ctx.deadline) {
      ctx.aborted = true;
      ctx.timedOut = true;
      return true;
    }
  }
  return false;
}

function scoreMoves(
  buf: Int32Array,
  scores: Int32Array,
  count: number,
  side: number,
  cells: Uint8Array,
  ttMove: number,
  k0: number,
  k1: number,
): void {
  const histBase = side * MAX_SQ * MAX_SQ;
  for (let i = 0; i < count; i++) {
    const m = buf[i] ?? 0;
    if (m === ttMove && ttMove !== 0) {
      scores[i] = 2_000_000;
    } else {
      const cap = mCap(m);
      const promo = mPromo(m);
      if (cap !== 0) {
        const attacker = cells[mFrom(m)] ?? 0;
        scores[i] = 1_000_000 + (MVV_VAL[cap] ?? 0) * 16 - (MVV_VAL[attacker] ?? 0);
      } else if (promo !== 0) {
        scores[i] = 900_000 + (MVV_VAL[promo] ?? 0);
      } else if (m === k0 && k0 !== 0) {
        scores[i] = 500_000;
      } else if (m === k1 && k1 !== 0) {
        scores[i] = 450_000;
      } else {
        scores[i] = VAR_HISTORY[histBase + mFrom(m) * MAX_SQ + mTo(m)] ?? 0;
      }
    }
  }
}

function pickBestMove(buf: Int32Array, scores: Int32Array, start: number, count: number): number {
  let bestIdx = start;
  let bestScore = scores[start] ?? -INF;
  for (let i = start + 1; i < count; i++) {
    const s = scores[i] ?? -INF;
    if (s > bestScore) {
      bestScore = s;
      bestIdx = i;
    }
  }
  const m = buf[bestIdx] ?? 0;
  if (bestIdx !== start) {
    buf[bestIdx] = buf[start] ?? 0;
    scores[bestIdx] = scores[start] ?? 0;
    buf[start] = m;
    scores[start] = bestScore;
  }
  return m;
}

function qsearchVar(
  ctx: VarSearchCtx,
  qPly: number,
  alpha: number,
  beta: number,
): number {
  ctx.nodes++;
  if (checkStop(ctx)) return 0;

  const board = ctx.board;
  const standPat = board.evaluateForTurn();
  if (standPat >= beta) return beta;
  let a = alpha;
  if (standPat > a) a = standPat;
  if (qPly >= MAX_Q_PLY || qPly + 32 >= MAX_PLY) return standPat;

  const bufIdx = Math.min(MAX_PLY - 1, 32 + qPly);
  const buf = VAR_MOVE_BUFS[bufIdx];
  const scores = VAR_SCORE_BUFS[bufIdx];
  if (buf === undefined || scores === undefined) return standPat;

  const side = board.turn;
  const n = board.generatePseudoMoves(buf, true);
  scoreMoves(buf, scores, n, side, board.cells, 0, 0, 0);

  for (let i = 0; i < n; i++) {
    const m = pickBestMove(buf, scores, i, n);
    const cap = mCap(m);
    const promo = mPromo(m);
    const gain = (MVV_VAL[cap] ?? 0) + (promo !== 0 ? (MVV_VAL[promo] ?? 0) - 100 : 0);
    if (standPat + gain + 180 < a) continue;

    board.makeMove(m);
    if (board.isInCheck(side)) {
      board.unmakeMove(m);
      continue;
    }
    const score = -qsearchVar(ctx, qPly + 1, -beta, -a);
    board.unmakeMove(m);
    if (ctx.aborted) return 0;
    if (score >= beta) return beta;
    if (score > a) a = score;
  }
  return a;
}

function negamaxVar(
  ctx: VarSearchCtx,
  depth: number,
  ply: number,
  alpha: number,
  beta: number,
  allowNull: boolean,
): number {
  ctx.nodes++;
  if (checkStop(ctx)) return 0;

  const board = ctx.board;
  const side = board.turn;
  const inCheck = board.isInCheck(side);
  const d = inCheck && ply < MAX_PLY - 10 ? depth + 1 : depth;
  if (d <= 0 || ply >= MAX_PLY - 10) {
    return qsearchVar(ctx, 0, alpha, beta);
  }

  const origAlpha = alpha;
  const ttIdx = board.hLo & TT_MASK;
  let ttMove = 0;
  if (
    (VAR_TT_FLAG[ttIdx] ?? 0) !== TT_NONE &&
    (VAR_TT_KEY_LO[ttIdx] ?? 0) === board.hLo &&
    (VAR_TT_KEY_HI[ttIdx] ?? 0) === board.hHi
  ) {
    ttMove = VAR_TT_MOVE[ttIdx] ?? 0;
    if ((VAR_TT_DEPTH[ttIdx] ?? 0) >= d && ply > 0) {
      let ttScore = VAR_TT_SCORE[ttIdx] ?? 0;
      if (ttScore > MATE_BOUND) ttScore -= ply;
      else if (ttScore < -MATE_BOUND) ttScore += ply;
      const flag = VAR_TT_FLAG[ttIdx] ?? 0;
      if (flag === TT_EXACT) return ttScore;
      if (flag === TT_LOWER && ttScore >= beta) return ttScore;
      if (flag === TT_UPPER && ttScore <= alpha) return ttScore;
    }
  }

  // Null-move pruning (safe guard against zugzwang)
  if (allowNull && !inCheck && d >= 3 && board.nonPawnCount > 0 && beta < MATE_BOUND) {
    const r = d >= 6 ? 3 : 2;
    const prevEp = board.makeNullMove();
    const nmScore = -negamaxVar(ctx, d - 1 - r, ply + 1, -beta, -beta + 1, false);
    board.unmakeNullMove(prevEp);
    if (ctx.aborted) return 0;
    if (nmScore >= beta) return beta;
  }

  const buf = VAR_MOVE_BUFS[ply];
  const scores = VAR_SCORE_BUFS[ply];
  if (buf === undefined || scores === undefined) return 0;

  const n = board.generatePseudoMoves(buf, false);
  const k0 = VAR_KILLERS_0[ply] ?? 0;
  const k1 = VAR_KILLERS_1[ply] ?? 0;
  scoreMoves(buf, scores, n, side, board.cells, ttMove, k0, k1);

  let a = alpha;
  let best = -INF;
  let bestMove = 0;
  let legalCount = 0;

  for (let i = 0; i < n; i++) {
    const m = pickBestMove(buf, scores, i, n);
    board.makeMove(m);
    if (board.isInCheck(side)) {
      board.unmakeMove(m);
      continue;
    }
    legalCount++;

    const isQuiet = mCap(m) === 0 && mPromo(m) === 0;
    let score: number;
    if (legalCount === 1) {
      score = -negamaxVar(ctx, d - 1, ply + 1, -beta, -a, true);
    } else {
      // Late Move Reduction (LMR) for quiet late moves
      let reduction = 0;
      if (d >= 3 && legalCount >= 4 && isQuiet && !inCheck && !board.isInCheck(side ^ 1)) {
        reduction = legalCount >= 10 && d >= 5 ? 2 : 1;
      }
      score = -negamaxVar(ctx, d - 1 - reduction, ply + 1, -a - 1, -a, true);
      if (!ctx.aborted && reduction > 0 && score > a) {
        score = -negamaxVar(ctx, d - 1, ply + 1, -a - 1, -a, true);
      }
      if (!ctx.aborted && score > a && score < beta) {
        score = -negamaxVar(ctx, d - 1, ply + 1, -beta, -a, true);
      }
    }

    board.unmakeMove(m);
    if (ctx.aborted) return 0;

    if (score > best) {
      best = score;
      bestMove = m;
    }
    if (score > a) a = score;
    if (a >= beta) {
      if (isQuiet) {
        if ((VAR_KILLERS_0[ply] ?? 0) !== m) {
          VAR_KILLERS_1[ply] = VAR_KILLERS_0[ply] ?? 0;
          VAR_KILLERS_0[ply] = m;
        }
        const hIdx = side * MAX_SQ * MAX_SQ + mFrom(m) * MAX_SQ + mTo(m);
        const nextH = (VAR_HISTORY[hIdx] ?? 0) + d * d;
        VAR_HISTORY[hIdx] = nextH > 400_000 ? 400_000 : nextH;
      }
      break;
    }
  }

  if (legalCount === 0) {
    return inCheck ? -(CUSTOM_MATE_SCORE - ply) : 0;
  }

  if (!ctx.aborted) {
    let storeScore = best;
    if (storeScore > MATE_BOUND) storeScore += ply;
    else if (storeScore < -MATE_BOUND) storeScore -= ply;
    VAR_TT_KEY_LO[ttIdx] = board.hLo;
    VAR_TT_KEY_HI[ttIdx] = board.hHi;
    VAR_TT_MOVE[ttIdx] = bestMove;
    VAR_TT_SCORE[ttIdx] = storeScore;
    VAR_TT_DEPTH[ttIdx] = d;
    VAR_TT_FLAG[ttIdx] = best <= origAlpha ? TT_UPPER : best >= beta ? TT_LOWER : TT_EXACT;
  }
  return best;
}

function packToUci(m: number, dims: BoardDims): string {
  const from = mFrom(m);
  const to = mTo(m);
  const promo = CODE_TO_PROMO[mPromo(m)];
  const files = 'abcdefghijkl';
  const f1 = from % dims.width;
  const r1 = (from / dims.width) | 0;
  const f2 = to % dims.width;
  const r2 = (to / dims.width) | 0;
  const pChar = promo ?? '';
  return `${files[f1] ?? 'a'}${r1 + 1}${files[f2] ?? 'a'}${r2 + 1}${pChar}`;
}

function variableStateToFullState(state: VariableGameState): FullState | null {
  if (state.dims.width !== 8 || state.dims.height !== 8) {
    return null;
  }
  return {
    __kind: 'FullState',
    rulesetId: 'standard',
    board: state.board,
    turn: state.turn,
    castling: state.castling,
    enPassantSquare: state.enPassantSquare,
    halfMoveClock: state.halfMoveClock,
    fullMoveNumber: state.fullMoveNumber,
    history: state.history,
    positionCounts: state.positionCounts,
    capturedPieces: state.capturedPieces,
    status: state.status,
    variantState: null,
    publicVariantState: null,
  };
}

/**
 * Full-strength alpha-beta search for Custom Setup boards:
 * - On **8x8** setups, delegates directly to Standard's fast `searchBestMove`
 *   (identical opening book, tapered PST eval, typed-array TT, depth 1..12,
 *   and ~650k nodes in 1.8s).
 * - On **non-8x8** boards (4x4..12x12), runs a zero-allocation mutable
 *   `FastVarBoard` engine with incremental Zobrist hashing, flat TT,
 *   null-move pruning, LMR, PVS, check extensions, killers, history, and
 *   quiescence search (depth 1..12).
 */
export function searchCustomBestMove(
  state: VariableGameState,
  options: CustomSearchOptions = {},
): CustomSearchResult {
  if (state.status.status !== 'ongoing') {
    return {
      bestMove: null,
      bestMoveUci: null,
      relativeEvalCpWhite: evaluateVariableCpWhite(state),
      depth: 0,
      nodes: 0,
      timedOut: false,
      nodeCapped: false,
    };
  }

  const targetDepth = Math.max(1, Math.min(12, Math.round(options.maxDepth ?? DEFAULT_CUSTOM_MAX_DEPTH)));
  const maxNodes = Math.max(200, options.maxNodes ?? DEFAULT_CUSTOM_MAX_NODES);
  const timeLimitMs = Math.max(50, options.timeLimitMs ?? DEFAULT_CUSTOM_TIME_LIMIT_MS);
  const rootMoves = getVariableLegalMoves(state);
  const fallbackMove = rootMoves[0] ?? null;

  if (fallbackMove === null) {
    return {
      bestMove: null,
      bestMoveUci: null,
      relativeEvalCpWhite: evaluateVariableCpWhite(state),
      depth: 0,
      nodes: 0,
      timedOut: false,
      nodeCapped: false,
    };
  }

  // Exact 8x8 fast path: reuse Standard's full search + opening book directly!
  const fullState8 = variableStateToFullState(state);
  if (fullState8 !== null) {
    const stdRes = searchBestMove(fullState8, standardRuleset, {
      maxDepth: targetDepth,
      timeLimitMs,
      useBook: true,
      ...(options.shouldCancel !== undefined ? { shouldCancel: options.shouldCancel } : {}),
    });
    const whiteCp = state.turn === 'w' ? stdRes.scoreCp : -stdRes.scoreCp;
    const matched =
      stdRes.bestMove !== null
        ? rootMoves.find(
            (m) =>
              m.from === stdRes.bestMove?.from &&
              m.to === stdRes.bestMove.to &&
              m.promotion === stdRes.bestMove.promotion,
          ) ?? stdRes.bestMove
        : fallbackMove;
    return {
      bestMove: matched,
      bestMoveUci: formatUciDims(matched, state.dims),
      relativeEvalCpWhite: whiteCp,
      depth: stdRes.depth,
      nodes: stdRes.nodes,
      timedOut: stdRes.timedOut,
      nodeCapped: false,
    };
  }

  // Variable-size zero-allocation FastVarBoard search
  VAR_TT_FLAG.fill(0);
  VAR_KILLERS_0.fill(0);
  VAR_KILLERS_1.fill(0);
  VAR_HISTORY.fill(0);

  const board = new FastVarBoard();
  board.loadFromState(state);

  const ctx: VarSearchCtx = {
    board,
    nodes: 0,
    maxNodes,
    deadline: Date.now() + timeLimitMs,
    shouldCancel: options.shouldCancel,
    aborted: false,
    timedOut: false,
    nodeCapped: false,
  };

  const rootBuf = VAR_MOVE_BUFS[0];
  const rootScores = VAR_SCORE_BUFS[0];
  if (rootBuf === undefined || rootScores === undefined) {
    return {
      bestMove: fallbackMove,
      bestMoveUci: formatUciDims(fallbackMove, state.dims),
      relativeEvalCpWhite: evaluateVariableCpWhite(state),
      depth: 0,
      nodes: 0,
      timedOut: false,
      nodeCapped: false,
    };
  }

  const side = board.turn;
  const pseudoCount = board.generatePseudoMoves(rootBuf, false);
  let bestPacked = 0;
  let bestScoreTurn = board.evaluateForTurn();
  let completedDepth = 0;

  for (let d = 1; d <= targetDepth; d++) {
    scoreMoves(rootBuf, rootScores, pseudoCount, side, board.cells, bestPacked, 0, 0);
    let iterBest = 0;
    let iterScore = -INF;
    let alpha = -INF;
    const beta = INF;
    let legalCount = 0;

    for (let i = 0; i < pseudoCount; i++) {
      const m = pickBestMove(rootBuf, rootScores, i, pseudoCount);
      board.makeMove(m);
      if (board.isInCheck(side)) {
        board.unmakeMove(m);
        continue;
      }
      legalCount++;

      let score: number;
      if (legalCount === 1) {
        score = -negamaxVar(ctx, d - 1, 1, -beta, -alpha, true);
      } else {
        score = -negamaxVar(ctx, d - 1, 1, -alpha - 1, -alpha, true);
        if (!ctx.aborted && score > alpha) {
          score = -negamaxVar(ctx, d - 1, 1, -beta, -alpha, true);
        }
      }
      board.unmakeMove(m);
      if (ctx.aborted) break;

      if (score > iterScore) {
        iterScore = score;
        iterBest = m;
      }
      if (score > alpha) alpha = score;
    }

    if (!ctx.aborted && iterBest !== 0) {
      bestPacked = iterBest;
      bestScoreTurn = iterScore;
      completedDepth = d;
      if (Math.abs(bestScoreTurn) >= MATE_BOUND) break;
    } else {
      break;
    }
  }

  const bestUci = bestPacked !== 0 ? packToUci(bestPacked, state.dims) : formatUciDims(fallbackMove, state.dims);
  const matchedMove =
    rootMoves.find((m) => formatUciDims(m, state.dims) === bestUci) ?? fallbackMove;
  const whiteScore = state.turn === 'w' ? bestScoreTurn : -bestScoreTurn;

  return {
    bestMove: matchedMove,
    bestMoveUci: formatUciDims(matchedMove, state.dims),
    relativeEvalCpWhite: whiteScore,
    depth: Math.max(1, completedDepth),
    nodes: ctx.nodes,
    timedOut: ctx.timedOut,
    nodeCapped: ctx.nodeCapped,
  };
}

export interface CustomReviewedMove {
  readonly ply: number;
  readonly color: Color;
  readonly san: string;
  readonly uci: string;
  readonly fenBefore: string;
  readonly fenAfter: string;
  readonly relativeEvalBeforeWhiteCp: number;
  readonly relativeEvalAfterWhiteCp: number;
  readonly relativeDeltaCp: number;
  readonly bestMoveUci: string | null;
  readonly depth: number;
}

export interface CustomGameReviewReport {
  readonly searchDepth: number;
  readonly moves: readonly CustomReviewedMove[];
  readonly note: string;
}

/**
 * Ply-by-ply review for Custom Setup games.
 * On 8x8 boards, uses Standard's exact `searchBestMove` engine; on non-8x8
 * boards, uses `FastVarBoard` relative evaluation (omitting the 8x8-calibrated
 * accuracy % honestly).
 */
export function reviewCustomGame(
  setup: CustomSetup,
  moveUcis: readonly string[],
  options: CustomSearchOptions = {},
): CustomGameReviewReport {
  const is8x8 = setup.width === 8 && setup.height === 8;
  const depth = Math.max(1, Math.min(6, Math.round(options.maxDepth ?? (is8x8 ? 4 : 3))));
  let state = createGameFromCustomSetup(setup);
  const moves: CustomReviewedMove[] = [];

  for (let i = 0; i < moveUcis.length; i++) {
    if (options.shouldCancel?.() === true) break;
    const uci = moveUcis[i];
    if (uci === undefined) break;

    const mover = state.turn;
    const fenBefore = state.history[state.history.length - 1]?.fenAfterPublic ?? state.startFen;
    const evalBeforeRes = searchCustomBestMove(state, {
      maxDepth: depth,
      maxNodes: options.maxNodes ?? 200_000,
      timeLimitMs: options.timeLimitMs ?? 450,
      ...(options.shouldCancel !== undefined ? { shouldCancel: options.shouldCancel } : {}),
    });

    const parsed = parseUciDims(uci, state.dims);
    const next = applyVariableMove(state, parsed);
    const rec = next.history[next.history.length - 1];
    const evalAfterRes = searchCustomBestMove(next, {
      maxDepth: Math.max(1, depth - 1),
      maxNodes: options.maxNodes ?? 120_000,
      timeLimitMs: Math.min(280, options.timeLimitMs ?? 280),
      ...(options.shouldCancel !== undefined ? { shouldCancel: options.shouldCancel } : {}),
    });
    const sign = mover === 'w' ? 1 : -1;
    const delta = sign * (evalAfterRes.relativeEvalCpWhite - evalBeforeRes.relativeEvalCpWhite);

    if (rec !== undefined) {
      moves.push({
        ply: i + 1,
        color: mover,
        san: rec.san,
        uci: rec.uci,
        fenBefore,
        fenAfter: rec.fenAfterPublic,
        relativeEvalBeforeWhiteCp: evalBeforeRes.relativeEvalCpWhite,
        relativeEvalAfterWhiteCp: evalAfterRes.relativeEvalCpWhite,
        relativeDeltaCp: delta,
        bestMoveUci: evalBeforeRes.bestMoveUci,
        depth: evalBeforeRes.depth,
      });
    }
    state = next;
  }

  return {
    searchDepth: depth,
    moves,
    note: is8x8
      ? `Evaluated using the Standard 8x8 search engine (depth ${depth}).`
      : `Relative evaluation from generic material/tactical search (depth ${depth}). Standard-chess accuracy % is hidden in Custom Setup mode.`,
  };
}
