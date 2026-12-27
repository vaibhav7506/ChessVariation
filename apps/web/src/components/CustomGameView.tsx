import {
  applyVariableMove,
  applyVariableSanMove,
  cpToWinProb,
  createGameFromCustomSetup,
  drawVariableGameByAgreement,
  evaluateVariableCpWhite,
  fileOfDims,
  findVariableKingSquare,
  getVariableLegalMoves,
  isLightSquareDims,
  isVariableInCheck,
  makeSquareDims,
  parseUciDims,
  rankOfDims,
  resignVariableGame,
  squareToAlgebraicDims,
  VAR_FILES,
  VAR_RANKS,
  type Color,
  type CustomGameReviewReport,
  type CustomSetup,
  type MoveClassification,
  type PieceId,
  type PromotionRole,
  type ReviewedMove,
  type Square,
  type VariableGameState,
} from '@hidden-queen/engine';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import type {
  Board3DHighlightState,
  Board3DThemeId,
  BoardViewMode,
} from '../features/board3d/types.js';
import { cpToWhiteWinProb01, formatEvalLabel } from '../game/evalBar.js';
import type { ClockConfig, ClockState } from '../game/gameTypes.js';
import { ROLE_NAME } from '../game/pieceLabels.js';
import {
  isPromotionCustomPremove,
  isPseudoLegalCustomPremove,
  PREMOVE_CANCELLED_MESSAGE,
  PREMOVE_SET_MESSAGE,
  type Premove,
} from '../game/premove.js';
import {
  CLASS_BADGE_SYMBOL,
  CLASS_COLOR,
  CLASS_LABEL,
  CLASS_ORDER,
} from '../game/reviewMeta.js';
import {
  getNextKeyMomentPly,
  getNextPly,
  getPrevKeyMomentPly,
  getPrevPly,
  shouldHandleReviewShortcut,
} from '../game/reviewNav.js';
import {
  loadSoundEnabled,
  loadSoundVolume,
  saveSoundEnabled,
  saveSoundVolume,
} from '../shared/audio/soundEngine.js';
import { useBoardSounds } from '../shared/audio/useBoardSounds.js';
import type { EngineWorkerRequest, EngineWorkerResponse } from '../workers/engineWorker.js';
import { CapturedPieces } from './CapturedPieces.js';
import { ClassificationIcon } from './ClassificationIcon.js';
import { Clock } from './Clock.js';
import {
  CUSTOM_BOT_DIFFICULTIES,
  DEFAULT_CUSTOM_BOT_DIFFICULTY,
  type CustomOpponentConfig,
} from './CustomSetupEditor.js';
import { EvalBar } from './EvalBar.js';
import { SoundControlRow } from './GameControls.js';
import { KeyboardMoveInput } from './KeyboardMoveInput.js';
import { MoveList } from './MoveList.js';
import { ChessPiece } from './PieceSprite.js';
import { PromotionPicker } from './PromotionPicker.js';
import { ReviewEvalGraph } from './ReviewSummary.js';

const LazyBoard3DViewport = lazy(() =>
  import('../features/board3d/components/Board3D.js').then((m) => ({
    default: m.Board3DViewport,
  })),
);

const EMPTY_SQ_SET = new Set<Square>();
const EMPTY_ID_SET = new Set<PieceId>();

export interface CustomGameViewProps {
  readonly setup: CustomSetup;
  readonly opponent?: CustomOpponentConfig;
  readonly clockConfig: ClockConfig | null;
  readonly viewMode: BoardViewMode;
  readonly board3DTheme: Board3DThemeId;
  readonly onFallbackTo2D: () => void;
  readonly onEditSetup: (setup: CustomSetup) => void;
  readonly onExit: () => void;
}

const DEFAULT_OPPONENT: CustomOpponentConfig = {
  type: 'human',
  humanColor: 'w',
  botDepth: 5,
  botDifficulty: 'medium',
  botTimeLimitMs: 900,
};

function classifyDelta(deltaCp: number, isBest: boolean): MoveClassification {
  if (isBest || deltaCp >= -35) return 'best';
  if (deltaCp >= -90) return 'good';
  if (deltaCp >= -190) return 'inaccuracy';
  if (deltaCp >= -360) return 'mistake';
  return 'blunder';
}

export function CustomGameView({
  setup,
  opponent = DEFAULT_OPPONENT,
  clockConfig,
  viewMode,
  board3DTheme,
  onFallbackTo2D,
  onEditSetup,
  onExit,
}: CustomGameViewProps) {
  const [historyStates, setHistoryStates] = useState<VariableGameState[]>(() => [
    createGameFromCustomSetup(setup),
  ]);
  const [flipped, setFlipped] = useState(opponent.type === 'bot' && opponent.humanColor === 'b');
  const [selectedSq, setSelectedSq] = useState<Square | null>(null);
  const [focusedSq, setFocusedSq] = useState<Square>(0);
  const [dragFromSq, setDragFromSq] = useState<Square | null>(null);
  const [pendingPromo, setPendingPromo] = useState<{ from: Square; to: Square } | null>(null);
  const [confirmResign, setConfirmResign] = useState(false);
  const [drawOfferFrom, setDrawOfferFrom] = useState<Color | null>(null);
  const [sanError, setSanError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState(
    `Custom ${setup.width} by ${setup.height} game started.`,
  );
  const [clockMs, setClockMs] = useState<{ w: number; b: number } | null>(() =>
    clockConfig !== null ? { w: clockConfig.baseMs, b: clockConfig.baseMs } : null,
  );
  const [timeoutWinner, setTimeoutWinner] = useState<Color | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(() => loadSoundEnabled());
  const [soundVolume, setSoundVolume] = useState(() => loadSoundVolume());

  // Relative eval bar (opt-in) + bot + review step-through matching main game
  const [showRelativeEval, setShowRelativeEval] = useState(false);
  const [botThinking, setBotThinking] = useState(false);
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [reviewStatus, setReviewStatus] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [reviewReport, setReviewReport] = useState<CustomGameReviewReport | null>(null);
  const [reviewPly, setReviewPly] = useState<number | null>(null);
  const [reviewTab, setReviewTab] = useState<'summary' | 'moves'>('moves');
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [showBestMove, setShowBestMove] = useState(false);
  const [autoPlaying, setAutoPlaying] = useState(false);

  // Premoves (vs bot) — matches Standard's premove flow
  const [premove, setPremove] = useState<Premove | null>(null);
  const [premovePick, setPremovePick] = useState<{
    readonly square: Square;
    readonly ply: number;
  } | null>(null);
  const [premovePromo, setPremovePromo] = useState<{
    readonly from: Square;
    readonly to: Square;
    readonly ply: number;
  } | null>(null);

  // Review "Try it" sandbox state
  const [sandboxState, setSandboxState] = useState<VariableGameState | null>(null);
  const [sandboxPick, setSandboxPick] = useState<Square | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const premoveRef = useRef<Premove | null>(null);
  const reqIdRef = useRef(0);
  const squareRefs = useRef<(HTMLButtonElement | null)[]>([]);

  useEffect(() => {
    premoveRef.current = premove;
  }, [premove]);

  const liveState = historyStates[historyStates.length - 1] ?? createGameFromCustomSetup(setup);
  const isReviewing = reviewStatus === 'done' && reviewReport !== null && reviewPly !== null;
  const activeReviewMove = isReviewing
    ? reviewReport.moves.find((m) => m.ply === reviewPly) ?? null
    : null;

  const displayedState =
    sandboxState !== null
      ? sandboxState
      : activeReviewMove !== null
        ? showBestMove
          ? historyStates[Math.max(0, activeReviewMove.ply - 1)] ?? liveState
          : historyStates[activeReviewMove.ply] ?? liveState
        : liveState;

  const dims = displayedState.dims;
  const isFinished = timeoutWinner !== null || liveState.status.status !== 'ongoing';
  const isBotTurn =
    !isReviewing &&
    opponent.type === 'bot' &&
    !isFinished &&
    liveState.turn !== opponent.humanColor;
  const canPremove = isBotTurn;
  const legalMoves = useMemo(
    () =>
      sandboxState !== null
        ? getVariableLegalMoves(sandboxState)
        : isFinished || isReviewing
          ? []
          : getVariableLegalMoves(liveState),
    [isFinished, isReviewing, liveState, sandboxState],
  );
  const inCheck = useMemo(
    () => isVariableInCheck(displayedState.board, dims, displayedState.turn),
    [dims, displayedState.board, displayedState.turn],
  );
  const checkKingSq = inCheck
    ? findVariableKingSquare(displayedState.board, dims, displayedState.turn)
    : null;
  const lastMove = displayedState.history[displayedState.history.length - 1] ?? null;
  const liveLastMove = liveState.history[liveState.history.length - 1] ?? null;
  const relativeCpWhite = useMemo(
    () =>
      sandboxState !== null
        ? evaluateVariableCpWhite(sandboxState)
        : activeReviewMove !== null
          ? activeReviewMove.relativeEvalAfterWhiteCp
          : evaluateVariableCpWhite(liveState),
    [activeReviewMove, liveState, sandboxState],
  );

  // Map Custom review moves to ReviewedMove[] so we directly reuse ReviewEvalGraph & reviewNav!
  const adaptedReviewMoves: readonly ReviewedMove[] = useMemo(() => {
    if (reviewReport === null) return [];
    return reviewReport.moves.map((m) => {
      const cls = classifyDelta(m.relativeDeltaCp, m.bestMoveUci === m.uci);
      const wpBefore = cpToWinProb(m.relativeEvalBeforeWhiteCp);
      const wpAfter = cpToWinProb(m.relativeEvalAfterWhiteCp);
      const moverWpDelta = m.color === 'w' ? wpAfter - wpBefore : wpBefore - wpAfter;
      return {
        ply: m.ply,
        color: m.color,
        san: m.san,
        uci: m.uci,
        fenBefore: m.fenBefore,
        fenAfter: m.fenAfter,
        evalBeforeWhiteCp: m.relativeEvalBeforeWhiteCp,
        evalAfterWhiteCp: m.relativeEvalAfterWhiteCp,
        winProbBeforeWhite: wpBefore,
        winProbAfterWhite: wpAfter,
        winProbLoss: Math.max(0, -moverWpDelta),
        bestMoveUci: m.bestMoveUci,
        bestMoveSan: m.bestMoveUci ?? '',
        classification: cls,
        revealedOnThisMove: false,
        depth: m.depth,
      };
    });
  }, [reviewReport]);

  const classCounts = useMemo(() => {
    const counts: Record<Color, Record<MoveClassification, number>> = {
      w: { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
      b: { best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
    };
    for (const m of adaptedReviewMoves) {
      counts[m.color][m.classification] += 1;
    }
    return counts;
  }, [adaptedReviewMoves]);

  // Shared procedural sound hook — gives move, capture, castle, promotion, check, gameover-win/draw!
  useBoardSounds({
    moveCount: liveState.history.length,
    lastMove: liveLastMove,
    latestRevealEvent: null,
    status: liveState.status,
    timeoutWinner,
    enabled: soundEnabled,
    volume: soundVolume,
  });

  const clockState: ClockState | null = useMemo(
    () =>
      clockConfig !== null && clockMs !== null
        ? {
            config: clockConfig,
            remainingMs: clockMs,
            running: !isFinished && !isReviewing,
            lastTickAt: null,
          }
        : null,
    [clockConfig, clockMs, isFinished, isReviewing],
  );

  const diffPreset =
    CUSTOM_BOT_DIFFICULTIES.find((d) => d.id === opponent.botDifficulty) ??
    DEFAULT_CUSTOM_BOT_DIFFICULTY;

  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (clockConfig === null || clockMs === null || isFinished) return;
    const id = window.setInterval(() => {
      setClockMs((prev) => {
        if (prev === null) return null;
        const nextVal = prev[liveState.turn] - 250;
        if (nextVal <= 0) {
          setTimeoutWinner(liveState.turn === 'w' ? 'b' : 'w');
          setAnnouncement(`${liveState.turn === 'w' ? 'Black' : 'White'} wins on time.`);
          return { ...prev, [liveState.turn]: 0 };
        }
        return { ...prev, [liveState.turn]: nextVal };
      });
    }, 250);
    return () => {
      window.clearInterval(id);
    };
  }, [clockConfig, clockMs, isFinished, liveState.turn]);

  // Review autoplay
  useEffect(() => {
    if (!autoPlaying || !isReviewing) return;
    const totalMoves = reviewReport.moves.length;
    const id = window.setInterval(() => {
      setReviewPly((prev) => {
        if (prev === null || prev >= totalMoves) {
          setAutoPlaying(false);
          return prev;
        }
        setShowBestMove(false);
        const next = prev + 1;
        if (next >= totalMoves) {
          setAutoPlaying(false);
        }
        return next;
      });
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [autoPlaying, isReviewing, reviewReport]);

  const applyMoveRecord = useCallback(
    (chosenFrom: Square, chosenTo: Square, promotion?: PromotionRole): boolean => {
      const currentLegal = getVariableLegalMoves(liveState);
      const matching = currentLegal.filter((m) => m.from === chosenFrom && m.to === chosenTo);
      if (matching.length === 0) return false;
      if (promotion === undefined && matching.some((m) => m.kind === 'promotion')) {
        setPendingPromo({ from: chosenFrom, to: chosenTo });
        return true;
      }
      const chosen =
        promotion !== undefined
          ? matching.find((m) => m.promotion === promotion)
          : matching[0];
      if (chosen === undefined) return false;

      const next = applyVariableMove(liveState, chosen);
      setHistoryStates((prev) => [...prev, next]);
      setSelectedSq(null);
      setPendingPromo(null);
      setDrawOfferFrom(null);
      setConfirmResign(false);
      setSanError(null);
      setWorkerError(null);

      if (clockConfig !== null && clockConfig.incrementMs > 0) {
        setClockMs((prev) =>
          prev === null
            ? null
            : { ...prev, [liveState.turn]: prev[liveState.turn] + clockConfig.incrementMs },
        );
      }

      const rec = next.history[next.history.length - 1];
      if (rec !== undefined) {
        setAnnouncement(`${liveState.turn === 'w' ? 'White' : 'Black'} played ${rec.san}.`);
      }
      return true;
    },
    [clockConfig, liveState],
  );

  // Premoves execute atomically inside the bot reply handler below (zero 100ms delay).

  // Review keyboard shortcuts (←/→, Home/End, ?) matching ReviewPanel
  useEffect(() => {
    if (!isReviewing) return;
    const onKeyDown = (ev: globalThis.KeyboardEvent) => {
      if (!shouldHandleReviewShortcut(ev.target)) return;
      if (ev.key === 'ArrowLeft') {
        const p = getPrevPly(adaptedReviewMoves, reviewPly);
        if (p !== null) {
          ev.preventDefault();
          setAutoPlaying(false);
          setShowBestMove(false);
          setSandboxState(null);
          setSandboxPick(null);
          setReviewPly(p);
        }
      } else if (ev.key === 'ArrowRight') {
        const p = getNextPly(adaptedReviewMoves, reviewPly);
        if (p !== null) {
          ev.preventDefault();
          setAutoPlaying(false);
          setShowBestMove(false);
          setSandboxState(null);
          setSandboxPick(null);
          setReviewPly(p);
        }
      } else if (ev.key === 'Home') {
        const first = adaptedReviewMoves[0]?.ply;
        if (first !== undefined) {
          ev.preventDefault();
          setAutoPlaying(false);
          setShowBestMove(false);
          setSandboxState(null);
          setSandboxPick(null);
          setReviewPly(first);
        }
      } else if (ev.key === 'End') {
        const last = adaptedReviewMoves[adaptedReviewMoves.length - 1]?.ply;
        if (last !== undefined) {
          ev.preventDefault();
          setAutoPlaying(false);
          setShowBestMove(false);
          setSandboxState(null);
          setSandboxPick(null);
          setReviewPly(last);
        }
      } else if (ev.key === '?') {
        ev.preventDefault();
        setShortcutsOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [adaptedReviewMoves, isReviewing, reviewPly, reviewReport]);

  // Run custom bot in Web Worker (iterative deepening + quiescence + TT)
  useEffect(() => {
    if (!isBotTurn || typeof Worker === 'undefined') return;
    const moveUcis = liveState.history.map((h) => h.uci);
    const reqId = ++reqIdRef.current;
    let cancelled = false;
    const worker = new Worker(new URL('../workers/engineWorker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current?.terminate();
    workerRef.current = worker;

    const minDelayMs = Math.round(300 + Math.random() * 600);
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setBotThinking(true);
      const req: EngineWorkerRequest = {
        type: 'search-custom',
        id: reqId,
        setup,
        moveUcis,
        maxDepth: opponent.botDepth,
        maxNodes: diffPreset.maxNodes,
        timeLimitMs: opponent.botTimeLimitMs ?? diffPreset.timeLimitMs,
      };
      worker.postMessage(req);
    }, minDelayMs);

    worker.onmessage = (ev: MessageEvent<EngineWorkerResponse>) => {
      if (cancelled || ev.data.id !== reqId) return;
      setBotThinking(false);
      if (ev.data.type === 'search-result' && ev.data.bestMoveUci !== null) {
        try {
          const parsed = parseUciDims(ev.data.bestMoveUci, liveState.dims);
          // ATOMIC: apply bot reply + queued premove in a single state transition!
          const botLegal = getVariableLegalMoves(liveState);
          const botMove = botLegal.find(
            (m) =>
              m.from === parsed.from &&
              m.to === parsed.to &&
              (parsed.promotion === undefined || m.promotion === parsed.promotion),
          );
          if (botMove === undefined) {
            setWorkerError('Custom bot returned an invalid move.');
            return;
          }
          const afterBot = applyVariableMove(liveState, botMove);
          const queued = premoveRef.current;
          if (
            queued !== null &&
            afterBot.status.status === 'ongoing' &&
            afterBot.turn === opponent.humanColor
          ) {
            const humanLegal = getVariableLegalMoves(afterBot);
            const pmMove = humanLegal.find(
              (m) =>
                m.from === queued.from &&
                m.to === queued.to &&
                (queued.promotion === undefined || m.promotion === queued.promotion),
            );
            premoveRef.current = null;
            setPremove(null);
            setPremovePick(null);
            setPremovePromo(null);
            if (pmMove !== undefined) {
              const afterPm = applyVariableMove(afterBot, pmMove);
              setHistoryStates((prev) => [...prev, afterBot, afterPm]);
              const last = afterPm.history[afterPm.history.length - 1];
              if (last !== undefined) {
                setAnnouncement(`${opponent.humanColor === 'w' ? 'White' : 'Black'} played ${last.san}.`);
              }
            } else {
              setHistoryStates((prev) => [...prev, afterBot]);
              setAnnouncement(PREMOVE_CANCELLED_MESSAGE);
            }
          } else {
            setHistoryStates((prev) => [...prev, afterBot]);
            const botRec = afterBot.history[afterBot.history.length - 1];
            if (botRec !== undefined) {
              setAnnouncement(`${botRec.san} played.`);
            }
          }
        } catch {
          setWorkerError('Custom bot returned an invalid move.');
        }
      } else if (ev.data.type === 'error') {
        setWorkerError(ev.data.message);
      }
    };
    worker.onerror = () => {
      if (cancelled) return;
      setBotThinking(false);
      setWorkerError('Custom bot worker failed.');
    };

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
      setBotThinking(false);
    };
  }, [
    diffPreset.maxNodes,
    diffPreset.timeLimitMs,
    isBotTurn,
    liveState,
    opponent.botDepth,
    opponent.botTimeLimitMs,
    opponent.humanColor,
    setup,
  ]);

  const startCustomReview = () => {
    if (typeof Worker === 'undefined' || liveState.history.length === 0) return;
    workerRef.current?.terminate();
    const reqId = ++reqIdRef.current;
    const worker = new Worker(new URL('../workers/engineWorker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;
    setReviewStatus('running');
    setReviewReport(null);
    setReviewPly(null);
    setShowBestMove(false);

    worker.onmessage = (ev: MessageEvent<EngineWorkerResponse>) => {
      if (ev.data.id !== reqId) return;
      if (ev.data.type === 'custom-review-result') {
        setReviewReport(ev.data.report);
        setReviewStatus('done');
        setReviewPly(ev.data.report.moves[ev.data.report.moves.length - 1]?.ply ?? null);
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
      } else if (ev.data.type === 'error') {
        setReviewStatus('error');
        setWorkerError(ev.data.message);
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
      }
    };
    worker.onerror = () => {
      setReviewStatus('error');
      worker.terminate();
      if (workerRef.current === worker) workerRef.current = null;
    };

    const req: EngineWorkerRequest = {
      type: 'review-custom',
      id: reqId,
      setup,
      moveUcis: liveState.history.map((h) => h.uci),
      maxDepth: setup.width === 8 && setup.height === 8 ? 4 : 3,
    };
    worker.postMessage(req);
  };

  const jumpToReviewPly = (ply: number) => {
    setAutoPlaying(false);
    setShowBestMove(false);
    setSandboxState(null);
    setSandboxPick(null);
    setReviewPly(ply);
  };

  const targets = useMemo(() => {
    const map = new Map<Square, boolean>();
    if (sandboxState !== null) {
      if (sandboxPick === null) return map;
      for (const m of legalMoves) {
        if (m.from === sandboxPick) map.set(m.to, m.capturedPieceId !== undefined);
      }
      return map;
    }
    if (selectedSq === null || isFinished || isBotTurn || isReviewing) return map;
    for (const m of legalMoves) {
      if (m.from === selectedSq) {
        map.set(m.to, m.capturedPieceId !== undefined);
      }
    }
    return map;
  }, [isBotTurn, isFinished, isReviewing, legalMoves, sandboxPick, sandboxState, selectedSq]);

  const handlePremoveClick = (sq: Square) => {
    const piece = liveState.board[sq] ?? null;
    const ply = liveState.history.length;
    const origin = premovePick !== null && premovePick.ply === ply ? premovePick.square : null;
    if (origin === null) {
      if (piece?.color === opponent.humanColor) {
        setPremovePick({ square: sq, ply });
      } else if (premove !== null) {
        setPremove(null);
        setAnnouncement(PREMOVE_CANCELLED_MESSAGE);
      }
      return;
    }
    if (origin === sq) {
      setPremovePick(null);
      if (premove !== null) {
        setPremove(null);
        setAnnouncement(PREMOVE_CANCELLED_MESSAGE);
      }
      return;
    }
    if (piece?.color === opponent.humanColor) {
      setPremovePick({ square: sq, ply });
      return;
    }
    if (
      isPseudoLegalCustomPremove(
        liveState.board,
        liveState.dims,
        liveState.castling,
        opponent.humanColor,
        origin,
        sq,
      )
    ) {
      setPremovePick(null);
      if (
        isPromotionCustomPremove(liveState.board, liveState.dims, opponent.humanColor, origin, sq)
      ) {
        setPremovePromo({ from: origin, to: sq, ply });
      } else {
        setPremove({ from: origin, to: sq });
        setAnnouncement(PREMOVE_SET_MESSAGE);
      }
      return;
    }
    setPremovePick(null);
    if (premove !== null) {
      setPremove(null);
      setAnnouncement(PREMOVE_CANCELLED_MESSAGE);
    }
  };

  const applySandboxMove = (from: Square, to: Square, promotion?: PromotionRole): boolean => {
    if (sandboxState === null) return false;
    const match = legalMoves.find(
      (m) => m.from === from && m.to === to && (promotion === undefined || m.promotion === promotion),
    );
    if (match === undefined) return false;
    const next = applyVariableMove(sandboxState, match);
    setSandboxState(next);
    setSandboxPick(null);
    return true;
  };

  const handleSquareClick = (sq: Square) => {
    setFocusedSq(sq);
    if (sandboxState !== null) {
      if (sandboxState.status.status !== 'ongoing') return;
      const p = sandboxState.board[sq] ?? null;
      if (sandboxPick === null) {
        if (p?.color === sandboxState.turn) setSandboxPick(sq);
        return;
      }
      if (sandboxPick === sq) {
        setSandboxPick(null);
        return;
      }
      if (applySandboxMove(sandboxPick, sq)) return;
      setSandboxPick(p?.color === sandboxState.turn ? sq : null);
      return;
    }
    if (canPremove) {
      handlePremoveClick(sq);
      return;
    }
    if (isFinished || isReviewing || pendingPromo !== null) return;
    const piece = liveState.board[sq] ?? null;
    if (selectedSq === null) {
      if (piece?.color === liveState.turn) setSelectedSq(sq);
      return;
    }
    if (selectedSq === sq) {
      setSelectedSq(null);
      return;
    }
    if (targets.has(sq)) {
      applyMoveRecord(selectedSq, sq);
      return;
    }
    setSelectedSq(piece?.color === liveState.turn ? sq : null);
  };

  const handleDrop = (from: Square, to: Square) => {
    if (from === to) {
      setDragFromSq(null);
      return;
    }
    if (sandboxState !== null) {
      if (sandboxState.status.status === 'ongoing') applySandboxMove(from, to);
      setDragFromSq(null);
      return;
    }
    if (canPremove) {
      if (
        isPseudoLegalCustomPremove(
          liveState.board,
          liveState.dims,
          liveState.castling,
          opponent.humanColor,
          from,
          to,
          { allowOwnTarget: true },
        )
      ) {
        setPremovePick(null);
        if (
          isPromotionCustomPremove(
            liveState.board,
            liveState.dims,
            opponent.humanColor,
            from,
            to,
          )
        ) {
          setPremovePromo({ from, to, ply: liveState.history.length });
        } else {
          setPremove({ from, to });
          setAnnouncement(PREMOVE_SET_MESSAGE);
        }
      }
      setDragFromSq(null);
      return;
    }
    if (!isFinished && !isReviewing) {
      applyMoveRecord(from, to);
    }
    setDragFromSq(null);
  };

  const handleSanSubmit = (rawSan: string) => {
    const token = rawSan.trim();
    if (token.length === 0 || isFinished || isBotTurn || isReviewing) return;
    try {
      const next = applyVariableSanMove(liveState, token);
      const last = next.history[next.history.length - 1];
      if (last !== undefined) {
        setHistoryStates((prev) => [...prev, next]);
        setSanError(null);
        setAnnouncement(`${liveState.turn === 'w' ? 'White' : 'Black'} played ${last.san}.`);
      }
    } catch (err) {
      setSanError(err instanceof Error ? err.message : 'Invalid move.');
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>, sq: Square) => {
    const f = fileOfDims(sq, dims);
    const r = rankOfDims(sq, dims);
    const step = flipped ? -1 : 1;
    let nextSq: Square | null = null;
    if (e.key === 'ArrowRight') nextSq = f + step >= 0 && f + step < dims.width ? makeSquareDims(f + step, r, dims) : null;
    else if (e.key === 'ArrowLeft') nextSq = f - step >= 0 && f - step < dims.width ? makeSquareDims(f - step, r, dims) : null;
    else if (e.key === 'ArrowUp') nextSq = r + step >= 0 && r + step < dims.height ? makeSquareDims(f, r + step, dims) : null;
    else if (e.key === 'ArrowDown') nextSq = r - step >= 0 && r - step < dims.height ? makeSquareDims(f, r - step, dims) : null;
    else if (e.key === 'Escape') {
      e.preventDefault();
      if (canPremove) {
        setPremovePick(null);
        setPremovePromo(null);
        if (premove !== null) {
          setPremove(null);
          setAnnouncement(PREMOVE_CANCELLED_MESSAGE);
        }
      } else {
        setSelectedSq(null);
        setSandboxPick(null);
      }
      return;
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleSquareClick(sq);
      return;
    }
    if (nextSq !== null) {
      e.preventDefault();
      setFocusedSq(nextSq);
      squareRefs.current[nextSq]?.focus();
    }
  };

  const resetGame = () => {
    workerRef.current?.terminate();
    workerRef.current = null;
    setHistoryStates([createGameFromCustomSetup(setup)]);
    setSelectedSq(null);
    setPendingPromo(null);
    setPremove(null);
    setPremovePick(null);
    setPremovePromo(null);
    setSandboxState(null);
    setSandboxPick(null);
    setShortcutsOpen(false);
    setConfirmResign(false);
    setDrawOfferFrom(null);
    setTimeoutWinner(null);
    setBotThinking(false);
    setWorkerError(null);
    setReviewStatus('idle');
    setReviewReport(null);
    setReviewPly(null);
    setShowBestMove(false);
    setAutoPlaying(false);
    setClockMs(clockConfig !== null ? { w: clockConfig.baseMs, b: clockConfig.baseMs } : null);
    setAnnouncement('Custom game restarted.');
  };

  const statusText = (() => {
    if (timeoutWinner !== null) return `${timeoutWinner === 'w' ? 'White' : 'Black'} wins on time`;
    if (liveState.status.status === 'checkmate') {
      return `Checkmate — ${liveState.status.winner === 'w' ? 'White' : 'Black'} wins`;
    }
    if (liveState.status.status === 'resigned') {
      return `${liveState.status.winner === 'w' ? 'White' : 'Black'} wins by resignation`;
    }
    if (liveState.status.status === 'draw') {
      return `Draw (${liveState.status.reason.replace('-', ' ')})`;
    }
    if (botThinking) return `Bot thinking (up to depth ${opponent.botDepth})…`;
    return `${liveState.turn === 'w' ? 'White' : 'Black'} to move${inCheck ? ' — in check' : ''}`;
  })();

  const reviewClassification: MoveClassification | null =
    activeReviewMove !== null
      ? classifyDelta(
          activeReviewMove.relativeDeltaCp,
          activeReviewMove.bestMoveUci === activeReviewMove.uci,
        )
      : null;

  const reviewOverlay =
    sandboxState === null && activeReviewMove !== null && reviewClassification !== null
      ? {
          playedUci: activeReviewMove.uci,
          bestMoveUci: activeReviewMove.bestMoveUci,
          classification: reviewClassification,
          showPreMoveBoard: showBestMove,
        }
      : null;

  const activePremovePick =
    canPremove && premovePick !== null && premovePick.ply === liveState.history.length
      ? premovePick.square
      : null;

  const board3DHighlights: Board3DHighlightState = useMemo(
    () => ({
      selectedSquare:
        sandboxState !== null
          ? sandboxPick
          : canPremove
            ? activePremovePick
            : selectedSq,
      legalTargets: targets,
      lastMoveFrom: lastMove?.move.from ?? null,
      lastMoveTo: lastMove?.move.to ?? null,
      checkSquare: !isFinished || sandboxState !== null ? checkKingSq : null,
      premoveFrom: canPremove && premove !== null ? premove.from : null,
      premoveTo: canPremove && premove !== null ? premove.to : null,
      peekSquare: null,
      selectablePawnSquares: EMPTY_SQ_SET,
      postGameSecretSquares: EMPTY_SQ_SET,
      revealedQueenIds: EMPTY_ID_SET,
    }),
    [
      activePremovePick,
      canPremove,
      checkKingSq,
      isFinished,
      lastMove,
      premove,
      sandboxPick,
      sandboxState,
      selectedSq,
      targets,
    ],
  );

  const topColor: Color = flipped ? 'w' : 'b';
  const bottomColor: Color = flipped ? 'b' : 'w';

  const squares: Square[] = [];
  for (let row = 0; row < dims.height; row++) {
    const rank = flipped ? row : dims.height - 1 - row;
    for (let col = 0; col < dims.width; col++) {
      const file = flipped ? dims.width - 1 - col : col;
      squares.push(makeSquareDims(file, rank, dims));
    }
  }

  const boardStyle = {
    '--board-cols': String(dims.width),
    '--board-rows': String(dims.height),
    aspectRatio: `${dims.width} / ${dims.height}`,
  } as CSSProperties;

  const renderPlayerStrip = (color: Color) => {
    const active = !isFinished && !isReviewing && liveState.turn === color;
    return (
      <div className={`player-card${active ? ' player-card--active' : ''}`}>
        <div className="player-identity">
          <div className="player-name-row">
            <span className={`player-swatch player-swatch--${color}`} aria-hidden="true" />
            <span className="player-name">{color === 'w' ? 'White' : 'Black'}</span>
            {opponent.type === 'bot' && color !== opponent.humanColor && (
              <span className="badge">{diffPreset.label}</span>
            )}
            {active && (
              <span className="turn-tag">{inCheck ? 'In check' : 'To move'}</span>
            )}
          </div>
          <CapturedPieces
            owner={color}
            capturedPieces={displayedState.capturedPieces}
            board={displayedState.board}
          />
        </div>
        <Clock color={color} active={active} clock={clockState} />
      </div>
    );
  };

  return (
    <main className="game-layout" data-testid="custom-game-view">
      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {announcement}
      </div>

      <div className={`board-column${showRelativeEval || isReviewing ? ' board-column--with-eval' : ''}`} aria-label="Custom chessboard">
        {renderPlayerStrip(topColor)}

        {(showRelativeEval || isReviewing) && (
          <EvalBar
            whiteWinProb={cpToWhiteWinProb01(relativeCpWhite)}
            label={formatEvalLabel(relativeCpWhite)}
            flipped={flipped}
            isGameOver={isFinished && !isReviewing}
          />
        )}

        {viewMode !== '2d' ? (
          <Suspense
            fallback={
              <div className="board-bezel custom-board-bezel">
                <p className="help-text" style={{ padding: '2rem', textAlign: 'center' }}>
                  Loading 3D board…
                </p>
              </div>
            }
          >
            <LazyBoard3DViewport
              dims={dims}
              board={displayedState.board}
              flipped={flipped}
              themeId={board3DTheme}
              cameraMode={viewMode === '3d-top-down' ? 'top-down' : 'perspective'}
              highlights={board3DHighlights}
              moveCount={displayedState.history.length}
              lastMoveFrom={lastMove?.move.from ?? null}
              lastMoveTo={lastMove?.move.to ?? null}
              reviewOverlay={reviewOverlay}
              onSquareClick={handleSquareClick}
              onDragMove={handleDrop}
              onContextMenu={
                canPremove && premove !== null
                  ? () => {
                      setPremovePick(null);
                      setPremove(null);
                      setAnnouncement(PREMOVE_CANCELLED_MESSAGE);
                    }
                  : undefined
              }
              onFallbackTo2D={onFallbackTo2D}
              testId="custom-board-3d"
            >
              <div
                className="board3d-a11y-grid"
                style={{
                  gridTemplateColumns: `repeat(${dims.width}, 1fr)`,
                  gridTemplateRows: `repeat(${dims.height}, 1fr)`,
                }}
                role="grid"
                aria-label={`Custom ${dims.width} by ${dims.height} chess board, 3D ${viewMode === '3d-top-down' ? 'top-down' : 'perspective'} view`}
              >
                {squares.map((sq) => {
                  const piece = displayedState.board[sq] ?? null;
                  const alg = squareToAlgebraicDims(sq, dims);
                  return (
                    <button
                      key={sq}
                      ref={(el) => {
                        squareRefs.current[sq] = el;
                      }}
                      type="button"
                      role="gridcell"
                      data-square={alg}
                      className="board3d-a11y-cell"
                      tabIndex={focusedSq === sq ? 0 : -1}
                      aria-label={`${alg}, ${piece === null ? 'empty' : `${piece.color === 'w' ? 'White' : 'Black'} ${ROLE_NAME[piece.role]}`}`}
                      onClick={() => {
                        handleSquareClick(sq);
                      }}
                      onKeyDown={(e) => {
                        handleKeyDown(e, sq);
                      }}
                    />
                  );
                })}
              </div>
            </LazyBoard3DViewport>
          </Suspense>
        ) : (
          <div className="board-bezel custom-board-bezel">
            <div
              className="board-grid custom-board-grid"
              style={boardStyle}
              role="grid"
              aria-label={`Custom ${dims.width} by ${dims.height} chess board`}
            >
              {squares.map((sq) => {
                const piece = displayedState.board[sq] ?? null;
                const f = fileOfDims(sq, dims);
                const r = rankOfDims(sq, dims);
                const light = isLightSquareDims(sq, dims);
                const isSelected =
                  sandboxState !== null
                    ? sandboxPick === sq
                    : canPremove
                      ? activePremovePick === sq
                      : selectedSq === sq;
                const isPremoveSq =
                  canPremove && premove !== null && (premove.from === sq || premove.to === sq);
                const isLast =
                  lastMove !== null && (lastMove.move.from === sq || lastMove.move.to === sq);
                const isCheck = (!isFinished || sandboxState !== null) && checkKingSq === sq;
                const isTarget = targets.has(sq);
                const isCap = targets.get(sq) === true;
                const alg = squareToAlgebraicDims(sq, dims);
                const showRankLabel = flipped ? f === dims.width - 1 : f === 0;
                const showFileLabel = flipped ? r === dims.height - 1 : r === 0;
                const canDragPiece =
                  sandboxState !== null
                    ? sandboxState.status.status === 'ongoing' && piece?.color === sandboxState.turn
                    : canPremove
                      ? piece?.color === opponent.humanColor
                      : piece?.color === liveState.turn && !isFinished && !isReviewing;

                return (
                  <button
                    key={sq}
                    ref={(el) => {
                      squareRefs.current[sq] = el;
                    }}
                    type="button"
                    role="gridcell"
                    data-square={alg}
                    tabIndex={focusedSq === sq ? 0 : -1}
                    draggable={canDragPiece}
                    className={[
                      'square',
                      light ? 'square--light' : 'square--dark',
                      isLast ? 'square--last' : '',
                      isPremoveSq ? 'square--premove' : '',
                      isSelected ? 'square--selected' : '',
                      isCheck ? 'square--check' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    aria-label={`${alg}, ${piece !== null ? `${piece.color === 'w' ? 'White' : 'Black'} ${ROLE_NAME[piece.role]}` : 'empty'}`}
                    onClick={() => {
                      handleSquareClick(sq);
                    }}
                    onContextMenu={(e) => {
                      if (canPremove && premove !== null) {
                        e.preventDefault();
                        setPremovePick(null);
                        setPremove(null);
                        setAnnouncement(PREMOVE_CANCELLED_MESSAGE);
                      }
                    }}
                    onKeyDown={(e) => {
                      handleKeyDown(e, sq);
                    }}
                    onDragStart={() => {
                      if (canDragPiece) {
                        setDragFromSq(sq);
                        if (sandboxState !== null) setSandboxPick(sq);
                        else if (canPremove) setPremovePick({ square: sq, ply: liveState.history.length });
                        else setSelectedSq(sq);
                      }
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                    }}
                    onDrop={(e: DragEvent<HTMLButtonElement>) => {
                      e.preventDefault();
                      if (dragFromSq !== null) handleDrop(dragFromSq, sq);
                    }}
                  >
                    {showRankLabel && (
                      <span className="square-coord square-coord--rank" aria-hidden="true">
                        {VAR_RANKS[r]}
                      </span>
                    )}
                    {showFileLabel && (
                      <span className="square-coord square-coord--file" aria-hidden="true">
                        {VAR_FILES[f]}
                      </span>
                    )}
                    {piece !== null && (
                      <span className="piece-slot">
                        <ChessPiece color={piece.color} role={piece.role} />
                      </span>
                    )}
                    {isTarget && (
                      <span
                        className={isCap ? 'target-ring' : 'target-dot'}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}

              {reviewOverlay !== null && (() => {
                let p: ReturnType<typeof parseUciDims> | null;
                try {
                  p = parseUciDims(reviewOverlay.playedUci, dims);
                } catch {
                  p = null;
                }
                if (p === null) return null;
                const playedColor = CLASS_COLOR[reviewOverlay.classification];
                const badgeSymbol = CLASS_BADGE_SYMBOL[reviewOverlay.classification];
                const toCoord = (sq: Square) => ({
                  x: (flipped ? dims.width - 1 - fileOfDims(sq, dims) : fileOfDims(sq, dims)) + 0.5,
                  y: (flipped ? rankOfDims(sq, dims) : dims.height - 1 - rankOfDims(sq, dims)) + 0.5,
                });
                const a = toCoord(p.from);
                const b = toCoord(p.to);
                return (
                  <svg
                    className="board-arrow-layer"
                    viewBox={`0 0 ${dims.width} ${dims.height}`}
                    aria-hidden="true"
                  >
                    <line
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke={playedColor}
                      strokeOpacity="0.82"
                      strokeWidth="0.14"
                      strokeLinecap="round"
                    />
                    {reviewOverlay.showPreMoveBoard &&
                      reviewOverlay.bestMoveUci !== null &&
                      reviewOverlay.bestMoveUci !== reviewOverlay.playedUci &&
                      (() => {
                        try {
                          const bp = parseUciDims(reviewOverlay.bestMoveUci, dims);
                          const ba = toCoord(bp.from);
                          const bb = toCoord(bp.to);
                          return (
                            <line
                              x1={ba.x}
                              y1={ba.y}
                              x2={bb.x}
                              y2={bb.y}
                              stroke="#1f6f3b"
                              strokeOpacity="0.9"
                              strokeWidth="0.14"
                              strokeLinecap="round"
                            />
                          );
                        } catch {
                          return null;
                        }
                      })()}
                    {!reviewOverlay.showPreMoveBoard && (
                      <g data-testid="review-dest-badge">
                        <circle
                          cx={Math.min(dims.width - 0.24, b.x + 0.28)}
                          cy={Math.max(0.24, b.y - 0.28)}
                          r="0.22"
                          fill={playedColor}
                          stroke="#fff"
                          strokeWidth="0.045"
                        />
                        <text
                          x={Math.min(dims.width - 0.24, b.x + 0.28)}
                          y={Math.max(0.24, b.y - 0.28) + 0.08}
                          textAnchor="middle"
                          fill="#fff"
                          fontSize="0.22"
                          fontWeight="800"
                        >
                          {badgeSymbol}
                        </text>
                      </g>
                    )}
                  </svg>
                );
              })()}
            </div>
          </div>
        )}

        {pendingPromo !== null && (
          <PromotionPicker
            color={liveState.turn}
            onChoose={(role) => {
              applyMoveRecord(pendingPromo.from, pendingPromo.to, role);
            }}
            onCancel={() => {
              setPendingPromo(null);
            }}
          />
        )}

        {canPremove && premovePromo !== null && premovePromo.ply === liveState.history.length && (
          <PromotionPicker
            color={opponent.humanColor}
            title="Premove promotion"
            onChoose={(role) => {
              setPremove({ from: premovePromo.from, to: premovePromo.to, promotion: role });
              setPremovePromo(null);
              setAnnouncement(PREMOVE_SET_MESSAGE);
            }}
            onCancel={() => {
              setPremovePromo(null);
            }}
          />
        )}

        {renderPlayerStrip(bottomColor)}
      </div>

      <aside className="side-panel">
        <div className="panel-card console-header">
          <div className="console-pill-row">
            <span className="badge badge--accent">
              Custom {dims.width}×{dims.height} · {opponent.type === 'bot' ? `vs Bot · ${diffPreset.label}` : 'Pass & Play'}
            </span>
            {liveState.history.length > 0 && (
              <span className="help-text mono">Ply {liveState.history.length}</span>
            )}
          </div>
          <p className="console-status">{statusText}</p>
          {workerError !== null && (
            <p className="san-error" role="alert">{workerError}</p>
          )}
        </div>

        {isFinished && reviewStatus !== 'done' && (
          <div className="panel-card gameover-card" role="status">
            <p className="gameover-title">{statusText}</p>
            <div className="controls-row">
              {liveState.history.length > 0 && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={reviewStatus === 'running'}
                  onClick={startCustomReview}
                >
                  {reviewStatus === 'running' ? 'Analyzing…' : 'Review game'}
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={resetGame}>
                Rematch
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  onEditSetup(setup);
                }}
              >
                Edit setup
              </button>
            </div>
          </div>
        )}

        {reviewStatus === 'done' && reviewReport !== null && (() => {
          const prevPlyVal = getPrevPly(adaptedReviewMoves, reviewPly);
          const nextPlyVal = getNextPly(adaptedReviewMoves, reviewPly);
          const prevKeyVal = getPrevKeyMomentPly(adaptedReviewMoves, reviewPly);
          const nextKeyVal = getNextKeyMomentPly(adaptedReviewMoves, reviewPly);
          const firstPlyVal = adaptedReviewMoves[0]?.ply ?? null;
          const lastPlyVal = adaptedReviewMoves[adaptedReviewMoves.length - 1]?.ply ?? null;
          return (
            <section className="panel-card review-panel" aria-label="Relative evaluation review">
              <div className="review-header">
                <div>
                  <h2 className="panel-title">Game Review</h2>
                  <p className="help-text">
                    Depth {reviewReport.searchDepth} · {dims.width === 8 && dims.height === 8 ? 'Standard 8×8 search' : 'relative eval'}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setAutoPlaying(false);
                    setReviewStatus('idle');
                    setReviewReport(null);
                    setReviewPly(null);
                    setShowBestMove(false);
                    setSandboxState(null);
                    setSandboxPick(null);
                    setShortcutsOpen(false);
                  }}
                >
                  Close
                </button>
              </div>

              <div className="review-nav-bar" role="group" aria-label="Review navigation">
                <button
                  type="button"
                  className="btn btn-sm review-nav-btn"
                  aria-label="First move"
                  disabled={firstPlyVal === null || reviewPly === firstPlyVal}
                  onClick={() => {
                    if (firstPlyVal !== null) jumpToReviewPly(firstPlyVal);
                  }}
                >
                  |&lt;
                </button>
                <button
                  type="button"
                  className="btn btn-sm review-nav-btn"
                  aria-label="Previous key moment"
                  title="Previous key moment (mistake or blunder)"
                  disabled={prevKeyVal === null}
                  onClick={() => {
                    if (prevKeyVal !== null) jumpToReviewPly(prevKeyVal);
                  }}
                >
                  &laquo;
                </button>
                <button
                  type="button"
                  className="btn btn-sm review-nav-btn"
                  aria-label="Previous move"
                  disabled={prevPlyVal === null}
                  onClick={() => {
                    if (prevPlyVal !== null) jumpToReviewPly(prevPlyVal);
                  }}
                >
                  &lsaquo;
                </button>
                <button
                  type="button"
                  className="btn btn-sm review-nav-btn review-nav-play"
                  aria-pressed={autoPlaying}
                  onClick={() => {
                    setSandboxState(null);
                    setSandboxPick(null);
                    if (!autoPlaying && nextPlyVal === null && firstPlyVal !== null) {
                      setReviewPly(firstPlyVal);
                    }
                    setAutoPlaying((v) => !v);
                  }}
                >
                  {autoPlaying ? 'Pause' : 'Play'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm review-nav-btn"
                  aria-label="Next move"
                  disabled={nextPlyVal === null}
                  onClick={() => {
                    if (nextPlyVal !== null) jumpToReviewPly(nextPlyVal);
                  }}
                >
                  &rsaquo;
                </button>
                <button
                  type="button"
                  className="btn btn-sm review-nav-btn"
                  aria-label="Next key moment"
                  title="Next key moment (mistake or blunder)"
                  disabled={nextKeyVal === null}
                  onClick={() => {
                    if (nextKeyVal !== null) jumpToReviewPly(nextKeyVal);
                  }}
                >
                  &raquo;
                </button>
                <button
                  type="button"
                  className="btn btn-sm review-nav-btn"
                  aria-label="Last move"
                  disabled={lastPlyVal === null || reviewPly === lastPlyVal}
                  onClick={() => {
                    if (lastPlyVal !== null) jumpToReviewPly(lastPlyVal);
                  }}
                >
                  &gt;|
                </button>
                <button
                  type="button"
                  className="btn btn-sm review-nav-btn"
                  aria-label="Keyboard shortcuts"
                  aria-expanded={shortcutsOpen}
                  onClick={() => {
                    setShortcutsOpen((v) => !v);
                  }}
                >
                  ?
                </button>
              </div>

              {shortcutsOpen && (
                <div className="shortcuts-popover" role="region" aria-label="Review keyboard shortcuts">
                  <span><kbd>&larr;</kbd>/<kbd>&rarr;</kbd> Prev / next move</span>
                  <span><kbd>Home</kbd>/<kbd>End</kbd> First / last move</span>
                  <span><kbd>?</kbd> Toggle this help</span>
                </div>
              )}

              <ReviewEvalGraph
                moves={adaptedReviewMoves}
                selectedPly={reviewPly}
                showTruth
                showBelief={false}
                onSelectPly={(ply) => {
                  jumpToReviewPly(ply);
                }}
              />

              <div className="review-tabs" role="tablist" aria-label="Review sections">
                <button
                  type="button"
                  role="tab"
                  className="review-tab"
                  aria-selected={reviewTab === 'moves'}
                  onClick={() => {
                    setReviewTab('moves');
                  }}
                >
                  Moves
                </button>
                <button
                  type="button"
                  role="tab"
                  className="review-tab"
                  aria-selected={reviewTab === 'summary'}
                  onClick={() => {
                    setReviewTab('summary');
                  }}
                >
                  Summary
                </button>
              </div>

              {reviewTab === 'summary' ? (
                <div className="review-counts-wrap">
                  <table className="review-counts" aria-label="Move classifications">
                    <thead>
                      <tr>
                        <th>Type</th>
                        <th>White</th>
                        <th>Black</th>
                      </tr>
                    </thead>
                    <tbody>
                      {CLASS_ORDER.map((cls) => (
                        <tr key={cls}>
                          <td className="review-class-cell">
                            <ClassificationIcon classification={cls} />
                            <span>{CLASS_LABEL[cls]}</span>
                          </td>
                          <td className="mono">{classCounts.w[cls]}</td>
                          <td className="mono">{classCounts.b[cls]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="review-moves-scroll">
                  <table className="review-table" aria-label="Custom reviewed moves">
                    <thead>
                      <tr>
                        <th>Ply</th>
                        <th>Move</th>
                        <th>Eval</th>
                        <th>Best</th>
                      </tr>
                    </thead>
                    <tbody>
                      {reviewReport.moves.map((m) => {
                        const cls = classifyDelta(m.relativeDeltaCp, m.bestMoveUci === m.uci);
                        return (
                          <tr
                            key={m.ply}
                            className={reviewPly === m.ply ? 'review-row--selected' : undefined}
                            onClick={() => {
                              jumpToReviewPly(m.ply);
                            }}
                          >
                            <td className="mono">{m.ply}</td>
                            <td className="mono">
                              <span
                                className="move-class-dot"
                                style={{ backgroundColor: CLASS_COLOR[cls] }}
                              />{' '}
                              {m.san}
                            </td>
                            <td className="mono">{formatEvalLabel(m.relativeEvalAfterWhiteCp)}</td>
                            <td className="mono">{m.bestMoveUci ?? '—'}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {activeReviewMove !== null && reviewClassification !== null && (
                <div className="coach-card" data-testid="custom-coach-card">
                  <div className="coach-card-top">
                    <span className="coach-move-badge">
                      <ClassificationIcon classification={reviewClassification} />
                      <strong className="mono">{activeReviewMove.san}</strong>
                      <span
                        className="coach-class-tag"
                        style={{ color: CLASS_COLOR[reviewClassification] }}
                      >
                        {CLASS_BADGE_SYMBOL[reviewClassification]} {CLASS_LABEL[reviewClassification]}
                      </span>
                    </span>
                    <div className="controls-row">
                      <button
                        type="button"
                        className="btn btn-sm"
                        aria-pressed={showBestMove}
                        disabled={
                          sandboxState !== null ||
                          activeReviewMove.bestMoveUci === null ||
                          activeReviewMove.bestMoveUci === activeReviewMove.uci
                        }
                        onClick={() => {
                          setShowBestMove((v) => !v);
                        }}
                      >
                        {showBestMove ? 'After move' : 'Show best move'}
                      </button>
                      {sandboxState === null ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            const base = showBestMove
                              ? historyStates[Math.max(0, activeReviewMove.ply - 1)]
                              : historyStates[activeReviewMove.ply];
                            if (base !== undefined) {
                              setAutoPlaying(false);
                              setSandboxState(base);
                              setSandboxPick(null);
                            }
                          }}
                        >
                          Try it
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => {
                            setSandboxState(null);
                            setSandboxPick(null);
                          }}
                        >
                          Reset
                        </button>
                      )}
                    </div>
                  </div>
                  <p className="coach-line">
                    {sandboxState !== null
                      ? `Sandbox active · eval ${formatEvalLabel(relativeCpWhite)}. Play moves on the board or click Reset.`
                      : `Eval ${formatEvalLabel(activeReviewMove.relativeEvalAfterWhiteCp)}${
                          activeReviewMove.bestMoveUci !== null &&
                          activeReviewMove.bestMoveUci !== activeReviewMove.uci
                            ? ` · Best was ${activeReviewMove.bestMoveUci}`
                            : ' · Matches engine top move'
                        }`}
                  </p>
                </div>
              )}

              <p className="help-text">{reviewReport.note}</p>
            </section>
          );
        })()}

        <MoveList
          history={liveState.history}
          revealEvents={[]}
          reviewOpen={isReviewing}
        />

        {!isFinished && !isReviewing && (
          <KeyboardMoveInput
            disabled={isBotTurn}
            sanError={sanError}
            placeholder="e.g. e4, Nf3, b5"
            onSubmitSan={handleSanSubmit}
          />
        )}

        <section className="panel-card controls-card" aria-label="Controls">
          <h2 className="panel-title">Controls</h2>
          <div className="controls-grid">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setFlipped((prev) => !prev);
              }}
            >
              Flip board
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={historyStates.length <= 1 || isFinished}
              onClick={() => {
                const steps = opponent.type === 'bot' && historyStates.length >= 3 ? 2 : 1;
                setHistoryStates((prev) =>
                  prev.length > steps ? prev.slice(0, -steps) : prev.slice(0, 1),
                );
                setSelectedSq(null);
                setPremove(null);
                setPremovePick(null);
                setPremovePromo(null);
              }}
            >
              Undo
            </button>
            {!isFinished && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={drawOfferFrom !== null}
                onClick={() => {
                  setDrawOfferFrom(liveState.turn);
                }}
              >
                Offer draw
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={resetGame}>
              New game
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                onEditSetup(setup);
              }}
            >
              Edit setup
            </button>
            <button type="button" className="btn btn-sm" onClick={onExit}>
              Modes
            </button>
            {!isFinished && (
              <button
                type="button"
                className="btn btn-sm btn-danger"
                disabled={confirmResign}
                onClick={() => {
                  setConfirmResign(true);
                }}
              >
                Resign
              </button>
            )}
          </div>

          <label className="remind-toggle">
            <input
              type="checkbox"
              checked={showRelativeEval}
              onChange={() => {
                setShowRelativeEval((prev) => !prev);
              }}
            />
            <span>Show relative evaluation</span>
          </label>
          {showRelativeEval && (
            <p className="help-text">
              Relative evaluation: {formatEvalLabel(relativeCpWhite)} (approx.)
            </p>
          )}

          <SoundControlRow
            soundEnabled={soundEnabled}
            soundVolume={soundVolume}
            onToggle={() => {
              const next = !soundEnabled;
              setSoundEnabled(next);
              saveSoundEnabled(next);
            }}
            onVolumeChange={(v) => {
              setSoundVolume(v);
              saveSoundVolume(v);
            }}
          />

          {confirmResign && !isFinished && (
            <div className="inline-prompt" role="alertdialog" aria-label="Confirm resignation">
              <span>Resign as {liveState.turn === 'w' ? 'White' : 'Black'}?</span>
              <div className="controls-row">
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => {
                    setHistoryStates((prev) => [
                      ...prev,
                      resignVariableGame(liveState, liveState.turn),
                    ]);
                    setConfirmResign(false);
                  }}
                >
                  Confirm resign
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setConfirmResign(false);
                  }}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {drawOfferFrom !== null && !isFinished && (
            <div className="inline-prompt" role="alertdialog" aria-label="Draw offer">
              <span>{drawOfferFrom === 'w' ? 'White' : 'Black'} offers a draw.</span>
              <div className="controls-row">
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => {
                    setHistoryStates((prev) => [
                      ...prev,
                      drawVariableGameByAgreement(liveState),
                    ]);
                    setDrawOfferFrom(null);
                  }}
                >
                  Accept draw
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setDrawOfferFrom(null);
                  }}
                >
                  Decline
                </button>
              </div>
            </div>
          )}
        </section>
      </aside>
    </main>
  );
}
