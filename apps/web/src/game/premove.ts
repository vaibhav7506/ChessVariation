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
export const MAX_PREMOVE_CHAIN = 3;

export function appendPremove(
  queue: readonly Premove[],
  pm: Premove,
): readonly Premove[] {
  if (queue.length >= MAX_PREMOVE_CHAIN) {
    return queue;
  }
  return [...queue, pm];
}

/**
 * Builds a virtual `PlayerView` reflecting the player's own queued premoves
 * so each chained premove (up to 3) can be validated pseudo-legally from its
 * expected position. Never touches or infers opponent hidden information.
 */
export function buildVirtualPremoveView(
  view: AnyPlayerView,
  queue: readonly Premove[],
  yourColor: Color,
): AnyPlayerView {
  assertPlayerViewForPremove(view);
  if (queue.length === 0) {
    return view;
  }
  let board = [...view.board];
  let castling = view.castling;
  for (const pm of queue) {
    const piece = board[pm.from] ?? null;
    if (piece === null || piece.color !== yourColor) {
      continue;
    }
    board = applyOptimisticPremoveToBoard(board, pm);
    if (piece.role === 'k') {
      castling =
        yourColor === 'w'
          ? { ...castling, wK: false, wQ: false }
          : { ...castling, bK: false, bQ: false };
    }
  }
  return {
    ...view,
    board,
    castling,
  };
}

export function buildVirtualCustomPremoveBoard(
  board: readonly (Piece | null)[],
  dims: BoardDims,
  queue: readonly Premove[],
  yourColor: Color,
): (Piece | null)[] {
  if (queue.length === 0) {
    return [...board];
  }
  const next = [...board];
  for (const pm of queue) {
    const piece = next[pm.from] ?? null;
    if (piece === null || piece.color !== yourColor) {
      continue;
    }
    next[pm.from] = null;
    next[pm.to] = pm.promotion !== undefined ? { ...piece, role: pm.promotion } : piece;
    if (dims.width === 8 && dims.height === 8 && piece.role === 'k') {
      const f1 = fileOfDims(pm.from, dims);
      const r1 = rankOfDims(pm.from, dims);
      const f2 = fileOfDims(pm.to, dims);
      const r2 = rankOfDims(pm.to, dims);
      if (r1 === r2 && Math.abs(f2 - f1) === 2) {
        if (f2 === 6) {
          const rook = next[r1 * 8 + 7] ?? null;
          next[r1 * 8 + 7] = null;
          next[r1 * 8 + 5] = rook;
        } else if (f2 === 2) {
          const rook = next[r1 * 8] ?? null;
          next[r1 * 8] = null;
          next[r1 * 8 + 3] = rook;
        }
      }
    }
  }
  return next;
}

const ASK_PROMO_KEY = 'hq:premove-ask-promo';
const SHOW_ARROW_KEY = 'hq:premove-show-arrow';

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === 'true') return true;
    if (raw === 'false') return false;
  } catch {
    // Ignore storage errors (private mode / quota).
  }
  return fallback;
}

function writeBoolPref(key: string, value: boolean): void {
  try {
    window.localStorage.setItem(key, value ? 'true' : 'false');
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

export function loadAskPremovePromotion(): boolean {
  return readBoolPref(ASK_PROMO_KEY, false);
}

export function saveAskPremovePromotion(value: boolean): void {
  writeBoolPref(ASK_PROMO_KEY, value);
}

export function loadShowPremoveArrow(): boolean {
  return readBoolPref(SHOW_ARROW_KEY, false);
}

export function saveShowPremoveArrow(value: boolean): void {
  writeBoolPref(SHOW_ARROW_KEY, value);
}

/**
 * Computes all pseudo-legal premove destination squares from `origin` for
 * lighter preview dots (strictly from `PlayerView`).
 */
export function getPremoveTargets(
  view: AnyPlayerView,
  yourColor: Color,
  origin: Square,
): ReadonlySet<Square> {
  assertPlayerViewForPremove(view);
  const targets = new Set<Square>();
  for (let sq = 0; sq < 64; sq++) {
    if (sq !== origin && isPseudoLegalPremove(view, yourColor, origin, sq)) {
      targets.add(sq);
    }
  }
  return targets;
}

/**
 * Applies a premove optimistically to a `PlayerView` board snapshot for
 * flicker-free online rendering while awaiting server confirmation.
 * Returns a new board array without mutating `view`.
 */
export function applyOptimisticPremoveToBoard(
  board: readonly (Piece | null)[],
  pm: Premove,
): (Piece | null)[] {
  const next = [...board];
  const piece = next[pm.from] ?? null;
  if (piece === null) return next;
  next[pm.from] = null;
  next[pm.to] = pm.promotion !== undefined ? { ...piece, role: pm.promotion } : piece;
  // Handle castling rook hop visually when king moves 2 files on home rank
  if (piece.role === 'k') {
    const f1 = fileOf(pm.from);
    const r1 = rankOf(pm.from);
    const f2 = fileOf(pm.to);
    const r2 = rankOf(pm.to);
    if (r1 === r2 && Math.abs(f2 - f1) === 2) {
      if (f2 === 6) {
        const rook = next[r1 * 8 + 7] ?? null;
        next[r1 * 8 + 7] = null;
        next[r1 * 8 + 5] = rook;
      } else if (f2 === 2) {
        const rook = next[r1 * 8] ?? null;
        next[r1 * 8] = null;
        next[r1 * 8 + 3] = rook;
      }
    }
  }
  return next;
}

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
