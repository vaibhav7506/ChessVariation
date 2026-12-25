import { getLegalMoves } from '../engine.js';
import { formatUci } from '../san.js';
import type { FullState, Move, Ruleset } from '../types.js';
import { evaluateFast } from './eval.js';
import { lookupMagnusBookMove } from './openingBook.js';
import {
  CODE_TO_PROMO,
  FastPosition,
  FLAG_CASTLE_K,
  FLAG_CASTLE_Q,
  FLAG_HQ_REVEAL,
  moveCaptured,
  moveFlag,
  moveFrom,
  movePromo,
  moveTo,
} from './fastBoard.js';
import { squareToAlgebraic } from '../coords.js';

export const MATE_SCORE = 30_000;
const MATE_BOUND = MATE_SCORE - 256;
const INF = 1_000_000;
const MAX_PLY = 64;

export interface SearchOptions {
  readonly maxDepth: number;
  readonly timeLimitMs?: number;
  readonly shouldCancel?: () => boolean;
  /** Use the Magnus Carlsen opening book in Standard mode (default: true). */
  readonly useBook?: boolean;
}

export interface ScoredMove {
  readonly move: Move;
  readonly uci: string;
  readonly scoreCp: number;
  /** True when scoreCp came from a full-window search rather than a PVS fail-low bound. */
  readonly exact?: boolean;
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

// Flat typed-array Transposition Table (262,144 entries, zero Map GC pressure).
const TT_SIZE = 1 << 18;
const TT_MASK = TT_SIZE - 1;
const TT_NONE = 0;
const TT_EXACT = 1;
const TT_LOWER = 2;
const TT_UPPER = 3;

const CAPTURE_VALUE = [0, 100, 320, 330, 500, 900, 20000, 100, 320, 330, 500, 900, 20000] as const;

interface SearchState {
  readonly pos: FastPosition;
  nodes: number;
  deadline: number;
  timedOut: boolean;
  readonly shouldCancel: (() => boolean) | undefined;

  // Flat TT
  readonly ttKeyLo: Uint32Array;
  readonly ttKeyHi: Uint32Array;
  readonly ttMove: Int32Array;
  readonly ttScore: Int32Array;
  readonly ttDepth: Int8Array;
  readonly ttFlag: Uint8Array;

  // Ordering heuristics
  readonly killers0: Int32Array;
  readonly killers1: Int32Array;
  readonly history: Int32Array; // 2 * 64 * 64

  // Pre-allocated per-ply move & score buffers (zero GC during recursion).
  readonly moveBufs: Int32Array[];
  readonly scoreBufs: Int32Array[];
}

const MODULE_TT_KEY_LO = new Uint32Array(TT_SIZE);
const MODULE_TT_KEY_HI = new Uint32Array(TT_SIZE);
const MODULE_TT_MOVE = new Int32Array(TT_SIZE);
const MODULE_TT_SCORE = new Int32Array(TT_SIZE);
const MODULE_TT_DEPTH = new Int8Array(TT_SIZE);
const MODULE_TT_FLAG = new Uint8Array(TT_SIZE);
const MODULE_KILLERS_0 = new Int32Array(MAX_PLY);
const MODULE_KILLERS_1 = new Int32Array(MAX_PLY);
const MODULE_HISTORY = new Int32Array(2 * 64 * 64);
const MODULE_MOVE_BUFS = Array.from({ length: MAX_PLY }, () => new Int32Array(256));
const MODULE_SCORE_BUFS = Array.from({ length: MAX_PLY }, () => new Int32Array(256));

function createSearchState(
  shouldCancel: (() => boolean) | undefined,
  timeLimitMs: number,
): SearchState {
  MODULE_TT_FLAG.fill(0);
  MODULE_KILLERS_0.fill(0);
  MODULE_KILLERS_1.fill(0);
  MODULE_HISTORY.fill(0);
  return {
    pos: new FastPosition(),
    nodes: 0,
    deadline: Date.now() + timeLimitMs,
    timedOut: false,
    shouldCancel,
    ttKeyLo: MODULE_TT_KEY_LO,
    ttKeyHi: MODULE_TT_KEY_HI,
    ttMove: MODULE_TT_MOVE,
    ttScore: MODULE_TT_SCORE,
    ttDepth: MODULE_TT_DEPTH,
    ttFlag: MODULE_TT_FLAG,
    killers0: MODULE_KILLERS_0,
    killers1: MODULE_KILLERS_1,
    history: MODULE_HISTORY,
    moveBufs: MODULE_MOVE_BUFS,
    scoreBufs: MODULE_SCORE_BUFS,
  };
}

function checkAbort(ss: SearchState): boolean {
  if (ss.timedOut) return true;
  if ((ss.nodes & 1023) === 0) {
    if (ss.shouldCancel?.() === true || Date.now() >= ss.deadline) {
      ss.timedOut = true;
      return true;
    }
  }
  return false;
}

function toTTScore(score: number, ply: number): number {
  if (score >= MATE_BOUND) return score + ply;
  if (score <= -MATE_BOUND) return score - ply;
  return score;
}

function fromTTScore(score: number, ply: number): number {
  if (score >= MATE_BOUND) return score - ply;
  if (score <= -MATE_BOUND) return score + ply;
  return score;
}

function scoreMoves(
  ss: SearchState,
  moves: Int32Array,
  scores: Int32Array,
  count: number,
  ply: number,
  ttBestMove: number,
): void {
  const cells = ss.pos.cells;
  const turn = ss.pos.turn;
  const k0 = ss.killers0[ply] ?? 0;
  const k1 = ss.killers1[ply] ?? 0;
  const histBase = turn * 4096;

  for (let i = 0; i < count; i++) {
    const m = moves[i] ?? 0;
    if (m === ttBestMove && ttBestMove !== 0) {
      scores[i] = 10_000_000;
      continue;
    }
    const cap = moveCaptured(m);
    const promo = movePromo(m);
    const flag = moveFlag(m);
    if (cap !== 0) {
      const from = moveFrom(m);
      const attacker = cells[from] ?? 0;
      const vicVal = CAPTURE_VALUE[cap] ?? 0;
      const attVal = CAPTURE_VALUE[attacker] ?? 0;
      scores[i] = 1_000_000 + vicVal * 16 - attVal;
    } else if (promo !== 0) {
      scores[i] = 900_000 + (CAPTURE_VALUE[promo] ?? 0);
    } else if (m === k0 && k0 !== 0) {
      scores[i] = 800_000;
    } else if (m === k1 && k1 !== 0) {
      scores[i] = 750_000;
    } else if (flag === FLAG_CASTLE_K || flag === FLAG_CASTLE_Q) {
      scores[i] = 200_000;
    } else if (flag === FLAG_HQ_REVEAL) {
      // Quiet (non-capturing) reveals should not outrank normal quiet/developing
      // moves on exact evaluation ties; capturing reveals hit the `cap !== 0` branch.
      const from = moveFrom(m);
      const to = moveTo(m);
      scores[i] = (ss.history[histBase + from * 64 + to] ?? 0) - 10;
    } else {
      const from = moveFrom(m);
      const to = moveTo(m);
      scores[i] = ss.history[histBase + from * 64 + to] ?? 0;
    }
  }
}

function pickNextMove(
  moves: Int32Array,
  scores: Int32Array,
  start: number,
  count: number,
): number {
  let bestIdx = start;
  let bestScore = scores[start] ?? -INF;
  for (let i = start + 1; i < count; i++) {
    const s = scores[i] ?? -INF;
    if (s > bestScore) {
      bestScore = s;
      bestIdx = i;
    }
  }
  if (bestIdx !== start) {
    const tmpM = moves[start] ?? 0;
    moves[start] = moves[bestIdx] ?? 0;
    moves[bestIdx] = tmpM;
    const tmpS = scores[start] ?? 0;
    scores[start] = scores[bestIdx] ?? 0;
    scores[bestIdx] = tmpS;
  }
  return moves[start] ?? 0;
}

function packedToUci(m: number): string {
  const from = moveFrom(m);
  const to = moveTo(m);
  const promo = CODE_TO_PROMO[movePromo(m)];
  return `${squareToAlgebraic(from)}${squareToAlgebraic(to)}${promo ?? ''}`;
}

function quiescence(
  ss: SearchState,
  alpha: number,
  beta: number,
  ply: number,
  qDepthLeft: number,
): number {
  ss.nodes++;
  if (checkAbort(ss)) {
    return 0;
  }
  if (ply >= MAX_PLY - 1) {
    return evaluateFast(
      ss.pos.cells,
      ss.pos.turn,
      ss.pos.wKingSq,
      ss.pos.bKingSq,
      ss.pos.wSecretSq,
      ss.pos.bSecretSq,
    );
  }

  const inCheck = ss.pos.isInCheck(ss.pos.turn);
  let localAlpha = alpha;
  let standPat = -INF;

  if (!inCheck) {
    standPat = evaluateFast(
      ss.pos.cells,
      ss.pos.turn,
      ss.pos.wKingSq,
      ss.pos.bKingSq,
      ss.pos.wSecretSq,
      ss.pos.bSecretSq,
    );
    if (standPat >= beta) {
      return beta;
    }
    if (standPat > localAlpha) {
      localAlpha = standPat;
    }
    if (qDepthLeft <= 0) {
      return standPat;
    }
  }

  const moves = ss.moveBufs[ply] ?? new Int32Array(256);
  const scores = ss.scoreBufs[ply] ?? new Int32Array(256);
  const count = ss.pos.generatePseudoMoves(moves, !inCheck);
  scoreMoves(ss, moves, scores, count, ply, 0);

  let legalCount = 0;
  const DELTA = 1050;

  for (let i = 0; i < count; i++) {
    const m = pickNextMove(moves, scores, i, count);

    // Delta pruning on non-check non-promotion captures.
    if (!inCheck && movePromo(m) === 0) {
      const capVal = CAPTURE_VALUE[moveCaptured(m)] ?? 0;
      if (standPat + capVal + DELTA < localAlpha) {
        continue;
      }
    }

    if (!ss.pos.makeMove(m)) {
      continue;
    }
    legalCount++;
    const score = -quiescence(ss, -beta, -localAlpha, ply + 1, qDepthLeft - 1);
    ss.pos.unmakeMove(m);

    if (ss.timedOut) return localAlpha;
    if (score >= beta) return beta;
    if (score > localAlpha) localAlpha = score;
  }

  if (inCheck && legalCount === 0) {
    return -(MATE_SCORE - ply);
  }
  return localAlpha;
}

function negamax(
  ss: SearchState,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
  allowNull: boolean,
): number {
  const pos = ss.pos;
  const isPv = beta - alpha > 1;

  if (ply > 0 && (pos.halfMove >= 100 || pos.isRepetition())) {
    return 0;
  }

  const inCheck = pos.isInCheck(pos.turn);
  // Check extension (keeps tactical mates accurate without horizon blindness).
  let searchDepth = depth;
  if (inCheck && ply < MAX_PLY - 4) {
    searchDepth++;
  }

  if (searchDepth <= 0 || ply >= MAX_PLY - 2) {
    return quiescence(ss, alpha, beta, ply, 6);
  }

  ss.nodes++;
  if (checkAbort(ss)) {
    return 0;
  }

  // Transposition Table probe
  const ttIdx = pos.hLo & TT_MASK;
  let ttBestMove = 0;
  const hit =
    ss.ttFlag[ttIdx] !== TT_NONE &&
    ss.ttKeyLo[ttIdx] === pos.hLo &&
    ss.ttKeyHi[ttIdx] === pos.hHi;

  if (hit) {
    ttBestMove = ss.ttMove[ttIdx] ?? 0;
    if (!isPv && (ss.ttDepth[ttIdx] ?? -1) >= searchDepth) {
      const ttScore = fromTTScore(ss.ttScore[ttIdx] ?? 0, ply);
      const flag = ss.ttFlag[ttIdx] ?? TT_NONE;
      if (flag === TT_EXACT) return ttScore;
      if (flag === TT_LOWER && ttScore >= beta) return ttScore;
      if (flag === TT_UPPER && ttScore <= alpha) return ttScore;
    }
  }

  const hasHiddenSecrets = pos.wSecretSq >= 0 || pos.bSecretSq >= 0;
  if (!inCheck && !isPv) {
    const staticEval = evaluateFast(
      pos.cells,
      pos.turn,
      pos.wKingSq,
      pos.bKingSq,
      pos.wSecretSq,
      pos.bSecretSq,
    );

    // Reverse Futility Pruning (static null move) at shallow depths.
    if (searchDepth <= 3 && staticEval - 85 * searchDepth >= beta && Math.abs(beta) < MATE_BOUND) {
      return staticEval;
    }

    // Null-Move Pruning (guarded against checks, pawn endgames, and active hidden queens).
    if (
      allowNull &&
      !hasHiddenSecrets &&
      searchDepth >= 3 &&
      pos.nonPawnCount > 0 &&
      staticEval >= beta &&
      Math.abs(beta) < MATE_BOUND
    ) {
      const r = searchDepth >= 6 ? 3 : 2;
      pos.makeNullMove();
      const nullScore = -negamax(ss, searchDepth - 1 - r, -beta, -beta + 1, ply + 1, false);
      pos.unmakeNullMove();
      if (ss.timedOut) return 0;
      if (nullScore >= beta) {
        return nullScore >= MATE_BOUND ? beta : nullScore;
      }
    }
  }

  const moves = ss.moveBufs[ply] ?? new Int32Array(256);
  const scores = ss.scoreBufs[ply] ?? new Int32Array(256);
  const count = pos.generatePseudoMoves(moves, false);
  scoreMoves(ss, moves, scores, count, ply, ttBestMove);

  const origAlpha = alpha;
  let localAlpha = alpha;
  let bestScore = -INF;
  let bestMove = 0;
  let legalCount = 0;

  const mover = pos.turn;
  for (let i = 0; i < count; i++) {
    const m = pickNextMove(moves, scores, i, count);
    const isCapture = moveCaptured(m) !== 0;
    const isPromo = movePromo(m) !== 0;
    const isHqReveal = moveFlag(m) === FLAG_HQ_REVEAL;
    const isQuiet = !isCapture && !isPromo && !isHqReveal;

    if (!pos.makeMove(m)) {
      continue;
    }
    legalCount++;

    const givesCheck = pos.isInCheck(pos.turn);
    let score: number;

    if (legalCount === 1) {
      score = -negamax(ss, searchDepth - 1, -beta, -localAlpha, ply + 1, true);
    } else {
      // Late Move Reductions (LMR) on quiet non-checking late moves.
      let reduction = 0;
      if (searchDepth >= 3 && legalCount >= 4 && isQuiet && !inCheck && !givesCheck) {
        reduction = legalCount >= 10 && searchDepth >= 5 ? 2 : 1;
      }

      // Principal Variation Search (zero-window scout).
      score = -negamax(
        ss,
        searchDepth - 1 - reduction,
        -localAlpha - 1,
        -localAlpha,
        ply + 1,
        true,
      );

      if (!ss.timedOut && score > localAlpha && reduction > 0) {
        score = -negamax(ss, searchDepth - 1, -localAlpha - 1, -localAlpha, ply + 1, true);
      }

      if (!ss.timedOut && score > localAlpha && score < beta) {
        score = -negamax(ss, searchDepth - 1, -beta, -localAlpha, ply + 1, true);
      }
    }

    pos.unmakeMove(m);
    if (ss.timedOut) return 0;

    if (score > bestScore) {
      bestScore = score;
      bestMove = m;
    }

    if (score > localAlpha) {
      localAlpha = score;
      if (localAlpha >= beta) {
        // Record killer & history heuristics on quiet beta cutoffs.
        if (isQuiet) {
          const prevK0 = ss.killers0[ply] ?? 0;
          if (prevK0 !== m) {
            ss.killers1[ply] = prevK0;
            ss.killers0[ply] = m;
          }
          const hIdx = mover * 4096 + moveFrom(m) * 64 + moveTo(m);
          const curH = ss.history[hIdx] ?? 0;
          const bonus = searchDepth * searchDepth;
          ss.history[hIdx] = Math.min(200_000, curH + bonus);
        }
        break;
      }
    }
  }

  if (legalCount === 0) {
    return inCheck ? -(MATE_SCORE - ply) : 0;
  }

  // Store in Transposition Table (always-replace or deeper/exact preference).
  if (!hit || searchDepth >= (ss.ttDepth[ttIdx] ?? -1)) {
    const flag =
      bestScore <= origAlpha ? TT_UPPER : bestScore >= beta ? TT_LOWER : TT_EXACT;
    ss.ttKeyLo[ttIdx] = pos.hLo;
    ss.ttKeyHi[ttIdx] = pos.hHi;
    ss.ttMove[ttIdx] = bestMove;
    ss.ttScore[ttIdx] = toTTScore(bestScore, ply);
    ss.ttDepth[ttIdx] = searchDepth;
    ss.ttFlag[ttIdx] = flag;
  }

  return bestScore;
}

function extractPv(ss: SearchState, rootMove: number, maxLen: number): string[] {
  const pv: string[] = [];
  if (rootMove === 0) return pv;
  const pos = ss.pos;
  const applied: number[] = [];
  let curMove = rootMove;

  for (let i = 0; i < maxLen; i++) {
    if (curMove === 0) break;
    if (!pos.makeMove(curMove)) break;
    applied.push(curMove);
    pv.push(packedToUci(curMove));

    const ttIdx = pos.hLo & TT_MASK;
    if (
      ss.ttFlag[ttIdx] !== TT_NONE &&
      ss.ttKeyLo[ttIdx] === pos.hLo &&
      ss.ttKeyHi[ttIdx] === pos.hHi
    ) {
      curMove = ss.ttMove[ttIdx] ?? 0;
    } else {
      break;
    }
  }

  for (let i = applied.length - 1; i >= 0; i--) {
    const m = applied[i];
    if (m !== undefined) pos.unmakeMove(m);
  }
  return pv;
}

/**
 * Iterative-deepening PVS alpha-beta search with:
 * - Zero-allocation make/unmake internal board (`FastPosition`)
 * - Split 32-bit Zobrist hashing & flat typed-array Transposition Table
 * - Aspiration windows, Null-Move Pruning, Reverse Futility Pruning, LMR, Check Extensions
 * - MVV-LVA, Killer Moves, and History Heuristic move ordering
 * - Tapered MG/EG evaluation with mobility, passed pawns, bishop pair, rook files, king shield
 * - Native Hidden Queen awareness (hidden secret pawn counts as queen for check/king safety)
 *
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
    const terminalScore = state.status.status === 'checkmate' ? -MATE_SCORE : 0;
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

  const legalByUci = new Map<string, Move>();
  for (const m of legal) {
    legalByUci.set(formatUci(m), m);
  }

  // Consult the compact Magnus Carlsen opening book in Standard mode (instant ~0 ms).
  if (ruleset.id === 'standard' && options.useBook !== false) {
    const bookHit = lookupMagnusBookMove(state);
    if (bookHit !== null) {
      const bookMove = legalByUci.get(bookHit.uci);
      if (bookMove !== undefined) {
        return {
          bestMove: bookMove,
          bestMoveUci: bookHit.uci,
          scoreCp: 0,
          depth: 0,
          nodes: 1,
          pv: [bookHit.uci],
          timedOut: false,
          rootScores: [{ move: bookMove, uci: bookHit.uci, scoreCp: 0 }],
        };
      }
    }
  }

  const timeLimitMs = options.timeLimitMs ?? 1500;
  const maxDepth = Math.min(MAX_PLY - 4, Math.max(1, options.maxDepth));
  const ss = createSearchState(options.shouldCancel, timeLimitMs);
  ss.pos.loadFromFullState(state, ruleset.id === 'hidden-queen');

  const rootMoves = ss.moveBufs[0] ?? new Int32Array(256);
  const rootScoresBuf = ss.scoreBufs[0] ?? new Int32Array(256);
  const rootCount = ss.pos.generatePseudoMoves(rootMoves, false);

  let bestMoveObj: Move = firstLegal;
  let bestPacked = 0;
  let bestScore = evaluateFast(
    ss.pos.cells,
    ss.pos.turn,
    ss.pos.wKingSq,
    ss.pos.bKingSq,
    ss.pos.wSecretSq,
    ss.pos.bSecretSq,
  );
  let completedDepth = 0;
  let rootScores: ScoredMove[] = [];

  for (let depth = 1; depth <= maxDepth; depth++) {
    scoreMoves(ss, rootMoves, rootScoresBuf, rootCount, 0, bestPacked);

    let alpha = -INF;
    let beta = INF;
    let window = 45;
    if (depth >= 4 && Math.abs(bestScore) < MATE_BOUND) {
      alpha = bestScore - window;
      beta = bestScore + window;
    }

    let iterCompleted = false;
    let iterBestPacked = bestPacked;
    let iterBestScore = -INF;
    let iterScored: ScoredMove[] = [];

    // Aspiration retry loop
    for (let attempt = 0; attempt < 4; attempt++) {
      let localAlpha = alpha;
      let localBestPacked = 0;
      let localBestScore = -INF;
      const scoresList: ScoredMove[] = [];
      let legalIdx = 0;

      // Copy root move order so aspiration re-searches stay consistent
      const orderedCount = rootCount;
      for (let i = 0; i < orderedCount; i++) {
        const m = pickNextMove(rootMoves, rootScoresBuf, i, orderedCount);
        const uci = packedToUci(m);
        const moveObj = legalByUci.get(uci);
        if (moveObj === undefined) {
          continue;
        }
        if (!ss.pos.makeMove(m)) {
          continue;
        }
        legalIdx++;

        let score: number;
        let isExact = true;
        if (legalIdx === 1) {
          score = -negamax(ss, depth - 1, -beta, -localAlpha, 1, true);
        } else {
          score = -negamax(ss, depth - 1, -localAlpha - 1, -localAlpha, 1, true);
          if (!ss.timedOut && score > localAlpha && score < beta) {
            score = -negamax(ss, depth - 1, -beta, -localAlpha, 1, true);
          } else {
            isExact = false;
          }
        }

        ss.pos.unmakeMove(m);
        if (ss.timedOut) {
          break;
        }

        scoresList.push({ move: moveObj, uci, scoreCp: score, exact: isExact });
        if (isExact && score > localBestScore) {
          localBestScore = score;
          localBestPacked = m;
        } else if (legalIdx === 1 && score > localBestScore) {
          localBestScore = score;
          localBestPacked = m;
        }
        if (isExact && score > localAlpha) {
          localAlpha = score;
        }
      }

      if (ss.timedOut) {
        if (completedDepth === 0 && scoresList.length > 0 && localBestPacked !== 0) {
          bestPacked = localBestPacked;
          bestScore = localBestScore;
          bestMoveObj = legalByUci.get(packedToUci(localBestPacked)) ?? bestMoveObj;
          rootScores = scoresList.sort((a, b) => {
            if ((a.exact ?? true) !== (b.exact ?? true)) {
              return (a.exact ?? true) ? -1 : 1;
            }
            return b.scoreCp - a.scoreCp;
          });
        }
        break;
      }

      // Check aspiration bounds
      if (localBestScore <= alpha && alpha > -INF / 2) {
        window *= 3;
        alpha = attempt >= 2 ? -INF : Math.max(-INF, bestScore - window);
        scoreMoves(ss, rootMoves, rootScoresBuf, rootCount, 0, localBestPacked || bestPacked);
        continue;
      }
      if (localBestScore >= beta && beta < INF / 2) {
        window *= 3;
        beta = attempt >= 2 ? INF : Math.min(INF, bestScore + window);
        scoreMoves(ss, rootMoves, rootScoresBuf, rootCount, 0, localBestPacked || bestPacked);
        continue;
      }

      iterCompleted = true;
      iterBestPacked = localBestPacked;
      iterBestScore = localBestScore;
      iterScored = scoresList;
      break;
    }

    if (ss.timedOut || !iterCompleted || iterBestPacked === 0) {
      break;
    }

    bestPacked = iterBestPacked;
    bestScore = iterBestScore;
    bestMoveObj = legalByUci.get(packedToUci(bestPacked)) ?? bestMoveObj;
    completedDepth = depth;
    rootScores = iterScored.sort((a, b) => {
      if ((a.exact ?? true) !== (b.exact ?? true)) {
        return (a.exact ?? true) ? -1 : 1;
      }
      return b.scoreCp - a.scoreCp;
    });

    // Stop early on forced mate found.
    if (Math.abs(bestScore) >= MATE_BOUND) {
      break;
    }
  }

  const bestUci = formatUci(bestMoveObj);
  const pv = extractPv(ss, bestPacked, 8);
  if (pv.length === 0) {
    pv.push(bestUci);
  }

  return {
    bestMove: bestMoveObj,
    bestMoveUci: bestUci,
    scoreCp: bestScore,
    depth: completedDepth,
    nodes: ss.nodes,
    pv,
    timedOut: ss.timedOut,
    rootScores,
  };
}

/**
 * Evaluates a specific subset of root moves with full (-INF, +INF) windows
 * so every candidate receives an exact centipawn score (never a PVS fail-low
 * bound). Used by Hidden Queen determinization to compare candidate moves
 * accurately across sampled worlds.
 */
export function evaluateRootMoves<
  TVariantState,
  TPublicVariant,
  TViewerSecret,
  TSetupConfig,
>(
  state: FullState<TVariantState, TPublicVariant>,
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
  candidateUcis: readonly string[],
  options: SearchOptions,
): { readonly scores: readonly ScoredMove[]; readonly nodes: number; readonly depth: number } {
  const legal = getLegalMoves(state, ruleset);
  const legalByUci = new Map<string, Move>();
  for (const m of legal) {
    legalByUci.set(formatUci(m), m);
  }
  const targets = candidateUcis.filter((u) => legalByUci.has(u));
  if (targets.length === 0 || state.status.status !== 'ongoing') {
    return { scores: [], nodes: 0, depth: 0 };
  }

  const timeLimitMs = options.timeLimitMs ?? 300;
  const maxDepth = Math.min(MAX_PLY - 4, Math.max(1, options.maxDepth));
  const ss = createSearchState(options.shouldCancel, timeLimitMs);
  ss.pos.loadFromFullState(state, ruleset.id === 'hidden-queen');

  const rootBuf = ss.moveBufs[0] ?? new Int32Array(256);
  const rootCount = ss.pos.generatePseudoMoves(rootBuf, false);
  const packedTargets: { uci: string; moveObj: Move; packed: number }[] = [];
  const targetSet = new Set(targets);
  for (let i = 0; i < rootCount; i++) {
    const packed = rootBuf[i] ?? 0;
    const uci = packedToUci(packed);
    if (!targetSet.has(uci)) continue;
    const moveObj = legalByUci.get(uci);
    if (moveObj !== undefined) {
      packedTargets.push({ uci, moveObj, packed });
    }
  }

  let completedScores: ScoredMove[] = [];
  let completedDepth = 0;

  for (let depth = 1; depth <= maxDepth; depth++) {
    const iterScores: ScoredMove[] = [];
    let aborted = false;

    for (const entry of packedTargets) {
      if (!ss.pos.makeMove(entry.packed)) {
        continue;
      }
      const score = -negamax(ss, depth - 1, -INF, INF, 1, true);
      ss.pos.unmakeMove(entry.packed);
      if (ss.timedOut) {
        aborted = true;
        break;
      }
      iterScores.push({
        move: entry.moveObj,
        uci: entry.uci,
        scoreCp: score,
        exact: true,
      });
    }

    if (aborted || iterScores.length === 0) {
      break;
    }
    completedScores = iterScores.sort((a, b) => b.scoreCp - a.scoreCp);
    completedDepth = depth;
  }

  return { scores: completedScores, nodes: ss.nodes, depth: completedDepth };
}
