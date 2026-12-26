import { formatUciDims, parseUciDims } from '../boardDims.js';
import { createGameFromCustomSetup, type CustomSetup } from '../customSetup.js';
import type { Color, Move, PieceRole } from '../types.js';
import {
  applyVariableMove,
  getVariableLegalMoves,
  type VariableGameState,
} from '../variablePosition.js';
import { CUSTOM_MATE_SCORE, evaluateVariableCpWhite, evaluateVariableForTurn } from './customEval.js';

export const DEFAULT_CUSTOM_MAX_DEPTH = 2;
export const DEFAULT_CUSTOM_MAX_NODES = 25_000;
export const DEFAULT_CUSTOM_TIME_LIMIT_MS = 600;

export interface CustomSearchOptions {
  /** Clamped to 1..2 initially to keep large variable-size boards responsive. */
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
  b: 330,
  r: 500,
  q: 900,
  k: 20_000,
};

function orderMoves(moves: Move[]): Move[] {
  return moves.sort((a, b) => {
    const scoreOf = (m: Move) => {
      let s = 0;
      if (m.capturedRole !== undefined) {
        s += 10_000 + MVV_VAL[m.capturedRole] * 10 - MVV_VAL[m.pieceRole];
      }
      if (m.promotion !== undefined) {
        s += 8_000 + MVV_VAL[m.promotion];
      }
      return s;
    };
    return scoreOf(b) - scoreOf(a);
  });
}

interface SearchCtx {
  nodes: number;
  readonly maxNodes: number;
  readonly deadline: number;
  readonly shouldCancel: (() => boolean) | undefined;
  aborted: boolean;
  timedOut: boolean;
  nodeCapped: boolean;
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

function negamax(
  state: VariableGameState,
  depth: number,
  ply: number,
  alpha: number,
  beta: number,
  ctx: SearchCtx,
): number {
  ctx.nodes++;
  if (checkStop(ctx)) {
    return evaluateVariableForTurn(state);
  }

  if (state.status.status === 'checkmate') {
    // Side to move is checkmated.
    return -(CUSTOM_MATE_SCORE - ply);
  }
  if (state.status.status === 'draw') {
    return 0;
  }
  if (depth <= 0) {
    return evaluateVariableForTurn(state);
  }

  const moves = orderMoves(getVariableLegalMoves(state));
  if (moves.length === 0) {
    return evaluateVariableForTurn(state);
  }

  let best = -1_000_000;
  let a = alpha;
  for (const m of moves) {
    const child = applyVariableMove(state, m);
    const score = -negamax(child, depth - 1, ply + 1, -beta, -a, ctx);
    if (ctx.aborted) {
      break;
    }
    if (score > best) best = score;
    if (score > a) a = score;
    if (a >= beta) break;
  }
  return best;
}

/**
 * Lightweight alpha-beta search for variable-size Custom Setup boards.
 * Clamps depth to 1..2 and enforces strict node & time caps so huge boards
 * (e.g. 12x12 or 40 pawns) never freeze the UI worker.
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

  const targetDepth = Math.max(1, Math.min(2, Math.round(options.maxDepth ?? DEFAULT_CUSTOM_MAX_DEPTH)));
  const maxNodes = Math.max(200, options.maxNodes ?? DEFAULT_CUSTOM_MAX_NODES);
  const timeLimitMs = Math.max(50, options.timeLimitMs ?? DEFAULT_CUSTOM_TIME_LIMIT_MS);
  const rootMoves = orderMoves(getVariableLegalMoves(state));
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
    aborted: false,
    timedOut: false,
    nodeCapped: false,
  };

  let bestMove: Move = fallbackMove;
  let bestScoreTurn = evaluateVariableForTurn(state);
  let completedDepth = 0;

  for (let d = 1; d <= targetDepth; d++) {
    let iterBestMove: Move = bestMove;
    let iterBestScore = -1_000_000;
    let alpha = -1_000_000;
    const beta = 1_000_000;

    for (const m of rootMoves) {
      const child = applyVariableMove(state, m);
      const score = -negamax(child, d - 1, 1, -beta, -alpha, ctx);
      if (ctx.aborted) {
        break;
      }
      if (score > iterBestScore) {
        iterBestScore = score;
        iterBestMove = m;
      }
      if (score > alpha) alpha = score;
    }

    if (!ctx.aborted) {
      bestMove = iterBestMove;
      bestScoreTurn = iterBestScore;
      completedDepth = d;
    } else {
      break;
    }
  }

  const whiteScore = state.turn === 'w' ? bestScoreTurn : -bestScoreTurn;
  return {
    bestMove,
    bestMoveUci: formatUciDims(bestMove, state.dims),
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
 * Lightweight ply-by-ply relative evaluation review for Custom Setup games.
 * Intentionally omits standard-chess accuracy percentages because the logistic
 * win-probability curve is calibrated strictly for 8x8 standard chess.
 */
export function reviewCustomGame(
  setup: CustomSetup,
  moveUcis: readonly string[],
  options: CustomSearchOptions = {},
): CustomGameReviewReport {
  const depth = Math.max(1, Math.min(2, Math.round(options.maxDepth ?? 1)));
  let state = createGameFromCustomSetup(setup);
  const moves: CustomReviewedMove[] = [];

  for (let i = 0; i < moveUcis.length; i++) {
    if (options.shouldCancel?.() === true) break;
    const uci = moveUcis[i];
    if (uci === undefined) break;

    const mover = state.turn;
    const evalBeforeRes = searchCustomBestMove(state, {
      maxDepth: depth,
      maxNodes: options.maxNodes ?? 8_000,
      timeLimitMs: options.timeLimitMs ?? 200,
      ...(options.shouldCancel !== undefined ? { shouldCancel: options.shouldCancel } : {}),
    });

    const parsed = parseUciDims(uci, state.dims);
    const next = applyVariableMove(state, parsed);
    const rec = next.history[next.history.length - 1];
    const evalAfterWhite = evaluateVariableCpWhite(next);
    const sign = mover === 'w' ? 1 : -1;
    const delta = sign * (evalAfterWhite - evalBeforeRes.relativeEvalCpWhite);

    if (rec !== undefined) {
      moves.push({
        ply: i + 1,
        color: mover,
        san: rec.san,
        uci: rec.uci,
        relativeEvalBeforeWhiteCp: evalBeforeRes.relativeEvalCpWhite,
        relativeEvalAfterWhiteCp: evalAfterWhite,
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
    note: 'Relative evaluation from generic material/position terms (depth 1–2). Standard-chess accuracy % is not shown in Custom Setup mode.',
  };
}
