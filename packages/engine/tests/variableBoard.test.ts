import { describe, expect, it } from 'vitest';
import {
  algebraicToSquareDims,
  applyVariableMove,
  applyVariableSanMove,
  computeVariablePositionKey,
  createGame,
  createVariableGameFromFen,
  formatUciDims,
  formatVariableFen,
  getLegalMoves,
  getVariableLegalMoves,
  isStandard8x8StartPlacement,
  isVariableInsufficientMaterial,
  makeSquareDims,
  parseUciDims,
  parseVariableFen,
  squareToAlgebraicDims,
  standardRuleset,
  START_FEN,
  variablePerft,
  type BoardDims,
  type Color,
  type PieceRole,
  type PromotionRole,
} from '../src/index.js';

/**
 * Totally independent brute-force reference move generator & perft
 * (test-only) operating directly on a 2D array of `{ color, role } | null`.
 */
interface RefCell {
  color: Color;
  role: PieceRole;
}

interface RefState {
  w: number;
  h: number;
  grid: (RefCell | null)[][]; // grid[rank][file]
  turn: Color;
  ep: { f: number; r: number } | null;
}

interface RefMove {
  ff: number;
  fr: number;
  tf: number;
  tr: number;
  promo?: PromotionRole;
  epCapture?: boolean;
  doubleStep?: boolean;
}

function getCell(grid: (RefCell | null)[][], f: number, r: number): RefCell | null {
  return grid[r]?.[f] ?? null;
}

function setCell(grid: (RefCell | null)[][], f: number, r: number, value: RefCell | null): void {
  const row = grid[r];
  if (row !== undefined) {
    row[f] = value;
  }
}

function refCloneGrid(grid: (RefCell | null)[][]): (RefCell | null)[][] {
  return grid.map((row) => row.map((c) => (c === null ? null : { ...c })));
}

function refFromFen(fen: string): RefState {
  const parsed = parseVariableFen(fen);
  const { width: w, height: h } = parsed.dims;
  const grid: (RefCell | null)[][] = Array.from({ length: h }, () =>
    Array.from({ length: w }, () => null),
  );
  for (let r = 0; r < h; r++) {
    for (let f = 0; f < w; f++) {
      const p = parsed.board[r * w + f];
      if (p !== null && p !== undefined) {
        setCell(grid, f, r, { color: p.color, role: p.role });
      }
    }
  }
  const ep =
    parsed.enPassantSquare !== null
      ? {
          f: parsed.enPassantSquare % w,
          r: Math.floor(parsed.enPassantSquare / w),
        }
      : null;
  return { w, h, grid, turn: parsed.turn, ep };
}

function refAttacksSquare(
  s: RefState,
  tf: number,
  tr: number,
  by: Color,
): boolean {
  const inB = (f: number, r: number) => f >= 0 && f < s.w && r >= 0 && r < s.h;
  for (let r = 0; r < s.h; r++) {
    for (let f = 0; f < s.w; f++) {
      const c = getCell(s.grid, f, r);
      if (c?.color !== by) continue;
      const df = tf - f;
      const dr = tr - r;
      if (c.role === 'p') {
        const dir = by === 'w' ? 1 : -1;
        if (dr === dir && Math.abs(df) === 1) return true;
      } else if (c.role === 'n') {
        const adf = Math.abs(df);
        const adr = Math.abs(dr);
        if ((adf === 1 && adr === 2) || (adf === 2 && adr === 1)) return true;
      } else if (c.role === 'k') {
        if (Math.max(Math.abs(df), Math.abs(dr)) === 1) return true;
      } else {
        const isDiag = Math.abs(df) === Math.abs(dr) && df !== 0;
        const isOrth = (df === 0 || dr === 0) && (df !== 0 || dr !== 0);
        const canDiag = c.role === 'b' || c.role === 'q';
        const canOrth = c.role === 'r' || c.role === 'q';
        if ((isDiag && canDiag) || (isOrth && canOrth)) {
          const sf = Math.sign(df);
          const sr = Math.sign(dr);
          let cf = f + sf;
          let cr = r + sr;
          let blocked = false;
          while (inB(cf, cr) && (cf !== tf || cr !== tr)) {
            if (getCell(s.grid, cf, cr) !== null) {
              blocked = true;
              break;
            }
            cf += sf;
            cr += sr;
          }
          if (!blocked && cf === tf && cr === tr) return true;
        }
      }
    }
  }
  return false;
}

function refInCheck(s: RefState, color: Color): boolean {
  for (let r = 0; r < s.h; r++) {
    for (let f = 0; f < s.w; f++) {
      const c = getCell(s.grid, f, r);
      if (c?.color === color && c.role === 'k') {
        return refAttacksSquare(s, f, r, color === 'w' ? 'b' : 'w');
      }
    }
  }
  return false;
}

function refApply(s: RefState, m: RefMove): RefState {
  const g = refCloneGrid(s.grid);
  const piece = getCell(g, m.ff, m.fr);
  if (piece === null) {
    throw new Error('Missing reference piece');
  }
  setCell(g, m.ff, m.fr, null);
  if (m.epCapture) {
    setCell(g, m.tf, m.fr, null);
  }
  setCell(g, m.tf, m.tr, m.promo ? { color: piece.color, role: m.promo } : piece);
  const ep = m.doubleStep
    ? { f: m.ff, r: (m.fr + m.tr) / 2 }
    : null;
  return {
    w: s.w,
    h: s.h,
    grid: g,
    turn: s.turn === 'w' ? 'b' : 'w',
    ep,
  };
}

function refLegalMoves(s: RefState): RefMove[] {
  const enemy: Color = s.turn === 'w' ? 'b' : 'w';
  const out: RefMove[] = [];
  const inB = (f: number, r: number) => f >= 0 && f < s.w && r >= 0 && r < s.h;
  const pushOrCheck = (m: RefMove) => {
    const target = getCell(s.grid, m.tf, m.tr);
    if (target?.role === 'k') return;
    const next = refApply(s, m);
    if (!refInCheck(next, s.turn)) out.push(m);
  };
  const promos: PromotionRole[] = ['q', 'r', 'b', 'n'];

  for (let fr = 0; fr < s.h; fr++) {
    for (let ff = 0; ff < s.w; ff++) {
      const c = getCell(s.grid, ff, fr);
      if (c?.color !== s.turn) continue;
      if (c.role === 'p') {
        const dir = s.turn === 'w' ? 1 : -1;
        const startR = s.turn === 'w' ? 1 : s.h - 2;
        const promoR = s.turn === 'w' ? s.h - 1 : 0;
        const nr = fr + dir;
        if (inB(ff, nr) && getCell(s.grid, ff, nr) === null) {
          if (nr === promoR) {
            for (const promo of promos) pushOrCheck({ ff, fr, tf: ff, tr: nr, promo });
          } else {
            pushOrCheck({ ff, fr, tf: ff, tr: nr });
            const nr2 = fr + 2 * dir;
            if (
              fr === startR &&
              s.h >= 5 &&
              inB(ff, nr2) &&
              nr2 !== promoR &&
              getCell(s.grid, ff, nr2) === null
            ) {
              pushOrCheck({ ff, fr, tf: ff, tr: nr2, doubleStep: true });
            }
          }
        }
        for (const df of [-1, 1]) {
          const cf = ff + df;
          if (!inB(cf, nr)) continue;
          const t = getCell(s.grid, cf, nr);
          if (t !== null && t.color === enemy) {
            if (nr === promoR) {
              for (const promo of promos) pushOrCheck({ ff, fr, tf: cf, tr: nr, promo });
            } else {
              pushOrCheck({ ff, fr, tf: cf, tr: nr });
            }
          } else if (t === null && s.ep !== null && s.ep.f === cf && s.ep.r === nr) {
            const cap = getCell(s.grid, cf, fr);
            if (cap?.color === enemy && cap.role === 'p') {
              pushOrCheck({ ff, fr, tf: cf, tr: nr, epCapture: true });
            }
          }
        }
      } else if (c.role === 'n') {
        for (const [df, dr] of [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]] as const) {
          const tf = ff + df;
          const tr = fr + dr;
          if (!inB(tf, tr)) continue;
          const t = getCell(s.grid, tf, tr);
          if (t === null || t.color === enemy) pushOrCheck({ ff, fr, tf, tr });
        }
      } else if (c.role === 'k') {
        for (let df = -1; df <= 1; df++) {
          for (let dr = -1; dr <= 1; dr++) {
            if (df === 0 && dr === 0) continue;
            const tf = ff + df;
            const tr = fr + dr;
            if (!inB(tf, tr)) continue;
            const t = getCell(s.grid, tf, tr);
            if (t === null || t.color === enemy) pushOrCheck({ ff, fr, tf, tr });
          }
        }
      } else {
        const dirs: readonly (readonly [number, number])[] =
          c.role === 'b'
            ? [[-1, -1], [-1, 1], [1, -1], [1, 1]]
            : c.role === 'r'
              ? [[-1, 0], [1, 0], [0, -1], [0, 1]]
              : [[-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]];
        for (const [df, dr] of dirs) {
          let tf = ff + df;
          let tr = fr + dr;
          while (inB(tf, tr)) {
            const t = getCell(s.grid, tf, tr);
            if (t === null) {
              pushOrCheck({ ff, fr, tf, tr });
            } else {
              if (t.color === enemy) pushOrCheck({ ff, fr, tf, tr });
              break;
            }
            tf += df;
            tr += dr;
          }
        }
      }
    }
  }
  return out;
}

function refPerft(s: RefState, depth: number): number {
  if (depth === 0) return 1;
  const moves = refLegalMoves(s);
  if (depth === 1) return moves.length;
  let total = 0;
  for (const m of moves) total += refPerft(refApply(s, m), depth - 1);
  return total;
}

describe('Variable-size board engine (C1)', () => {
  it('matches independent brute-force reference perft on 5x5, 6x4, and 4x6 boards', () => {
    const cases: readonly { name: string; fen: string; depth: number }[] = [
      // 5x5 Gardner-style mini chess (pawns double-step allowed since height=5)
      { name: '5x5 mini chess', fen: 'rnbqk/ppppp/5/PPPPP/RNBQK w - - 0 1', depth: 3 },
      // 6x4 wide shallow board (height=4 => NO double-step allowed)
      { name: '6x4 shallow wide', fen: 'r1k1qr/1p2p1/1P2P1/R1K1QR w - - 0 1', depth: 3 },
      // 4x6 tall narrow board (with pawns, knights, bishop, EP & promos)
      { name: '4x6 narrow tall', fen: 'rk1q/pppp/4/4/PPPP/RK1Q w - - 0 1', depth: 3 },
      // 5x5 en passant position
      { name: '5x5 with en passant', fen: '2k2/5/1pP2/5/2K2 w - b4 0 1', depth: 3 },
    ];

    for (const c of cases) {
      const state = createVariableGameFromFen(c.fen);
      const ref = refFromFen(c.fen);
      for (let d = 1; d <= c.depth; d++) {
        expect(variablePerft(state, d), `${c.name} depth ${d}`).toBe(refPerft(ref, d));
      }
    }
  });

  it('supports ranks 10-12 and files a-l in FEN, algebraic, UCI, and SAN', () => {
    const fen12 = '11k/11P/12/12/12/12/12/12/12/12/12/K11 w - - 0 1';
    const state = createVariableGameFromFen(fen12);
    expect(state.dims).toEqual({ width: 12, height: 12 });
    expect(
      formatVariableFen({
        dims: state.dims,
        board: state.board,
        turn: state.turn,
        castling: state.castling,
        enPassantSquare: state.enPassantSquare,
        halfMoveClock: state.halfMoveClock,
        fullMoveNumber: state.fullMoveNumber,
      }),
    ).toBe(fen12);

    const pSq = algebraicToSquareDims('l11', state.dims);
    expect(squareToAlgebraicDims(pSq, state.dims)).toBe('l11');

    // Parse multi-digit UCI move cleanly
    const parsedUci = parseUciDims('l11l12q', state.dims);
    expect(parsedUci.from).toBe(makeSquareDims(11, 10, state.dims));
    expect(parsedUci.to).toBe(makeSquareDims(11, 11, state.dims));
    expect(parsedUci.promotion).toBe('q');

    const legal = getVariableLegalMoves(state);
    const promoMoves = legal.filter((m) => m.kind === 'promotion' && m.promotion === 'q');
    expect(promoMoves.length).toBe(0); // l12 occupied by black king!

    // Free 12x12 promotion
    const promoFen = '4k7/11P/12/12/12/12/12/12/12/12/12/K11 w - - 0 1';
    const pState = createVariableGameFromFen(promoFen);
    const next = applyVariableSanMove(pState, 'l12=Q');
    const first = next.history[0];
    expect(first).toBeDefined();
    if (first !== undefined) {
      expect(first.uci).toBe('l11l12q');
      expect(formatUciDims(first.move, pState.dims)).toBe('l11l12q');
    }
    expect(next.board[algebraicToSquareDims('l12', pState.dims)]?.role).toBe('q');
  });

  it('allows pawn double-step only from own 2nd rank when height >= 5, and disables on height === 4', () => {
    // 6x4: White pawn on b2 (rank 1) must NOT have a double-step to b4 (promo rank)
    const s4 = createVariableGameFromFen('3k2/6/1P4/3K2 w - - 0 1');
    const m4 = getVariableLegalMoves(s4).filter((m) => m.pieceRole === 'p');
    expect(m4.some((m) => m.kind === 'double-pawn')).toBe(false);
    expect(m4.length).toBe(1); // single step b2 -> b3 only

    // 6x4: White pawn on b3 (rank 2) promotes on b4 (rank 3)
    const s4p = createVariableGameFromFen('3k2/1P4/6/3K2 w - - 0 1');
    const m4p = getVariableLegalMoves(s4p).filter((m) => m.pieceRole === 'p');
    expect(m4p.filter((m) => m.kind === 'promotion').length).toBe(4);

    // 5x5: White pawn on b2 (rank 1) DOES double-step to b4 (rank 3, strictly before promo rank 4)
    const s5 = createVariableGameFromFen('3k1/5/5/1P3/3K1 w - - 0 1');
    const m5 = getVariableLegalMoves(s5).filter((m) => m.pieceRole === 'p');
    expect(m5.some((m) => m.kind === 'double-pawn')).toBe(true);

    // 5x6: En passant after double step
    const sEp = createVariableGameFromFen('3k1/5/2p2/5/1P3/3K1 w - - 0 1');
    const afterDouble = applyVariableSanMove(sEp, 'b4');
    expect(afterDouble.enPassantSquare).toBe(algebraicToSquareDims('b3', sEp.dims));
    const afterEp = applyVariableSanMove(afterDouble, 'cxb3');
    expect(afterEp.board[algebraicToSquareDims('b4', sEp.dims)]).toBeNull();
    expect(afterEp.board[algebraicToSquareDims('b3', sEp.dims)]?.color).toBe('b');
  });

  it('disables castling on non-8x8 and non-standard 8x8 setups, keeps it on exact standard 8x8 start', () => {
    // Non-standard 8x8 with king/rook on e1/h1 and 'K' in FEN => castling stripped
    const nonStd = createVariableGameFromFen('4k3/8/8/8/8/8/PPPPPPPP/4K2R w K - 0 1');
    expect(isStandard8x8StartPlacement(nonStd.board, nonStd.dims)).toBe(false);
    expect(nonStd.castling).toEqual({ wK: false, wQ: false, bK: false, bQ: false });
    expect(getVariableLegalMoves(nonStd).some((m) => m.kind === 'castle-kingside')).toBe(false);

    // Exact standard 8x8 starting position matches Standard engine move count & keeps castling
    const varStd = createVariableGameFromFen(START_FEN);
    const std = createGame(standardRuleset, { fen: START_FEN });
    expect(isStandard8x8StartPlacement(varStd.board, varStd.dims)).toBe(true);
    expect(varStd.castling).toEqual({ wK: true, wQ: true, bK: true, bQ: true });
    expect(getVariableLegalMoves(varStd).length).toBe(getLegalMoves(std, standardRuleset).length);
    expect(variablePerft(varStd, 3)).toBe(8902);
  });

  it('generalizes insufficient material, checkmate, stalemate, and threefold repetition', () => {
    // K vs K => draw insufficient material
    const kk = createVariableGameFromFen('4k/5/5/5/K4 w - - 0 1');
    expect(isVariableInsufficientMaterial(kk.board, kk.dims)).toBe(true);
    expect(kk.status).toEqual({ status: 'draw', reason: 'insufficient-material' });

    // K+P vs K => NOT insufficient
    const kp = createVariableGameFromFen('4k/5/2P2/5/K4 w - - 0 1');
    expect(isVariableInsufficientMaterial(kp.board, kp.dims)).toBe(false);

    // K+R vs K => NOT insufficient
    const kr = createVariableGameFromFen('4k/5/2R2/5/K4 w - - 0 1');
    expect(isVariableInsufficientMaterial(kr.board, kr.dims)).toBe(false);

    // Same-color bishops K+B vs K+B => draw (a5 dark, e1 dark)
    const sameB = createVariableGameFromFen('b3k/5/5/5/K3B w - - 0 1');
    expect(sameB.status).toEqual({ status: 'draw', reason: 'insufficient-material' });

    // Opposite-color bishops K+B vs K+B => NOT draw
    const oppB = createVariableGameFromFen('1b2k/5/5/5/K3B w - - 0 1');
    expect(oppB.status).toEqual({ status: 'ongoing' });

    // Stalemate on 5x5: Black king a5, White queen b3, White king c4
    const stale = createVariableGameFromFen('k4/5/1Q3/2K2/5 b - - 0 1');
    expect(stale.status).toEqual({ status: 'draw', reason: 'stalemate' });

    // Checkmate on 5x5: Black king a5, White king c4, White queen b1 -> Qb5#
    const mate = createVariableGameFromFen('k4/2K2/5/5/1Q3 w - - 0 1');
    const afterMate = applyVariableSanMove(mate, 'Qb5#');
    expect(afterMate.status).toEqual({ status: 'checkmate', winner: 'w' });

    // Zobrist keys differ across different dimensions with identical empty rows
    const k4: BoardDims = { width: 4, height: 4 };
    const k5: BoardDims = { width: 5, height: 4 };
    const empty4 = Array.from({ length: 16 }, () => null);
    const empty5 = Array.from({ length: 20 }, () => null);
    expect(
      computeVariablePositionKey(empty4, k4, 'w', { wK: false, wQ: false, bK: false, bQ: false }, null),
    ).not.toBe(
      computeVariablePositionKey(empty5, k5, 'w', { wK: false, wQ: false, bK: false, bQ: false }, null),
    );

    // Threefold repetition on 5x5 by shuffling kings
    let rep = createVariableGameFromFen('4k/5/2P2/5/K4 w - - 0 1');
    const seq = ['Ka2', 'Kd5', 'Ka1', 'Ke5', 'Ka2', 'Kd5', 'Ka1', 'Ke5'];
    for (const san of seq) {
      const legal = getVariableLegalMoves(rep);
      const match = legal.find(
        (m) => m.pieceRole === 'k' && squareToAlgebraicDims(m.to, rep.dims) === san.slice(1),
      );
      expect(match, `expected ${san}`).toBeDefined();
      if (match !== undefined) {
        rep = applyVariableMove(rep, match);
      }
    }
    expect(rep.status).toEqual({ status: 'draw', reason: 'threefold-repetition' });
  });
});
