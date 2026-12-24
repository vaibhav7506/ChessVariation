import {
  formatFen,
  hiddenQueenRuleset,
  oppositeColor,
  project,
  START_FEN,
} from '@hidden-queen/engine';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type Dispatch,
  type ReactNode,
} from 'react';
import {
  createInitialControllerState,
  gameReducer,
  getBaseState,
  toPublicSnapshot,
  type GameAction,
} from './gameReducer.js';
import type { PublicGameSnapshot } from './gameTypes.js';
import {
  loadMutedPreference,
  playChessSound,
  saveMutedPreference,
} from './sound.js';
import { EngineWorkerClient } from './workerClient.js';

interface GameContextValue {
  readonly snapshot: PublicGameSnapshot;
  readonly dispatch: Dispatch<GameAction>;
  readonly startReview: (openPanel?: boolean) => void;
  readonly cancelReview: () => void;
  readonly muted: boolean;
  readonly toggleMute: () => void;
}

const GameContext = createContext<GameContextValue | null>(null);

export interface GameProviderProps {
  readonly children: ReactNode;
  readonly workerClient?: EngineWorkerClient;
}

export function GameProvider({ children, workerClient }: GameProviderProps) {
  const [state, dispatch] = useReducer(
    gameReducer,
    undefined,
    createInitialControllerState,
  );
  const ownedClientRef = useRef<EngineWorkerClient | null>(null);
  const stateRef = useRef(state);
  const prevHistoryLenRef = useRef(0);
  const mutedRef = useRef(false);
  const [muted, setMuted] = useState(() => loadMutedPreference());

  useEffect(() => {
    stateRef.current = state;
  });

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      saveMutedPreference(next);
      return next;
    });
  }, []);

  const getClient = useCallback(() => {
    if (workerClient !== undefined) {
      return workerClient;
    }
    ownedClientRef.current ??= new EngineWorkerClient();
    return ownedClientRef.current;
  }, [workerClient]);

  useEffect(() => {
    return () => {
      if (workerClient === undefined) {
        ownedClientRef.current?.cancel();
      }
    };
  }, [workerClient]);

  const isClockRunning =
    state.clock?.running === true &&
    state.screen === 'playing' &&
    state.setupPhase === 'active';

  useEffect(() => {
    if (!isClockRunning) {
      return;
    }
    const id = window.setInterval(() => {
      dispatch({ type: 'clock-tick', now: Date.now() });
    }, 100);
    return () => {
      window.clearInterval(id);
    };
  }, [isClockRunning]);

  // Bot move orchestration (strictly sends PlayerView for Hidden Queen!)
  const baseState = getBaseState(state.activeState);
  const botColor = oppositeColor(state.humanColor);
  const revealCount =
    state.activeState.kind === 'hidden-queen'
      ? state.activeState.state.publicVariantState.revealEvents.length
      : 0;
  const shouldBotMove =
    state.screen === 'playing' &&
    state.setupPhase === 'active' &&
    state.opponentType === 'bot' &&
    state.timeoutWinner === null &&
    baseState.status.status === 'ongoing' &&
    baseState.turn === botColor &&
    !state.review.open;

  useEffect(() => {
    if (!shouldBotMove) {
      return;
    }
    let cancelled = false;
    const current = stateRef.current;
    const client = getClient();
    dispatch({ type: 'set-bot-thinking', thinking: true });

    const promise =
      current.activeState.kind === 'hidden-queen'
        ? client.searchHiddenQueen(
            project(current.activeState.state, botColor, hiddenQueenRuleset),
            current.botDifficulty.maxDepth,
            current.botDifficulty.timeLimitMs,
            current.botDifficulty.sampleCount,
          )
        : client.searchStandard(
            formatFen(current.activeState.state),
            current.botDifficulty.maxDepth,
            current.botDifficulty.timeLimitMs,
          );

    promise
      .then((res) => {
        if (cancelled) return;
        if (res.bestMoveUci !== null) {
          dispatch({
            type: 'apply-bot-move',
            uci: res.bestMoveUci,
            now: Date.now(),
          });
        } else {
          dispatch({ type: 'set-bot-thinking', thinking: false });
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Bot error';
        if (msg === 'CANCELLED') return;
        dispatch({ type: 'set-bot-error', message: msg });
      });

    return () => {
      cancelled = true;
      client.cancel();
    };
  }, [
    botColor,
    getClient,
    shouldBotMove,
    baseState.history.length,
    revealCount,
    state.botRetryToken,
  ]);

  const startReview = useCallback((openPanel = true) => {
    const current = stateRef.current;
    const base = getBaseState(current.activeState);
    if (base.history.length === 0) {
      return;
    }
    const client = getClient();
    dispatch({ type: 'review-started', total: base.history.length, openPanel });

    const isHQ = current.activeState.kind === 'hidden-queen';
    const setupConfig =
      isHQ &&
      current.whiteSecretPick !== null &&
      current.blackSecretPick !== null
        ? {
            whiteSecretPieceId: current.whiteSecretPick,
            blackSecretPieceId: current.blackSecretPick,
          }
        : undefined;

    client
      .reviewGame(
        {
          rulesetId: isHQ ? 'hidden-queen' : 'standard',
          history: base.history,
          startFen: START_FEN,
          ...(setupConfig !== undefined ? { setupConfig } : {}),
          depth: isHQ ? 2 : current.knowYourElo ? 6 : 4,
          timePerPlyMs: current.knowYourElo ? 400 : 350,
          sampleCount: 3,
        },
        (done, total) => {
          dispatch({ type: 'review-progress', done, total });
        },
      )
      .then((report) => {
        dispatch({ type: 'review-completed', report });
      })
      .catch((err: unknown) => {
        const msg = err instanceof Error ? err.message : 'Review failed';
        if (msg === 'CANCELLED') return;
        dispatch({ type: 'review-failed', error: msg });
      });
  }, [getClient]);

  const cancelReview = useCallback(() => {
    getClient().cancel();
    dispatch({ type: 'review-cancelled' });
  }, [getClient]);

  const snapshot = useMemo(() => toPublicSnapshot(state), [state]);

  // Automatically trigger background review when a "Know your Elo" game ends.
  const isFinished =
    state.timeoutWinner !== null || baseState.status.status !== 'ongoing';
  const shouldAutoEloReview =
    state.screen === 'playing' &&
    state.knowYourElo &&
    isFinished &&
    state.review.status === 'idle' &&
    baseState.history.length > 0;

  useEffect(() => {
    if (!shouldAutoEloReview) {
      return;
    }
    startReview(false);
  }, [shouldAutoEloReview, startReview]);

  // Trigger synthesized audio cue whenever a new move is committed.
  useEffect(() => {
    const count = snapshot.view.moveCount;
    if (count > prevHistoryLenRef.current) {
      const last = snapshot.view.lastMove;
      if (snapshot.latestRevealEvent !== null) {
        playChessSound('reveal', mutedRef.current);
      } else if (last?.san.endsWith('+') === true || last?.san.endsWith('#') === true) {
        playChessSound('check', mutedRef.current);
      } else if (last?.move.capturedPieceId !== undefined) {
        playChessSound('capture', mutedRef.current);
      } else {
        playChessSound('move', mutedRef.current);
      }
    }
    prevHistoryLenRef.current = count;
  }, [snapshot.latestRevealEvent, snapshot.view.lastMove, snapshot.view.moveCount]);

  const value = useMemo(
    () => ({ snapshot, dispatch, startReview, cancelReview, muted, toggleMute }),
    [snapshot, startReview, cancelReview, muted, toggleMute],
  );

  return <GameContext.Provider value={value}>{children}</GameContext.Provider>;
}

export function useGame(): GameContextValue {
  const ctx = useContext(GameContext);
  if (ctx === null) {
    throw new Error('useGame must be used inside a GameProvider');
  }
  return ctx;
}
