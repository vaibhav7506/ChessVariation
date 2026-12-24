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
import { searchBestMove, type SearchOptions } from './search.js';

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

function sampleWithoutReplacement<T>(
  items: readonly T[],
  count: number,
  seed: number,
): T[] {
  if (items.length <= count) {
    return items.slice();
  }
  const copy = items.slice();
  const rng = createRng(seed);
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const a = copy[i];
    const b = copy[j];
    if (a !== undefined && b !== undefined) {
      copy[i] = b;
      copy[j] = a;
    }
  }
  return copy.slice(0, count);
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
      const targetSamples = options.sampleCount ?? 4;
      sampledEnemyIds = sampleWithoutReplacement(
        candidates,
        targetSamples,
        options.seed ?? view.moveCount * 31 + 17,
      );
    }
  }

  const perSampleTime = Math.max(
    120,
    Math.floor((options.timeLimitMs ?? 1600) / Math.max(1, sampledEnemyIds.length)),
  );

  const scoreSums = new Map<string, { move: Move; sum: number; count: number }>();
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
    const res = searchBestMove(world, hiddenQueenRuleset, {
      maxDepth: options.maxDepth,
      timeLimitMs: perSampleTime,
      ...(options.shouldCancel !== undefined
        ? { shouldCancel: options.shouldCancel }
        : {}),
    });
    totalNodes += res.nodes;
    minDepth = Math.min(minDepth, res.depth);

    if (fallbackMove === null && res.bestMove !== null && res.bestMoveUci !== null) {
      fallbackMove = res.bestMove;
      fallbackUci = res.bestMoveUci;
      fallbackScore = res.scoreCp;
    }

    for (const sm of res.rootScores) {
      const prev = scoreSums.get(sm.uci);
      if (prev === undefined) {
        scoreSums.set(sm.uci, { move: sm.move, sum: sm.scoreCp, count: 1 });
      } else {
        prev.sum += sm.scoreCp;
        prev.count += 1;
      }
    }
  }

  if (scoreSums.size === 0) {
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

  let bestEntry: { move: Move; avg: number; uci: string } | null = null;
  for (const [uci, data] of scoreSums.entries()) {
    const avg = data.sum / data.count;
    if (bestEntry === null || avg > bestEntry.avg) {
      bestEntry = { move: data.move, avg, uci };
    }
  }

  return {
    bestMove: bestEntry?.move ?? null,
    bestMoveUci: bestEntry?.uci ?? null,
    scoreCp: Math.round(bestEntry?.avg ?? 0),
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
