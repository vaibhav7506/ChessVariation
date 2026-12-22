import {
  fileOf,
  isOnBoard,
  makeSquare,
  oppositeColor,
  rankOf,
  SQUARE_COUNT,
} from '../coords.js';
import { isLegalMoveOnBoard } from '../position.js';
import type {
  Color,
  FullState,
  Move,
  Piece,
  PieceId,
  Ruleset,
  Square,
  Viewer,
} from '../types.js';

export type RevealReason = 'queen-move' | 'check' | 'promotion' | 'captured';

export interface RevealEvent {
  readonly ply: number;
  readonly color: Color;
  readonly pieceId: PieceId;
  readonly square: Square;
  readonly reason: RevealReason;
}

export interface HiddenQueenSetupConfig {
  readonly whiteSecretPieceId: PieceId;
  readonly blackSecretPieceId: PieceId;
}

export interface HiddenQueenVariantState {
  readonly secrets: Readonly<Record<Color, PieceId>>;
  readonly revealed: Readonly<Record<Color, boolean>>;
  readonly revealEvents: readonly RevealEvent[];
}

export interface HiddenQueenPublicVariantState {
  readonly revealed: Readonly<Record<Color, boolean>>;
  readonly revealEvents: readonly RevealEvent[];
}

export interface HiddenQueenViewerSecret {
  readonly ownSecretPieceId: PieceId;
  readonly revealed: boolean;
}

const QUEEN_DIRS: readonly (readonly [number, number])[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

function findPieceSquare(
  board: readonly (Piece | null)[],
  pieceId: PieceId,
): Square {
  for (let sq = 0; sq < SQUARE_COUNT; sq++) {
    if (board[sq]?.id === pieceId) {
      return sq;
    }
  }
  return -1;
}

function findKingSquareByColor(
  board: readonly (Piece | null)[],
  color: Color,
): Square {
  for (let sq = 0; sq < SQUARE_COUNT; sq++) {
    const piece = board[sq];
    if (piece?.color === color && piece.role === 'k') {
      return sq;
    }
  }
  return -1;
}

function pawnAttacksSquare(
  from: Square,
  color: Color,
  target: Square,
): boolean {
  const dir = color === 'w' ? 1 : -1;
  const f = fileOf(from);
  const r = rankOf(from);
  return rankOf(target) === r + dir && Math.abs(fileOf(target) - f) === 1;
}

function assertValidSecretPawn(
  board: readonly (Piece | null)[],
  pieceId: PieceId,
  color: Color,
): void {
  const sq = findPieceSquare(board, pieceId);
  if (sq === -1) {
    throw new Error(`Hidden Queen setup: piece "${pieceId}" not found on board`);
  }
  const piece = board[sq];
  if (piece?.color !== color || piece.role !== 'p') {
    throw new Error(
      `Hidden Queen setup: piece "${pieceId}" must be a ${color === 'w' ? 'White' : 'Black'} pawn`,
    );
  }
}

function pickDefaultPawn(board: readonly (Piece | null)[], color: Color): PieceId {
  for (let sq = 0; sq < SQUARE_COUNT; sq++) {
    const piece = board[sq];
    if (piece?.color === color && piece.role === 'p') {
      return piece.id;
    }
  }
  throw new Error(`Hidden Queen setup: no ${color === 'w' ? 'White' : 'Black'} pawn found`);
}

function generateSecretQueenRevealMoves(
  state: FullState<HiddenQueenVariantState, HiddenQueenPublicVariantState>,
  secretId: PieceId,
  existingPawnMoves: readonly Move[],
): Move[] {
  const from = findPieceSquare(state.board, secretId);
  if (from === -1) {
    return [];
  }
  const piece = state.board[from];
  if (piece === null || piece === undefined || piece.role !== 'p') {
    return [];
  }

  const coveredTargets = new Set<Square>();
  for (const m of existingPawnMoves) {
    if (m.from === from) {
      coveredTargets.add(m.to);
    }
  }

  const enemy = oppositeColor(state.turn);
  const f0 = fileOf(from);
  const r0 = rankOf(from);
  const extras: Move[] = [];

  for (const [df, dr] of QUEEN_DIRS) {
    let f = f0 + df;
    let r = r0 + dr;
    while (isOnBoard(f, r)) {
      const to = makeSquare(f, r);
      const occupant = state.board[to];
      if (occupant === null || occupant === undefined) {
        if (!coveredTargets.has(to)) {
          const candidate: Move = {
            from,
            to,
            pieceId: secretId,
            pieceRole: 'q',
            kind: 'normal',
            variantMeta: { hiddenQueenRevealMove: true },
          };
          if (isLegalMoveOnBoard(state.board, state.turn, candidate)) {
            extras.push(candidate);
          }
        }
      } else {
        if (occupant.color === enemy && !coveredTargets.has(to)) {
          const candidate: Move = {
            from,
            to,
            pieceId: secretId,
            pieceRole: 'q',
            kind: 'normal',
            capturedPieceId: occupant.id,
            capturedRole: occupant.role,
            capturedSquare: to,
            variantMeta: { hiddenQueenRevealMove: true },
          };
          if (isLegalMoveOnBoard(state.board, state.turn, candidate)) {
            extras.push(candidate);
          }
        }
        break;
      }
      f += df;
      r += dr;
    }
  }

  return extras;
}

function isRevealMove(move: Move): boolean {
  return move.variantMeta?.['hiddenQueenRevealMove'] === true;
}

function promotePieceOnBoard(
  board: readonly (Piece | null)[],
  square: Square,
  pieceId: PieceId,
): (Piece | null)[] {
  const next = board.slice();
  const piece = next[square];
  if (piece?.id === pieceId && piece.role === 'p') {
    next[square] = { id: piece.id, color: piece.color, role: 'q' };
  }
  return next;
}

function promoteCapturedPiece(
  capturedPieces: readonly Piece[],
  pieceId: PieceId,
): Piece[] {
  return capturedPieces.map((piece) =>
    piece.id === pieceId && piece.role === 'p'
      ? { id: piece.id, color: piece.color, role: 'q' }
      : piece,
  );
}

/**
 * Hidden Queen variant ruleset.
 * Layered entirely via engine hooks without modifying Standard chess behavior.
 */
export const hiddenQueenRuleset: Ruleset<
  HiddenQueenVariantState,
  HiddenQueenPublicVariantState,
  HiddenQueenViewerSecret,
  HiddenQueenSetupConfig
> = {
  id: 'hidden-queen',
  name: 'Hidden Queen',
  defaultVariantState: {
    secrets: {
      w: 'w-p-e2' as PieceId,
      b: 'b-p-e7' as PieceId,
    },
    revealed: { w: false, b: false },
    revealEvents: [],
  },
  defaultPublicVariantState: {
    revealed: { w: false, b: false },
    revealEvents: [],
  },

  initialSetup(baseState, config) {
    const whiteId = config?.whiteSecretPieceId ?? pickDefaultPawn(baseState.board, 'w');
    const blackId = config?.blackSecretPieceId ?? pickDefaultPawn(baseState.board, 'b');
    assertValidSecretPawn(baseState.board, whiteId, 'w');
    assertValidSecretPawn(baseState.board, blackId, 'b');

    return {
      variantState: {
        secrets: { w: whiteId, b: blackId },
        revealed: { w: false, b: false },
        revealEvents: [],
      },
      publicVariantState: {
        revealed: { w: false, b: false },
        revealEvents: [],
      },
    };
  },

  generateMoves(state, baseMoves) {
    const mover = state.turn;
    if (state.variantState.revealed[mover]) {
      return baseMoves;
    }
    const secretId = state.variantState.secrets[mover];

    // If the hidden secret pawn reaches the last rank, it is already a queen:
    // collapse promotion choices to queen only (no promotion choice).
    const filteredBase = baseMoves.filter(
      (move) =>
        !(
          move.pieceId === secretId &&
          move.kind === 'promotion' &&
          move.promotion !== 'q'
        ),
    );

    const extraMoves = generateSecretQueenRevealMoves(state, secretId, filteredBase);
    if (extraMoves.length === 0) {
      return filteredBase;
    }
    return [...filteredBase, ...extraMoves];
  },

  onMoveApplied(prevState, nextState, move) {
    const mover = prevState.turn;
    const defender = oppositeColor(mover);
    const moverSecretId = prevState.variantState.secrets[mover];
    const defenderSecretId = prevState.variantState.secrets[defender];
    const ply = prevState.history.length + 1;

    let updatedBoard = nextState.board;
    let updatedCaptured = nextState.capturedPieces;
    const revealed = { ...prevState.variantState.revealed };
    const revealEvents = [...prevState.variantState.revealEvents];
    let revealedPieceId: PieceId | undefined;
    let resetHalfMoveClock = false;
    let changed = false;

    // 1. Defender's hidden secret pawn captured (normal or en passant).
    if (!revealed[defender] && move.capturedPieceId === defenderSecretId) {
      revealed[defender] = true;
      updatedCaptured = promoteCapturedPiece(updatedCaptured, defenderSecretId);
      revealEvents.push({
        ply,
        color: defender,
        pieceId: defenderSecretId,
        square: move.capturedSquare ?? move.to,
        reason: 'captured',
      });
      revealedPieceId = defenderSecretId;
      changed = true;
    }

    // 2. Mover's hidden secret pawn triggers reveal (queen move, promotion, or pawn check).
    if (!revealed[mover] && move.pieceId === moverSecretId) {
      let reason: RevealReason | null = null;
      if (isRevealMove(move)) {
        reason = 'queen-move';
        resetHalfMoveClock = true;
      } else if (move.kind === 'promotion') {
        reason = 'promotion';
      } else {
        const enemyKingSq = findKingSquareByColor(updatedBoard, defender);
        if (enemyKingSq !== -1 && pawnAttacksSquare(move.to, mover, enemyKingSq)) {
          reason = 'check';
        }
      }

      if (reason !== null) {
        revealed[mover] = true;
        updatedBoard = promotePieceOnBoard(updatedBoard, move.to, moverSecretId);
        revealEvents.push({
          ply,
          color: mover,
          pieceId: moverSecretId,
          square: move.to,
          reason,
        });
        revealedPieceId = moverSecretId;
        changed = true;
      }
    }

    if (!changed) {
      return { state: nextState };
    }

    return {
      state: {
        ...nextState,
        board: updatedBoard,
        capturedPieces: updatedCaptured,
        variantState: {
          ...nextState.variantState,
          revealed,
          revealEvents,
        },
        publicVariantState: { revealed, revealEvents },
      },
      ...(revealedPieceId !== undefined ? { revealedPieceId } : {}),
      ...(resetHalfMoveClock ? { resetHalfMoveClock: true } : {}),
    };
  },

  projectState(state, viewer: Viewer) {
    const publicVariantState: HiddenQueenPublicVariantState = {
      revealed: { ...state.publicVariantState.revealed },
      revealEvents: state.publicVariantState.revealEvents.map((e) => ({ ...e })),
    };

    const viewerSecret: HiddenQueenViewerSecret | null =
      viewer === 'spectator'
        ? null
        : {
            ownSecretPieceId: state.variantState.secrets[viewer],
            revealed: state.variantState.revealed[viewer],
          };

    return {
      publicVariantState,
      viewerSecret,
    };
  },
};
