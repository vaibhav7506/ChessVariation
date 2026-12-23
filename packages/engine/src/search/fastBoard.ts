import { fileOf, rankOf } from '../coords.js';
import type { FullState, PieceRole } from '../types.js';

/**
 * Fast, zero-allocation internal chess board for alpha-beta search.
 * Piece codes:
 *   0 = empty
 *   1..6  = wP, wN, wB, wR, wQ, wK
 *   7..12 = bP, bN, bB, bR, bQ, bK
 */
export const WP = 1;
export const WN = 2;
export const WB = 3;
export const WR = 4;
export const WQ = 5;
export const WK = 6;
export const BP = 7;
export const BN = 8;
export const BB = 9;
export const BR = 10;
export const BQ = 11;
export const BK = 12;

// Packed 32-bit move layout:
//   bits  0..5 : from (0..63)
//   bits  6..11: to   (0..63)
//   bits 12..14: promo role (0=none, 2=N, 3=B, 4=R, 5=Q)
//   bits 15..18: flag (0=normal, 1=ep, 2=castleK, 3=castleQ, 4=doublePawn, 5=hqReveal)
//   bits 19..22: captured piece code (0..12)
export const FLAG_NORMAL = 0;
export const FLAG_EP = 1;
export const FLAG_CASTLE_K = 2;
export const FLAG_CASTLE_Q = 3;
export const FLAG_DOUBLE_PAWN = 4;
export const FLAG_HQ_REVEAL = 5;

export function packMove(
  from: number,
  to: number,
  promo: number,
  flag: number,
  captured: number,
): number {
  return from | (to << 6) | (promo << 12) | (flag << 15) | (captured << 19);
}

export function moveFrom(m: number): number {
  return m & 63;
}
export function moveTo(m: number): number {
  return (m >> 6) & 63;
}
export function movePromo(m: number): number {
  return (m >> 12) & 7;
}
export function moveFlag(m: number): number {
  return (m >> 15) & 15;
}
export function moveCaptured(m: number): number {
  return (m >> 19) & 15;
}

const ROLE_TO_CODE: Record<PieceRole, number> = {
  p: 1,
  n: 2,
  b: 3,
  r: 4,
  q: 5,
  k: 6,
};

export const CODE_TO_ROLE: readonly (PieceRole | null)[] = [
  null,
  'p',
  'n',
  'b',
  'r',
  'q',
  'k',
  'p',
  'n',
  'b',
  'r',
  'q',
  'k',
];

export const CODE_TO_PROMO: readonly (PieceRole | undefined)[] = [
  undefined,
  undefined,
  'n',
  'b',
  'r',
  'q',
];

// Deterministic 32-bit split Zobrist keys (zero BigInt allocations in hot search!).
const Z_PIECE_LO = new Uint32Array(13 * 64);
const Z_PIECE_HI = new Uint32Array(13 * 64);
const Z_CASTLE_LO = new Uint32Array(16);
const Z_CASTLE_HI = new Uint32Array(16);
const Z_EP_LO = new Uint32Array(8);
const Z_EP_HI = new Uint32Array(8);

let seedState = 0x9e3779b9;
function nextU32(): number {
  seedState = (seedState + 0x6d2b79f5) | 0;
  let t = seedState;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

for (let i = 0; i < 13 * 64; i++) {
  Z_PIECE_LO[i] = nextU32();
  Z_PIECE_HI[i] = nextU32();
}
const Z_SIDE_LO = nextU32();
const Z_SIDE_HI = nextU32();
for (let i = 0; i < 16; i++) {
  Z_CASTLE_LO[i] = nextU32();
  Z_CASTLE_HI[i] = nextU32();
}
for (let i = 0; i < 8; i++) {
  Z_EP_LO[i] = nextU32();
  Z_EP_HI[i] = nextU32();
}

const KNIGHT_DF = [-2, -2, -1, -1, 1, 1, 2, 2] as const;
const KNIGHT_DR = [-1, 1, -2, 2, -2, 2, -1, 1] as const;
const KING_DF = [-1, -1, -1, 0, 0, 1, 1, 1] as const;
const KING_DR = [-1, 0, 1, -1, 1, -1, 0, 1] as const;
const ORTHO_DF = [1, -1, 0, 0] as const;
const ORTHO_DR = [0, 0, 1, -1] as const;
const DIAG_DF = [1, 1, -1, -1] as const;
const DIAG_DR = [1, -1, 1, -1] as const;

const CASTLE_MASK = new Uint8Array(64);
CASTLE_MASK.fill(15);
CASTLE_MASK[0] = 15 & ~2; // wQ
CASTLE_MASK[4] = 15 & ~3; // wK | wQ
CASTLE_MASK[7] = 15 & ~1; // wK
CASTLE_MASK[56] = 15 & ~8; // bQ
CASTLE_MASK[60] = 15 & ~12; // bK | bQ
CASTLE_MASK[63] = 15 & ~4; // bK

interface UndoEntry {
  castling: number;
  epSq: number;
  halfMove: number;
  hLo: number;
  hHi: number;
  wKingSq: number;
  bKingSq: number;
  wSecretSq: number;
  bSecretSq: number;
  movedCode: number;
  capturedCode: number;
  capSq: number;
  autoRevealedSq: number;
}

export class FastPosition {
  public readonly cells = new Int8Array(64);
  public turn: 0 | 1 = 0; // 0=white, 1=black
  public castling = 0; // bit0=wK, bit1=wQ, bit2=bK, bit3=bQ
  public epSq = -1; // -1 if none
  public halfMove = 0;
  public wKingSq = -1;
  public bKingSq = -1;
  // Hidden Queen secret pawn squares (-1 when none / revealed / captured).
  public wSecretSq = -1;
  public bSecretSq = -1;
  public hLo = 0;
  public hHi = 0;
  public nonPawnCount = 0; // white + black non-pawn non-king pieces (for null-move zugzwang guard)

  public readonly hashLoHist = new Uint32Array(512);
  public readonly hashHiHist = new Uint32Array(512);
  public histLen = 0;

  private readonly undoStack: UndoEntry[] = Array.from({ length: 128 }, () => ({
    castling: 0,
    epSq: -1,
    halfMove: 0,
    hLo: 0,
    hHi: 0,
    wKingSq: -1,
    bKingSq: -1,
    wSecretSq: -1,
    bSecretSq: -1,
    movedCode: 0,
    capturedCode: 0,
    capSq: -1,
    autoRevealedSq: -1,
  }));
  private undoTop = 0;

  public loadFromFullState(
    state: FullState,
    hasHiddenQueenRules: boolean,
  ): void {
    this.cells.fill(0);
    this.wKingSq = -1;
    this.bKingSq = -1;
    this.wSecretSq = -1;
    this.bSecretSq = -1;
    this.nonPawnCount = 0;
    this.undoTop = 0;

    let wSecretId: string | null = null;
    let bSecretId: string | null = null;
    if (
      hasHiddenQueenRules &&
      state.variantState !== null &&
      typeof state.variantState === 'object'
    ) {
      const vs = state.variantState as {
        whiteSecretPieceId?: string | null;
        blackSecretPieceId?: string | null;
        whiteRevealed?: boolean;
        blackRevealed?: boolean;
      };
      if (vs.whiteRevealed !== true && typeof vs.whiteSecretPieceId === 'string') {
        wSecretId = vs.whiteSecretPieceId;
      }
      if (vs.blackRevealed !== true && typeof vs.blackSecretPieceId === 'string') {
        bSecretId = vs.blackSecretPieceId;
      }
    }

    for (let sq = 0; sq < 64; sq++) {
      const p = state.board[sq];
      if (p === null || p === undefined) continue;
      const role = ROLE_TO_CODE[p.role];
      const code = p.color === 'w' ? role : role + 6;
      this.cells[sq] = code;
      if (code === WK) this.wKingSq = sq;
      else if (code === BK) this.bKingSq = sq;
      else if (role >= 2 && role <= 5) this.nonPawnCount++;

      if (wSecretId !== null && p.id === wSecretId && p.role === 'p') {
        this.wSecretSq = sq;
      }
      if (bSecretId !== null && p.id === bSecretId && p.role === 'p') {
        this.bSecretSq = sq;
      }
    }

    this.turn = state.turn === 'w' ? 0 : 1;
    this.castling =
      (state.castling.wK ? 1 : 0) |
      (state.castling.wQ ? 2 : 0) |
      (state.castling.bK ? 4 : 0) |
      (state.castling.bQ ? 8 : 0);
    this.epSq = state.enPassantSquare ?? -1;
    this.halfMove = state.halfMoveClock;
    this.recomputeHash();

    this.histLen = 1;
    this.hashLoHist[0] = this.hLo;
    this.hashHiHist[0] = this.hHi;
  }

  public recomputeHash(): void {
    let lo = 0;
    let hi = 0;
    for (let sq = 0; sq < 64; sq++) {
      const code = this.cells[sq] ?? 0;
      if (code !== 0) {
        const idx = code * 64 + sq;
        lo ^= Z_PIECE_LO[idx] ?? 0;
        hi ^= Z_PIECE_HI[idx] ?? 0;
      }
    }
    if (this.turn === 1) {
      lo ^= Z_SIDE_LO;
      hi ^= Z_SIDE_HI;
    }
    lo ^= Z_CASTLE_LO[this.castling] ?? 0;
    hi ^= Z_CASTLE_HI[this.castling] ?? 0;
    if (this.epSq >= 0) {
      const f = this.epSq & 7;
      lo ^= Z_EP_LO[f] ?? 0;
      hi ^= Z_EP_HI[f] ?? 0;
    }
    this.hLo = lo >>> 0;
    this.hHi = hi >>> 0;
  }

  /**
   * Checks if `target` square is attacked by `byColor` (0=white, 1=black).
   * In Hidden Queen mode, an unrevealed secret pawn counts as a QUEEN for
   * king-safety and check detection!
   */
  public isSquareAttacked(target: number, byColor: 0 | 1): boolean {
    const tf = target & 7;
    const tr = target >> 3;
    const cells = this.cells;

    // Pawns
    const pCode = byColor === 0 ? WP : BP;
    const pr = byColor === 0 ? tr - 1 : tr + 1;
    if (pr >= 0 && pr < 8) {
      const row = pr << 3;
      if (tf > 0 && cells[row | (tf - 1)] === pCode) return true;
      if (tf < 7 && cells[row | (tf + 1)] === pCode) return true;
    }

    // Knights
    const nCode = byColor === 0 ? WN : BN;
    for (let i = 0; i < 8; i++) {
      const f = tf + (KNIGHT_DF[i] ?? 0);
      const r = tr + (KNIGHT_DR[i] ?? 0);
      if (f >= 0 && f < 8 && r >= 0 && r < 8) {
        if (cells[(r << 3) | f] === nCode) return true;
      }
    }

    // King
    const kCode = byColor === 0 ? WK : BK;
    for (let i = 0; i < 8; i++) {
      const f = tf + (KING_DF[i] ?? 0);
      const r = tr + (KING_DR[i] ?? 0);
      if (f >= 0 && f < 8 && r >= 0 && r < 8) {
        if (cells[(r << 3) | f] === kCode) return true;
      }
    }

    // Sliders (include hidden secret pawn as queen-line attacker!)
    const secretSq = byColor === 0 ? this.wSecretSq : this.bSecretSq;
    const rCode = byColor === 0 ? WR : BR;
    const bCode = byColor === 0 ? WB : BB;
    const qCode = byColor === 0 ? WQ : BQ;

    for (let i = 0; i < 4; i++) {
      const df = ORTHO_DF[i] ?? 0;
      const dr = ORTHO_DR[i] ?? 0;
      let f = tf + df;
      let r = tr + dr;
      while (f >= 0 && f < 8 && r >= 0 && r < 8) {
        const sq = (r << 3) | f;
        const occ = cells[sq] ?? 0;
        if (occ !== 0) {
          if (occ === rCode || occ === qCode || sq === secretSq) return true;
          break;
        }
        f += df;
        r += dr;
      }
    }

    for (let i = 0; i < 4; i++) {
      const df = DIAG_DF[i] ?? 0;
      const dr = DIAG_DR[i] ?? 0;
      let f = tf + df;
      let r = tr + dr;
      while (f >= 0 && f < 8 && r >= 0 && r < 8) {
        const sq = (r << 3) | f;
        const occ = cells[sq] ?? 0;
        if (occ !== 0) {
          if (occ === bCode || occ === qCode || sq === secretSq) return true;
          break;
        }
        f += df;
        r += dr;
      }
    }

    return false;
  }

  public isInCheck(color: 0 | 1): boolean {
    const kSq = color === 0 ? this.wKingSq : this.bKingSq;
    if (kSq < 0) return false;
    return this.isSquareAttacked(kSq, color === 0 ? 1 : 0);
  }

  public isRepetition(): boolean {
    const limit = Math.max(0, this.histLen - 1 - this.halfMove);
    const lo = this.hLo;
    const hi = this.hHi;
    for (let i = this.histLen - 3; i >= limit; i -= 2) {
      if (this.hashLoHist[i] === lo && this.hashHiHist[i] === hi) {
        return true;
      }
    }
    return false;
  }

  public makeMove(m: number): boolean {
    const from = m & 63;
    const to = (m >> 6) & 63;
    const promo = (m >> 12) & 7;
    const flag = (m >> 15) & 15;
    const cells = this.cells;
    const mover = this.turn;
    const movedCode = cells[from] ?? 0;

    let capSq = to;
    let capturedCode = cells[to] ?? 0;
    if (flag === FLAG_EP) {
      capSq = mover === 0 ? to - 8 : to + 8;
      capturedCode = cells[capSq] ?? 0;
    }

    // Never allow capturing a king.
    if (capturedCode === WK || capturedCode === BK) {
      return false;
    }

    const u = this.undoStack[this.undoTop++];
    if (u === undefined) return false;
    u.castling = this.castling;
    u.epSq = this.epSq;
    u.halfMove = this.halfMove;
    u.hLo = this.hLo;
    u.hHi = this.hHi;
    u.wKingSq = this.wKingSq;
    u.bKingSq = this.bKingSq;
    u.wSecretSq = this.wSecretSq;
    u.bSecretSq = this.bSecretSq;
    u.movedCode = movedCode;
    u.capturedCode = capturedCode;
    u.capSq = capSq;
    u.autoRevealedSq = -1;

    let lo = this.hLo;
    let hi = this.hHi;

    // Remove old EP & castling keys
    if (this.epSq >= 0) {
      const f = this.epSq & 7;
      lo ^= Z_EP_LO[f] ?? 0;
      hi ^= Z_EP_HI[f] ?? 0;
    }
    lo ^= Z_CASTLE_LO[this.castling] ?? 0;
    hi ^= Z_CASTLE_HI[this.castling] ?? 0;

    // Remove moving piece from `from`
    cells[from] = 0;
    let idx = movedCode * 64 + from;
    lo ^= Z_PIECE_LO[idx] ?? 0;
    hi ^= Z_PIECE_HI[idx] ?? 0;

    // Remove captured piece
    if (capturedCode !== 0) {
      cells[capSq] = 0;
      idx = capturedCode * 64 + capSq;
      lo ^= Z_PIECE_LO[idx] ?? 0;
      hi ^= Z_PIECE_HI[idx] ?? 0;
      const capRole = capturedCode <= 6 ? capturedCode : capturedCode - 6;
      if (capRole >= 2 && capRole <= 5) this.nonPawnCount--;
      if (capSq === this.wSecretSq) this.wSecretSq = -1;
      if (capSq === this.bSecretSq) this.bSecretSq = -1;
    }

    // Track secret pawn movement / reveal / promotion
    let placedCode = movedCode;
    if (promo !== 0) {
      placedCode = mover === 0 ? promo : promo + 6;
      this.nonPawnCount++;
      if (from === this.wSecretSq) this.wSecretSq = -1;
      if (from === this.bSecretSq) this.bSecretSq = -1;
    } else if (flag === FLAG_HQ_REVEAL) {
      placedCode = mover === 0 ? WQ : BQ;
      this.nonPawnCount++;
      if (mover === 0) this.wSecretSq = -1;
      else this.bSecretSq = -1;
    } else if (from === this.wSecretSq) {
      this.wSecretSq = to;
    } else if (from === this.bSecretSq) {
      this.bSecretSq = to;
    }

    // Place moving piece at `to`
    cells[to] = placedCode;
    idx = placedCode * 64 + to;
    lo ^= Z_PIECE_LO[idx] ?? 0;
    hi ^= Z_PIECE_HI[idx] ?? 0;

    // King square tracking
    if (movedCode === WK) this.wKingSq = to;
    else if (movedCode === BK) this.bKingSq = to;

    // Castling rook move
    if (flag === FLAG_CASTLE_K) {
      const rFrom = mover === 0 ? 7 : 63;
      const rTo = mover === 0 ? 5 : 61;
      const rCode = mover === 0 ? WR : BR;
      cells[rFrom] = 0;
      cells[rTo] = rCode;
      lo ^= (Z_PIECE_LO[rCode * 64 + rFrom] ?? 0) ^ (Z_PIECE_LO[rCode * 64 + rTo] ?? 0);
      hi ^= (Z_PIECE_HI[rCode * 64 + rFrom] ?? 0) ^ (Z_PIECE_HI[rCode * 64 + rTo] ?? 0);
    } else if (flag === FLAG_CASTLE_Q) {
      const rFrom = mover === 0 ? 0 : 56;
      const rTo = mover === 0 ? 3 : 59;
      const rCode = mover === 0 ? WR : BR;
      cells[rFrom] = 0;
      cells[rTo] = rCode;
      lo ^= (Z_PIECE_LO[rCode * 64 + rFrom] ?? 0) ^ (Z_PIECE_LO[rCode * 64 + rTo] ?? 0);
      hi ^= (Z_PIECE_HI[rCode * 64 + rFrom] ?? 0) ^ (Z_PIECE_HI[rCode * 64 + rTo] ?? 0);
    }

    // Update castling rights & EP & halfmove
    this.castling &= (CASTLE_MASK[from] ?? 15) & (CASTLE_MASK[to] ?? 15);
    this.epSq = flag === FLAG_DOUBLE_PAWN ? (from + to) >> 1 : -1;
    const isPawnMove = movedCode === WP || movedCode === BP;
    this.halfMove =
      capturedCode !== 0 || isPawnMove || flag === FLAG_HQ_REVEAL
        ? 0
        : this.halfMove + 1;

    // Flip side & hash new EP + castling
    this.turn = mover === 0 ? 1 : 0;
    lo ^= Z_SIDE_LO ^ (Z_CASTLE_LO[this.castling] ?? 0);
    hi ^= Z_SIDE_HI ^ (Z_CASTLE_HI[this.castling] ?? 0);
    if (this.epSq >= 0) {
      const f = this.epSq & 7;
      lo ^= Z_EP_LO[f] ?? 0;
      hi ^= Z_EP_HI[f] ?? 0;
    }

    this.hLo = lo >>> 0;
    this.hHi = hi >>> 0;

    // Secret queen check reveal: if the moving side's hidden secret pawn now
    // attacks the enemy king along a queen line, it reveals as a queen immediately!
    const moverSecretSq = mover === 0 ? this.wSecretSq : this.bSecretSq;
    if (moverSecretSq >= 0) {
      const enemyKingSq = mover === 0 ? this.bKingSq : this.wKingSq;
      if (enemyKingSq >= 0 && this.queenAttacks(moverSecretSq, enemyKingSq)) {
        const oldCode = cells[moverSecretSq] ?? 0;
        const qCode = mover === 0 ? WQ : BQ;
        cells[moverSecretSq] = qCode;
        this.hLo = (this.hLo ^ (Z_PIECE_LO[oldCode * 64 + moverSecretSq] ?? 0) ^ (Z_PIECE_LO[qCode * 64 + moverSecretSq] ?? 0)) >>> 0;
        this.hHi = (this.hHi ^ (Z_PIECE_HI[oldCode * 64 + moverSecretSq] ?? 0) ^ (Z_PIECE_HI[qCode * 64 + moverSecretSq] ?? 0)) >>> 0;
        this.nonPawnCount++;
        u.autoRevealedSq = moverSecretSq;
        if (mover === 0) this.wSecretSq = -1;
        else this.bSecretSq = -1;
      }
    }

    // Legality check: mover's king must not be left in check (including from enemy hidden queen!).
    const myKingSq = mover === 0 ? this.wKingSq : this.bKingSq;
    const enemyColor: 0 | 1 = mover === 0 ? 1 : 0;
    if (myKingSq >= 0 && this.isSquareAttacked(myKingSq, enemyColor)) {
      this.unmakeMove(m);
      return false;
    }

    // Castling transit check against hidden secret pawn queen lines.
    if (flag === FLAG_CASTLE_K || flag === FLAG_CASTLE_Q) {
      const rankBase = mover === 0 ? 0 : 56;
      const transitSq = flag === FLAG_CASTLE_K ? rankBase + 5 : rankBase + 3;
      if (this.isSquareAttacked(transitSq, enemyColor)) {
        this.unmakeMove(m);
        return false;
      }
    }

    this.hashLoHist[this.histLen] = this.hLo;
    this.hashHiHist[this.histLen] = this.hHi;
    this.histLen++;
    return true;
  }

  public unmakeMove(m: number): void {
    const u = this.undoStack[--this.undoTop];
    if (u === undefined) return;

    const from = m & 63;
    const to = (m >> 6) & 63;
    const promo = (m >> 12) & 7;
    const flag = (m >> 15) & 15;
    const cells = this.cells;
    const mover = this.turn === 0 ? 1 : 0;

    // If a hidden secret pawn had auto-revealed on check during makeMove, restore it to pawn.
    if (u.autoRevealedSq >= 0) {
      cells[u.autoRevealedSq] = mover === 0 ? WP : BP;
      this.nonPawnCount--;
    }

    // Undo castling rook
    if (flag === FLAG_CASTLE_K) {
      const rFrom = mover === 0 ? 7 : 63;
      const rTo = mover === 0 ? 5 : 61;
      cells[rFrom] = mover === 0 ? WR : BR;
      cells[rTo] = 0;
    } else if (flag === FLAG_CASTLE_Q) {
      const rFrom = mover === 0 ? 0 : 56;
      const rTo = mover === 0 ? 3 : 59;
      cells[rFrom] = mover === 0 ? WR : BR;
      cells[rTo] = 0;
    }

    // Restore moved piece to `from`
    cells[from] = u.movedCode;
    cells[to] = 0;

    if (promo !== 0 || flag === FLAG_HQ_REVEAL) {
      this.nonPawnCount--;
    }

    // Restore captured piece
    if (u.capturedCode !== 0) {
      cells[u.capSq] = u.capturedCode;
      const capRole = u.capturedCode <= 6 ? u.capturedCode : u.capturedCode - 6;
      if (capRole >= 2 && capRole <= 5) this.nonPawnCount++;
    }

    this.turn = mover;
    this.castling = u.castling;
    this.epSq = u.epSq;
    this.halfMove = u.halfMove;
    this.hLo = u.hLo;
    this.hHi = u.hHi;
    this.wKingSq = u.wKingSq;
    this.bKingSq = u.bKingSq;
    this.wSecretSq = u.wSecretSq;
    this.bSecretSq = u.bSecretSq;
    if (this.histLen > 0) this.histLen--;
  }

  public makeNullMove(): void {
    const u = this.undoStack[this.undoTop++];
    if (u === undefined) return;
    u.castling = this.castling;
    u.epSq = this.epSq;
    u.halfMove = this.halfMove;
    u.hLo = this.hLo;
    u.hHi = this.hHi;
    u.wKingSq = this.wKingSq;
    u.bKingSq = this.bKingSq;
    u.wSecretSq = this.wSecretSq;
    u.bSecretSq = this.bSecretSq;
    u.movedCode = 0;
    u.capturedCode = 0;
    u.capSq = -1;
    u.autoRevealedSq = -1;

    if (this.epSq >= 0) {
      const f = this.epSq & 7;
      this.hLo = (this.hLo ^ (Z_EP_LO[f] ?? 0)) >>> 0;
      this.hHi = (this.hHi ^ (Z_EP_HI[f] ?? 0)) >>> 0;
    }
    this.epSq = -1;
    this.halfMove++;
    this.turn = this.turn === 0 ? 1 : 0;
    this.hLo = (this.hLo ^ Z_SIDE_LO) >>> 0;
    this.hHi = (this.hHi ^ Z_SIDE_HI) >>> 0;
    this.hashLoHist[this.histLen] = this.hLo;
    this.hashHiHist[this.histLen] = this.hHi;
    this.histLen++;
  }

  public unmakeNullMove(): void {
    const u = this.undoStack[--this.undoTop];
    if (u === undefined) return;
    this.turn = this.turn === 0 ? 1 : 0;
    this.epSq = u.epSq;
    this.halfMove = u.halfMove;
    this.hLo = u.hLo;
    this.hHi = u.hHi;
    if (this.histLen > 0) this.histLen--;
  }

  private queenAttacks(from: number, target: number): boolean {
    const ff = from & 7;
    const fr = from >> 3;
    const tf = target & 7;
    const tr = target >> 3;
    const df = tf - ff;
    const dr = tr - fr;
    if (df === 0 && dr === 0) return false;
    if (df !== 0 && dr !== 0 && Math.abs(df) !== Math.abs(dr)) return false;
    const sf = Math.sign(df);
    const sr = Math.sign(dr);
    let f = ff + sf;
    let r = fr + sr;
    while (f !== tf || r !== tr) {
      if (this.cells[(r << 3) | f] !== 0) return false;
      f += sf;
      r += sr;
    }
    return true;
  }

  /**
   * Generates pseudo-legal moves into `out` starting at 0. Returns count.
   * Captures of enemy king are never generated.
   */
  public generatePseudoMoves(out: Int32Array, capturesOnly: boolean): number {
    let count = 0;
    const cells = this.cells;
    const mover = this.turn;
    const enemy: 0 | 1 = mover === 0 ? 1 : 0;
    const enemyK = mover === 0 ? BK : WK;
    const mySecretSq = mover === 0 ? this.wSecretSq : this.bSecretSq;

    for (let from = 0; from < 64; from++) {
      const code = cells[from] ?? 0;
      if (code === 0) continue;
      if (mover === 0 ? code > 6 : code <= 6) continue;
      const role = mover === 0 ? code : code - 6;
      const f = from & 7;
      const r = from >> 3;

      if (role === 1) {
        const dir = mover === 0 ? 1 : -1;
        const startRank = mover === 0 ? 1 : 6;
        const promoRank = mover === 0 ? 7 : 0;
        const nr = r + dir;

        if (nr >= 0 && nr < 8) {
          // Captures & EP
          for (let d = -1; d <= 1; d += 2) {
            const cf = f + d;
            if (cf < 0 || cf >= 8) continue;
            const to = (nr << 3) | cf;
            const occ = cells[to] ?? 0;
            if (occ !== 0 && (mover === 0 ? occ > 6 : occ <= 6) && occ !== enemyK) {
              if (nr === promoRank) {
                if (from === mySecretSq) {
                  out[count++] = packMove(from, to, 5, FLAG_NORMAL, occ);
                } else {
                  out[count++] = packMove(from, to, 5, FLAG_NORMAL, occ);
                  out[count++] = packMove(from, to, 4, FLAG_NORMAL, occ);
                  out[count++] = packMove(from, to, 3, FLAG_NORMAL, occ);
                  out[count++] = packMove(from, to, 2, FLAG_NORMAL, occ);
                }
              } else {
                out[count++] = packMove(from, to, 0, FLAG_NORMAL, occ);
              }
            } else if (this.epSq === to && occ === 0) {
              const capSq = (r << 3) | cf;
              const cap = cells[capSq] ?? 0;
              if (cap === (mover === 0 ? BP : WP)) {
                out[count++] = packMove(from, to, 0, FLAG_EP, cap);
              }
            }
          }

          // Pushes
          const oneStep = (nr << 3) | f;
          if (cells[oneStep] === 0) {
            if (nr === promoRank) {
              out[count++] = packMove(from, oneStep, 5, FLAG_NORMAL, 0);
              if (from !== mySecretSq) {
                out[count++] = packMove(from, oneStep, 4, FLAG_NORMAL, 0);
                out[count++] = packMove(from, oneStep, 3, FLAG_NORMAL, 0);
                out[count++] = packMove(from, oneStep, 2, FLAG_NORMAL, 0);
              }
            } else if (!capturesOnly) {
              out[count++] = packMove(from, oneStep, 0, FLAG_NORMAL, 0);
              if (r === startRank) {
                const twoStep = ((r + 2 * dir) << 3) | f;
                if (cells[twoStep] === 0) {
                  out[count++] = packMove(from, twoStep, 0, FLAG_DOUBLE_PAWN, 0);
                }
              }
            }
          }
        }

        // Hidden Queen voluntary queen-style reveal moves (non-pawn queen rays).
        if (from === mySecretSq) {
          for (let di = 0; di < 8; di++) {
            const df = di < 4 ? (ORTHO_DF[di] ?? 0) : (DIAG_DF[di - 4] ?? 0);
            const dr = di < 4 ? (ORTHO_DR[di] ?? 0) : (DIAG_DR[di - 4] ?? 0);
            let nf = f + df;
            let nr2 = r + dr;
            let dist = 1;
            while (nf >= 0 && nf < 8 && nr2 >= 0 && nr2 < 8) {
              const to = (nr2 << 3) | nf;
              const occ = cells[to] ?? 0;
              // Skip legal pawn moves (1-step forward empty, 2-step from start empty, 1-step diag capture).
              const isPawnPush =
                df === 0 && occ === 0 && ((dr === dir && dist === 1) || (dr === dir && dist === 2 && r === startRank));
              const isPawnDiagCap =
                Math.abs(df) === 1 && dr === dir && dist === 1 && occ !== 0;

              if (occ === 0) {
                if (!capturesOnly && !isPawnPush) {
                  out[count++] = packMove(from, to, 0, FLAG_HQ_REVEAL, 0);
                }
              } else {
                if (
                  (mover === 0 ? occ > 6 : occ <= 6) &&
                  occ !== enemyK &&
                  !isPawnDiagCap
                ) {
                  out[count++] = packMove(from, to, 0, FLAG_HQ_REVEAL, occ);
                }
                break;
              }
              nf += df;
              nr2 += dr;
              dist++;
            }
          }
        }
      } else if (role === 2) {
        for (let i = 0; i < 8; i++) {
          const nf = f + (KNIGHT_DF[i] ?? 0);
          const nr = r + (KNIGHT_DR[i] ?? 0);
          if (nf < 0 || nf >= 8 || nr < 0 || nr >= 8) continue;
          const to = (nr << 3) | nf;
          const occ = cells[to] ?? 0;
          if (occ === 0) {
            if (!capturesOnly) out[count++] = packMove(from, to, 0, FLAG_NORMAL, 0);
          } else if ((mover === 0 ? occ > 6 : occ <= 6) && occ !== enemyK) {
            out[count++] = packMove(from, to, 0, FLAG_NORMAL, occ);
          }
        }
      } else if (role === 3 || role === 4 || role === 5) {
        const startDir = role === 4 ? 0 : role === 3 ? 4 : 0;
        const endDir = role === 4 ? 4 : role === 3 ? 8 : 8;
        for (let di = startDir; di < endDir; di++) {
          const df = di < 4 ? (ORTHO_DF[di] ?? 0) : (DIAG_DF[di - 4] ?? 0);
          const dr = di < 4 ? (ORTHO_DR[di] ?? 0) : (DIAG_DR[di - 4] ?? 0);
          let nf = f + df;
          let nr = r + dr;
          while (nf >= 0 && nf < 8 && nr >= 0 && nr < 8) {
            const to = (nr << 3) | nf;
            const occ = cells[to] ?? 0;
            if (occ === 0) {
              if (!capturesOnly) out[count++] = packMove(from, to, 0, FLAG_NORMAL, 0);
            } else {
              if ((mover === 0 ? occ > 6 : occ <= 6) && occ !== enemyK) {
                out[count++] = packMove(from, to, 0, FLAG_NORMAL, occ);
              }
              break;
            }
            nf += df;
            nr += dr;
          }
        }
      } else if (role === 6) {
        for (let i = 0; i < 8; i++) {
          const nf = f + (KING_DF[i] ?? 0);
          const nr = r + (KING_DR[i] ?? 0);
          if (nf < 0 || nf >= 8 || nr < 0 || nr >= 8) continue;
          const to = (nr << 3) | nf;
          const occ = cells[to] ?? 0;
          if (occ === 0) {
            if (!capturesOnly) out[count++] = packMove(from, to, 0, FLAG_NORMAL, 0);
          } else if ((mover === 0 ? occ > 6 : occ <= 6) && occ !== enemyK) {
            out[count++] = packMove(from, to, 0, FLAG_NORMAL, occ);
          }
        }

        if (!capturesOnly) {
          const home = mover === 0 ? 4 : 60;
          const rankBase = mover === 0 ? 0 : 56;
          if (from === home && !this.isSquareAttacked(home, enemy)) {
            const canK = mover === 0 ? (this.castling & 1) !== 0 : (this.castling & 4) !== 0;
            const canQ = mover === 0 ? (this.castling & 2) !== 0 : (this.castling & 8) !== 0;
            const rCode = mover === 0 ? WR : BR;
            if (
              canK &&
              cells[rankBase + 7] === rCode &&
              cells[rankBase + 5] === 0 &&
              cells[rankBase + 6] === 0 &&
              !this.isSquareAttacked(rankBase + 5, enemy) &&
              !this.isSquareAttacked(rankBase + 6, enemy)
            ) {
              out[count++] = packMove(home, rankBase + 6, 0, FLAG_CASTLE_K, 0);
            }
            if (
              canQ &&
              cells[rankBase] === rCode &&
              cells[rankBase + 1] === 0 &&
              cells[rankBase + 2] === 0 &&
              cells[rankBase + 3] === 0 &&
              !this.isSquareAttacked(rankBase + 3, enemy) &&
              !this.isSquareAttacked(rankBase + 2, enemy)
            ) {
              out[count++] = packMove(home, rankBase + 2, 0, FLAG_CASTLE_Q, 0);
            }
          }
        }
      }
    }

    return count;
  }
}

export { fileOf, rankOf };
