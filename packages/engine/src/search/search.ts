import { getLegalMoves, tryApplyMove } from '../engine.js';
import { getEffectiveEnPassantSquare, isInCheck } from '../position.js';
import { formatUci } from '../san.js';
import type { FullState, Move, Ruleset } from '../types.js';
import { computePositionKey } from '../zobrist.js';
import { evaluateBoard, MATERIAL_CP } from './eval.js';

export const MATE_SCORE = 30_000;
const INF = 1_000_000;

export interface SearchOptions {
  readonly maxDepth: number;
  readonly timeLimitMs?: number;
  readonly shouldCancel?: () => boolean;
}

export interface ScoredMove {
  readonly move: Move;
  readonly uci: string;
  readonly scoreCp: number;
}

export interface SearchResult {
  readonly bestMove: Move | null;
  readonly bestMoveUci: string | null;
  readonly scoreCp: number;
  readonly depth: number;
  readonly nodes: number;
  readonly pv: readonly string[];
  readonly timedOut: boolean;
  readonly rootScores: readonly ScoredMove[];
}

interface TTEntry {
  readonly depth: number;
  readonly score: number;
  readonly flag: 'exact' | 'lower' | 'upper';
  readonly bestMoveUci: string | null;
}

interface SearchContext {
  nodes: number;
  deadline: number;
  timedOut: boolean;
  readonly shouldCancel: (() => boolean) | undefined;
  readonly tt: Map<bigint, TTEntry>;
}

function isAborted(ctx: SearchContext): boolean {
  if (ctx.timedOut) {
    return true;
  }
  if ((ctx.nodes & 255) === 0) {
    if (ctx.shouldCancel?.() === true || Date.now() >= ctx.deadline) {
      ctx.timedOut = true;
      return true;
    }
  }
  return false;
}

function moveHeuristic(move: Move, ttBestUci: string | null): number {
  if (ttBestUci !== null && formatUci(move) === ttBestUci) {
    return 1_000_000;
  }
  let score = 0;
  if (move.capturedRole !== undefined) {
    // MVV-LVA (Most Valuable Victim - Least Valuable Aggressor)
    score += 10_000 + MATERIAL_CP[move.capturedRole] * 16 - MATERIAL_CP[move.pieceRole];
  }
  if (move.promotion !== undefined) {
    score += 8_000 + MATERIAL_CP[move.promotion];
  }
  if (move.variantMeta?.['hiddenQueenRevealMove'] === true) {
    score += 500;
  }
  if (move.kind === 'castle-kingside' || move.kind === 'castle-queenside') {
    score += 200;
  }
  return score;
}

function orderMoves(moves: readonly Move[], ttBestUci: string | null): Move[] {
  return moves.slice().sort((a, b) => moveHeuristic(b, ttBestUci) - moveHeuristic(a, ttBestUci));
}

function stateHash(state: FullState): bigint {
  const effEp = getEffectiveEnPassantSquare(
    state.board,
    state.turn,
    state.enPassantSquare,
  );
  return computePositionKey(state.board, state.turn, state.castling, effEp);
}

function quiescence<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>(
  state: FullState<TVariantState, TPublicVariant>,
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
  alpha: number,
  beta: number,
  ply: number,
  qDepthLeft: number,
  ctx: SearchContext,
): number {
  ctx.nodes++;
  if (isAborted(ctx)) {
    return evaluateBoard(state.board, state.turn);
  }

  if (state.status.status !== 'ongoing') {
    if (state.status.status === 'checkmate') {
      return -(MATE_SCORE - ply);
    }
    return 0;
  }

  const standPat = evaluateBoard(state.board, state.turn);
  if (standPat >= beta) {
    return beta;
  }
  let localAlpha = alpha;
  if (standPat > localAlpha) {
    localAlpha = standPat;
  }
  if (qDepthLeft <= 0) {
    return standPat;
  }

  const legal = getLegalMoves(state, ruleset);
  const tactical = orderMoves(
    legal.filter(
      (m) =>
        m.capturedPieceId !== undefined ||
        m.kind === 'promotion' ||
        isInCheck(state.board, state.turn),
    ),
    null,
  );

  for (const move of tactical) {
    const applied = tryApplyMove(state, move, ruleset);
    if (!applied.ok) {
      continue;
    }
    const score = -quiescence(
      applied.state,
      ruleset,
      -beta,
      -localAlpha,
      ply + 1,
      qDepthLeft - 1,
      ctx,
    );
    if (ctx.timedOut) {
      return localAlpha;
    }
    if (score >= beta) {
      return beta;
    }
    if (score > localAlpha) {
      localAlpha = score;
    }
  }

  return localAlpha;
}

function negamax<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>(
  state: FullState<TVariantState, TPublicVariant>,
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
  ctx: SearchContext,
): number {
  ctx.nodes++;
  if (isAborted(ctx)) {
    return evaluateBoard(state.board, state.turn);
  }

  if (state.status.status !== 'ongoing') {
    if (state.status.status === 'checkmate') {
      return -(MATE_SCORE - ply);
    }
    return 0;
  }

  if (depth <= 0) {
    return quiescence(state, ruleset, alpha, beta, ply, 3, ctx);
  }

  const key = stateHash(state);
  const origAlpha = alpha;
  const cached = ctx.tt.get(key);
  let ttBestUci: string | null = null;
  if (cached !== undefined) {
    ttBestUci = cached.bestMoveUci;
    if (cached.depth >= depth) {
      if (cached.flag === 'exact') {
        return cached.score;
      }
      if (cached.flag === 'lower' && cached.score > alpha) {
        alpha = cached.score;
      } else if (cached.flag === 'upper' && cached.score < beta) {
        beta = cached.score;
      }
      if (alpha >= beta) {
        return cached.score;
      }
    }
  }

  const legal = orderMoves(getLegalMoves(state, ruleset), ttBestUci);
  if (legal.length === 0) {
    return isInCheck(state.board, state.turn) ? -(MATE_SCORE - ply) : 0;
  }

  let bestScore = -INF;
  let bestUci: string | null = null;

  for (const move of legal) {
    const applied = tryApplyMove(state, move, ruleset);
    if (!applied.ok) {
      continue;
    }
    const score = -negamax(
      applied.state,
      ruleset,
      depth - 1,
      -beta,
      -alpha,
      ply + 1,
      ctx,
    );
    if (ctx.timedOut) {
      return bestScore === -INF ? evaluateBoard(state.board, state.turn) : bestScore;
    }
    if (score > bestScore) {
      bestScore = score;
      bestUci = formatUci(move);
    }
    if (score > alpha) {
      alpha = score;
    }
    if (alpha >= beta) {
      break;
    }
  }

  const flag: TTEntry['flag'] =
    bestScore <= origAlpha ? 'upper' : bestScore >= beta ? 'lower' : 'exact';
  ctx.tt.set(key, { depth, score: bestScore, flag, bestMoveUci: bestUci });

  return bestScore;
}

function extractPv(
  state: FullState,
  tt: Map<bigint, TTEntry>,
  maxLen: number,
): string[] {
  const pv: string[] = [];
  const seen = new Set<bigint>();
  const key = stateHash(state);
  for (let i = 0; i < maxLen; i++) {
    if (seen.has(key)) break;
    seen.add(key);
    const entry = tt.get(key);
    if (entry?.bestMoveUci === null || entry?.bestMoveUci === undefined) {
      break;
    }
    pv.push(entry.bestMoveUci);
    break;
  }
  return pv;
}

/**
 * Iterative-deepening negamax alpha-beta search with quiescence and TT.
 * Returns scores from the side-to-move's perspective in centipawns.
 */
export function searchBestMove<
  TVariantState,
  TPublicVariant,
  TViewerSecret,
  TSetupConfig,
>(
  state: FullState<TVariantState, TPublicVariant>,
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
  options: SearchOptions,
): SearchResult {
  const legal = getLegalMoves(state, ruleset);
  const firstLegal = legal[0];
  if (firstLegal === undefined || state.status.status !== 'ongoing') {
    const terminalScore =
      state.status.status === 'checkmate' ? -MATE_SCORE : 0;
    return {
      bestMove: null,
      bestMoveUci: null,
      scoreCp: terminalScore,
      depth: 0,
      nodes: 1,
      pv: [],
      timedOut: false,
      rootScores: [],
    };
  }

  const timeLimitMs = options.timeLimitMs ?? 1500;
  const ctx: SearchContext = {
    nodes: 0,
    deadline: Date.now() + timeLimitMs,
    timedOut: false,
    shouldCancel: options.shouldCancel,
    tt: new Map<bigint, TTEntry>(),
  };

  let bestMove: Move = firstLegal;
  let bestScore = evaluateBoard(state.board, state.turn);
  let completedDepth = 0;
  let rootScores: ScoredMove[] = [];

  for (let depth = 1; depth <= options.maxDepth; depth++) {
    const ordered = orderMoves(legal, formatUci(bestMove));
    let iterBestMove: Move = ordered[0] ?? bestMove;
    let iterBestScore = -INF;
    let alpha = -INF;
    const beta = INF;
    const iterScores: ScoredMove[] = [];

    for (const move of ordered) {
      const applied = tryApplyMove(state, move, ruleset);
      if (!applied.ok) {
        continue;
      }
      const score = -negamax(
        applied.state,
        ruleset,
        depth - 1,
        -beta,
        -alpha,
        1,
        ctx,
      );
      if (ctx.timedOut) {
        break;
      }
      const uci = formatUci(move);
      iterScores.push({ move, uci, scoreCp: score });
      if (score > iterBestScore) {
        iterBestScore = score;
        iterBestMove = move;
      }
      if (score > alpha) {
        alpha = score;
      }
    }

    if (ctx.timedOut) {
      // Keep the best completed iteration result (or fallback to depth-1 partial).
      if (completedDepth === 0 && iterScores.length > 0) {
        bestMove = iterBestMove;
        bestScore = iterBestScore;
        rootScores = iterScores.sort((a, b) => b.scoreCp - a.scoreCp);
      }
      break;
    }

    bestMove = iterBestMove;
    bestScore = iterBestScore;
    completedDepth = depth;
    rootScores = iterScores.sort((a, b) => b.scoreCp - a.scoreCp);

    // Stop early on forced mate found.
    if (Math.abs(bestScore) >= MATE_SCORE - 50) {
      break;
    }
  }

  const bestUci = formatUci(bestMove);
  const pv = extractPv(state, ctx.tt, 1);
  if (pv.length === 0) {
    pv.push(bestUci);
  }

  return {
    bestMove,
    bestMoveUci: bestUci,
    scoreCp: bestScore,
    depth: completedDepth,
    nodes: ctx.nodes,
    pv,
    timedOut: ctx.timedOut,
    rootScores,
  };
}
