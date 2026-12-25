import {
  algebraicToSquare,
  REVEAL_TIMING_NOISE_THRESHOLD_PCT,
  type GameReviewReport,
  type MoveRecord,
  type PieceId,
  type SecretChoiceNote,
  type Square,
} from '@hidden-queen/engine';

export interface HqSecretSummaryCard {
  readonly color: 'w' | 'b';
  readonly pawnLabel: string;
  readonly choiceLine: string;
  readonly timingLine: string;
}

/**
 * Pure guard returning both players' secret piece IDs strictly for the
 * post-game review board. Returns an empty set in ALL live-game states.
 */
export function getPostGameSecretPieceIds(params: {
  readonly isReviewOpen: boolean;
  readonly isGameFinished: boolean;
  readonly rulesetId: 'standard' | 'hidden-queen';
  readonly secretNotes: readonly SecretChoiceNote[] | undefined;
}): ReadonlySet<PieceId> {
  if (
    !params.isReviewOpen ||
    !params.isGameFinished ||
    params.rulesetId !== 'hidden-queen' ||
    params.secretNotes === undefined
  ) {
    return new Set<PieceId>();
  }
  const ids = new Set<PieceId>();
  for (const note of params.secretNotes) {
    ids.add(note.pieceId);
  }
  return ids;
}

/**
 * Tracks the exact board squares occupied by both known secret pieces at a
 * given reviewed ply, strictly for post-game review. Returns an empty set in
 * ALL live-game states.
 */
export function getPostGameSecretSquaresAtPly(params: {
  readonly isReviewOpen: boolean;
  readonly isGameFinished: boolean;
  readonly rulesetId: 'standard' | 'hidden-queen';
  readonly secretNotes: readonly SecretChoiceNote[] | undefined;
  readonly history: readonly MoveRecord[];
  readonly ply: number | null;
}): ReadonlySet<Square> {
  const secretIds = getPostGameSecretPieceIds(params);
  const squares = new Set<Square>();
  if (secretIds.size === 0) {
    return squares;
  }

  const loc = new Map<PieceId, Square | null>();
  for (const id of secretIds) {
    const alg = id.split('-')[2];
    if (alg !== undefined && alg.length === 2) {
      try {
        loc.set(id, algebraicToSquare(alg));
      } catch {
        loc.set(id, null);
      }
    }
  }

  const limit = Math.max(0, Math.min(params.history.length, params.ply ?? params.history.length));
  for (let i = 0; i < limit; i++) {
    const rec = params.history[i];
    if (rec === undefined) continue;
    if (rec.move.capturedPieceId !== undefined && loc.has(rec.move.capturedPieceId)) {
      loc.set(rec.move.capturedPieceId, null);
    }
    if (loc.has(rec.move.pieceId)) {
      loc.set(rec.move.pieceId, rec.move.to);
    }
  }

  for (const sq of loc.values()) {
    if (sq !== null) {
      squares.add(sq);
    }
  }
  return squares;
}

function pawnFileLabel(pieceId: PieceId): string {
  const part = pieceId.split('-')[2];
  return part !== undefined && part.length > 0 ? part[0] ?? '?' : '?';
}

function formatRevealReasonText(reason: string | null): string {
  switch (reason) {
    case 'captured':
      return 'captured while hidden';
    case 'promotion':
      return 'promotion';
    case 'check':
      return 'gave check';
    case 'queen-move':
      return 'queen move';
    case 'king-safety':
      return 'stopped illegal move';
    default:
      return 'revealed';
  }
}

/**
 * Builds plain numeric summary templates for Hidden Queen secret choices and
 * reveal timing (no LLM prose).
 */
export function buildHqSecretCards(
  report: GameReviewReport,
): readonly HqSecretSummaryCard[] {
  if (report.rulesetId !== 'hidden-queen' || report.secretNotes === undefined) {
    return [];
  }
  const totalPlies = Math.max(1, report.moves.length);
  return report.secretNotes.map((sn) => {
    const colorName = sn.color === 'w' ? 'White' : 'Black';
    const file = pawnFileLabel(sn.pieceId);
    const pawnLabel = `${file}-pawn`;

    const choiceLine =
      sn.revealedAtPly === null
        ? `${colorName} picked the ${pawnLabel}. It stayed hidden across all ${totalPlies} plies.`
        : `${colorName} picked the ${pawnLabel}. Revealed on ply ${sn.revealedAtPly} (${formatRevealReasonText(sn.revealReason)}).`;

    const ownMoves = report.moves.filter(
      (m) =>
        m.color === sn.color &&
        (sn.revealedAtPly === null || m.ply < sn.revealedAtPly),
    );
    const worstPreReveal = ownMoves
      .slice()
      .sort((a, b) => b.winProbLoss - a.winProbLoss)[0];
    const rawSwing = worstPreReveal?.winProbLoss ?? 0;
    const swingPct = Math.round(rawSwing);
    const withinNoise =
      worstPreReveal === undefined ||
      rawSwing < REVEAL_TIMING_NOISE_THRESHOLD_PCT;

    let timingLine: string;
    if (sn.revealedAtPly === null) {
      timingLine = withinNoise
        ? `${colorName} never revealed (${totalPlies} plies) — no clear difference in reveal timing.`
        : swingPct >= 10
          ? `${colorName} never revealed (${totalPlies} plies). Largest swing: ply ${worstPreReveal.ply} (${worstPreReveal.san}), ~${swingPct}% loss.`
          : `${colorName} kept full deception for all ${totalPlies} plies.`;
    } else {
      const pctThrough = Math.round((sn.revealedAtPly / totalPlies) * 100);
      const swingSuffix = withinNoise
        ? ' No clear difference in timing.'
        : swingPct >= 10
          ? ` Largest pre-reveal swing: ply ${worstPreReveal.ply} (${worstPreReveal.san}), ~${swingPct}% loss.`
          : '';
      timingLine = `Revealed at ply ${sn.revealedAtPly} of ${totalPlies} (${pctThrough}% through the game).${swingSuffix}`;
    }

    return {
      color: sn.color,
      pawnLabel,
      choiceLine,
      timingLine,
    };
  });
}
