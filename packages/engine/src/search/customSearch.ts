import { formatUciDims, parseUciDims } from '../boardDims.js';
import { createGameFromCustomSetup, type CustomSetup } from '../customSetup.js';
import type { Color, Move, PieceRole } from '../types.js';
import {
  applyVariableMove,
  getVariableEffectiveEnPassantSquare,
  getVariableLegalMoves,
  isVariableInCheck,
  type VariableGameState,
} from '../variablePosition.js';
import { computeVariablePositionKey } from '../variableZobrist.js';
import { CUSTOM_MATE_SCORE, evaluateVariableCpWhite, evaluateVariableForTurn } from './customEval.js';

export const DEFAULT_CUSTOM_MAX_DEPTH = 4;
export const DEFAULT_CUSTOM_MAX_NODES = 180_000;
export const DEFAULT_CUSTOM_TIME_LIMIT_MS = 1200;

export interface CustomSearchOptions {
  /** Supports depth 1..6 (with iterative deepening + node/time caps). */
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

const MVV_VAL: Record<PieceRole, number> = {
  p: 100,
  n: 320,
  b: 335,
  r: 500,
  q: 920,
  k: 20_000,
};

const TT_EXACT = 1;
const TT_LOWER = 2;
const TT_UPPER = 3;
const TT_MAX_ENTRIES = 65_536;
const MAX_Q_PLY = 6;

interface TTEntry {
  depth: number;
  score: number;
  flag: number;
  bestUci: string | null;
}

interface SearchCtx {
  nodes: number;
  readonly maxNodes: number;
  readonly deadline: number;
  readonly shouldCancel: (() => boolean) | undefined;
  readonly tt: Map<bigint, TTEntry>;
  readonly killers: string[][];
  readonly history: Map<string, number>;
  aborted: boolean;
  timedOut: boolean;
  nodeCapped: boolean;
}

function posKeyOf(state: VariableGameState): bigint {
  const effEp = getVariableEffectiveEnPassantSquare(
    state.board,
    state.dims,
    state.turn,
    state.enPassantSquare,
  );
  return computeVariablePositionKey(state.board, state.dims, state.turn, state.castling, effEp);
}

function checkStop(ctx: SearchCtx): boolean {
  if (ctx.aborted) return true;
  if (ctx.nodes >= ctx.maxNodes) {
    ctx.aborted = true;
    ctx.nodeCapped = true;
    return true;
  }
  if ((ctx.nodes & 63) === 0) {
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

function orderMoves(
  moves: Move[],
  state: VariableGameState,
  ttBestUci: string | null,
  killers: readonly string[],
  history: ReadonlyMap<string, number>,
): Move[] {
  const scored = moves.map((m) => {
    const uci = formatUciDims(m, state.dims);
    let score: number;
    if (ttBestUci !== null && uci === ttBestUci) {
      score = 1_000_000;
    } else if (m.capturedRole !== undefined) {
      score = 500_000 + MVV_VAL[m.capturedRole] * 10 - MVV_VAL[m.pieceRole];
    } else if (m.promotion !== undefined) {
      score = 400_000 + MVV_VAL[m.promotion];
    } else if (killers[0] === uci) {
      score = 200_000;
    } else if (killers[1] === uci) {
      score = 190_000;
    } else {
      score = history.get(uci) ?? 0;
    }
    return { m, uci, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.map((item) => item.m);
}

function quiescence(
  state: VariableGameState,
  qPly: number,
  alpha: number,
  beta: number,
  ctx: SearchCtx,
): number {
  ctx.nodes++;
  if (checkStop(ctx)) return evaluateVariableForTurn(state);

  if (state.status.status === 'checkmate') {
    return -(CUSTOM_MATE_SCORE - qPly - 20);
  }
  if (state.status.status === 'draw') {
    return 0;
  }

  const standPat = evaluateVariableForTurn(state);
  if (standPat >= beta) return beta;
  let a = alpha;
  if (standPat > a) a = standPat;
  if (qPly >= MAX_Q_PLY) return standPat;

  const tactical = getVariableLegalMoves(state).filter(
    (m) => m.capturedRole !== undefined || m.promotion !== undefined,
  );
  if (tactical.length === 0) return standPat;

  const ordered = orderMoves(tactical, state, null, [], ctx.history);
  for (const m of ordered) {
    // Simple delta pruning when far below alpha
    const gain =
      (m.capturedRole !== undefined ? MVV_VAL[m.capturedRole] : 0) +
      (m.promotion !== undefined ? MVV_VAL[m.promotion] - 100 : 0);
    if (standPat + gain + 180 < a) continue;

    const child = applyVariableMove(state, m);
    const score = -quiescence(child, qPly + 1, -beta, -a, ctx);
    if (ctx.aborted) break;
    if (score >= beta) return beta;
    if (score > a) a = score;
  }
  return a;
}

function negamax(
  state: VariableGameState,
  depth: number,
  ply: number,
  alpha: number,
  beta: number,
  ctx: SearchCtx,
): number {
  ctx.nodes++;
  if (checkStop(ctx)) return evaluateVariableForTurn(state);

  if (state.status.status === 'checkmate') {
    return -(CUSTOM_MATE_SCORE - ply);
  }
  if (state.status.status === 'draw') {
    return 0;
  }

  const inCheck = isVariableInCheck(state.board, state.dims, state.turn);
  const effDepth = inCheck && ply < 16 ? depth + 1 : depth;
  if (effDepth <= 0) {
    return quiescence(state, 0, alpha, beta, ctx);
  }

  const key = posKeyOf(state);
  const tt = ctx.tt.get(key);
  let ttBestUci: string | null = null;
  if (tt !== undefined) {
    ttBestUci = tt.bestUci;
    if (tt.depth >= effDepth) {
      if (tt.flag === TT_EXACT) return tt.score;
      if (tt.flag === TT_LOWER && tt.score >= beta) return tt.score;
      if (tt.flag === TT_UPPER && tt.score <= alpha) return tt.score;
    }
  }

  const moves = getVariableLegalMoves(state);
  if (moves.length === 0) {
    return evaluateVariableForTurn(state);
  }

  const plyKillers = ctx.killers[ply] ?? [];
  const ordered = orderMoves(moves, state, ttBestUci, plyKillers, ctx.history);
  const origAlpha = alpha;
  let a = alpha;
  let best = -1_000_000;
  let bestUci: string | null = null;

  for (let i = 0; i < ordered.length; i++) {
    const m = ordered[i];
    if (m === undefined) continue;
    const child = applyVariableMove(state, m);
    let score: number;
    if (i === 0) {
      score = -negamax(child, effDepth - 1, ply + 1, -beta, -a, ctx);
    } else {
      // Principal Variation Search (PVS) null-window probe
      score = -negamax(child, effDepth - 1, ply + 1, -a - 1, -a, ctx);
      if (!ctx.aborted && score > a && score < beta) {
        score = -negamax(child, effDepth - 1, ply + 1, -beta, -a, ctx);
      }
    }
    if (ctx.aborted) break;

    if (score > best) {
      best = score;
      bestUci = formatUciDims(m, state.dims);
    }
    if (score > a) a = score;
    if (a >= beta) {
      if (m.capturedRole === undefined && m.promotion === undefined && bestUci !== null) {
        const kArr = ctx.killers[ply] ?? [];
        if (kArr[0] !== bestUci) {
          ctx.killers[ply] = [bestUci, kArr[0] ?? ''];
        }
        ctx.history.set(bestUci, (ctx.history.get(bestUci) ?? 0) + effDepth * effDepth);
      }
      break;
    }
  }

  if (!ctx.aborted) {
    if (ctx.tt.size >= TT_MAX_ENTRIES) {
      ctx.tt.clear();
    }
    const flag = best <= origAlpha ? TT_UPPER : best >= beta ? TT_LOWER : TT_EXACT;
    ctx.tt.set(key, { depth: effDepth, score: best, flag, bestUci });
  }
  return best;
}

/**
 * Full tactical alpha-beta search for variable-size Custom Setup boards:
 * iterative deepening (depth 1..6), quiescence search, transposition table,
 * check extensions, PVS, killer moves, and history heuristic.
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

  const targetDepth = Math.max(1, Math.min(6, Math.round(options.maxDepth ?? DEFAULT_CUSTOM_MAX_DEPTH)));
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

  const ctx: SearchCtx = {
    nodes: 0,
    maxNodes,
    deadline: Date.now() + timeLimitMs,
    shouldCancel: options.shouldCancel,
    tt: new Map<bigint, TTEntry>(),
    killers: Array.from({ length: 32 }, () => []),
    history: new Map<string, number>(),
    aborted: false,
    timedOut: false,
    nodeCapped: false,
  };

  let bestMove: Move = fallbackMove;
  let bestUci: string = formatUciDims(fallbackMove, state.dims);
  let bestScoreTurn = evaluateVariableForTurn(state);
  let completedDepth = 0;

  for (let d = 1; d <= targetDepth; d++) {
    const ordered = orderMoves(rootMoves, state, bestUci, ctx.killers[0] ?? [], ctx.history);
    let iterBestMove: Move = ordered[0] ?? bestMove;
    let iterBestUci: string = formatUciDims(iterBestMove, state.dims);
    let iterBestScore = -1_000_000;
    let alpha = -1_000_000;
    const beta = 1_000_000;

    for (let i = 0; i < ordered.length; i++) {
      const m = ordered[i];
      if (m === undefined) continue;
      const child = applyVariableMove(state, m);
      let score: number;
      if (i === 0) {
        score = -negamax(child, d - 1, 1, -beta, -alpha, ctx);
      } else {
        score = -negamax(child, d - 1, 1, -alpha - 1, -alpha, ctx);
        if (!ctx.aborted && score > alpha) {
          score = -negamax(child, d - 1, 1, -beta, -alpha, ctx);
        }
      }
      if (ctx.aborted) break;
      if (score > iterBestScore) {
        iterBestScore = score;
        iterBestMove = m;
        iterBestUci = formatUciDims(m, state.dims);
      }
      if (score > alpha) alpha = score;
    }

    if (!ctx.aborted) {
      bestMove = iterBestMove;
      bestUci = iterBestUci;
      bestScoreTurn = iterBestScore;
      completedDepth = d;
      if (Math.abs(bestScoreTurn) >= CUSTOM_MATE_SCORE - 32) {
        break;
      }
    } else {
      break;
    }
  }

  const whiteScore = state.turn === 'w' ? bestScoreTurn : -bestScoreTurn;
  return {
    bestMove,
    bestMoveUci: bestUci,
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
 * Ply-by-ply relative evaluation review for Custom Setup games.
 * Intentionally omits standard-chess accuracy percentages because the logistic
 * win-probability curve is calibrated strictly for 8x8 standard chess.
 */
export function reviewCustomGame(
  setup: CustomSetup,
  moveUcis: readonly string[],
  options: CustomSearchOptions = {},
): CustomGameReviewReport {
  const depth = Math.max(1, Math.min(4, Math.round(options.maxDepth ?? 3)));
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
      maxNodes: options.maxNodes ?? 24_000,
      timeLimitMs: options.timeLimitMs ?? 280,
      ...(options.shouldCancel !== undefined ? { shouldCancel: options.shouldCancel } : {}),
    });

    const parsed = parseUciDims(uci, state.dims);
    const next = applyVariableMove(state, parsed);
    const rec = next.history[next.history.length - 1];
    const evalAfterRes = searchCustomBestMove(next, {
      maxDepth: Math.max(1, depth - 1),
      maxNodes: options.maxNodes ?? 12_000,
      timeLimitMs: Math.min(180, options.timeLimitMs ?? 180),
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
    note: `Relative evaluation from generic material/tactical search (depth ${depth}). Standard-chess accuracy % is hidden in Custom Setup mode.`,
  };
}
