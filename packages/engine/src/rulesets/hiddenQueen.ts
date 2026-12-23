import {
  fileOf,
  isOnBoard,
  makeSquare,
  oppositeColor,
  rankOf,
  SQUARE_COUNT,
} from '../coords.js';
import { applyMoveToBoard, isLegalMoveOnBoard } from '../position.js';
import { squareToAlgebraic } from '../coords.js';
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

export type RevealReason =
  | 'queen-move'
  | 'check'
  | 'king-safety'
  | 'promotion'
  | 'captured';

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

/**
 * Returns true if a piece at `from` attacks `target` along an unobstructed
 * queen line (orthogonal or diagonal).
 */
function queenAttacksSquare(
  board: readonly (Piece | null)[],
  from: Square,
  target: Square,
): boolean {
  if (from === -1 || target === -1 || from === target) {
    return false;
  }
  const f0 = fileOf(from);
  const r0 = rankOf(from);
  const ft = fileOf(target);
  const rt = rankOf(target);
  const df = ft - f0;
  const dr = rt - r0;
  if (df !== 0 && dr !== 0 && Math.abs(df) !== Math.abs(dr)) {
    return false;
  }
  const stepF = df === 0 ? 0 : df > 0 ? 1 : -1;
  const stepR = dr === 0 ? 0 : dr > 0 ? 1 : -1;
  let f = f0 + stepF;
  let r = r0 + stepR;
  while (f !== ft || r !== rt) {
    if (board[makeSquare(f, r)] !== null) {
      return false;
    }
    f += stepF;
    r += stepR;
  }
  return true;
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
        if (
          occupant.color === enemy &&
          occupant.role !== 'k' &&
          !coveredTargets.has(to)
        ) {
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
    const combined =
      extraMoves.length === 0 ? filteredBase : [...filteredBase, ...extraMoves];
    return combined.filter((m) => m.capturedRole !== 'k');
  },

  validateMove(state, move) {
    const mover = state.turn;
    const enemy = oppositeColor(mover);
    if (state.variantState.revealed[enemy]) {
      return { allowed: true };
    }

    const enemySecretId = state.variantState.secrets[enemy];
    const testBoard = applyMoveToBoard(state.board, move);
    const enemySecretSqOnTest = findPieceSquare(testBoard, enemySecretId);

    // If the move captures the hidden secret pawn, it is legal (and reveals in onMoveApplied).
    if (enemySecretSqOnTest === -1) {
      return { allowed: true };
    }

    const moverKingSq = findKingSquareByColor(testBoard, mover);
    let illegalByHiddenQueen =
      moverKingSq !== -1 &&
      queenAttacksSquare(testBoard, enemySecretSqOnTest, moverKingSq);

    // Castling also cannot start in, cross, or land on a square attacked by the hidden queen.
    if (
      !illegalByHiddenQueen &&
      (move.kind === 'castle-kingside' || move.kind === 'castle-queenside')
    ) {
      const enemySecretSqPre = findPieceSquare(state.board, enemySecretId);
      const transitSq = (move.from + move.to) / 2;
      if (
        enemySecretSqPre !== -1 &&
        (queenAttacksSquare(state.board, enemySecretSqPre, move.from) ||
          queenAttacksSquare(state.board, enemySecretSqPre, transitSq))
      ) {
        illegalByHiddenQueen = true;
      }
    }

    if (!illegalByHiddenQueen) {
      return { allowed: true };
    }

    // Reject the move and publicly reveal the enemy's secret pawn on the current board.
    const enemySecretSq = findPieceSquare(state.board, enemySecretId);
    const revealedBoard = promotePieceOnBoard(
      state.board,
      enemySecretSq,
      enemySecretId,
    );
    const revealed = { ...state.variantState.revealed, [enemy]: true };
    const revealEvents = [
      ...state.variantState.revealEvents,
      {
        ply: state.history.length,
        color: enemy,
        pieceId: enemySecretId,
        square: enemySecretSq,
        reason: 'king-safety' as const,
      },
    ];
    const revealedState: FullState<
      HiddenQueenVariantState,
      HiddenQueenPublicVariantState
    > = {
      ...state,
      board: revealedBoard,
      variantState: {
        ...state.variantState,
        revealed,
        revealEvents,
      },
      publicVariantState: { revealed, revealEvents },
    };

    return {
      allowed: false,
      state: revealedState,
      revealedPieceId: enemySecretId,
      reason: 'hidden-queen-check',
      message: `Move rejected — your king would be in check from ${
        enemy === 'w' ? 'White' : 'Black'
      }'s Hidden Queen on ${squareToAlgebraic(enemySecretSq)}. Choose another move.`,
    };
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

    // 2. Mover's hidden secret pawn triggers reveal on queen move, promotion,
    //    or ANY direct / discovered queen-line check to the enemy king.
    if (!revealed[mover]) {
      const secretSqAfter = findPieceSquare(updatedBoard, moverSecretId);
      const enemyKingSq = findKingSquareByColor(updatedBoard, defender);
      const givesQueenCheck =
        secretSqAfter !== -1 &&
        enemyKingSq !== -1 &&
        queenAttacksSquare(updatedBoard, secretSqAfter, enemyKingSq);

      let reason: RevealReason | null = null;
      let revealSquare = move.to;

      if (move.pieceId === moverSecretId && isRevealMove(move)) {
        reason = 'queen-move';
        resetHalfMoveClock = true;
      } else if (move.pieceId === moverSecretId && move.kind === 'promotion') {
        reason = 'promotion';
      } else if (givesQueenCheck) {
        reason = 'check';
        revealSquare = secretSqAfter;
      }

      if (reason !== null && secretSqAfter !== -1) {
        revealed[mover] = true;
        updatedBoard = promotePieceOnBoard(updatedBoard, secretSqAfter, moverSecretId);
        revealEvents.push({
          ply,
          color: mover,
          pieceId: moverSecretId,
          square: revealSquare,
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
