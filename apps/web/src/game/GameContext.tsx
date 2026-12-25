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
import { EvalWorkerClient } from './evalWorkerClient.js';
import {
  createInitialControllerState,
  gameReducer,
  getBaseState,
  toPublicSnapshot,
  type GameAction,
} from './gameReducer.js';
import type { PublicGameSnapshot } from './gameTypes.js';
import {
  getLiveEvalAvailability,
  getLiveEvalProfile,
  isMobileViewport,
  loadShowEvalPreference,
  saveShowEvalPreference,
  shouldComputeLiveEval,
  type LiveEvalAvailability,
  type LiveEvalState,
} from './liveEval.js';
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
  readonly showEval: boolean;
  readonly toggleShowEval: () => void;
  readonly liveEvalAvailability: LiveEvalAvailability;
  readonly liveEval: LiveEvalState | null;
}

const GameContext = createContext<GameContextValue | null>(null);

export interface GameProviderProps {
  readonly children: ReactNode;
  readonly workerClient?: EngineWorkerClient;
  readonly evalWorkerClient?: EvalWorkerClient;
}

export function GameProvider({
  children,
  workerClient,
  evalWorkerClient,
}: GameProviderProps) {
  const [state, dispatch] = useReducer(
    gameReducer,
    undefined,
    createInitialControllerState,
  );
  const ownedClientRef = useRef<EngineWorkerClient | null>(null);
  const ownedEvalClientRef = useRef<EvalWorkerClient | null>(null);
  const stateRef = useRef(state);
  const prevHistoryLenRef = useRef(0);
  const mutedRef = useRef(false);
  const [muted, setMuted] = useState(() => loadMutedPreference());
  const [showEval, setShowEval] = useState(() => loadShowEvalPreference());
  const [liveEvalRecord, setLiveEvalRecord] = useState<
    (LiveEvalState & { readonly sessionKey: string }) | null
  >(null);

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

  const toggleShowEval = useCallback(() => {
    setShowEval((prev) => {
      const next = !prev;
      saveShowEvalPreference(next);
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

  const getEvalClient = useCallback(() => {
    if (evalWorkerClient !== undefined) {
      return evalWorkerClient;
    }
    ownedEvalClientRef.current ??= new EvalWorkerClient();
    return ownedEvalClientRef.current;
  }, [evalWorkerClient]);

  useEffect(() => {
    return () => {
      if (workerClient === undefined) {
        ownedClientRef.current?.cancel();
      }
      if (evalWorkerClient === undefined) {
        ownedEvalClientRef.current?.cancel();
      }
    };
  }, [evalWorkerClient, workerClient]);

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

  const isFinished =
    state.timeoutWinner !== null || baseState.status.status !== 'ongoing';

  const liveEvalAvailability = useMemo(
    () =>
      getLiveEvalAvailability({
        mode: state.mode,
        opponentType: state.opponentType,
        isOnline: false,
      }),
    [state.mode, state.opponentType],
  );

  // Live evaluation orchestration (strictly dedicated worker, PlayerView-only for HQ).
  const sessionKey = `${state.screen}:${state.mode}:${state.opponentType}:${state.humanColor}:${state.whiteSecretPick ?? ''}:${state.blackSecretPick ?? ''}`;
  const runLiveEval = shouldComputeLiveEval({
    enabled: showEval,
    screen: state.screen,
    setupPhase: state.setupPhase,
    mode: state.mode,
    opponentType: state.opponentType,
    isOnline: false,
    reviewOpen: state.review.open,
    isFinished,
    turn: baseState.turn,
    humanColor: state.humanColor,
  });

  useEffect(() => {
    const evalClient = getEvalClient();
    if (!runLiveEval) {
      evalClient.cancel();
      return;
    }

    const current = stateRef.current;
    const currentBase = getBaseState(current.activeState);
    const ply = currentBase.history.length;
    const currentSessionKey = sessionKey;
    const mobile = isMobileViewport();
    const profile = getLiveEvalProfile(current.mode, mobile);

    let stopWorker: (() => void) | null = null;
    const timer = window.setTimeout(() => {
      const latest = stateRef.current;
      const latestBase = getBaseState(latest.activeState);
      if (latestBase.status.status !== 'ongoing') {
        return;
      }
      if (latest.activeState.kind === 'hidden-queen') {
        const view = project(
          latest.activeState.state,
          latest.humanColor,
          hiddenQueenRuleset,
        );
        stopWorker = evalClient.analyzeHiddenQueen(
          {
            view,
            minDepth: profile.minDepth,
            maxDepth: profile.maxDepth,
            timeLimitMs: profile.timeLimitMs,
            sampleCount: profile.sampleCount,
          },
          {
            onUpdate(update) {
              if (update.depth < profile.minDepth) {
                return;
              }
              setLiveEvalRecord({
                scoreCpWhite: update.scoreCpWhite,
                depth: update.depth,
                isBelief: update.isBelief,
                pending: !update.done,
                ply,
                sessionKey: currentSessionKey,
              });
            },
          },
        );
      } else {
        stopWorker = evalClient.analyzeStandard(
          {
            fen: formatFen(latest.activeState.state),
            minDepth: profile.minDepth,
            maxDepth: profile.maxDepth,
            timeLimitMs: profile.timeLimitMs,
          },
          {
            onUpdate(update) {
              if (update.depth < profile.minDepth) {
                return;
              }
              setLiveEvalRecord({
                scoreCpWhite: update.scoreCpWhite,
                depth: update.depth,
                isBelief: update.isBelief,
                pending: !update.done,
                ply,
                sessionKey: currentSessionKey,
              });
            },
          },
        );
      }
    }, profile.debounceMs);

    return () => {
      window.clearTimeout(timer);
      stopWorker?.();
      evalClient.cancel();
    };
  }, [
    baseState.history.length,
    baseState.turn,
    getEvalClient,
    revealCount,
    runLiveEval,
    sessionKey,
  ]);

  const liveEval = useMemo<LiveEvalState | null>(() => {
    if (
      !showEval ||
      !liveEvalAvailability.available ||
      state.screen !== 'playing' ||
      state.setupPhase !== 'active' ||
      isFinished ||
      liveEvalRecord === null ||
      liveEvalRecord.sessionKey !== sessionKey
    ) {
      return null;
    }
    return {
      scoreCpWhite: liveEvalRecord.scoreCpWhite,
      depth: liveEvalRecord.depth,
      isBelief: liveEvalRecord.isBelief,
      ply: liveEvalRecord.ply,
      pending:
        liveEvalRecord.pending ||
        (runLiveEval && liveEvalRecord.ply !== baseState.history.length),
    };
  }, [
    baseState.history.length,
    isFinished,
    liveEvalAvailability.available,
    liveEvalRecord,
    runLiveEval,
    sessionKey,
    showEval,
    state.screen,
    state.setupPhase,
  ]);

  // Automatically trigger background review when a "Know your Elo" game ends.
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
    () => ({
      snapshot,
      dispatch,
      startReview,
      cancelReview,
      muted,
      toggleMute,
      showEval,
      toggleShowEval,
      liveEvalAvailability,
      liveEval,
    }),
    [
      snapshot,
      startReview,
      cancelReview,
      muted,
      toggleMute,
      showEval,
      toggleShowEval,
      liveEvalAvailability,
      liveEval,
    ],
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
