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
import { EngineWorkerClient } from './workerClient.js';

interface GameContextValue {
  readonly snapshot: PublicGameSnapshot;
  readonly dispatch: Dispatch<GameAction>;
  readonly startReview: () => void;
  readonly cancelReview: () => void;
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

  useEffect(() => {
    stateRef.current = state;
  });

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
  }, [botColor, getClient, shouldBotMove, baseState.history.length]);

  const startReview = useCallback(() => {
    const current = stateRef.current;
    const base = getBaseState(current.activeState);
    if (base.history.length === 0) {
      return;
    }
    const client = getClient();
    dispatch({ type: 'review-started', total: base.history.length });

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
          depth: 2,
          timePerPlyMs: 450,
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
  const value = useMemo(
    () => ({ snapshot, dispatch, startReview, cancelReview }),
    [snapshot, startReview, cancelReview],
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
