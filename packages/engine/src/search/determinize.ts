import { fileOf, oppositeColor, SQUARE_COUNT } from '../coords.js';
import { getEffectiveEnPassantSquare } from '../position.js';
import {
  hiddenQueenRuleset,
  type HiddenQueenPublicVariantState,
  type HiddenQueenVariantState,
  type HiddenQueenViewerSecret,
} from '../rulesets/hiddenQueen.js';
import type {
  Color,
  FullState,
  Move,
  Piece,
  PieceId,
  PlayerView,
} from '../types.js';
import { computePositionKey } from '../zobrist.js';
import { evaluateRootMoves, searchBestMove, type SearchOptions } from './search.js';

export interface DeterminizeOptions extends SearchOptions {
  readonly sampleCount?: number;
  readonly seed?: number;
}

export interface DeterminizedResult {
  readonly bestMove: Move | null;
  readonly bestMoveUci: string | null;
  readonly scoreCp: number;
  readonly depth: number;
  readonly nodes: number;
  readonly sampleCount: number;
  readonly candidateCount: number;
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

/**
 * Returns all opponent pawns still on the board consistent with public history
 * (when opponent's secret queen is unrevealed, any living opponent pawn is a candidate).
 */
export function getCandidateEnemyPawns(
  view: PlayerView<HiddenQueenPublicVariantState, HiddenQueenViewerSecret>,
  enemy: Color,
): PieceId[] {
  const candidates: PieceId[] = [];
  for (let sq = 0; sq < SQUARE_COUNT; sq++) {
    const piece = view.board[sq];
    if (piece?.color === enemy && piece.role === 'p') {
      candidates.push(piece.id);
    }
  }
  return candidates;
}

function getCandidateEnemyPawnsWithFiles(
  view: PlayerView<HiddenQueenPublicVariantState, HiddenQueenViewerSecret>,
  enemy: Color,
): { id: PieceId; centrality: number }[] {
  const candidates: { id: PieceId; centrality: number }[] = [];
  for (let sq = 0; sq < SQUARE_COUNT; sq++) {
    const piece = view.board[sq];
    if (piece?.color === enemy && piece.role === 'p') {
      const f = fileOf(sq);
      const centrality = 3.5 - Math.abs(f - 3.5);
      candidates.push({ id: piece.id, centrality });
    }
  }
  return candidates;
}

/**
 * Samples candidate enemy pawns weighted gently toward central files (d/e/c/f)
 * where humans most commonly hide their secret queen.
 */
function sampleEnemyPawns(
  view: PlayerView<HiddenQueenPublicVariantState, HiddenQueenViewerSecret>,
  enemy: Color,
  count: number,
  seed: number,
): PieceId[] {
  const weighted = getCandidateEnemyPawnsWithFiles(view, enemy);
  if (weighted.length <= count) {
    return weighted.map((c) => c.id);
  }
  const rng = createRng(seed);
  const scored = weighted.map((c) => ({
    id: c.id,
    priority: c.centrality * 0.45 + rng() * 1.4,
  }));
  scored.sort((a, b) => b.priority - a.priority);
  return scored.slice(0, count).map((c) => c.id);
}

function buildDeterminizedState(
  view: PlayerView<HiddenQueenPublicVariantState, HiddenQueenViewerSecret>,
  ownColor: Color,
  enemySecretId: PieceId,
): FullState<HiddenQueenVariantState, HiddenQueenPublicVariantState> {
  const ownSecretId = view.viewerSecret?.ownSecretPieceId ?? enemySecretId;
  const secrets: Record<Color, PieceId> =
    ownColor === 'w'
      ? { w: ownSecretId, b: enemySecretId }
      : { w: enemySecretId, b: ownSecretId };

  const effEp = getEffectiveEnPassantSquare(
    view.board,
    view.turn,
    view.enPassantSquare,
  );
  const currentKey = computePositionKey(
    view.board,
    view.turn,
    view.castling,
    effEp,
  );

  // Reconstruct public position counts from history (never touches opponent secrets).
  const positionCounts = new Map<bigint, number>();
  for (const rec of view.history) {
    const k = BigInt(`0x${rec.positionKeyAfter}`);
    positionCounts.set(k, (positionCounts.get(k) ?? 0) + 1);
  }
  if (!positionCounts.has(currentKey)) {
    positionCounts.set(currentKey, 1);
  }

  return {
    __kind: 'FullState',
    rulesetId: hiddenQueenRuleset.id,
    board: view.board.slice(),
    turn: view.turn,
    castling: { ...view.castling },
    enPassantSquare: view.enPassantSquare,
    halfMoveClock: view.halfMoveClock,
    fullMoveNumber: view.fullMoveNumber,
    history: view.history.slice(),
    positionCounts,
    capturedPieces: view.capturedPieces.slice(),
    status: view.status,
    variantState: {
      secrets,
      revealed: { ...view.publicVariantState.revealed },
      revealEvents: view.publicVariantState.revealEvents.slice(),
    },
    publicVariantState: {
      revealed: { ...view.publicVariantState.revealed },
      revealEvents: view.publicVariantState.revealEvents.slice(),
    },
  };
}

/**
 * Hidden Queen bot search accepting ONLY a PlayerView (never FullState!).
 * Samples candidate unrevealed enemy pawns consistent with public history,
 * searches each determinization, and picks the move with the highest mean score.
 */
export function searchHiddenQueenFromView(
  view: PlayerView<HiddenQueenPublicVariantState, HiddenQueenViewerSecret>,
  options: DeterminizeOptions,
): DeterminizedResult {
  const ownColor = view.turn;
  const enemy = oppositeColor(ownColor);
  const enemyRevealed = view.publicVariantState.revealed[enemy];

  let sampledEnemyIds: PieceId[];
  let candidateCount: number;

  if (enemyRevealed) {
    const revealedEvent = view.publicVariantState.revealEvents.find(
      (ev) => ev.color === enemy,
    );
    const knownId =
      revealedEvent?.pieceId ?? view.viewerSecret?.ownSecretPieceId ?? ('none' as PieceId);
    sampledEnemyIds = [knownId];
    candidateCount = 1;
  } else {
    const candidates = getCandidateEnemyPawns(view, enemy);
    candidateCount = candidates.length;
    if (candidates.length === 0) {
      sampledEnemyIds = ['none' as PieceId];
    } else {
      const targetSamples = options.sampleCount ?? 3;
      sampledEnemyIds = sampleEnemyPawns(
        view,
        enemy,
        targetSamples,
        options.seed ?? view.moveCount * 31 + 17,
      );
    }
  }

  const totalBudget = options.timeLimitMs ?? 1800;
  // Two-stage determinization:
  //   Stage 1 (~65% budget): run full-speed PVS on each sampled world to discover
  //     strong exact candidate moves (eliminates PVS fail-low tie corruption).
  //   Stage 2 (~35% budget): if worlds disagree on the best move, evaluate ONLY
  //     the discovered candidate moves with full (-INF, +INF) windows across every
  //     sampled world and pick the strongest risk-adjusted move (0.8*mean + 0.2*min).
  const stage1Total = sampledEnemyIds.length > 1 ? Math.floor(totalBudget * 0.65) : totalBudget;
  const perSampleStage1 = Math.max(
    140,
    Math.floor(stage1Total / Math.max(1, sampledEnemyIds.length)),
  );

  const worlds: FullState<HiddenQueenVariantState, HiddenQueenPublicVariantState>[] = [];
  const candidateMap = new Map<string, Move>();
  const firstWorldScores = new Map<string, number[]>();
  let totalNodes = 0;
  let minDepth = options.maxDepth;
  let fallbackMove: Move | null = null;
  let fallbackUci: string | null = null;
  let fallbackScore = 0;

  for (const enemySecretId of sampledEnemyIds) {
    if (options.shouldCancel?.() === true) {
      break;
    }
    const world = buildDeterminizedState(view, ownColor, enemySecretId);
    worlds.push(world);

    const res = searchBestMove(world, hiddenQueenRuleset, {
      maxDepth: options.maxDepth,
      timeLimitMs: perSampleStage1,
      useBook: false,
      ...(options.shouldCancel !== undefined
        ? { shouldCancel: options.shouldCancel }
        : {}),
    });
    totalNodes += res.nodes;
    minDepth = Math.min(minDepth, res.depth);

    if (res.bestMove !== null && res.bestMoveUci !== null) {
      if (fallbackMove === null) {
        fallbackMove = res.bestMove;
        fallbackUci = res.bestMoveUci;
        fallbackScore = res.scoreCp;
      }
      candidateMap.set(res.bestMoveUci, res.bestMove);
      const list = firstWorldScores.get(res.bestMoveUci) ?? [];
      list.push(res.scoreCp);
      firstWorldScores.set(res.bestMoveUci, list);
    }

    // Also include any exact runner-up move (never PVS fail-low bounds!).
    for (const sm of res.rootScores) {
      if (sm.exact === true && candidateMap.size < 5) {
        candidateMap.set(sm.uci, sm.move);
      }
    }
  }

  const candidateUcis = Array.from(candidateMap.keys());
  if (candidateUcis.length === 0) {
    return {
      bestMove: fallbackMove,
      bestMoveUci: fallbackUci,
      scoreCp: fallbackScore,
      depth: fallbackMove !== null ? Math.max(0, minDepth) : 0,
      nodes: totalNodes,
      sampleCount: sampledEnemyIds.length,
      candidateCount,
    };
  }

  // Single-world or unanimous agreement: no need for Stage 2 re-evaluation.
  if (worlds.length <= 1 || candidateUcis.length === 1) {
    const onlyUci = candidateUcis[0] ?? fallbackUci;
    const onlyMove = (onlyUci !== null ? candidateMap.get(onlyUci) : undefined) ?? fallbackMove;
    const scores = onlyUci !== null ? firstWorldScores.get(onlyUci) : undefined;
    const avg =
      scores !== undefined && scores.length > 0
        ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)
        : fallbackScore;
    return {
      bestMove: onlyMove,
      bestMoveUci: onlyUci,
      scoreCp: avg,
      depth: minDepth,
      nodes: totalNodes,
      sampleCount: sampledEnemyIds.length,
      candidateCount,
    };
  }

  // Stage 2: true full-window evaluation of each candidate across every sampled world.
  const stage2Budget = Math.max(200, totalBudget - stage1Total);
  const perWorldStage2 = Math.max(120, Math.floor(stage2Budget / worlds.length));
  const stage2Depth = Math.max(2, Math.min(options.maxDepth, minDepth > 0 ? minDepth : 4));
  const exactByUci = new Map<string, number[]>();

  for (const world of worlds) {
    if (options.shouldCancel?.() === true) {
      break;
    }
    const evalRes = evaluateRootMoves(world, hiddenQueenRuleset, candidateUcis, {
      maxDepth: stage2Depth,
      timeLimitMs: perWorldStage2,
      ...(options.shouldCancel !== undefined
        ? { shouldCancel: options.shouldCancel }
        : {}),
    });
    totalNodes += evalRes.nodes;
    for (const sm of evalRes.scores) {
      const list = exactByUci.get(sm.uci) ?? [];
      list.push(sm.scoreCp);
      exactByUci.set(sm.uci, list);
    }
  }

  let bestEntry: { move: Move; uci: string; score: number; avg: number } | null = null;
  for (const uci of candidateUcis) {
    const move = candidateMap.get(uci);
    if (move === undefined) continue;
    const scores = exactByUci.get(uci) ?? firstWorldScores.get(uci);
    if (scores === undefined || scores.length === 0) continue;
    const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
    const worst = Math.min(...scores);
    // Gentle risk-averse aggregation so a move that hangs the queen in one world
    // is cleanly beaten by a solid move that holds up across all sampled worlds.
    const combined = 0.8 * avg + 0.2 * worst;
    if (bestEntry === null || combined > bestEntry.score) {
      bestEntry = { move, uci, score: combined, avg };
    }
  }

  return {
    bestMove: bestEntry?.move ?? fallbackMove,
    bestMoveUci: bestEntry?.uci ?? fallbackUci,
    scoreCp: Math.round(bestEntry?.avg ?? fallbackScore),
    depth: minDepth,
    nodes: totalNodes,
    sampleCount: sampledEnemyIds.length,
    candidateCount,
  };
}

/**
 * Picks a secret pawn for the bot, gently favoring central files (d/e/c/f)
 * with seeded randomness so bot games feel varied.
 */
export function pickBotSecretPawn(
  board: readonly (Piece | null)[],
  color: Color,
  seed = Date.now(),
): PieceId {
  const weighted: { id: PieceId; weight: number }[] = [];
  for (let sq = 0; sq < SQUARE_COUNT; sq++) {
    const piece = board[sq];
    if (piece?.color === color && piece.role === 'p') {
      const f = fileOf(sq);
      const centerWeight = f === 3 || f === 4 ? 3 : f === 2 || f === 5 ? 2 : 1;
      weighted.push({ id: piece.id, weight: centerWeight });
    }
  }
  const first = weighted[0];
  if (first === undefined) {
    throw new Error(`No ${color} pawns available for bot secret selection`);
  }
  const totalWeight = weighted.reduce((acc, item) => acc + item.weight, 0);
  const rng = createRng(seed);
  let target = rng() * totalWeight;
  for (const item of weighted) {
    target -= item.weight;
    if (target <= 0) {
      return item.id;
    }
  }
  return weighted[weighted.length - 1]?.id ?? first.id;
}
