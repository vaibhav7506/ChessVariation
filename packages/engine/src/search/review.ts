import { applyMove, createGame, project } from '../engine.js';
import { formatFen } from '../fen.js';
import {
  hiddenQueenRuleset,
  type HiddenQueenPublicVariantState,
  type HiddenQueenSetupConfig,
  type RevealReason,
} from '../rulesets/hiddenQueen.js';
import { standardRuleset } from '../rulesets/standard.js';
import type { Color, FullState, MoveRecord, PieceId, Ruleset } from '../types.js';
import { searchHiddenQueenFromView } from './determinize.js';
import { searchBestMove } from './search.js';
import {
  averageAccuracy,
  classifyMoveByWinProbLoss,
  cpToWinProb,
  type MoveClassification,
} from './winProb.js';

/**
 * Bump whenever evaluation weights, search logic, or rules change so cached
 * post-game reviews in client storage invalidate cleanly.
 */
export const ENGINE_VERSION = '2.2.0';

/**
 * Win-probability difference (percentage points) below which reveal timing
 * differences are treated as noise rather than recommending another ply.
 */
export const REVEAL_TIMING_NOISE_THRESHOLD_PCT = 3;

export interface ReviewedMove {
  readonly ply: number;
  readonly color: Color;
  readonly san: string;
  readonly uci: string;
  /** FEN BEFORE the move was played (used for pre-move best-move view & sandbox). */
  readonly fenBefore?: string;
  readonly fenAfter: string;
  /** Centipawn evaluation after the move from White's perspective ("the truth"). */
  readonly evalAfterWhiteCp: number;
  /** Centipawn evaluation BEFORE the move from the mover's perspective (matched depth). */
  readonly evalBeforeMoverCp?: number;
  /** Centipawn evaluation AFTER the move from the mover's perspective (matched depth). */
  readonly evalAfterMoverCp?: number;
  /** Same-move centipawn loss (>= 0, 0 when the played move matches engine best). */
  readonly cpLoss?: number;
  /** Win probability before the move from White's perspective [0..100]. */
  readonly winProbBeforeWhite?: number;
  /** Win probability after the move from White's perspective [0..100]. */
  readonly winProbAfterWhite: number;
  /** In Hidden Queen mode, evaluation averaged over the mover's PlayerView belief. */
  readonly beliefEvalAfterWhiteCp?: number;
  readonly bestMoveUci: string | null;
  readonly bestMoveSan?: string;
  readonly winProbLoss: number;
  readonly classification: MoveClassification;
  readonly depth: number;
  readonly revealedOnThisMove: boolean;
  readonly revealedPieceId?: PieceId;
  readonly revealReason?: RevealReason;
}

export interface SecretChoiceNote {
  readonly color: Color;
  readonly pieceId: PieceId;
  readonly revealedAtPly: number | null;
  readonly revealReason: string | null;
  readonly note: string;
}

export interface RevealTimingNote {
  readonly color: Color;
  readonly note: string;
}

export interface GameReviewReport {
  readonly rulesetId: 'standard' | 'hidden-queen';
  readonly engineVersion?: string;
  readonly searchDepth: number;
  readonly startFen: string;
  readonly moves: readonly ReviewedMove[];
  readonly accuracy: Readonly<Record<Color, number>>;
  readonly counts: Readonly<Record<Color, Readonly<Record<MoveClassification, number>>>>;
  readonly secretNotes?: readonly SecretChoiceNote[];
  readonly revealTimingNotes?: readonly RevealTimingNote[];
}

export interface ReviewOptions {
  readonly depth?: number;
  readonly timePerPlyMs?: number;
  readonly sampleCount?: number;
  readonly onProgress?: (completedPlies: number, totalPlies: number) => void;
  readonly onMove?: (move: ReviewedMove, completedPlies: number, totalPlies: number) => void;
  readonly shouldCancel?: () => boolean;
}

function emptyCounts(): Record<MoveClassification, number> {
  return {
    best: 0,
    good: 0,
    inaccuracy: 0,
    mistake: 0,
    blunder: 0,
  };
}

function buildHiddenQueenNotes(
  setupConfig: HiddenQueenSetupConfig,
  revealEvents: HiddenQueenPublicVariantState['revealEvents'],
  moves: readonly ReviewedMove[],
): {
  readonly secretNotes: SecretChoiceNote[];
  readonly revealTimingNotes: RevealTimingNote[];
} {
  const secretNotes: SecretChoiceNote[] = [];
  const revealTimingNotes: RevealTimingNote[] = [];

  for (const color of ['w', 'b'] as const) {
    const pieceId =
      color === 'w'
        ? setupConfig.whiteSecretPieceId
        : setupConfig.blackSecretPieceId;
    const fileLabel = pieceId.split('-')[2]?.[0] ?? '?';
    const ev = revealEvents.find((e) => e.color === color) ?? null;

    let note: string;
    if (ev === null) {
      note = `Chose the ${fileLabel}-pawn. It stayed disguised as a pawn for the entire game.`;
    } else if (ev.reason === 'captured') {
      note = `Chose the ${fileLabel}-pawn, which was captured while still hidden on ply ${ev.ply} (revealed as a queen worth 9).`;
    } else if (ev.reason === 'promotion') {
      note = `Chose the ${fileLabel}-pawn and guided it all the way to promotion on ply ${ev.ply}.`;
    } else if (ev.reason === 'check') {
      note = `Chose the ${fileLabel}-pawn, revealed by giving check on ply ${ev.ply}.`;
    } else {
      note = `Chose the ${fileLabel}-pawn, revealed voluntarily via a queen move on ply ${ev.ply}.`;
    }

    secretNotes.push({
      color,
      pieceId,
      revealedAtPly: ev?.ply ?? null,
      revealReason: ev?.reason ?? null,
      note,
    });

    const colorMoves = moves.filter((m) => m.color === color);
    const worstPreRevealMove = colorMoves
      .filter((m) => ev === null || m.ply < ev.ply)
      .sort((a, b) => b.winProbLoss - a.winProbLoss)[0];

    if (ev === null) {
      revealTimingNotes.push({
        color,
        note:
          worstPreRevealMove !== undefined && worstPreRevealMove.winProbLoss >= 10
            ? `Never revealed. Look at ply ${worstPreRevealMove.ply} (${worstPreRevealMove.san}) for an earlier tactical window.`
            : worstPreRevealMove !== undefined &&
                worstPreRevealMove.winProbLoss < REVEAL_TIMING_NOISE_THRESHOLD_PCT
              ? 'Never revealed — no clear difference in reveal timing.'
              : 'Never revealed — maintained deception throughout the game.',
      });
    } else if (ev.reason === 'captured') {
      revealTimingNotes.push({
        color,
        note: `Captured before revealing on ply ${ev.ply}. Revealing earlier could have saved the queen.`,
      });
    } else if (worstPreRevealMove === undefined || worstPreRevealMove.winProbLoss < REVEAL_TIMING_NOISE_THRESHOLD_PCT) {
      revealTimingNotes.push({
        color,
        note: `Revealed on ply ${ev.ply} (${ev.reason}) — no clear difference in timing.`,
      });
    } else if (ev.ply <= 6) {
      revealTimingNotes.push({
        color,
        note: `Revealed very early (ply ${ev.ply}). Strong if it won forcing material; otherwise it gave up the hidden surprise early.`,
      });
    } else if (worstPreRevealMove.winProbLoss >= 12) {
      revealTimingNotes.push({
        color,
        note: `Revealed on ply ${ev.ply}. Consider ply ${worstPreRevealMove.ply} (${worstPreRevealMove.san}) as a sharper timing window.`,
      });
    } else {
      revealTimingNotes.push({
        color,
        note: `Revealed on ply ${ev.ply} (${ev.reason}) with solid timing.`,
      });
    }
  }

  return { secretNotes, revealTimingNotes };
}

function reviewGeneric<
  TVariantState,
  TPublicVariant,
  TViewerSecret,
  TSetupConfig,
>(
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
  history: readonly MoveRecord[],
  setupConfig: TSetupConfig | undefined,
  startFen: string,
  options: ReviewOptions,
  hooks?: {
    readonly evaluateBelief?: (
      state: FullState<TVariantState, TPublicVariant>,
      mover: Color,
      plyIndex: number,
      depth: number,
      timePerPlyMs: number,
      sampleCount: number,
    ) => number;
    readonly buildNotes?: (
      finalState: FullState<TVariantState, TPublicVariant>,
      reviewed: readonly ReviewedMove[],
    ) => {
      readonly secretNotes: SecretChoiceNote[];
      readonly revealTimingNotes: RevealTimingNote[];
    };
    readonly getRevealInfo?: (
      nextState: FullState<TVariantState, TPublicVariant>,
      ply: number,
    ) => { readonly pieceId: PieceId; readonly reason: RevealReason } | undefined;
  },
): GameReviewReport {
  const depth = options.depth ?? 2;
  const timePerPlyMs = options.timePerPlyMs ?? 450;
  const sampleCount = options.sampleCount ?? 3;

  let state = createGame(ruleset, {
    fen: startFen,
    ...(setupConfig !== undefined ? { setupConfig } : {}),
  });

  const reviewed: ReviewedMove[] = [];
  const losses: Record<Color, number[]> = { w: [], b: [] };
  const counts: Record<Color, Record<MoveClassification, number>> = {
    w: emptyCounts(),
    b: emptyCounts(),
  };

  for (let i = 0; i < history.length; i++) {
    if (options.shouldCancel?.() === true) {
      break;
    }
    const rec = history[i];
    if (rec === undefined) {
      continue;
    }
    const mover = state.turn;
    const fenBefore = formatFen(state);
    const preSearch = searchBestMove(state, ruleset, {
      maxDepth: depth,
      timeLimitMs: timePerPlyMs,
      useBook: false,
      ...(options.shouldCancel !== undefined
        ? { shouldCancel: options.shouldCancel }
        : {}),
    });

    const evalBeforeMoverCp = preSearch.scoreCp;
    const evalBeforeWhiteCp =
      mover === 'w' ? evalBeforeMoverCp : -evalBeforeMoverCp;
    const winProbBeforeMover = cpToWinProb(evalBeforeMoverCp);
    const winProbBeforeWhite = cpToWinProb(evalBeforeWhiteCp);

    let bestMoveSan: string | undefined;
    if (preSearch.bestMove !== null) {
      try {
        const bestAfter = applyMove(state, preSearch.bestMove, ruleset);
        bestMoveSan = bestAfter.history[bestAfter.history.length - 1]?.san;
      } catch {
        bestMoveSan = undefined;
      }
    }

    const beliefEvalAfterWhiteCp = hooks?.evaluateBelief?.(
      state,
      mover,
      i,
      depth,
      timePerPlyMs,
      sampleCount,
    );

    const nextState = applyMove(state, rec.move, ruleset);
    const postSearch = searchBestMove(nextState, ruleset, {
      maxDepth: depth,
      timeLimitMs: Math.max(150, Math.floor(timePerPlyMs * 0.85)),
      useBook: false,
      ...(options.shouldCancel !== undefined
        ? { shouldCancel: options.shouldCancel }
        : {}),
    });

    const evalAfterMoverCp = -postSearch.scoreCp;
    const evalAfterWhiteCp =
      mover === 'w' ? evalAfterMoverCp : -evalAfterMoverCp;
    const winProbAfterMover = cpToWinProb(evalAfterMoverCp);
    const winProbAfterWhite = cpToWinProb(evalAfterWhiteCp);

    const isBest = preSearch.bestMoveUci === rec.uci;
    const clampedBefore = Math.max(-1200, Math.min(1200, evalBeforeMoverCp));
    const clampedAfter = Math.max(-1200, Math.min(1200, evalAfterMoverCp));
    const cpLoss = isBest
      ? 0
      : Math.min(600, Math.max(0, Math.round(clampedBefore - clampedAfter)));
    const winProbLoss = isBest
      ? 0
      : Math.max(
          0,
          Math.round((winProbBeforeMover - winProbAfterMover) * 10) / 10,
        );
    const classification = classifyMoveByWinProbLoss(winProbLoss, isBest);

    losses[mover].push(winProbLoss);
    counts[mover][classification] += 1;

    const revealMeta =
      hooks?.getRevealInfo?.(nextState, i + 1) ?? undefined;

    const reviewedMove: ReviewedMove = {
      ply: i + 1,
      color: mover,
      san: rec.san,
      uci: rec.uci,
      fenBefore,
      fenAfter: formatFen(nextState),
      evalAfterWhiteCp,
      evalBeforeMoverCp,
      evalAfterMoverCp,
      cpLoss,
      winProbBeforeWhite,
      winProbAfterWhite,
      ...(beliefEvalAfterWhiteCp !== undefined ? { beliefEvalAfterWhiteCp } : {}),
      bestMoveUci: preSearch.bestMoveUci,
      ...(bestMoveSan !== undefined ? { bestMoveSan } : {}),
      winProbLoss,
      classification,
      depth: preSearch.depth,
      revealedOnThisMove:
        rec.revealedPieceId !== undefined || revealMeta !== undefined,
      ...(revealMeta?.pieceId !== undefined
        ? { revealedPieceId: revealMeta.pieceId }
        : rec.revealedPieceId !== undefined
          ? { revealedPieceId: rec.revealedPieceId }
          : {}),
      ...(revealMeta?.reason !== undefined
        ? { revealReason: revealMeta.reason }
        : {}),
    };

    reviewed.push(reviewedMove);

    state = nextState;
    options.onMove?.(reviewedMove, i + 1, history.length);
    options.onProgress?.(i + 1, history.length);
  }

  const baseReport: GameReviewReport = {
    rulesetId: ruleset.id === 'hidden-queen' ? 'hidden-queen' : 'standard',
    engineVersion: ENGINE_VERSION,
    searchDepth: depth,
    startFen,
    moves: reviewed,
    accuracy: {
      w: averageAccuracy(losses.w),
      b: averageAccuracy(losses.b),
    },
    counts,
  };

  if (hooks?.buildNotes !== undefined) {
    const notes = hooks.buildNotes(state, reviewed);
    return {
      ...baseReport,
      secretNotes: notes.secretNotes,
      revealTimingNotes: notes.revealTimingNotes,
    };
  }

  return baseReport;
}

export function reviewStandardGame(
  history: readonly MoveRecord[],
  startFen: string,
  options: ReviewOptions = {},
): GameReviewReport {
  return reviewGeneric(standardRuleset, history, undefined, startFen, options);
}

export function reviewHiddenQueenGame(
  history: readonly MoveRecord[],
  setupConfig: HiddenQueenSetupConfig,
  startFen: string,
  options: ReviewOptions = {},
): GameReviewReport {
  return reviewGeneric(
    hiddenQueenRuleset,
    history,
    setupConfig,
    startFen,
    options,
    {
      evaluateBelief(state, mover, plyIndex, depth, timePerPlyMs, sampleCount) {
        const moverView = project(state, mover, hiddenQueenRuleset);
        const beliefRes = searchHiddenQueenFromView(moverView, {
          maxDepth: Math.max(1, depth - 1),
          timeLimitMs: Math.max(150, Math.floor(timePerPlyMs * 0.7)),
          sampleCount,
          seed: plyIndex * 17 + 5,
          ...(options.shouldCancel !== undefined
            ? { shouldCancel: options.shouldCancel }
            : {}),
        });
        return mover === 'w' ? beliefRes.scoreCp : -beliefRes.scoreCp;
      },
      buildNotes(finalState, reviewed) {
        return buildHiddenQueenNotes(
          setupConfig,
          finalState.publicVariantState.revealEvents,
          reviewed,
        );
      },
      getRevealInfo(nextState, ply) {
        const ev = nextState.publicVariantState.revealEvents.find(
          (e) => e.ply === ply,
        );
        return ev !== undefined
          ? { pieceId: ev.pieceId, reason: ev.reason }
          : undefined;
      },
    },
  );
}
