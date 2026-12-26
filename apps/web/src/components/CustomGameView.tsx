import {
  applyVariableMove,
  applyVariableSanMove,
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
  type PieceRole,
  type PromotionRole,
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
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import type { Board3DThemeId, BoardViewMode } from '../features/board3d/types.js';
import { cpToWhiteWinProb01, formatEvalLabel } from '../game/evalBar.js';
import type { ClockConfig } from '../game/gameTypes.js';
import { ROLE_NAME } from '../game/pieceLabels.js';
import {
  getSharedSoundEngine,
  loadSoundEnabled,
  loadSoundVolume,
  saveSoundEnabled,
  saveSoundVolume,
} from '../shared/audio/soundEngine.js';
import type { EngineWorkerRequest, EngineWorkerResponse } from '../workers/engineWorker.js';
import {
  CUSTOM_BOT_DIFFICULTIES,
  DEFAULT_CUSTOM_BOT_DIFFICULTY,
  type CustomOpponentConfig,
} from './CustomSetupEditor.js';
import { EvalBar } from './EvalBar.js';
import { ChessPiece } from './PieceSprite.js';

const LazyCustomBoard3D = lazy(() => import('../features/board3d/components/CustomBoard3D.js'));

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
  botDepth: 4,
  botDifficulty: 'medium',
  botTimeLimitMs: 1100,
};

const MAT_VAL: Record<PieceRole, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

function formatClockMs(ms: number): string {
  const safe = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function classifyDelta(deltaCp: number, isBest: boolean): {
  label: string;
  color: string;
  symbol: string;
} {
  if (isBest || deltaCp >= -35) return { label: 'Best', color: '#1f6f3b', symbol: '✓' };
  if (deltaCp >= -90) return { label: 'Good', color: '#4d6b3c', symbol: '○' };
  if (deltaCp >= -190) return { label: 'Inaccuracy', color: '#a67410', symbol: '?!' };
  if (deltaCp >= -360) return { label: 'Mistake', color: '#b85014', symbol: '?' };
  return { label: 'Blunder', color: '#a62626', symbol: '??' };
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
  const [sanInput, setSanInput] = useState('');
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
  const [showBestMove, setShowBestMove] = useState(false);
  const [autoPlaying, setAutoPlaying] = useState(false);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const squareRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const liveState = historyStates[historyStates.length - 1] ?? createGameFromCustomSetup(setup);
  const isReviewing = reviewStatus === 'done' && reviewReport !== null && reviewPly !== null;
  const activeReviewMove = isReviewing
    ? reviewReport.moves.find((m) => m.ply === reviewPly) ?? null
    : null;

  const displayedState =
    activeReviewMove !== null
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
  const legalMoves = useMemo(
    () => (isFinished || isReviewing ? [] : getVariableLegalMoves(liveState)),
    [isFinished, isReviewing, liveState],
  );
  const inCheck = useMemo(
    () => isVariableInCheck(displayedState.board, dims, displayedState.turn),
    [dims, displayedState.board, displayedState.turn],
  );
  const checkKingSq = inCheck
    ? findVariableKingSquare(displayedState.board, dims, displayedState.turn)
    : null;
  const lastMove = displayedState.history[displayedState.history.length - 1] ?? null;
  const relativeCpWhite = useMemo(
    () =>
      activeReviewMove !== null
        ? activeReviewMove.relativeEvalAfterWhiteCp
        : evaluateVariableCpWhite(liveState),
    [activeReviewMove, liveState],
  );

  // Material totals for clean player strip advantage badge
  const materialDiff = useMemo(() => {
    let w = 0;
    let b = 0;
    for (const p of displayedState.board) {
      if (p === null || p === undefined) continue;
      if (p.color === 'w') w += MAT_VAL[p.role];
      else b += MAT_VAL[p.role];
    }
    return w - b;
  }, [displayedState.board]);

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
    const engine = getSharedSoundEngine();
    engine.setEnabled(soundEnabled);
    engine.setVolume(soundVolume);
  }, [soundEnabled, soundVolume]);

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
    if (!autoPlaying || !isReviewing || reviewReport === null || reviewPly === null) return;
    if (reviewPly >= reviewReport.moves.length) {
      setAutoPlaying(false);
      return;
    }
    const id = window.setInterval(() => {
      setReviewPly((prev) => {
        if (prev === null || reviewReport === null || prev >= reviewReport.moves.length) {
          setAutoPlaying(false);
          return prev;
        }
        setShowBestMove(false);
        return prev + 1;
      });
    }, 1000);
    return () => {
      window.clearInterval(id);
    };
  }, [autoPlaying, isReviewing, reviewPly, reviewReport]);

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
      const engine = getSharedSoundEngine();
      if (chosen.capturedPieceId !== undefined) engine.play('capture');
      else engine.play('move');
      if (rec?.san.endsWith('+') === true || rec?.san.endsWith('#') === true) engine.play('check');
      if (next.status.status === 'checkmate') engine.play('gameover-win');
      else if (next.status.status === 'draw') engine.play('gameover-draw');

      if (rec !== undefined) {
        setAnnouncement(`${liveState.turn === 'w' ? 'White' : 'Black'} played ${rec.san}.`);
      }
      return true;
    },
    [clockConfig, liveState],
  );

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
    }, 260);

    worker.onmessage = (ev: MessageEvent<EngineWorkerResponse>) => {
      if (cancelled || ev.data.id !== reqId) return;
      setBotThinking(false);
      if (ev.data.type === 'search-result' && ev.data.bestMoveUci !== null) {
        try {
          const parsed = parseUciDims(ev.data.bestMoveUci, liveState.dims);
          applyMoveRecord(parsed.from, parsed.to, parsed.promotion);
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
    applyMoveRecord,
    diffPreset.maxNodes,
    diffPreset.timeLimitMs,
    isBotTurn,
    liveState.dims,
    liveState.history,
    opponent.botDepth,
    opponent.botTimeLimitMs,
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
      maxDepth: 3,
    };
    worker.postMessage(req);
  };

  const targets = useMemo(() => {
    const map = new Map<Square, boolean>();
    if (selectedSq === null || isFinished || isBotTurn || isReviewing) return map;
    for (const m of legalMoves) {
      if (m.from === selectedSq) {
        map.set(m.to, m.capturedPieceId !== undefined);
      }
    }
    return map;
  }, [isBotTurn, isFinished, isReviewing, legalMoves, selectedSq]);

  const handleSquareClick = (sq: Square) => {
    if (isFinished || isBotTurn || isReviewing || pendingPromo !== null) return;
    setFocusedSq(sq);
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
    if (!isFinished && !isBotTurn && !isReviewing && from !== to) {
      applyMoveRecord(from, to);
    }
    setDragFromSq(null);
  };

  const handleSanSubmit = (e: FormEvent) => {
    e.preventDefault();
    const token = sanInput.trim();
    if (token.length === 0 || isFinished || isBotTurn || isReviewing) return;
    try {
      const next = applyVariableSanMove(liveState, token);
      const last = next.history[next.history.length - 1];
      if (last !== undefined) {
        setHistoryStates((prev) => [...prev, next]);
        setSanInput('');
        setSanError(null);
        const engine = getSharedSoundEngine();
        if (last.move.capturedPieceId !== undefined) engine.play('capture');
        else engine.play('move');
        if (last.san.endsWith('+') || last.san.endsWith('#')) engine.play('check');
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
      setSelectedSq(null);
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

  const reviewClass =
    activeReviewMove !== null
      ? classifyDelta(
          activeReviewMove.relativeDeltaCp,
          activeReviewMove.bestMoveUci === activeReviewMove.uci,
        )
      : null;

  const reviewOverlay =
    activeReviewMove !== null && reviewClass !== null
      ? {
          uci: activeReviewMove.uci,
          bestMoveUci: activeReviewMove.bestMoveUci,
          color: reviewClass.color,
          symbol: reviewClass.symbol,
          showBest: showBestMove,
        }
      : null;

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

  const movePairs: { num: number; w: (typeof liveState.history)[number]; b?: (typeof liveState.history)[number] }[] = [];
  for (let i = 0; i < liveState.history.length; i += 2) {
    const wMove = liveState.history[i];
    if (wMove === undefined) continue;
    const bMove = liveState.history[i + 1];
    movePairs.push({
      num: Math.floor(i / 2) + 1,
      w: wMove,
      ...(bMove !== undefined ? { b: bMove } : {}),
    });
  }

  const renderPlayerStrip = (color: Color) => {
    const active = !isFinished && !isReviewing && liveState.turn === color;
    const cap = displayedState.capturedPieces.filter((p) => p.color !== color);
    const adv = color === 'w' ? materialDiff : -materialDiff;
    return (
      <div className={`player-strip${active ? ' player-strip--active' : ''}`}>
        <div className="player-meta">
          <span className={`player-swatch player-swatch--${color}`} aria-hidden="true" />
          <span className="player-name">{color === 'w' ? 'White' : 'Black'}</span>
          {opponent.type === 'bot' && color !== opponent.humanColor && (
            <span className="badge">{diffPreset.label}</span>
          )}
          {active && (
            <span className="turn-tag">{inCheck ? 'In check' : 'To move'}</span>
          )}
          {cap.length > 0 && (
            <span className="captured-strip" aria-label={`Captured by ${color === 'w' ? 'White' : 'Black'}`}>
              {cap.slice(0, 12).map((p) => (
                <span key={p.id} className="captured-icon">
                  <ChessPiece color={p.color} role={p.role} />
                </span>
              ))}
              {cap.length > 12 && <span className="help-text mono">+{cap.length - 12}</span>}
            </span>
          )}
          {adv > 0 && <span className="badge">+{adv}</span>}
        </div>
        {clockMs !== null && (
          <span className={`clock mono${active ? ' clock--active' : ''}`}>
            {formatClockMs(clockMs[color])}
          </span>
        )}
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
            <LazyCustomBoard3D
              dims={dims}
              board={displayedState.board}
              flipped={flipped}
              themeId={board3DTheme}
              cameraMode={viewMode === '3d-top-down' ? 'top-down' : 'perspective'}
              selectedSquare={selectedSq}
              legalTargets={targets}
              lastMoveFrom={lastMove?.move.from ?? null}
              lastMoveTo={lastMove?.move.to ?? null}
              checkSquare={!isFinished ? checkKingSq : null}
              reviewOverlay={reviewOverlay}
              onSquareClick={handleSquareClick}
              onDragMove={handleDrop}
              onFallbackTo2D={onFallbackTo2D}
            />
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
                const isSelected = selectedSq === sq;
                const isLast =
                  lastMove !== null && (lastMove.move.from === sq || lastMove.move.to === sq);
                const isCheck = !isFinished && checkKingSq === sq;
                const isTarget = targets.has(sq);
                const isCap = targets.get(sq) === true;
                const alg = squareToAlgebraicDims(sq, dims);
                const showRankLabel = flipped ? f === dims.width - 1 : f === 0;
                const showFileLabel = flipped ? r === dims.height - 1 : r === 0;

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
                    draggable={piece?.color === liveState.turn && !isFinished && !isBotTurn && !isReviewing}
                    className={[
                      'square',
                      light ? 'square--light' : 'square--dark',
                      isLast ? 'square--last' : '',
                      isSelected ? 'square--selected' : '',
                      isCheck ? 'square--check' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    aria-label={`${alg}, ${piece !== null ? `${piece.color === 'w' ? 'White' : 'Black'} ${ROLE_NAME[piece.role]}` : 'empty'}`}
                    onClick={() => {
                      handleSquareClick(sq);
                    }}
                    onKeyDown={(e) => {
                      handleKeyDown(e, sq);
                    }}
                    onDragStart={() => {
                      if (piece?.color === liveState.turn && !isFinished && !isBotTurn && !isReviewing) {
                        setDragFromSq(sq);
                        setSelectedSq(sq);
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
                let p: ReturnType<typeof parseUciDims> | null = null;
                try {
                  p = parseUciDims(reviewOverlay.uci, dims);
                } catch {
                  p = null;
                }
                if (p === null) return null;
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
                      stroke={reviewOverlay.color}
                      strokeOpacity="0.82"
                      strokeWidth="0.14"
                      strokeLinecap="round"
                    />
                    {!reviewOverlay.showBest && (
                      <g data-testid="review-dest-badge">
                        <circle
                          cx={Math.min(dims.width - 0.24, b.x + 0.28)}
                          cy={Math.max(0.24, b.y - 0.28)}
                          r="0.22"
                          fill={reviewOverlay.color}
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
                          {reviewOverlay.symbol}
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
          <div className="promotion-backdrop">
            <div className="promotion-dialog" role="dialog" aria-modal="true" aria-label="Choose promotion piece">
              <p className="promotion-title">Promote pawn</p>
              <div className="promotion-choices">
                {(['q', 'r', 'b', 'n'] as const).map((role) => (
                  <button
                    key={role}
                    type="button"
                    className="promotion-btn"
                    onClick={() => {
                      applyMoveRecord(pendingPromo.from, pendingPromo.to, role);
                    }}
                  >
                    <ChessPiece color={liveState.turn} role={role} />
                    <span className="promotion-label">{ROLE_NAME[role]}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setPendingPromo(null);
                }}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {renderPlayerStrip(bottomColor)}
      </div>

      <aside className="side-panel">
        <div className="panel-card console-header">
          <div className="console-pill-row">
            <span className="badge badge--accent">
              Custom {dims.width}×{dims.height} · {opponent.type === 'bot' ? `vs Bot (${diffPreset.label})` : 'Pass & Play'}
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

        {reviewStatus === 'done' && reviewReport !== null && (
          <section className="panel-card review-panel" aria-label="Relative evaluation review">
            <div className="review-header">
              <div>
                <h2 className="panel-title">Game Review</h2>
                <p className="help-text">
                  Depth {reviewReport.searchDepth} · relative eval (no 8×8 accuracy %)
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
                disabled={reviewPly === null || reviewPly <= 1}
                onClick={() => {
                  setAutoPlaying(false);
                  setShowBestMove(false);
                  setReviewPly(1);
                }}
              >
                |&lt;
              </button>
              <button
                type="button"
                className="btn btn-sm review-nav-btn"
                aria-label="Previous move"
                disabled={reviewPly === null || reviewPly <= 1}
                onClick={() => {
                  setAutoPlaying(false);
                  setShowBestMove(false);
                  setReviewPly((p) => (p !== null ? Math.max(1, p - 1) : 1));
                }}
              >
                &lsaquo;
              </button>
              <button
                type="button"
                className="btn btn-sm review-nav-btn review-nav-play"
                aria-pressed={autoPlaying}
                onClick={() => {
                  if (!autoPlaying && reviewPly !== null && reviewPly >= reviewReport.moves.length) {
                    setReviewPly(1);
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
                disabled={reviewPly === null || reviewPly >= reviewReport.moves.length}
                onClick={() => {
                  setAutoPlaying(false);
                  setShowBestMove(false);
                  setReviewPly((p) =>
                    p !== null ? Math.min(reviewReport.moves.length, p + 1) : 1,
                  );
                }}
              >
                &rsaquo;
              </button>
              <button
                type="button"
                className="btn btn-sm review-nav-btn"
                aria-label="Last move"
                disabled={reviewPly === null || reviewPly >= reviewReport.moves.length}
                onClick={() => {
                  setAutoPlaying(false);
                  setShowBestMove(false);
                  setReviewPly(reviewReport.moves.length);
                }}
              >
                &gt;|
              </button>
            </div>

            {activeReviewMove !== null && reviewClass !== null && (
              <div className="coach-card" data-testid="custom-coach-card">
                <div className="coach-card-top">
                  <span className="coach-move-badge">
                    <strong className="mono">{activeReviewMove.san}</strong>
                    <span className="coach-class-tag" style={{ color: reviewClass.color }}>
                      {reviewClass.symbol} {reviewClass.label}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-pressed={showBestMove}
                    disabled={activeReviewMove.bestMoveUci === null || activeReviewMove.bestMoveUci === activeReviewMove.uci}
                    onClick={() => {
                      setShowBestMove((v) => !v);
                    }}
                  >
                    {showBestMove ? 'After move' : 'Show best move'}
                  </button>
                </div>
                <p className="coach-line">
                  Rel. eval {formatEvalLabel(activeReviewMove.relativeEvalAfterWhiteCp)}
                  {activeReviewMove.bestMoveUci !== null &&
                  activeReviewMove.bestMoveUci !== activeReviewMove.uci
                    ? ` · Best was ${activeReviewMove.bestMoveUci}`
                    : ' · Matches engine top move'}
                </p>
              </div>
            )}

            <div className="review-moves-scroll">
              <table className="review-table" aria-label="Custom reviewed moves">
                <thead>
                  <tr>
                    <th>Ply</th>
                    <th>Move</th>
                    <th>Rel. eval</th>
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
                          setAutoPlaying(false);
                          setShowBestMove(false);
                          setReviewPly(m.ply);
                        }}
                      >
                        <td className="mono">{m.ply}</td>
                        <td className="mono">
                          <span className="move-class-dot" style={{ backgroundColor: cls.color }} /> {m.san}
                        </td>
                        <td className="mono">{formatEvalLabel(m.relativeEvalAfterWhiteCp)}</td>
                        <td className="mono">{m.bestMoveUci ?? '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="help-text">{reviewReport.note}</p>
          </section>
        )}

        <section className="panel-card movelist-card" aria-label="Move list">
          <h2 className="panel-title">Moves</h2>
          {movePairs.length === 0 ? (
            <p className="help-text">No moves yet.</p>
          ) : (
            <ol className="move-list" aria-label="Move history">
              {movePairs.map((pair) => (
                <li key={pair.num} className="move-row">
                  <span className="move-num">{pair.num}.</span>
                  <span className="move-cell mono">{pair.w.san}</span>
                  <span className="move-cell mono">{pair.b?.san ?? ''}</span>
                </li>
              ))}
            </ol>
          )}
        </section>

        {!isFinished && !isReviewing && (
          <section className="panel-card san-card" aria-label="Type move">
            <h2 className="panel-title">Type move</h2>
            <form className="san-form" onSubmit={handleSanSubmit}>
              <input
                type="text"
                className="san-input mono"
                placeholder="e.g. e4, Nf3, b5"
                value={sanInput}
                onChange={(e) => {
                  setSanInput(e.target.value);
                  setSanError(null);
                }}
              />
              <button type="submit" className="btn btn-sm">
                Play
              </button>
            </form>
            {sanError !== null && <p className="san-error">{sanError}</p>}
          </section>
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

          <div className="sound-control-row" role="group" aria-label="Audio controls">
            <button
              type="button"
              className="btn btn-sm sound-toggle-btn"
              aria-pressed={!soundEnabled}
              onClick={() => {
                const next = !soundEnabled;
                setSoundEnabled(next);
                saveSoundEnabled(next);
              }}
            >
              {soundEnabled ? 'SFX on' : 'SFX muted'}
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={soundVolume}
              disabled={!soundEnabled}
              className="sound-volume-slider"
              aria-label="Sound volume"
              onChange={(e) => {
                const v = Number(e.target.value);
                setSoundVolume(v);
                saveSoundVolume(v);
              }}
            />
          </div>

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
