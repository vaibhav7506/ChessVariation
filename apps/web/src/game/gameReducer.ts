import {
  algebraicToSquare,
  applySanMove,
  createGame,
  drawByAgreement,
  formatUci,
  getLegalMoves,
  hiddenQueenRuleset,
  MoveRejectedError,
  oppositeColor,
  pickBotSecretPawn,
  project,
  resign,
  squareToAlgebraic,
  standardRuleset,
  tryApplyMove,
  type Color,
  type FullState,
  type GameResult,
  type GameReviewReport,
  type HiddenQueenPublicVariantState,
  type HiddenQueenVariantState,
  type HiddenQueenViewerSecret,
  type Move,
  type PieceId,
  type PlayerView,
  type PromotionRole,
  type RevealEvent,
  type RevealReason,
  type ReviewedMove,
  type Square,
} from '@hidden-queen/engine';
import { buildCoachLine } from './coachLine.js';
import {
  appendPremove,
  MAX_PREMOVE_CHAIN,
  PREMOVE_CANCELLED_MESSAGE,
  PREMOVE_SET_MESSAGE,
  type Premove,
} from './premove.js';
import {
  BOT_DIFFICULTIES,
  type BotDifficultyConfig,
  type ClockConfig,
  type ClockState,
  type GameModeId,
  type OpponentType,
  type PendingPromotion,
  type PublicGameSnapshot,
  type ReviewUiState,
  type ReviewViewMode,
  type ScreenMode,
  type SetupPhase,
} from './gameTypes.js';
import { ROLE_NAME } from './pieceLabels.js';

export type ActiveFullState =
  | {
      readonly kind: 'standard';
      readonly state: FullState<undefined, undefined>;
    }
  | {
      readonly kind: 'hidden-queen';
      readonly state: FullState<
        HiddenQueenVariantState,
        HiddenQueenPublicVariantState
      >;
    };

/**
 * Internal undo entry holding the exact pre-action FullState (never exposed
 * in PublicGameSnapshot or PlayerView).
 */
interface UndoSnapshot {
  readonly activeState: ActiveFullState;
  readonly clockRemainingMs: Readonly<Record<Color, number>> | null;
}

/**
 * Authoritative local state held inside the controller module only.
 * React components consume `toPublicSnapshot(state)` which exposes ONLY `PlayerView`.
 */
export interface ControllerState {
  readonly screen: ScreenMode;
  readonly mode: GameModeId;
  readonly opponentType: OpponentType;
  readonly knowYourElo: boolean;
  readonly humanColor: Color;
  readonly botDifficulty: BotDifficultyConfig;
  readonly botThinking: boolean;
  readonly botError: string | null;
  readonly botRetryToken: number;
  readonly setupPhase: SetupPhase;
  readonly selectedSetupPawn: Square | null;
  readonly whiteSecretPick: PieceId | null;
  readonly blackSecretPick: PieceId | null;
  readonly remindMeEnabled: boolean;
  readonly peeking: boolean;
  readonly activeState: ActiveFullState;
  readonly undoStack: readonly UndoSnapshot[];
  readonly legalMoves: readonly Move[];
  readonly selectedSquare: Square | null;
  readonly focusedSquare: Square;
  readonly pendingPromotion: PendingPromotion | null;
  readonly premove: Premove | null;
  readonly premoveQueue: readonly Premove[];
  readonly premoveNotice: string | null;
  readonly drawOfferFrom: Color | null;
  readonly confirmingResign: boolean;
  readonly flipped: boolean;
  readonly clock: ClockState | null;
  readonly timeoutWinner: Color | null;
  readonly announcement: string;
  readonly sanError: string | null;
  readonly lastClockConfig: ClockConfig | null;
  readonly review: ReviewUiState;
}

export type GameAction =
  | {
      readonly type: 'start-game';
      readonly mode?: GameModeId;
      readonly opponentType?: OpponentType;
      readonly knowYourElo?: boolean;
      readonly humanColor?: Color;
      readonly botDifficulty?: BotDifficultyConfig;
      readonly clockConfig: ClockConfig | null;
    }
  | { readonly type: 'return-to-menu' }
  | { readonly type: 'select-setup-pawn'; readonly square: Square }
  | { readonly type: 'confirm-setup-pawn' }
  | { readonly type: 'advance-curtain' }
  | { readonly type: 'toggle-remind-me' }
  | { readonly type: 'set-peeking'; readonly peeking: boolean }
  | { readonly type: 'square-click'; readonly square: Square; readonly now: number }
  | { readonly type: 'attempt-move'; readonly from: Square; readonly to: Square; readonly now: number }
  | { readonly type: 'choose-promotion'; readonly role: PromotionRole; readonly now: number }
  | { readonly type: 'cancel-promotion' }
  | { readonly type: 'set-premove'; readonly premove: Premove }
  | { readonly type: 'cancel-premove' }
  | { readonly type: 'clear-premove-notice' }
  | { readonly type: 'execute-premove'; readonly now: number }
  | { readonly type: 'submit-san'; readonly san: string; readonly now: number }
  | { readonly type: 'set-bot-thinking'; readonly thinking: boolean }
  | { readonly type: 'set-bot-error'; readonly message: string | null }
  | { readonly type: 'retry-bot' }
  | { readonly type: 'apply-bot-move'; readonly uci: string; readonly now: number }
  | { readonly type: 'set-focus-square'; readonly square: Square }
  | { readonly type: 'clear-selection' }
  | { readonly type: 'flip-board' }
  | { readonly type: 'undo' }
  | { readonly type: 'request-resign' }
  | { readonly type: 'cancel-resign' }
  | { readonly type: 'confirm-resign' }
  | { readonly type: 'offer-draw' }
  | { readonly type: 'accept-draw' }
  | { readonly type: 'decline-draw' }
  | { readonly type: 'clock-tick'; readonly now: number }
  | { readonly type: 'open-review' }
  | { readonly type: 'review-started'; readonly total: number; readonly openPanel?: boolean }
  | { readonly type: 'review-progress'; readonly done: number; readonly total: number }
  | {
      readonly type: 'review-move-batch';
      readonly moves: readonly ReviewedMove[];
      readonly done: number;
      readonly total: number;
    }
  | {
      readonly type: 'review-completed';
      readonly report: GameReviewReport;
      readonly cacheHit?: boolean;
    }
  | { readonly type: 'review-failed'; readonly error: string }
  | { readonly type: 'review-cancelled' }
  | { readonly type: 'close-review' }
  | { readonly type: 'set-review-view-mode'; readonly viewMode: ReviewViewMode }
  | { readonly type: 'toggle-review-best-move' }
  | { readonly type: 'select-review-ply'; readonly ply: number | null };

const EMPTY_REVIEW: ReviewUiState = {
  open: false,
  status: 'idle',
  viewMode: 'summary',
  progress: null,
  streamedMoves: [],
  report: null,
  cacheHit: false,
  error: null,
  selectedPly: null,
  showBestMove: false,
};

const DEFAULT_BOT_DIFFICULTY: BotDifficultyConfig =
  BOT_DIFFICULTIES[1] ?? {
    id: 'medium',
    label: 'Medium (depth 5)',
    maxDepth: 5,
    timeLimitMs: 700,
    sampleCount: 4,
  };

function colorLabel(color: Color): string {
  return color === 'w' ? 'White' : 'Black';
}

export function describeRevealReason(reason: RevealReason): string {
  switch (reason) {
    case 'queen-move':
      return 'queen move';
    case 'check':
      return 'gave check';
    case 'king-safety':
      return 'stopped illegal move';
    case 'promotion':
      return 'promotion';
    case 'captured':
      return 'captured';
  }
}

export function describeResult(
  status: GameResult,
  timeoutWinner: Color | null,
): string {
  if (timeoutWinner !== null) {
    return `${colorLabel(timeoutWinner)} wins on time.`;
  }
  switch (status.status) {
    case 'checkmate':
      return `Checkmate. ${colorLabel(status.winner)} wins.`;
    case 'resigned':
      return `${colorLabel(oppositeColor(status.winner))} resigned. ${colorLabel(status.winner)} wins.`;
    case 'draw':
      switch (status.reason) {
        case 'stalemate':
          return 'Draw by stalemate.';
        case 'fifty-move':
          return 'Draw by fifty-move rule.';
        case 'threefold-repetition':
          return 'Draw by threefold repetition.';
        case 'insufficient-material':
          return 'Draw by insufficient material.';
        case 'agreement':
          return 'Draw by agreement.';
        default: {
          const exhaustive: never = status.reason;
          return String(exhaustive);
        }
      }
    case 'ongoing':
      return '';
  }
}

export function getBaseState(active: ActiveFullState): FullState {
  if (active.kind === 'standard') {
    return active.state;
  }
  return active.state;
}

function getLegalForActive(active: ActiveFullState): readonly Move[] {
  if (active.kind === 'standard') {
    return getLegalMoves(active.state, standardRuleset);
  }
  return getLegalMoves(active.state, hiddenQueenRuleset);
}

function applySanToActive(active: ActiveFullState, san: string): ActiveFullState {
  if (active.kind === 'standard') {
    return {
      kind: 'standard',
      state: applySanMove(active.state, san, standardRuleset),
    };
  }
  return {
    kind: 'hidden-queen',
    state: applySanMove(active.state, san, hiddenQueenRuleset),
  };
}

function resignActive(active: ActiveFullState, color: Color): ActiveFullState {
  if (active.kind === 'standard') {
    return { kind: 'standard', state: resign(active.state, color) };
  }
  return { kind: 'hidden-queen', state: resign(active.state, color) };
}

function drawActive(active: ActiveFullState): ActiveFullState {
  if (active.kind === 'standard') {
    return { kind: 'standard', state: drawByAgreement(active.state) };
  }
  return { kind: 'hidden-queen', state: drawByAgreement(active.state) };
}

function getRevealEvents(active: ActiveFullState): readonly RevealEvent[] {
  if (active.kind === 'hidden-queen') {
    return active.state.publicVariantState.revealEvents;
  }
  return [];
}

function describeMove(
  prevActive: ActiveFullState,
  nextActive: ActiveFullState,
  move: Move,
): string {
  const prevState = getBaseState(prevActive);
  const nextState = getBaseState(nextActive);
  const mover = colorLabel(prevState.turn);
  const record = nextState.history[nextState.history.length - 1];
  const from = squareToAlgebraic(move.from);
  const to = squareToAlgebraic(move.to);
  const pieceName = ROLE_NAME[move.pieceRole];
  const captureText =
    move.capturedRole !== undefined ? ` captures ${ROLE_NAME[move.capturedRole]}` : '';
  const promoText =
    move.promotion !== undefined ? `, promotes to ${ROLE_NAME[move.promotion]}` : '';
  const sanText = record !== undefined ? ` (${record.san})` : '';

  const prevReveals = getRevealEvents(prevActive);
  const nextReveals = getRevealEvents(nextActive);
  const newReveals = nextReveals.slice(prevReveals.length);
  const revealText =
    newReveals.length > 0
      ? ' ' +
        newReveals
          .map(
            (ev) =>
              `${colorLabel(ev.color)} Queen revealed (${describeRevealReason(ev.reason)})!`,
          )
          .join(' ')
      : '';

  if (nextState.status.status !== 'ongoing') {
    return `${mover} ${pieceName} ${from} to ${to}${captureText}${promoText}${sanText}.${revealText} ${describeResult(nextState.status, null)}`;
  }
  const checkText =
    record?.san.endsWith('+') === true
      ? ` ${colorLabel(nextState.turn)} is in check.`
      : '';
  return `${mover} ${pieceName} ${from} to ${to}${captureText}${promoText}${sanText}.${revealText}${checkText}`;
}

function createInitialClock(config: ClockConfig | null): ClockState | null {
  if (config === null) {
    return null;
  }
  return {
    config,
    remainingMs: { w: config.baseMs, b: config.baseMs },
    running: false,
    lastTickAt: null,
  };
}

export function createInitialControllerState(): ControllerState {
  const std = createGame(standardRuleset);
  return {
    screen: 'mode-select',
    mode: 'standard',
    opponentType: 'human',
    knowYourElo: false,
    humanColor: 'w',
    botDifficulty: DEFAULT_BOT_DIFFICULTY,
    botThinking: false,
    botError: null,
    botRetryToken: 0,
    setupPhase: 'active',
    selectedSetupPawn: null,
    whiteSecretPick: null,
    blackSecretPick: null,
    remindMeEnabled: false,
    peeking: false,
    activeState: { kind: 'standard', state: std },
    undoStack: [],
    legalMoves: getLegalMoves(std, standardRuleset),
    selectedSquare: null,
    focusedSquare: algebraicToSquare('e2'),
    pendingPromotion: null,
    premove: null,
    premoveQueue: [],
    premoveNotice: null,
    drawOfferFrom: null,
    confirmingResign: false,
    flipped: false,
    clock: null,
    timeoutWinner: null,
    announcement: '',
    sanError: null,
    lastClockConfig: null,
    review: EMPTY_REVIEW,
  };
}

function isGameFinished(state: ControllerState): boolean {
  return (
    state.timeoutWinner !== null ||
    getBaseState(state.activeState).status.status !== 'ongoing'
  );
}

function isHumanTurn(state: ControllerState): boolean {
  if (state.opponentType !== 'bot') {
    return true;
  }
  return getBaseState(state.activeState).turn === state.humanColor;
}

function isInteractivePlay(state: ControllerState): boolean {
  return (
    state.setupPhase === 'active' &&
    !isGameFinished(state) &&
    !state.botThinking &&
    !state.review.open
  );
}

function advanceClockOnMove(
  clock: ClockState | null,
  mover: Color,
  gameOngoing: boolean,
  now: number,
): ClockState | null {
  if (clock === null) {
    return null;
  }
  let moverMs = clock.remainingMs[mover];
  if (clock.running && clock.lastTickAt !== null) {
    moverMs = Math.max(0, moverMs - Math.max(0, now - clock.lastTickAt));
  }
  moverMs += clock.config.incrementMs;
  const remainingMs: Record<Color, number> = {
    w: mover === 'w' ? moverMs : clock.remainingMs.w,
    b: mover === 'b' ? moverMs : clock.remainingMs.b,
  };
  return {
    config: clock.config,
    remainingMs,
    running: gameOngoing,
    lastTickAt: gameOngoing ? now : null,
  };
}

function captureUndoSnapshot(state: ControllerState): UndoSnapshot {
  return {
    activeState: state.activeState,
    clockRemainingMs: state.clock ? { ...state.clock.remainingMs } : null,
  };
}

function commitMove(
  state: ControllerState,
  move: Move,
  now: number,
): ControllerState {
  const prevActive = state.activeState;
  const prevBase = getBaseState(prevActive);
  const applied =
    prevActive.kind === 'standard'
      ? (() => {
          const r = tryApplyMove(prevActive.state, move, standardRuleset);
          return r.ok
            ? { ok: true as const, active: { kind: 'standard' as const, state: r.state } }
            : { ok: false as const, active: { kind: 'standard' as const, state: r.state }, message: r.message, reason: r.reason };
        })()
      : (() => {
          const r = tryApplyMove(prevActive.state, move, hiddenQueenRuleset);
          return r.ok
            ? { ok: true as const, active: { kind: 'hidden-queen' as const, state: r.state } }
            : { ok: false as const, active: { kind: 'hidden-queen' as const, state: r.state }, message: r.message, reason: r.reason };
        })();

  if (!applied.ok) {
    const rejBase = getBaseState(applied.active);
    const isNowOver = rejBase.status.status !== 'ongoing';
    return {
      ...state,
      activeState: applied.active,
      legalMoves: getLegalForActive(applied.active),
      selectedSquare: null,
      pendingPromotion: null,
      botThinking: false,
      botRetryToken: isNowOver ? state.botRetryToken : state.botRetryToken + 1,
      peeking: false,
      drawOfferFrom: isNowOver ? null : state.drawOfferFrom,
      confirmingResign: isNowOver ? false : state.confirmingResign,
      premove: isNowOver ? null : state.premove,
      premoveQueue: isNowOver ? [] : state.premoveQueue,
      clock:
        isNowOver && state.clock
          ? { ...state.clock, running: false, lastTickAt: null }
          : state.clock,
      announcement: isNowOver
        ? `${describeResult(rejBase.status, null)} ${applied.message}`
        : applied.message,
      sanError: isNowOver ? null : applied.message,
    };
  }

  const nextActive = applied.active;
  const nextBase = getBaseState(nextActive);
  const nextLegal = getLegalForActive(nextActive);
  const nextClock = advanceClockOnMove(
    state.clock,
    prevBase.turn,
    nextBase.status.status === 'ongoing',
    now,
  );
  return {
    ...state,
    activeState: nextActive,
    undoStack: [...state.undoStack, captureUndoSnapshot(state)],
    legalMoves: nextLegal,
    selectedSquare: null,
    focusedSquare: move.to,
    pendingPromotion: null,
    botThinking: false,
    botError: null,
    peeking: false,
    drawOfferFrom: null,
    confirmingResign: false,
    clock: nextClock,
    announcement: describeMove(prevActive, nextActive, move),
    sanError: null,
  };
}

function handleAttemptMove(
  state: ControllerState,
  from: Square,
  to: Square,
  now: number,
): ControllerState {
  if (!isInteractivePlay(state) || !isHumanTurn(state)) {
    return state;
  }
  const board = getBaseState(state.activeState).board;
  const turn = getBaseState(state.activeState).turn;
  const matching = state.legalMoves.filter((m) => m.from === from && m.to === to);
  if (matching.length === 0) {
    const piece = board[to];
    if (piece?.color === turn) {
      return { ...state, selectedSquare: to, focusedSquare: to, sanError: null };
    }
    return { ...state, selectedSquare: null, sanError: null };
  }
  if (matching.length > 1 && matching.some((m) => m.kind === 'promotion')) {
    return {
      ...state,
      selectedSquare: from,
      pendingPromotion: { from, to },
      sanError: null,
    };
  }
  const move = matching[0];
  if (move === undefined) {
    return state;
  }
  return commitMove(state, move, now);
}

export function gameReducer(
  state: ControllerState,
  action: GameAction,
): ControllerState {
  switch (action.type) {
    case 'start-game': {
      const mode = action.mode ?? state.mode;
      const opponentType = action.opponentType ?? state.opponentType;
      const knowYourElo = action.knowYourElo ?? false;
      const humanColor = action.humanColor ?? state.humanColor;
      const botDifficulty = action.botDifficulty ?? state.botDifficulty;
      const baseStd = createGame(standardRuleset);
      const initialFlipped = opponentType === 'bot' && humanColor === 'b';

      if (mode === 'hidden-queen') {
        const botWhitePick =
          opponentType === 'bot' && humanColor === 'b'
            ? pickBotSecretPawn(baseStd.board, 'w')
            : null;
        return {
          screen: 'playing',
          mode: 'hidden-queen',
          opponentType,
          knowYourElo: false,
          humanColor,
          botDifficulty,
          botThinking: false,
          botError: null,
          botRetryToken: 0,
          setupPhase: botWhitePick !== null ? 'pick-black' : 'pick-white',
          selectedSetupPawn: null,
          whiteSecretPick: botWhitePick,
          blackSecretPick: null,
          remindMeEnabled: false,
          peeking: false,
          activeState: { kind: 'standard', state: baseStd },
          undoStack: [],
          legalMoves: [],
          selectedSquare: null,
          focusedSquare: algebraicToSquare(botWhitePick !== null ? 'e7' : 'e2'),
          pendingPromotion: null,
          premove: null,
          premoveQueue: [],
          premoveNotice: null,
          drawOfferFrom: null,
          confirmingResign: false,
          flipped: initialFlipped,
          clock: createInitialClock(action.clockConfig),
          timeoutWinner: null,
          announcement:
            botWhitePick !== null
              ? 'Hidden Queen vs Bot. Black, secretly choose one of your pawns.'
              : 'Hidden Queen setup. White, secretly choose one of your pawns.',
          sanError: null,
          lastClockConfig: action.clockConfig,
          review: EMPTY_REVIEW,
        };
      }
      return {
        screen: 'playing',
        mode: 'standard',
        opponentType,
        knowYourElo,
        humanColor,
        botDifficulty,
        botThinking: false,
        botError: null,
        botRetryToken: 0,
        setupPhase: 'active',
        selectedSetupPawn: null,
        whiteSecretPick: null,
        blackSecretPick: null,
        remindMeEnabled: false,
        peeking: false,
        activeState: { kind: 'standard', state: baseStd },
        undoStack: [],
        legalMoves: getLegalMoves(baseStd, standardRuleset),
        selectedSquare: null,
        focusedSquare: algebraicToSquare('e2'),
        pendingPromotion: null,
        premove: null,
        premoveQueue: [],
        premoveNotice: null,
        drawOfferFrom: null,
        confirmingResign: false,
        flipped: initialFlipped,
        clock: createInitialClock(action.clockConfig),
        timeoutWinner: null,
        announcement:
          opponentType === 'bot'
            ? `New Standard game vs Bot (${botDifficulty.label}).`
            : 'New standard chess game started. White to move.',
        sanError: null,
        lastClockConfig: action.clockConfig,
        review: EMPTY_REVIEW,
      };
    }

    case 'return-to-menu':
      return {
        ...state,
        screen: 'mode-select',
        pendingPromotion: null,
        premove: null,
        premoveQueue: [],
        premoveNotice: null,
        confirmingResign: false,
        peeking: false,
        botThinking: false,
        sanError: null,
        review: EMPTY_REVIEW,
      };

    case 'select-setup-pawn': {
      if (state.setupPhase !== 'pick-white' && state.setupPhase !== 'pick-black') {
        return state;
      }
      const pickerColor: Color = state.setupPhase === 'pick-white' ? 'w' : 'b';
      const piece = getBaseState(state.activeState).board[action.square];
      if (piece?.color !== pickerColor || piece.role !== 'p') {
        return state;
      }
      return {
        ...state,
        selectedSetupPawn: action.square,
        focusedSquare: action.square,
      };
    }

    case 'confirm-setup-pawn': {
      if (state.selectedSetupPawn === null) {
        return state;
      }
      const board = getBaseState(state.activeState).board;
      const piece = board[state.selectedSetupPawn];
      if (piece === null || piece === undefined || piece.role !== 'p') {
        return state;
      }
      if (state.setupPhase === 'pick-white' && piece.color === 'w') {
        if (state.opponentType === 'bot') {
          const botBlackPick = pickBotSecretPawn(board, 'b');
          const hqState = createGame(hiddenQueenRuleset, {
            setupConfig: {
              whiteSecretPieceId: piece.id,
              blackSecretPieceId: botBlackPick,
            },
          });
          return {
            ...state,
            whiteSecretPick: piece.id,
            blackSecretPick: botBlackPick,
            selectedSetupPawn: null,
            setupPhase: 'active',
            activeState: { kind: 'hidden-queen', state: hqState },
            legalMoves: getLegalMoves(hqState, hiddenQueenRuleset),
            announcement: 'Bot has chosen its secret pawn. Game started — White to move.',
          };
        }
        return {
          ...state,
          whiteSecretPick: piece.id,
          selectedSetupPawn: null,
          setupPhase: 'curtain-to-black',
          announcement: 'White has chosen. Pass the device to Black.',
        };
      }
      if (
        state.setupPhase === 'pick-black' &&
        piece.color === 'b' &&
        state.whiteSecretPick !== null
      ) {
        const hqState = createGame(hiddenQueenRuleset, {
          setupConfig: {
            whiteSecretPieceId: state.whiteSecretPick,
            blackSecretPieceId: piece.id,
          },
        });
        return {
          ...state,
          blackSecretPick: piece.id,
          selectedSetupPawn: null,
          setupPhase: state.opponentType === 'bot' ? 'active' : 'curtain-to-white',
          activeState: { kind: 'hidden-queen', state: hqState },
          legalMoves: getLegalMoves(hqState, hiddenQueenRuleset),
          announcement:
            state.opponentType === 'bot'
              ? 'Hidden Queen game started. Bot (White) to move.'
              : 'Both players have chosen. Pass the device to White to begin.',
        };
      }
      return state;
    }

    case 'advance-curtain': {
      if (state.setupPhase === 'curtain-to-black') {
        return {
          ...state,
          setupPhase: 'pick-black',
          selectedSetupPawn: null,
          focusedSquare: algebraicToSquare('e7'),
          announcement: 'Black, secretly choose one of your pawns.',
        };
      }
      if (state.setupPhase === 'curtain-to-white') {
        return {
          ...state,
          setupPhase: 'active',
          focusedSquare: algebraicToSquare('e2'),
          announcement: 'Hidden Queen game started. White to move.',
        };
      }
      return state;
    }

    case 'toggle-remind-me': {
      if (state.mode !== 'hidden-queen' || state.setupPhase !== 'active') {
        return state;
      }
      return {
        ...state,
        remindMeEnabled: !state.remindMeEnabled,
        peeking: false,
      };
    }

    case 'set-peeking': {
      if (
        !state.remindMeEnabled ||
        state.mode !== 'hidden-queen' ||
        state.setupPhase !== 'active'
      ) {
        return state;
      }
      return { ...state, peeking: action.peeking };
    }

    case 'square-click': {
      if (state.setupPhase === 'pick-white' || state.setupPhase === 'pick-black') {
        const pickerColor: Color = state.setupPhase === 'pick-white' ? 'w' : 'b';
        const piece = getBaseState(state.activeState).board[action.square];
        if (piece?.color === pickerColor && piece.role === 'p') {
          return {
            ...state,
            selectedSetupPawn: action.square,
            focusedSquare: action.square,
          };
        }
        return { ...state, focusedSquare: action.square };
      }
      if (
        !isInteractivePlay(state) ||
        !isHumanTurn(state) ||
        state.pendingPromotion !== null
      ) {
        return state;
      }
      const { square, now } = action;
      const base = getBaseState(state.activeState);
      if (state.selectedSquare === null) {
        const piece = base.board[square];
        if (piece?.color === base.turn) {
          return { ...state, selectedSquare: square, focusedSquare: square };
        }
        return { ...state, focusedSquare: square };
      }
      if (state.selectedSquare === square) {
        return { ...state, selectedSquare: null, focusedSquare: square };
      }
      return handleAttemptMove(state, state.selectedSquare, square, now);
    }

    case 'attempt-move':
      if (state.pendingPromotion !== null) {
        return state;
      }
      return handleAttemptMove(state, action.from, action.to, action.now);

    case 'choose-promotion': {
      if (state.pendingPromotion === null || !isInteractivePlay(state)) {
        return state;
      }
      const { from, to } = state.pendingPromotion;
      const move = state.legalMoves.find(
        (m) => m.from === from && m.to === to && m.promotion === action.role,
      );
      if (move === undefined) {
        return { ...state, pendingPromotion: null };
      }
      return commitMove(state, move, action.now);
    }

    case 'cancel-promotion':
      return { ...state, pendingPromotion: null };

    case 'set-premove': {
      if (
        state.opponentType !== 'bot' ||
        state.setupPhase !== 'active' ||
        isGameFinished(state) ||
        state.review.open ||
        isHumanTurn(state)
      ) {
        return state;
      }
      if (state.premoveQueue.length >= MAX_PREMOVE_CHAIN) {
        return state;
      }
      const nextQueue = appendPremove(state.premoveQueue, action.premove);
      return {
        ...state,
        premove: nextQueue[0] ?? null,
        premoveQueue: nextQueue,
        premoveNotice: null,
        selectedSquare: null,
        pendingPromotion: null,
        announcement:
          nextQueue.length > 1
            ? `${PREMOVE_SET_MESSAGE} (${nextQueue.length}/${MAX_PREMOVE_CHAIN})`
            : PREMOVE_SET_MESSAGE,
      };
    }

    case 'cancel-premove':
      if (state.premoveQueue.length === 0 && state.premove === null) {
        return state;
      }
      return {
        ...state,
        premove: null,
        premoveQueue: [],
        selectedSquare: null,
        announcement: PREMOVE_CANCELLED_MESSAGE,
      };

    case 'clear-premove-notice':
      return { ...state, premoveNotice: null };

    case 'execute-premove': {
      const queue = state.premoveQueue.length > 0
        ? state.premoveQueue
        : state.premove !== null
          ? [state.premove]
          : [];
      const pm = queue[0] ?? null;
      if (pm === null) {
        return state;
      }
      if (
        state.opponentType !== 'bot' ||
        state.setupPhase !== 'active' ||
        isGameFinished(state) ||
        state.review.open ||
        !isHumanTurn(state)
      ) {
        return { ...state, premove: null, premoveQueue: [] };
      }

      const moveInput =
        pm.promotion !== undefined
          ? { from: pm.from, to: pm.to, promotion: pm.promotion }
          : { from: pm.from, to: pm.to };

      // Check legality strictly WITHOUT applying any hidden-queen reveal mutation.
      const applied =
        state.activeState.kind === 'standard'
          ? (() => {
              const r = tryApplyMove(state.activeState.state, moveInput, standardRuleset);
              return r.ok
                ? { ok: true as const, active: { kind: 'standard' as const, state: r.state } }
                : { ok: false as const };
            })()
          : (() => {
              const r = tryApplyMove(state.activeState.state, moveInput, hiddenQueenRuleset);
              return r.ok
                ? { ok: true as const, active: { kind: 'hidden-queen' as const, state: r.state } }
                : { ok: false as const };
            })();

      if (!applied.ok) {
        // Silent cancel of the ENTIRE remaining chain: zero visible toast, identical
        // aria-live message regardless of WHY it was illegal. Never reveals!
        return {
          ...state,
          premove: null,
          premoveQueue: [],
          premoveNotice: null,
          selectedSquare: null,
          pendingPromotion: null,
          announcement: PREMOVE_CANCELLED_MESSAGE,
        };
      }

      const remaining = queue.slice(1);
      const prevActive = state.activeState;
      const prevBase = getBaseState(prevActive);
      const nextBase = getBaseState(applied.active);
      const isNowOver = nextBase.status.status !== 'ongoing';
      const nextQueue = isNowOver ? [] : remaining;
      const lastRec = nextBase.history[nextBase.history.length - 1];
      const nextClock = advanceClockOnMove(
        state.clock,
        prevBase.turn,
        !isNowOver,
        action.now,
      );
      return {
        ...state,
        activeState: applied.active,
        undoStack: [...state.undoStack, captureUndoSnapshot(state)],
        legalMoves: getLegalForActive(applied.active),
        selectedSquare: null,
        focusedSquare: lastRec?.move.to ?? pm.to,
        pendingPromotion: null,
        premove: nextQueue[0] ?? null,
        premoveQueue: nextQueue,
        premoveNotice: null,
        peeking: false,
        drawOfferFrom: null,
        confirmingResign: false,
        clock: nextClock,
        announcement:
          lastRec !== undefined
            ? describeMove(prevActive, applied.active, lastRec.move)
            : 'Move played.',
        sanError: null,
      };
    }

    case 'submit-san': {
      if (!isInteractivePlay(state) || !isHumanTurn(state)) {
        return state;
      }
      const trimmed = action.san.trim();
      if (trimmed.length === 0) {
        return {
          ...state,
          sanError: 'Enter a move in algebraic notation (e.g. e4, Nf3).',
        };
      }
      try {
        const prevActive = state.activeState;
        const prevBase = getBaseState(prevActive);
        const nextActive = applySanToActive(prevActive, trimmed);
        const nextBase = getBaseState(nextActive);
        const lastRec = nextBase.history[nextBase.history.length - 1];
        if (lastRec === undefined) {
          return state;
        }
        const nextClock = advanceClockOnMove(
          state.clock,
          prevBase.turn,
          nextBase.status.status === 'ongoing',
          action.now,
        );
        return {
          ...state,
          activeState: nextActive,
          undoStack: [...state.undoStack, captureUndoSnapshot(state)],
          legalMoves: getLegalForActive(nextActive),
          selectedSquare: null,
          focusedSquare: lastRec.move.to,
          pendingPromotion: null,
          peeking: false,
          drawOfferFrom: null,
          confirmingResign: false,
          clock: nextClock,
          announcement: describeMove(prevActive, nextActive, lastRec.move),
          sanError: null,
        };
      } catch (err) {
        if (err instanceof MoveRejectedError && state.activeState.kind === 'hidden-queen') {
          const revealedActive: ActiveFullState = {
            kind: 'hidden-queen',
            state: err.nextState as FullState<
              HiddenQueenVariantState,
              HiddenQueenPublicVariantState
            >,
          };
          const rejBase = getBaseState(revealedActive);
          const isNowOver = rejBase.status.status !== 'ongoing';
          return {
            ...state,
            activeState: revealedActive,
            legalMoves: getLegalForActive(revealedActive),
            selectedSquare: null,
            pendingPromotion: null,
            botThinking: false,
            peeking: false,
            drawOfferFrom: isNowOver ? null : state.drawOfferFrom,
            confirmingResign: isNowOver ? false : state.confirmingResign,
            premove: isNowOver ? null : state.premove,
      premoveQueue: isNowOver ? [] : state.premoveQueue,
            clock:
              isNowOver && state.clock
                ? { ...state.clock, running: false, lastTickAt: null }
                : state.clock,
            announcement: isNowOver
              ? `${describeResult(rejBase.status, null)} ${err.message}`
              : err.message,
            sanError: isNowOver ? null : err.message,
          };
        }
        const message = err instanceof Error ? err.message : 'Invalid move';
        return { ...state, sanError: message };
      }
    }

    case 'set-bot-thinking':
      return { ...state, botThinking: action.thinking };

    case 'set-bot-error':
      return { ...state, botThinking: false, botError: action.message };

    case 'retry-bot':
      if (
        state.opponentType !== 'bot' ||
        state.setupPhase !== 'active' ||
        isGameFinished(state)
      ) {
        return state;
      }
      return {
        ...state,
        botError: null,
        botRetryToken: state.botRetryToken + 1,
      };

    case 'apply-bot-move': {
      if (isGameFinished(state) || state.setupPhase !== 'active') {
        return { ...state, botThinking: false };
      }
      const move = state.legalMoves.find((m) => formatUci(m) === action.uci);
      if (move === undefined) {
        return {
          ...state,
          botThinking: false,
          botError: `Bot returned invalid move "${action.uci}".`,
        };
      }
      const afterBot = commitMove(state, move, action.now);
      // ATOMIC: execute any queued premove in the exact same reducer transition
      // so React renders once with zero intermediate "your turn" flicker frame.
      if (
        afterBot.premove !== null &&
        !isGameFinished(afterBot) &&
        isHumanTurn(afterBot) &&
        !afterBot.review.open
      ) {
        return gameReducer(afterBot, { type: 'execute-premove', now: action.now });
      }
      return afterBot;
    }

    case 'set-focus-square':
      return { ...state, focusedSquare: action.square };

    case 'clear-selection':
      return { ...state, selectedSquare: null, pendingPromotion: null };

    case 'flip-board':
      return { ...state, flipped: !state.flipped };

    case 'undo': {
      if (state.setupPhase !== 'active' || state.undoStack.length === 0) {
        return state;
      }
      const curTurn = getBaseState(state.activeState).turn;
      // In vs-bot games, step back 2 plies when it is the human's turn after the
      // bot replied so the player gets their own move back instead of handing it
      // straight back to the bot.
      const popCount =
        state.opponentType === 'bot' &&
        !isGameFinished(state) &&
        curTurn === state.humanColor &&
        state.undoStack.length >= 2
          ? 2
          : 1;
      const targetIdx = Math.max(0, state.undoStack.length - popCount);
      const snap = state.undoStack[targetIdx];
      if (snap === undefined) {
        return state;
      }
      const restoredBase = getBaseState(snap.activeState);
      const restoredClock: ClockState | null =
        state.clock !== null && snap.clockRemainingMs !== null
          ? {
              config: state.clock.config,
              remainingMs: { ...snap.clockRemainingMs },
              running: restoredBase.history.length > 0 && restoredBase.status.status === 'ongoing',
              lastTickAt:
                restoredBase.history.length > 0 && restoredBase.status.status === 'ongoing'
                  ? Date.now()
                  : null,
            }
          : state.clock;

      return {
        ...state,
        activeState: snap.activeState,
        undoStack: state.undoStack.slice(0, targetIdx),
        legalMoves: getLegalForActive(snap.activeState),
        selectedSquare: null,
        pendingPromotion: null,
        premove: null,
        premoveQueue: [],
        premoveNotice: null,
        botThinking: false,
        botError: null,
        botRetryToken: state.botRetryToken + 1,
        peeking: false,
        drawOfferFrom: null,
        confirmingResign: false,
        timeoutWinner: null,
        sanError: null,
        clock: restoredClock,
        review: EMPTY_REVIEW,
        announcement: `Move undone. ${colorLabel(restoredBase.turn)} to move.`,
      };
    }

    case 'request-resign':
      if (state.setupPhase !== 'active' || isGameFinished(state)) {
        return state;
      }
      return { ...state, confirmingResign: true, drawOfferFrom: null };

    case 'cancel-resign':
      return { ...state, confirmingResign: false };

    case 'confirm-resign': {
      if (state.setupPhase !== 'active' || isGameFinished(state)) {
        return state;
      }
      const resignColor =
        state.opponentType === 'bot'
          ? state.humanColor
          : getBaseState(state.activeState).turn;
      const nextActive = resignActive(state.activeState, resignColor);
      const nextBase = getBaseState(nextActive);
      return {
        ...state,
        activeState: nextActive,
        undoStack: [...state.undoStack, captureUndoSnapshot(state)],
        legalMoves: [],
        selectedSquare: null,
        pendingPromotion: null,
        premove: null,
        premoveQueue: [],
        premoveNotice: null,
        confirmingResign: false,
        botThinking: false,
        peeking: false,
        drawOfferFrom: null,
        clock: state.clock ? { ...state.clock, running: false, lastTickAt: null } : null,
        announcement: describeResult(nextBase.status, null),
      };
    }

    case 'offer-draw': {
      if (!isInteractivePlay(state)) {
        return state;
      }
      const offerer = getBaseState(state.activeState).turn;
      return {
        ...state,
        drawOfferFrom: offerer,
        confirmingResign: false,
        announcement: `${colorLabel(offerer)} offered a draw.`,
      };
    }

    case 'accept-draw': {
      if (!isInteractivePlay(state) || state.drawOfferFrom === null) {
        return state;
      }
      const nextActive = drawActive(state.activeState);
      const nextBase = getBaseState(nextActive);
      return {
        ...state,
        activeState: nextActive,
        undoStack: [...state.undoStack, captureUndoSnapshot(state)],
        legalMoves: [],
        selectedSquare: null,
        pendingPromotion: null,
        premove: null,
        premoveQueue: [],
        premoveNotice: null,
        drawOfferFrom: null,
        confirmingResign: false,
        botThinking: false,
        peeking: false,
        clock: state.clock ? { ...state.clock, running: false, lastTickAt: null } : null,
        announcement: describeResult(nextBase.status, null),
      };
    }

    case 'decline-draw':
      return {
        ...state,
        drawOfferFrom: null,
        announcement: 'Draw offer declined.',
      };

    case 'clock-tick': {
      if (
        state.clock === null ||
        !state.clock.running ||
        state.clock.lastTickAt === null ||
        state.setupPhase !== 'active' ||
        isGameFinished(state)
      ) {
        return state;
      }
      const elapsed = Math.max(0, action.now - state.clock.lastTickAt);
      if (elapsed <= 0) {
        return state;
      }
      const turn = getBaseState(state.activeState).turn;
      const nextRemaining = Math.max(0, state.clock.remainingMs[turn] - elapsed);
      const remainingMs: Record<Color, number> = {
        w: turn === 'w' ? nextRemaining : state.clock.remainingMs.w,
        b: turn === 'b' ? nextRemaining : state.clock.remainingMs.b,
      };
      if (nextRemaining === 0) {
        const winner = oppositeColor(turn);
        return {
          ...state,
          legalMoves: [],
          selectedSquare: null,
          pendingPromotion: null,
          drawOfferFrom: null,
          confirmingResign: false,
          botThinking: false,
          peeking: false,
          timeoutWinner: winner,
          clock: { ...state.clock, remainingMs, running: false, lastTickAt: null },
          announcement: describeResult(getBaseState(state.activeState).status, winner),
        };
      }
      return {
        ...state,
        clock: { ...state.clock, remainingMs, lastTickAt: action.now },
      };
    }

    case 'open-review':
      return {
        ...state,
        premove: null,
        premoveQueue: [],
        premoveNotice: null,
        review: {
          ...state.review,
          open: true,
          viewMode: 'summary',
          showBestMove: false,
        },
      };

    case 'review-started':
      return {
        ...state,
        review: {
          open: action.openPanel ?? true,
          status: 'running',
          viewMode: 'summary',
          progress: { done: 0, total: action.total },
          streamedMoves: [],
          report: null,
          cacheHit: false,
          error: null,
          selectedPly: null,
          showBestMove: false,
        },
      };

    case 'review-progress':
      return {
        ...state,
        review: {
          ...state.review,
          progress: { done: action.done, total: action.total },
        },
      };

    case 'review-move-batch': {
      const merged = new Map<number, ReviewedMove>();
      for (const m of state.review.streamedMoves) {
        merged.set(m.ply, m);
      }
      for (const m of action.moves) {
        merged.set(m.ply, m);
      }
      const nextMoves = Array.from(merged.values()).sort((a, b) => a.ply - b.ply);
      return {
        ...state,
        review: {
          ...state.review,
          streamedMoves: nextMoves,
          progress: { done: action.done, total: action.total },
        },
      };
    }

    case 'review-completed':
      return {
        ...state,
        review: {
          open: state.review.open,
          status: 'done',
          viewMode: 'summary',
          progress: null,
          streamedMoves: action.report.moves,
          report: action.report,
          cacheHit: action.cacheHit ?? false,
          error: null,
          selectedPly:
            state.review.selectedPly !== null &&
            state.review.selectedPly <= action.report.moves.length
              ? state.review.selectedPly
              : action.report.moves.length > 0
                ? action.report.moves.length
                : null,
          showBestMove: false,
        },
      };

    case 'review-failed':
      return {
        ...state,
        review: {
          ...state.review,
          open: true,
          status: 'error',
          progress: null,
          error: action.error,
        },
      };

    case 'review-cancelled':
      return {
        ...state,
        review: {
          ...EMPTY_REVIEW,
        },
      };

    case 'close-review':
      return {
        ...state,
        review: {
          ...state.review,
          open: false,
          selectedPly: null,
          showBestMove: false,
        },
      };

    case 'set-review-view-mode':
      return {
        ...state,
        review: {
          ...state.review,
          viewMode: action.viewMode,
        },
      };

    case 'toggle-review-best-move':
      return {
        ...state,
        review: {
          ...state.review,
          showBestMove: !state.review.showBestMove,
        },
      };

    case 'select-review-ply': {
      const moves = state.review.report?.moves ?? state.review.streamedMoves;
      const picked =
        action.ply !== null
          ? moves.find((m) => m.ply === action.ply)
          : undefined;
      return {
        ...state,
        announcement:
          picked !== undefined
            ? `Ply ${picked.ply}: ${buildCoachLine(picked)}`
            : state.announcement,
        review: {
          ...state.review,
          selectedPly: action.ply,
          showBestMove: false,
        },
      };
    }
  }
}

/**
 * Projects the controller's internal FullState into a UI-safe snapshot.
 * Downstream components NEVER receive FullState or opponent unrevealed secrets.
 */
export function toPublicSnapshot(state: ControllerState): PublicGameSnapshot {
  const viewer =
    state.setupPhase !== 'active'
      ? 'spectator'
      : state.opponentType === 'bot'
        ? state.humanColor
        : getBaseState(state.activeState).turn;

  let view: PlayerView<
    HiddenQueenPublicVariantState | undefined,
    HiddenQueenViewerSecret | undefined
  >;
  if (state.activeState.kind === 'hidden-queen') {
    view = project(state.activeState.state, viewer, hiddenQueenRuleset);
  } else {
    view = project(state.activeState.state, viewer, standardRuleset);
  }

  const revealEvents = getRevealEvents(state.activeState);
  const lastEvent = revealEvents[revealEvents.length - 1] ?? null;
  const lastPly = view.moveCount;
  const latestRevealEvent =
    lastEvent !== null && lastEvent.ply === lastPly ? lastEvent : null;

  return {
    screen: state.screen,
    mode: state.mode,
    opponentType: state.opponentType,
    knowYourElo: state.knowYourElo,
    humanColor: state.humanColor,
    botDifficulty: state.botDifficulty,
    botThinking: state.botThinking,
    botError: state.botError,
    setupPhase: state.setupPhase,
    selectedSetupPawn: state.selectedSetupPawn,
    remindMeEnabled: state.remindMeEnabled,
    peeking: state.peeking,
    revealEvents,
    latestRevealEvent,
    view,
    legalMoves:
      state.timeoutWinner !== null ||
      state.setupPhase !== 'active' ||
      state.review.open
        ? []
        : state.legalMoves,
    selectedSquare: state.selectedSquare,
    focusedSquare: state.focusedSquare,
    pendingPromotion: state.pendingPromotion,
    premove:
      state.timeoutWinner !== null ||
      state.setupPhase !== 'active' ||
      state.review.open ||
      getBaseState(state.activeState).status.status !== 'ongoing'
        ? null
        : state.premove,
    premoveQueue:
      state.timeoutWinner !== null ||
      state.setupPhase !== 'active' ||
      state.review.open ||
      getBaseState(state.activeState).status.status !== 'ongoing'
        ? []
        : state.premoveQueue,
    premoveNotice: state.premoveNotice,
    drawOfferFrom: state.drawOfferFrom,
    confirmingResign: state.confirmingResign,
    flipped: state.flipped,
    clock: state.clock,
    timeoutWinner: state.timeoutWinner,
    announcement: state.announcement,
    sanError: state.sanError,
    canUndo: state.setupPhase === 'active' && state.undoStack.length > 0,
    review: state.review,
  };
}
