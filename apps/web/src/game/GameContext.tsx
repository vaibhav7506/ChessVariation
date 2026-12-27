import {
  formatFen,
  hiddenQueenRuleset,
  oppositeColor,
  project,
  standardRuleset,
  START_FEN,
  tryApplyMove,
  type PromotionRole,
  type ReviewedMove,
  type Square,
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
  loadAskPremovePromotion,
  loadShowPremoveArrow,
  saveAskPremovePromotion,
  saveShowPremoveArrow,
} from './premove.js';
import {
  buildReviewCacheKey,
  loadCachedReview,
  saveCachedReview,
} from './reviewCache.js';
import {
  applySandboxMove,
  createSandboxSession,
  toSandboxPublicView,
  type SandboxPublicView,
  type SandboxSession,
} from './sandbox.js';
import {
  loadSoundEnabled,
  loadSoundVolume,
  saveSoundEnabled,
  saveSoundVolume,
} from '../shared/audio/soundEngine.js';
import { useBoardSounds } from '../shared/audio/useBoardSounds.js';
import { EngineWorkerClient } from './workerClient.js';

interface GameContextValue {
  readonly snapshot: PublicGameSnapshot;
  readonly dispatch: Dispatch<GameAction>;
  readonly startReview: (openPanel?: boolean) => void;
  readonly cancelReview: () => void;
  readonly muted: boolean;
  readonly toggleMute: () => void;
  readonly soundEnabled: boolean;
  readonly toggleSound: () => void;
  readonly soundVolume: number;
  readonly setSoundVolume: (volume: number) => void;
  readonly showEval: boolean;
  readonly toggleShowEval: () => void;
  readonly liveEvalAvailability: LiveEvalAvailability;
  readonly liveEval: LiveEvalState | null;
  readonly askPremovePromo: boolean;
  readonly toggleAskPremovePromo: () => void;
  readonly showPremoveArrow: boolean;
  readonly toggleShowPremoveArrow: () => void;
  readonly sandbox: SandboxPublicView | null;
  readonly startSandbox: (move: ReviewedMove) => void;
  readonly playSandboxMove: (from: Square, to: Square, promotion?: PromotionRole) => void;
  readonly resetSandbox: () => void;
}

const GameContext = createContext<GameContextValue | null>(null);

export interface GameProviderProps {
  readonly children: ReactNode;
  readonly workerClient?: EngineWorkerClient;
  readonly evalWorkerClient?: EvalWorkerClient;
}

function nextBotDelayMs(): number {
  return Math.round(300 + Math.random() * 600);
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
  const [soundEnabled, setSoundEnabled] = useState(() => loadSoundEnabled());
  const [soundVolume, setSoundVolumeState] = useState(() => loadSoundVolume());
  const muted = !soundEnabled;
  const [showEval, setShowEval] = useState(() => loadShowEvalPreference());
  const [askPremovePromo, setAskPremovePromo] = useState(() => loadAskPremovePromotion());
  const [showPremoveArrow, setShowPremoveArrow] = useState(() => loadShowPremoveArrow());
  const [liveEvalRecord, setLiveEvalRecord] = useState<
    (LiveEvalState & { readonly sessionKey: string }) | null
  >(null);
  const [sandboxSession, setSandboxSession] = useState<SandboxSession | null>(null);
  const [sandboxError, setSandboxError] = useState<string | null>(null);
  const [sandboxEval, setSandboxEval] = useState<{
    readonly fen: string;
    readonly evalCpWhite: number | null;
    readonly evalDepth: number | null;
    readonly bestReplySan: string | null;
    readonly pending: boolean;
  } | null>(null);

  useEffect(() => {
    stateRef.current = state;
  });

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      saveSoundEnabled(next);
      return next;
    });
  }, []);

  const toggleMute = toggleSound;

  const setSoundVolume = useCallback((volume: number) => {
    const clamped = Math.max(0, Math.min(1, volume));
    setSoundVolumeState(clamped);
    saveSoundVolume(clamped);
  }, []);

  const toggleShowEval = useCallback(() => {
    setShowEval((prev) => {
      const next = !prev;
      saveShowEvalPreference(next);
      return next;
    });
  }, []);

  const toggleAskPremovePromo = useCallback(() => {
    setAskPremovePromo((prev) => {
      const next = !prev;
      saveAskPremovePromotion(next);
      return next;
    });
  }, []);

  const toggleShowPremoveArrow = useCallback(() => {
    setShowPremoveArrow((prev) => {
      const next = !prev;
      saveShowPremoveArrow(next);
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
        ownedClientRef.current?.dispose();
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
    state.legalMoves.length > 0 &&
    baseState.turn === botColor &&
    !state.review.open;

  useEffect(() => {
    if (!shouldBotMove) {
      return;
    }
    let cancelled = false;
    let minDelayDone = false;
    let pendingReply: { bestMoveUci: string | null } | null = null;
    // Jittered 300–900ms floor so premoves are usable without feeling mechanical.
    const minBotDelayMs = nextBotDelayMs();
    const current = stateRef.current;
    const client = getClient();
    dispatch({ type: 'set-bot-thinking', thinking: true });

    const flushReply = () => {
      if (cancelled || !minDelayDone || pendingReply === null) return;
      const reply = pendingReply;
      pendingReply = null;
      if (reply.bestMoveUci !== null) {
        dispatch({
          type: 'apply-bot-move',
          uci: reply.bestMoveUci,
          now: Date.now(),
        });
      } else {
        dispatch({ type: 'set-bot-thinking', thinking: false });
      }
    };

    const delayTimer = window.setTimeout(() => {
      minDelayDone = true;
      flushReply();
    }, minBotDelayMs);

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
        pendingReply = { bestMoveUci: res.bestMoveUci };
        flushReply();
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : 'Bot error';
        if (msg === 'CANCELLED') return;
        dispatch({ type: 'set-bot-error', message: msg });
      });

    return () => {
      cancelled = true;
      window.clearTimeout(delayTimer);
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

    const isHQ = current.activeState.kind === 'hidden-queen';
    const depth = isHQ ? 2 : current.knowYourElo ? 6 : 4;
    const setupConfig =
      isHQ &&
      current.whiteSecretPick !== null &&
      current.blackSecretPick !== null
        ? {
            whiteSecretPieceId: current.whiteSecretPick,
            blackSecretPieceId: current.blackSecretPick,
          }
        : undefined;

    const rulesetId: 'standard' | 'hidden-queen' = isHQ
      ? 'hidden-queen'
      : 'standard';

    const cacheKey = buildReviewCacheKey({
      rulesetId,
      startFen: START_FEN,
      history: base.history,
      ...(setupConfig !== undefined ? { setupConfig } : {}),
      depth,
    });

    const cached = loadCachedReview(cacheKey, base.history.length);
    if (cached !== null) {
      dispatch({ type: 'review-started', total: base.history.length, openPanel });
      dispatch({ type: 'review-completed', report: cached, cacheHit: true });
      return;
    }

    const client = getClient();
    const expectedPlies = base.history.length;
    dispatch({ type: 'review-started', total: expectedPlies, openPanel });

    client
      .reviewGame(
        {
          rulesetId,
          history: base.history,
          startFen: START_FEN,
          ...(setupConfig !== undefined ? { setupConfig } : {}),
          depth,
          timePerPlyMs: current.knowYourElo ? 400 : 350,
          sampleCount: 3,
        },
        {
          onProgress(done, total) {
            dispatch({ type: 'review-progress', done, total });
          },
          onMoveBatch(batch) {
            dispatch({
              type: 'review-move-batch',
              moves: batch.moves,
              done: batch.done,
              total: batch.total,
            });
          },
        },
      )
      .then((report) => {
        if (report.moves.length === expectedPlies) {
          saveCachedReview(cacheKey, report, expectedPlies);
        }
        dispatch({ type: 'review-completed', report, cacheHit: false });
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

  // Premove execution now happens ATOMICALLY inside `apply-bot-move` in gameReducer.ts
  // (zero artificial 100ms delay, single render, zero intermediate "your turn" frame).

  const isFinished =
    state.timeoutWinner !== null || baseState.status.status !== 'ongoing';

  // Sandbox ("Try the best move") — strictly post-game inside review.
  const activeSandbox =
    state.review.open && isFinished ? sandboxSession : null;

  const startSandbox = useCallback(
    (targetMove: ReviewedMove) => {
      const current = stateRef.current;
      const base = getBaseState(current.activeState);
      const finished =
        current.timeoutWinner !== null || base.status.status !== 'ongoing';
      const session = createSandboxSession({
        isGameFinished: finished,
        isReviewOpen: current.review.open,
        rulesetId: current.review.report?.rulesetId ?? current.mode,
        targetMove,
        history: base.history,
        ...(current.review.report?.secretNotes !== undefined
          ? { secretNotes: current.review.report.secretNotes }
          : {}),
      });
      if (session !== null) {
        setSandboxError(null);
        setSandboxEval(null);
        setSandboxSession(session);
      }
    },
    [],
  );

  const playSandboxMove = useCallback(
    (from: Square, to: Square, promotion?: PromotionRole) => {
      setSandboxSession((prev) => {
        if (prev === null) return null;
        const result = applySandboxMove(
          prev,
          promotion !== undefined ? { from, to, promotion } : { from, to },
        );
        if (!result.ok) {
          setSandboxError(result.message);
          return result.session ?? prev;
        }
        setSandboxError(null);
        return result.session;
      });
    },
    [],
  );

  const resetSandbox = useCallback(() => {
    setSandboxSession(null);
    setSandboxError(null);
    setSandboxEval(null);
  }, []);

  // Analyze the current sandbox position using the dedicated eval worker.
  useEffect(() => {
    if (activeSandbox === null) {
      return;
    }
    const evalClient = getEvalClient();
    const base =
      activeSandbox.active.kind === 'standard'
        ? activeSandbox.active.state
        : activeSandbox.active.state;
    if (base.status.status !== 'ongoing') {
      return;
    }
    const fen = formatFen(base);
    const mobile = isMobileViewport();
    const profile = getLiveEvalProfile(activeSandbox.rulesetId, mobile);

    const resolveReplySan = (bestMoveUci: string | null | undefined): string | null => {
      if (bestMoveUci === null || bestMoveUci === undefined || bestMoveUci.length < 4) {
        return null;
      }
      const from = bestMoveUci.slice(0, 2);
      const to = bestMoveUci.slice(2, 4);
      const promo = bestMoveUci[4];
      const fIdx = from.charCodeAt(0) - 97 + (Number(from[1]) - 1) * 8;
      const tIdx = to.charCodeAt(0) - 97 + (Number(to[1]) - 1) * 8;
      const promoRole: PromotionRole | undefined =
        promo === 'q' || promo === 'r' || promo === 'b' || promo === 'n'
          ? promo
          : undefined;
      const moveInput =
        promoRole !== undefined
          ? { from: fIdx, to: tIdx, promotion: promoRole }
          : { from: fIdx, to: tIdx };
      const applied =
        activeSandbox.active.kind === 'standard'
          ? tryApplyMove(activeSandbox.active.state, moveInput, standardRuleset)
          : tryApplyMove(activeSandbox.active.state, moveInput, hiddenQueenRuleset);
      return applied.ok
        ? (applied.state.history[applied.state.history.length - 1]?.san ?? bestMoveUci)
        : bestMoveUci;
    };

    const timer = window.setTimeout(() => {
      const callbacks = {
        onUpdate(update: {
          readonly scoreCpWhite: number;
          readonly depth: number;
          readonly bestMoveUci?: string | null;
          readonly done: boolean;
        }) {
          if (update.depth < profile.minDepth) return;
          setSandboxEval({
            fen,
            evalCpWhite: update.scoreCpWhite,
            evalDepth: update.depth,
            bestReplySan: resolveReplySan(update.bestMoveUci),
            pending: !update.done,
          });
        },
      };

      if (activeSandbox.rulesetId === 'hidden-queen' && activeSandbox.setupConfig !== undefined) {
        evalClient.analyzeSandboxHq(
          {
            fen,
            setupConfig: activeSandbox.setupConfig,
            minDepth: Math.min(2, profile.minDepth),
            maxDepth: Math.max(2, Math.min(4, profile.maxDepth)),
            timeLimitMs: profile.timeLimitMs,
          },
          callbacks,
        );
      } else {
        evalClient.analyzeStandard(
          {
            fen,
            minDepth: profile.minDepth,
            maxDepth: profile.maxDepth,
            timeLimitMs: profile.timeLimitMs,
          },
          callbacks,
        );
      }
    }, 100);

    return () => {
      window.clearTimeout(timer);
      evalClient.cancel();
    };
  }, [activeSandbox, getEvalClient]);

  const sandbox = useMemo<SandboxPublicView | null>(() => {
    if (activeSandbox === null) return null;
    const base =
      activeSandbox.active.kind === 'standard'
        ? activeSandbox.active.state
        : activeSandbox.active.state;
    const curFen = formatFen(base);
    const sameFen = sandboxEval !== null && sandboxEval.fen === curFen;
    return toSandboxPublicView(
      activeSandbox,
      {
        evalCpWhite: sameFen ? sandboxEval.evalCpWhite : (sandboxEval?.evalCpWhite ?? null),
        evalDepth: sameFen ? sandboxEval.evalDepth : (sandboxEval?.evalDepth ?? null),
        bestReplySan: sameFen ? sandboxEval.bestReplySan : null,
        pending: base.status.status === 'ongoing' && (!sameFen || sandboxEval.pending),
      },
      sandboxError,
    );
  }, [activeSandbox, sandboxError, sandboxEval]);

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

  // Trigger procedural Web Audio cues strictly from PlayerView diffs.
  useBoardSounds({
    moveCount: snapshot.view.moveCount,
    lastMove: snapshot.view.lastMove,
    latestRevealEvent: snapshot.latestRevealEvent,
    status: snapshot.view.status,
    timeoutWinner: snapshot.timeoutWinner,
    enabled: soundEnabled,
    volume: soundVolume,
  });

  const value = useMemo(
    () => ({
      snapshot,
      dispatch,
      startReview,
      cancelReview,
      muted,
      toggleMute,
      soundEnabled,
      toggleSound,
      soundVolume,
      setSoundVolume,
      showEval,
      toggleShowEval,
      liveEvalAvailability,
      liveEval,
      askPremovePromo,
      toggleAskPremovePromo,
      showPremoveArrow,
      toggleShowPremoveArrow,
      sandbox,
      startSandbox,
      playSandboxMove,
      resetSandbox,
    }),
    [
      snapshot,
      startReview,
      cancelReview,
      muted,
      toggleMute,
      soundEnabled,
      toggleSound,
      soundVolume,
      setSoundVolume,
      showEval,
      toggleShowEval,
      liveEvalAvailability,
      liveEval,
      askPremovePromo,
      toggleAskPremovePromo,
      showPremoveArrow,
      toggleShowPremoveArrow,
      sandbox,
      startSandbox,
      playSandboxMove,
      resetSandbox,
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
