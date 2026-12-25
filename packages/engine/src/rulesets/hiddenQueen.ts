import {
  fileOf,
  isOnBoard,
  makeSquare,
  oppositeColor,
  rankOf,
  SQUARE_COUNT,
} from '../coords.js';
import {
  applyMoveToBoard,
  generateStandardLegalMoves,
  isInCheck,
  isLegalMoveOnBoard,
} from '../position.js';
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

export interface GameOverSecretInfo {
  readonly color: Color;
  readonly pieceId: PieceId;
  readonly square: Square | null;
  readonly revealedDuringGame: boolean;
}

export interface TerminalSecretGuardInfo {
  readonly color: Color;
  readonly pieceId: PieceId;
  readonly square: Square;
  readonly guardedSquares: readonly Square[];
}

export interface HiddenQueenVariantState {
  readonly secrets: Readonly<Record<Color, PieceId>>;
  readonly revealed: Readonly<Record<Color, boolean>>;
  readonly revealEvents: readonly RevealEvent[];
  readonly terminalSecretGuard?: TerminalSecretGuardInfo;
}

export interface HiddenQueenPublicVariantState {
  readonly revealed: Readonly<Record<Color, boolean>>;
  readonly revealEvents: readonly RevealEvent[];
  readonly gameOverSecrets?: Readonly<Record<Color, GameOverSecretInfo>>;
  readonly terminalSecretGuard?: TerminalSecretGuardInfo;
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

function getPublicLegalMovesForHQ(
  state: FullState<HiddenQueenVariantState, HiddenQueenPublicVariantState>,
): readonly Move[] {
  const baseMoves = generateStandardLegalMoves(
    state.board,
    state.turn,
    state.castling,
    state.enPassantSquare,
  );
  const mover = state.turn;
  if (state.variantState.revealed[mover]) {
    return baseMoves.filter((m) => m.capturedRole !== 'k');
  }
  const secretId = state.variantState.secrets[mover];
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
}

/**
 * Checks whether `move` leaves `state.turn`'s king in check from the opponent's
 * unrevealed hidden secret queen (including castling start/transit/landing).
 * Capturing the hidden secret pawn itself is legal.
 */
function isMoveIllegalByEnemyHiddenQueen(
  state: FullState<HiddenQueenVariantState, HiddenQueenPublicVariantState>,
  move: Move,
): boolean {
  const mover = state.turn;
  const enemy = oppositeColor(mover);
  if (state.variantState.revealed[enemy]) {
    return false;
  }

  const enemySecretId = state.variantState.secrets[enemy];
  const testBoard = applyMoveToBoard(state.board, move);
  const enemySecretSqOnTest = findPieceSquare(testBoard, enemySecretId);

  if (enemySecretSqOnTest === -1) {
    return false;
  }

  const moverKingSq = findKingSquareByColor(testBoard, mover);
  if (
    moverKingSq !== -1 &&
    queenAttacksSquare(testBoard, enemySecretSqOnTest, moverKingSq)
  ) {
    return true;
  }

  if (move.kind === 'castle-kingside' || move.kind === 'castle-queenside') {
    const enemySecretSqPre = findPieceSquare(state.board, enemySecretId);
    const transitSq = (move.from + move.to) / 2;
    if (
      enemySecretSqPre !== -1 &&
      (queenAttacksSquare(state.board, enemySecretSqPre, move.from) ||
        queenAttacksSquare(state.board, enemySecretSqPre, transitSq))
    ) {
      return true;
    }
  }

  return false;
}

function isSideInFullCheck(
  state: FullState<HiddenQueenVariantState, HiddenQueenPublicVariantState>,
  color: Color,
): boolean {
  if (isInCheck(state.board, color)) {
    return true;
  }
  const enemy = oppositeColor(color);
  if (state.variantState.revealed[enemy]) {
    return false;
  }
  const enemySecretSq = findPieceSquare(state.board, state.variantState.secrets[enemy]);
  const kingSq = findKingSquareByColor(state.board, color);
  return enemySecretSq !== -1 && kingSq !== -1 && queenAttacksSquare(state.board, enemySecretSq, kingSq);
}

/**
 * True iff `state.turn` has at least one move that is legal under full
 * Hidden Queen state (hidden pawns count as queens for king safety).
 */
export function hasAnyTrueLegalMoveHQ(
  state: FullState<HiddenQueenVariantState, HiddenQueenPublicVariantState>,
): boolean {
  const candidates = getPublicLegalMovesForHQ(state);
  for (const move of candidates) {
    if (!isMoveIllegalByEnemyHiddenQueen(state, move)) {
      return true;
    }
  }
  return false;
}

function computeTerminalSecretGuard(
  state: FullState<HiddenQueenVariantState, HiddenQueenPublicVariantState>,
): TerminalSecretGuardInfo | undefined {
  if (state.variantState.terminalSecretGuard !== undefined) {
    return state.variantState.terminalSecretGuard;
  }
  if (
    state.status.status !== 'checkmate' &&
    !(state.status.status === 'draw' && state.status.reason === 'stalemate')
  ) {
    return undefined;
  }
  const defender = state.turn;
  const attacker = oppositeColor(defender);
  if (state.variantState.revealed[attacker]) {
    return undefined;
  }
  const attackerSecretId = state.variantState.secrets[attacker];
  const attackerSecretSq = findPieceSquare(state.board, attackerSecretId);
  if (attackerSecretSq === -1) {
    return undefined;
  }
  const guardedSet = new Set<Square>();
  for (const move of getPublicLegalMovesForHQ(state)) {
    if (isMoveIllegalByEnemyHiddenQueen(state, move)) {
      guardedSet.add(move.to);
    }
  }
  if (guardedSet.size === 0) {
    return undefined;
  }
  return {
    color: attacker,
    pieceId: attackerSecretId,
    square: attackerSecretSq,
    guardedSquares: Array.from(guardedSet),
  };
}

export function formatTerminalSecretGuard(guard: TerminalSecretGuardInfo): string {
  const owner = guard.color === 'w' ? 'White' : 'Black';
  const fromAlg = squareToAlgebraic(guard.square);
  if (guard.guardedSquares.length === 1 && guard.guardedSquares[0] !== undefined) {
    return `${owner}'s Secret Queen on ${fromAlg} guarded ${squareToAlgebraic(guard.guardedSquares[0])}.`;
  }
  if (guard.guardedSquares.length === 2) {
    const [a, b] = guard.guardedSquares;
    if (a !== undefined && b !== undefined) {
      return `${owner}'s Secret Queen on ${fromAlg} guarded ${squareToAlgebraic(a)} and ${squareToAlgebraic(b)}.`;
    }
  }
  return `${owner}'s Secret Queen on ${fromAlg} cut off the remaining escape squares.`;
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
    if (!isMoveIllegalByEnemyHiddenQueen(state, move)) {
      return { allowed: true };
    }

    const mover = state.turn;
    const enemy = oppositeColor(mover);
    const enemySecretId = state.variantState.secrets[enemy];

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
    let revealedState: FullState<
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

    // Safety net: re-run terminal detection on the now-public state so a
    // reject+reveal can never leave a zero-legal-move position ongoing.
    if (!hasAnyTrueLegalMoveHQ(revealedState)) {
      const terminalStatus = isSideInFullCheck(revealedState, mover)
        ? ({ status: 'checkmate', winner: enemy } as const)
        : ({ status: 'draw', reason: 'stalemate' } as const);
      const guard: TerminalSecretGuardInfo = {
        color: enemy,
        pieceId: enemySecretId,
        square: enemySecretSq,
        guardedSquares: [move.to],
      };
      revealedState = {
        ...revealedState,
        status: terminalStatus,
        variantState: {
          ...revealedState.variantState,
          terminalSecretGuard: guard,
        },
        publicVariantState: {
          ...revealedState.publicVariantState,
          terminalSecretGuard: guard,
        },
      };
      const outcomeLabel =
        terminalStatus.status === 'checkmate' ? 'Checkmate' : 'Stalemate';
      return {
        allowed: false,
        state: revealedState,
        revealedPieceId: enemySecretId,
        reason: 'hidden-queen-check',
        message: `${outcomeLabel}. ${formatTerminalSecretGuard(guard)}`,
      };
    }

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

  endConditions(state, baseResult) {
    if (baseResult.status !== 'ongoing') {
      return baseResult;
    }
    if (hasAnyTrueLegalMoveHQ(state)) {
      return baseResult;
    }
    if (isSideInFullCheck(state, state.turn)) {
      return { status: 'checkmate', winner: oppositeColor(state.turn) };
    }
    return { status: 'draw', reason: 'stalemate' };
  },

  projectState(state, viewer: Viewer) {
    const isGameOver = state.status.status !== 'ongoing';
    const basePublic: HiddenQueenPublicVariantState = {
      revealed: isGameOver
        ? { w: true, b: true }
        : { ...state.publicVariantState.revealed },
      revealEvents: state.publicVariantState.revealEvents.map((e) => ({ ...e })),
    };

    let projectedBoard: (Piece | null)[] | undefined;
    let publicVariantState: HiddenQueenPublicVariantState = basePublic;

    if (isGameOver) {
      const wSq = findPieceSquare(state.board, state.variantState.secrets.w);
      const bSq = findPieceSquare(state.board, state.variantState.secrets.b);
      const terminalSecretGuard = computeTerminalSecretGuard(state);
      publicVariantState = {
        ...basePublic,
        gameOverSecrets: {
          w: {
            color: 'w',
            pieceId: state.variantState.secrets.w,
            square: wSq === -1 ? null : wSq,
            revealedDuringGame: state.variantState.revealed.w,
          },
          b: {
            color: 'b',
            pieceId: state.variantState.secrets.b,
            square: bSq === -1 ? null : bSq,
            revealedDuringGame: state.variantState.revealed.b,
          },
        },
        ...(terminalSecretGuard !== undefined ? { terminalSecretGuard } : {}),
      };

      // Reveal both unrevealed secret pieces visually as queens on game over.
      let boardCopy = state.board.slice();
      if (!state.variantState.revealed.w && wSq !== -1) {
        boardCopy = promotePieceOnBoard(boardCopy, wSq, state.variantState.secrets.w);
      }
      if (!state.variantState.revealed.b && bSq !== -1) {
        boardCopy = promotePieceOnBoard(boardCopy, bSq, state.variantState.secrets.b);
      }
      projectedBoard = boardCopy;
    }

    const viewerSecret: HiddenQueenViewerSecret | null =
      viewer === 'spectator'
        ? null
        : {
            ownSecretPieceId: state.variantState.secrets[viewer],
            revealed: isGameOver ? true : state.variantState.revealed[viewer],
          };

    return {
      publicVariantState,
      viewerSecret,
      ...(projectedBoard !== undefined ? { board: projectedBoard } : {}),
    };
  },
};
