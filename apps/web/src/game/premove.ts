import {
  fileOf,
  fileOfDims,
  rankOf,
  rankOfDims,
  type BoardDims,
  type CastlingRights,
  type Color,
  type HiddenQueenPublicVariantState,
  type HiddenQueenViewerSecret,
  type Piece,
  type PlayerView,
  type PromotionRole,
  type Square,
} from '@hidden-queen/engine';

/**
 * Pure client-side premove representation.
 * Stores squares and optional promotion role only — NEVER a PieceId or secret field.
 */
export interface Premove {
  readonly from: Square;
  readonly to: Square;
  readonly promotion?: PromotionRole;
}

export const PREMOVE_SET_MESSAGE = 'Premove set';
export const PREMOVE_CANCELLED_MESSAGE = 'Premove cancelled';

export type AnyPlayerView = PlayerView<
  HiddenQueenPublicVariantState | undefined,
  HiddenQueenViewerSecret | undefined
>;

/**
 * Runtime guard proving premove logic never touches FullState or hidden fields.
 */
export function assertPlayerViewForPremove(view: AnyPlayerView): void {
  const raw = view as unknown as Record<string, unknown>;
  if (raw['__kind'] !== 'PlayerView') {
    throw new Error('Premove helper refused non-PlayerView input.');
  }
  if ('variantState' in raw || 'positionCounts' in raw) {
    throw new Error('Premove helper refused object containing FullState fields.');
  }
}

export function isPremoveAvailable(params: {
  readonly opponentType: 'human' | 'bot';
  readonly isOnline?: boolean;
  readonly setupPhase: string;
  readonly reviewOpen: boolean;
  readonly isFinished: boolean;
  readonly isViewingLive: boolean;
  readonly yourColor: Color;
  readonly turn: Color;
}): boolean {
  const allowedMode =
    params.isOnline === true || params.opponentType === 'bot';
  if (!allowedMode) return false;
  if (params.setupPhase !== 'active') return false;
  if (params.reviewOpen) return false;
  if (params.isFinished) return false;
  if (!params.isViewingLive) return false;
  return params.turn !== params.yourColor;
}

function isQueenGeometry(df: number, dr: number): boolean {
  const af = Math.abs(df);
  const ar = Math.abs(dr);
  return (af === 0 && ar > 0) || (ar === 0 && af > 0) || (af === ar && af > 0);
}

/**
 * Pseudo-legal premove geometry computed strictly from `PlayerView`.
 * Ignores checks, pins, and intervening blockers (since the opponent has not
 * moved yet), and never inspects opponent secrets.
 * When `options.allowOwnTarget` is true (drag-to-premove), allows recapture
 * premoves onto a square currently occupied by the player's own piece.
 */
export function isPseudoLegalPremove(
  view: AnyPlayerView,
  yourColor: Color,
  from: Square,
  to: Square,
  options?: { readonly allowOwnTarget?: boolean },
): boolean {
  assertPlayerViewForPremove(view);
  if (from === to) {
    return false;
  }
  const piece = view.board[from];
  if (piece === null || piece === undefined || piece.color !== yourColor) {
    return false;
  }
  const target = view.board[to];
  if (
    options?.allowOwnTarget !== true &&
    target !== null &&
    target !== undefined &&
    target.color === yourColor
  ) {
    return false;
  }

  const f1 = fileOf(from);
  const r1 = rankOf(from);
  const f2 = fileOf(to);
  const r2 = rankOf(to);
  const df = f2 - f1;
  const dr = r2 - r1;
  const af = Math.abs(df);
  const ar = Math.abs(dr);

  // Player's own unrevealed secret pawn may premove along queen lines (reveals on execute).
  const isOwnHiddenQueen =
    view.viewerSecret !== null &&
    view.viewerSecret !== undefined &&
    !view.viewerSecret.revealed &&
    view.viewerSecret.ownSecretPieceId === piece.id;

  if (isOwnHiddenQueen && isQueenGeometry(df, dr)) {
    return true;
  }

  switch (piece.role) {
    case 'p': {
      const dir = yourColor === 'w' ? 1 : -1;
      const startRank = yourColor === 'w' ? 1 : 6;
      if (df === 0 && dr === dir) return true;
      if (df === 0 && dr === dir * 2 && r1 === startRank) return true;
      if (af === 1 && dr === dir) return true; // anticipates capture / en passant
      return false;
    }
    case 'n':
      return (af === 1 && ar === 2) || (af === 2 && ar === 1);
    case 'b':
      return af === ar && af > 0;
    case 'r':
      return (af === 0 && ar > 0) || (ar === 0 && af > 0);
    case 'q':
      return isQueenGeometry(df, dr);
    case 'k': {
      if (af <= 1 && ar <= 1) return true;
      // Allow castling premove if right still exists.
      if (dr === 0 && af === 2) {
        const homeRank = yourColor === 'w' ? 0 : 7;
        if (r1 !== homeRank || f1 !== 4) return false;
        if (df === 2) {
          return yourColor === 'w' ? view.castling.wK : view.castling.bK;
        }
        return yourColor === 'w' ? view.castling.wQ : view.castling.bQ;
      }
      return false;
    }
  }
}

export function isPromotionPremove(
  view: AnyPlayerView,
  yourColor: Color,
  from: Square,
  to: Square,
): boolean {
  assertPlayerViewForPremove(view);
  const piece = view.board[from];
  if (piece === null || piece === undefined || piece.color !== yourColor || piece.role !== 'p') {
    return false;
  }
  const promoRank = yourColor === 'w' ? 7 : 0;
  if (rankOf(to) !== promoRank) {
    return false;
  }
  // Hidden Queen secret pawn auto-reveals as queen with no promotion choice.
  const isOwnHiddenQueen =
    view.viewerSecret !== null &&
    view.viewerSecret !== undefined &&
    !view.viewerSecret.revealed &&
    view.viewerSecret.ownSecretPieceId === piece.id;
  return !isOwnHiddenQueen;
}

/**
 * Variable-size (4x4..12x12) pseudo-legal premove geometry for Custom mode.
 * Shares the exact same rule semantics as `isPseudoLegalPremove` (ignores
 * checks, pins, and intervening blockers).
 */
export function isPseudoLegalCustomPremove(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  castling: CastlingRights,
  yourColor: Color,
  from: Square,
  to: Square,
  options?: { readonly allowOwnTarget?: boolean },
): boolean {
  if (from === to) return false;
  const piece = board[from];
  if (piece === null || piece === undefined || piece.color !== yourColor) return false;
  const target = board[to];
  if (
    options?.allowOwnTarget !== true &&
    target !== null &&
    target !== undefined &&
    target.color === yourColor
  ) {
    return false;
  }

  const f1 = fileOfDims(from, dims);
  const r1 = rankOfDims(from, dims);
  const f2 = fileOfDims(to, dims);
  const r2 = rankOfDims(to, dims);
  const df = f2 - f1;
  const dr = r2 - r1;
  const af = Math.abs(df);
  const ar = Math.abs(dr);

  switch (piece.role) {
    case 'p': {
      const dir = yourColor === 'w' ? 1 : -1;
      const startRank = yourColor === 'w' ? 1 : dims.height - 2;
      if (df === 0 && dr === dir) return true;
      if (df === 0 && dr === dir * 2 && r1 === startRank) return true;
      if (af === 1 && dr === dir) return true;
      return false;
    }
    case 'n':
      return (af === 1 && ar === 2) || (af === 2 && ar === 1);
    case 'b':
      return af === ar && af > 0;
    case 'r':
      return (af === 0 && ar > 0) || (ar === 0 && af > 0);
    case 'q':
      return isQueenGeometry(df, dr);
    case 'k': {
      if (af <= 1 && ar <= 1) return true;
      if (dims.width === 8 && dims.height === 8 && dr === 0 && af === 2) {
        const homeRank = yourColor === 'w' ? 0 : 7;
        if (r1 !== homeRank || f1 !== 4) return false;
        if (df === 2) return yourColor === 'w' ? castling.wK : castling.bK;
        return yourColor === 'w' ? castling.wQ : castling.bQ;
      }
      return false;
    }
  }
}

export function isPromotionCustomPremove(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  yourColor: Color,
  from: Square,
  to: Square,
): boolean {
  const piece = board[from];
  if (piece === null || piece === undefined || piece.color !== yourColor || piece.role !== 'p') {
    return false;
  }
  const promoRank = yourColor === 'w' ? dims.height - 1 : 0;
  return rankOfDims(to, dims) === promoRank;
}
