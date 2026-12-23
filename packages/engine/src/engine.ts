import { oppositeColor, START_FEN } from './coords.js';
import { formatFen, parseFen } from './fen.js';
import {
  applyMoveToBoard,
  computeEnPassantSquare,
  generateStandardLegalMoves,
  getEffectiveEnPassantSquare,
  isInCheck,
  isInsufficientMaterial,
  updateCastlingRights,
} from './position.js';
import { formatSan, formatUci, matchSanMove } from './san.js';
import type {
  BaseState,
  Color,
  CreateGameOptions,
  FullState,
  GameResult,
  Move,
  MoveInput,
  MoveRecord,
  PieceId,
  PlayerView,
  Ruleset,
  TryApplyMoveResult,
  Viewer,
} from './types.js';
import { computePositionKey } from './zobrist.js';

export class MoveRejectedError extends Error {
  public readonly reason: string;
  public readonly revealedPieceId: PieceId | undefined;
  public readonly nextState: FullState;

  public constructor(
    reason: string,
    message: string,
    nextState: FullState,
    revealedPieceId?: PieceId,
  ) {
    super(message);
    this.name = 'MoveRejectedError';
    this.reason = reason;
    this.nextState = nextState;
    this.revealedPieceId = revealedPieceId;
  }
}

function isSameMoveInput(move: Move, input: Move | MoveInput): boolean {
  if (move.from !== input.from || move.to !== input.to) {
    return false;
  }
  return (move.promotion ?? undefined) === (input.promotion ?? undefined);
}

function evaluateBaseResult(
  board: FullState['board'],
  turn: Color,
  halfMoveClock: number,
  positionCounts: ReadonlyMap<bigint, number>,
  positionKey: bigint,
  legalMovesCount: number,
): GameResult {
  if (legalMovesCount === 0) {
    if (isInCheck(board, turn)) {
      return { status: 'checkmate', winner: oppositeColor(turn) };
    }
    return { status: 'draw', reason: 'stalemate' };
  }
  if (halfMoveClock >= 100) {
    return { status: 'draw', reason: 'fifty-move' };
  }
  if ((positionCounts.get(positionKey) ?? 0) >= 3) {
    return { status: 'draw', reason: 'threefold-repetition' };
  }
  if (isInsufficientMaterial(board)) {
    return { status: 'draw', reason: 'insufficient-material' };
  }
  return { status: 'ongoing' };
}

export function createGame<
  TVariantState = undefined,
  TPublicVariant = undefined,
  TViewerSecret = undefined,
  TSetupConfig = undefined,
>(
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
  options?: CreateGameOptions<TSetupConfig>,
): FullState<TVariantState, TPublicVariant> {
  const fen = options?.fen ?? START_FEN;
  const parsed = parseFen(fen);
  const effEp = getEffectiveEnPassantSquare(
    parsed.board,
    parsed.turn,
    parsed.enPassantSquare,
  );
  const initialKey = computePositionKey(
    parsed.board,
    parsed.turn,
    parsed.castling,
    effEp,
  );
  const positionCounts = new Map<bigint, number>([[initialKey, 1]]);
  const baseLegal = generateStandardLegalMoves(
    parsed.board,
    parsed.turn,
    parsed.castling,
    parsed.enPassantSquare,
  );
  const baseResult = evaluateBaseResult(
    parsed.board,
    parsed.turn,
    parsed.halfMoveClock,
    positionCounts,
    initialKey,
    baseLegal.length,
  );

  const baseState: BaseState = {
    board: parsed.board,
    turn: parsed.turn,
    castling: parsed.castling,
    enPassantSquare: parsed.enPassantSquare,
    halfMoveClock: parsed.halfMoveClock,
    fullMoveNumber: parsed.fullMoveNumber,
    history: [],
    positionCounts,
    capturedPieces: [],
    status: baseResult,
  };

  const initialized = ruleset.initialSetup
    ? ruleset.initialSetup(baseState, options?.setupConfig)
    : {
        variantState: ruleset.defaultVariantState,
        publicVariantState: ruleset.defaultPublicVariantState,
      };

  const initialState: FullState<TVariantState, TPublicVariant> = {
    __kind: 'FullState',
    rulesetId: ruleset.id,
    ...baseState,
    variantState: initialized.variantState,
    publicVariantState: initialized.publicVariantState,
  };

  if (ruleset.endConditions || ruleset.generateMoves) {
    const legal = getLegalMoves(initialState, ruleset);
    const updatedBase = evaluateBaseResult(
      initialState.board,
      initialState.turn,
      initialState.halfMoveClock,
      initialState.positionCounts,
      initialKey,
      legal.length,
    );
    const finalStatus = ruleset.endConditions
      ? ruleset.endConditions(initialState, updatedBase)
      : updatedBase;
    return { ...initialState, status: finalStatus };
  }

  return initialState;
}

export function getLegalMoves<
  TVariantState,
  TPublicVariant,
  TViewerSecret,
  TSetupConfig,
>(
  state: FullState<TVariantState, TPublicVariant>,
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
): readonly Move[] {
  if (state.status.status !== 'ongoing') {
    return [];
  }
  const baseMoves = generateStandardLegalMoves(
    state.board,
    state.turn,
    state.castling,
    state.enPassantSquare,
  );
  const rawMoves = ruleset.generateMoves
    ? ruleset.generateMoves(state, baseMoves)
    : baseMoves;
  // Enemy king squares are never legal capture targets (king is never captured).
  return rawMoves.filter((m) => m.capturedRole !== 'k');
}

/**
 * Authoritatively attempts to apply a move.
 * If a ruleset's `validateMove` hook rejects the move (e.g. leaving own king
 * in check from a hidden secret pawn), the move is NOT applied and the returned
 * state reflects any public reveal triggered by the check.
 */
export function tryApplyMove<
  TVariantState,
  TPublicVariant,
  TViewerSecret,
  TSetupConfig,
>(
  state: FullState<TVariantState, TPublicVariant>,
  moveInput: Move | MoveInput,
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
): TryApplyMoveResult<TVariantState, TPublicVariant> {
  if (state.status.status !== 'ongoing') {
    return {
      ok: false,
      reason: 'game-over',
      message: `Cannot apply move: game is already ${state.status.status}`,
      state,
    };
  }

  const legalMoves = getLegalMoves(state, ruleset);
  const move = legalMoves.find((candidate) => isSameMoveInput(candidate, moveInput));
  if (move === undefined || move.capturedRole === 'k') {
    return {
      ok: false,
      reason: 'illegal-move',
      message:
        `Illegal move from ${moveInput.from} to ${moveInput.to}` +
        (moveInput.promotion !== undefined ? `=${moveInput.promotion}` : ''),
      state,
    };
  }

  if (ruleset.validateMove) {
    const validation = ruleset.validateMove(state, move);
    if (!validation.allowed) {
      return {
        ok: false,
        reason: validation.reason ?? 'rejected',
        message: validation.message ?? 'Move rejected by ruleset.',
        state: validation.state ?? state,
        ...(validation.revealedPieceId !== undefined
          ? { revealedPieceId: validation.revealedPieceId }
          : {}),
      };
    }
  }

  const nextState = applyValidatedMove(state, move, legalMoves, ruleset);
  return { ok: true, state: nextState };
}

export function applyMove<
  TVariantState,
  TPublicVariant,
  TViewerSecret,
  TSetupConfig,
>(
  state: FullState<TVariantState, TPublicVariant>,
  moveInput: Move | MoveInput,
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
): FullState<TVariantState, TPublicVariant> {
  const result = tryApplyMove(state, moveInput, ruleset);
  if (!result.ok) {
    if (result.revealedPieceId !== undefined) {
      throw new MoveRejectedError(
        result.reason,
        result.message,
        result.state,
        result.revealedPieceId,
      );
    }
    throw new Error(result.message);
  }
  return result.state;
}

function applyValidatedMove<
  TVariantState,
  TPublicVariant,
  TViewerSecret,
  TSetupConfig,
>(
  state: FullState<TVariantState, TPublicVariant>,
  move: Move,
  legalMoves: readonly Move[],
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
): FullState<TVariantState, TPublicVariant> {

  const nextBoard = applyMoveToBoard(state.board, move);
  const nextTurn = oppositeColor(state.turn);
  const nextCastling = updateCastlingRights(state.castling, move);
  const nextEnPassant = computeEnPassantSquare(move);
  const isCapture = move.capturedPieceId !== undefined;
  const isPawnMove = move.pieceRole === 'p';
  const baseHalfMoveClock = isCapture || isPawnMove ? 0 : state.halfMoveClock + 1;
  const nextFullMoveNumber =
    state.turn === 'b' ? state.fullMoveNumber + 1 : state.fullMoveNumber;

  const capturedPieces =
    move.capturedSquare !== undefined
      ? (() => {
          const cap = state.board[move.capturedSquare];
          return cap !== null && cap !== undefined
            ? [...state.capturedPieces, cap]
            : state.capturedPieces;
        })()
      : state.capturedPieces;

  // Tentative state before ruleset post-move hook (e.g. Hidden Queen reveal).
  let nextState: FullState<TVariantState, TPublicVariant> = {
    __kind: 'FullState',
    rulesetId: state.rulesetId,
    board: nextBoard,
    turn: nextTurn,
    castling: nextCastling,
    enPassantSquare: nextEnPassant,
    halfMoveClock: baseHalfMoveClock,
    fullMoveNumber: nextFullMoveNumber,
    history: state.history,
    positionCounts: state.positionCounts,
    capturedPieces,
    status: { status: 'ongoing' },
    variantState: state.variantState,
    publicVariantState: state.publicVariantState,
  };

  let revealedPieceId: MoveRecord['revealedPieceId'];
  if (ruleset.onMoveApplied) {
    const hookResult = ruleset.onMoveApplied(state, nextState, move);
    nextState = hookResult.state;
    revealedPieceId = hookResult.revealedPieceId;
    if (hookResult.resetHalfMoveClock === true && nextState.halfMoveClock !== 0) {
      nextState = { ...nextState, halfMoveClock: 0 };
    }
  }

  const effEp = getEffectiveEnPassantSquare(
    nextState.board,
    nextState.turn,
    nextState.enPassantSquare,
  );
  const positionKeyAfter = computePositionKey(
    nextState.board,
    nextState.turn,
    nextState.castling,
    effEp,
  );
  const nextCounts = new Map(state.positionCounts);
  nextCounts.set(positionKeyAfter, (nextCounts.get(positionKeyAfter) ?? 0) + 1);

  const nextLegalMoves = getLegalMoves(
    { ...nextState, status: { status: 'ongoing' }, positionCounts: nextCounts },
    ruleset,
  );
  const givesCheck = isInCheck(nextState.board, nextState.turn);
  const baseResult = evaluateBaseResult(
    nextState.board,
    nextState.turn,
    nextState.halfMoveClock,
    nextCounts,
    positionKeyAfter,
    nextLegalMoves.length,
  );

  const stateBeforeEndHook: FullState<TVariantState, TPublicVariant> = {
    ...nextState,
    positionCounts: nextCounts,
    status: baseResult,
  };

  const finalStatus = ruleset.endConditions
    ? ruleset.endConditions(stateBeforeEndHook, baseResult)
    : baseResult;

  const isCheckmate = finalStatus.status === 'checkmate';
  const san = formatSan(move, legalMoves, givesCheck, isCheckmate);
  const uci = formatUci(move);
  const fenAfterPublic = formatFen(stateBeforeEndHook);

  const record: MoveRecord = {
    move,
    san,
    uci,
    fenAfterPublic,
    positionKeyAfter: positionKeyAfter.toString(16).padStart(16, '0'),
    halfMoveClockBefore: state.halfMoveClock,
    castlingRightsBefore: state.castling,
    enPassantSquareBefore: state.enPassantSquare,
    ...(revealedPieceId !== undefined ? { revealedPieceId } : {}),
  };

  return {
    ...stateBeforeEndHook,
    status: finalStatus,
    history: [...state.history, record],
  };
}

export function applySanMove<
  TVariantState,
  TPublicVariant,
  TViewerSecret,
  TSetupConfig,
>(
  state: FullState<TVariantState, TPublicVariant>,
  san: string,
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
): FullState<TVariantState, TPublicVariant> {
  const legalMoves = getLegalMoves(state, ruleset);
  const move = matchSanMove(san, legalMoves);
  return applyMove(state, move, ruleset);
}

export function resign<TVariantState, TPublicVariant>(
  state: FullState<TVariantState, TPublicVariant>,
  color: Color,
): FullState<TVariantState, TPublicVariant> {
  if (state.status.status !== 'ongoing') {
    throw new Error(`Cannot resign: game is already ${state.status.status}`);
  }
  return {
    ...state,
    status: { status: 'resigned', winner: oppositeColor(color) },
  };
}

export function drawByAgreement<TVariantState, TPublicVariant>(
  state: FullState<TVariantState, TPublicVariant>,
): FullState<TVariantState, TPublicVariant> {
  if (state.status.status !== 'ongoing') {
    throw new Error(`Cannot agree to draw: game is already ${state.status.status}`);
  }
  return {
    ...state,
    status: { status: 'draw', reason: 'agreement' },
  };
}

/**
 * Projects authoritative FullState into a viewer-safe PlayerView.
 * Secrets are stripped according to the viewer and ruleset.projectState hook.
 */
export function project<
  TVariantState,
  TPublicVariant,
  TViewerSecret,
  TSetupConfig,
>(
  state: FullState<TVariantState, TPublicVariant>,
  viewer: Viewer,
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
): PlayerView<TPublicVariant, TViewerSecret> {
  const projected = ruleset.projectState
    ? ruleset.projectState(state, viewer)
    : {
        publicVariantState: state.publicVariantState,
        viewerSecret: null,
      };

  const board = (projected.board ?? state.board).map((piece) =>
    piece === null ? null : { id: piece.id, color: piece.color, role: piece.role },
  );
  const history = (projected.history ?? state.history).slice();
  const lastMove = history[history.length - 1] ?? null;

  return {
    __kind: 'PlayerView',
    viewer,
    rulesetId: state.rulesetId,
    board,
    turn: state.turn,
    castling: { ...state.castling },
    enPassantSquare: state.enPassantSquare,
    halfMoveClock: state.halfMoveClock,
    fullMoveNumber: state.fullMoveNumber,
    lastMove,
    moveCount: history.length,
    history,
    capturedPieces: state.capturedPieces.map((piece) => ({
      id: piece.id,
      color: piece.color,
      role: piece.role,
    })),
    status: state.status,
    inCheck: isInCheck(board, state.turn),
    publicVariantState: projected.publicVariantState,
    viewerSecret: projected.viewerSecret,
  };
}

function perftFast(
  board: FullState['board'],
  turn: Color,
  castling: FullState['castling'],
  enPassantSquare: FullState['enPassantSquare'],
  depth: number,
): number {
  if (depth === 0) {
    return 1;
  }
  const moves = generateStandardLegalMoves(board, turn, castling, enPassantSquare);
  if (depth === 1) {
    return moves.length;
  }
  const nextTurn = oppositeColor(turn);
  let total = 0;
  for (const move of moves) {
    const nextBoard = applyMoveToBoard(board, move);
    const nextCastling = updateCastlingRights(castling, move);
    const nextEp = computeEnPassantSquare(move);
    total += perftFast(nextBoard, nextTurn, nextCastling, nextEp, depth - 1);
  }
  return total;
}

export function perft<
  TVariantState,
  TPublicVariant,
  TViewerSecret,
  TSetupConfig,
>(
  state: FullState<TVariantState, TPublicVariant>,
  depth: number,
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
): number {
  if (depth < 0) {
    throw new RangeError(`perft depth must be >= 0, got ${depth}`);
  }
  if (depth === 0) {
    return 1;
  }
  if (!ruleset.generateMoves && !ruleset.onMoveApplied) {
    return perftFast(
      state.board,
      state.turn,
      state.castling,
      state.enPassantSquare,
      depth,
    );
  }
  const moves = getLegalMoves(state, ruleset);
  if (depth === 1) {
    return moves.length;
  }
  let total = 0;
  for (const move of moves) {
    total += perft(applyMove(state, move, ruleset), depth - 1, ruleset);
  }
  return total;
}

export function perftDivide<
  TVariantState,
  TPublicVariant,
  TViewerSecret,
  TSetupConfig,
>(
  state: FullState<TVariantState, TPublicVariant>,
  depth: number,
  ruleset: Ruleset<TVariantState, TPublicVariant, TViewerSecret, TSetupConfig>,
): Map<string, number> {
  if (depth < 1) {
    throw new RangeError(`perftDivide depth must be >= 1, got ${depth}`);
  }
  const result = new Map<string, number>();
  const moves = getLegalMoves(state, ruleset);
  for (const move of moves) {
    const next = applyMove(state, move, ruleset);
    const count = depth === 1 ? 1 : perft(next, depth - 1, ruleset);
    result.set(formatUci(move), count);
  }
  return result;
}
