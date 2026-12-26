import {
  applyVariableMove,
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
  type PromotionRole,
  type Square,
  type VariableGameState,
} from '@hidden-queen/engine';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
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
import type { CustomOpponentConfig } from './CustomSetupEditor.js';
import { EvalBar } from './EvalBar.js';
import { ChessPiece } from './PieceSprite.js';

export interface CustomGameViewProps {
  readonly setup: CustomSetup;
  readonly opponent?: CustomOpponentConfig;
  readonly clockConfig: ClockConfig | null;
  readonly onEditSetup: (setup: CustomSetup) => void;
  readonly onExit: () => void;
}

const DEFAULT_OPPONENT: CustomOpponentConfig = {
  type: 'human',
  humanColor: 'w',
  botDepth: 1,
};

function formatClockMs(ms: number): string {
  const safe = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export function CustomGameView({
  setup,
  opponent = DEFAULT_OPPONENT,
  clockConfig,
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
  const [announcement, setAnnouncement] = useState(
    `Custom ${setup.width} by ${setup.height} game started.`,
  );
  const [clockMs, setClockMs] = useState<{ w: number; b: number } | null>(() =>
    clockConfig !== null
      ? { w: clockConfig.baseMs, b: clockConfig.baseMs }
      : null,
  );
  const [timeoutWinner, setTimeoutWinner] = useState<Color | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(() => loadSoundEnabled());
  const [soundVolume, setSoundVolume] = useState(() => loadSoundVolume());

  // C4: relative evaluation meter (opt-in, OFF by default) + custom bot + custom review
  const [showRelativeEval, setShowRelativeEval] = useState(false);
  const [botThinking, setBotThinking] = useState(false);
  const [workerError, setWorkerError] = useState<string | null>(null);
  const [reviewStatus, setReviewStatus] = useState<'idle' | 'running' | 'done' | 'error'>('idle');
  const [reviewReport, setReviewReport] = useState<CustomGameReviewReport | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const reqIdRef = useRef(0);
  const squareRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const state = historyStates[historyStates.length - 1] ?? createGameFromCustomSetup(setup);
  const dims = state.dims;
  const isFinished = timeoutWinner !== null || state.status.status !== 'ongoing';
  const isBotTurn = opponent.type === 'bot' && !isFinished && state.turn !== opponent.humanColor;
  const legalMoves = useMemo(
    () => (isFinished ? [] : getVariableLegalMoves(state)),
    [isFinished, state],
  );
  const inCheck = useMemo(
    () => isVariableInCheck(state.board, dims, state.turn),
    [dims, state.board, state.turn],
  );
  const checkKingSq = inCheck ? findVariableKingSquare(state.board, dims, state.turn) : null;
  const lastMove = state.history[state.history.length - 1] ?? null;
  const relativeCpWhite = useMemo(() => evaluateVariableCpWhite(state), [state]);

  // Terminate worker cleanly on unmount
  useEffect(() => {
    return () => {
      workerRef.current?.terminate();
      workerRef.current = null;
    };
  }, []);

  // Keep sound engine synced
  useEffect(() => {
    const engine = getSharedSoundEngine();
    engine.setEnabled(soundEnabled);
    engine.setVolume(soundVolume);
  }, [soundEnabled, soundVolume]);

  // Countdown clock when enabled
  useEffect(() => {
    if (clockConfig === null || clockMs === null || isFinished) {
      return;
    }
    const id = window.setInterval(() => {
      setClockMs((prev) => {
        if (prev === null) return null;
        const nextVal = prev[state.turn] - 250;
        if (nextVal <= 0) {
          setTimeoutWinner(state.turn === 'w' ? 'b' : 'w');
          setAnnouncement(`${state.turn === 'w' ? 'Black' : 'White'} wins on time.`);
          return { ...prev, [state.turn]: 0 };
        }
        return { ...prev, [state.turn]: nextVal };
      });
    }, 250);
    return () => {
      window.clearInterval(id);
    };
  }, [clockConfig, clockMs, isFinished, state.turn]);

  const applyMoveRecord = useCallback(
    (chosenFrom: Square, chosenTo: Square, promotion?: PromotionRole): boolean => {
      const currentLegal = getVariableLegalMoves(state);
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

      const next = applyVariableMove(state, chosen);
      setHistoryStates((prev) => [...prev, next]);
      setSelectedSq(null);
      setPendingPromo(null);
      setDrawOfferFrom(null);
      setConfirmResign(false);
      setWorkerError(null);

      if (clockConfig !== null && clockConfig.incrementMs > 0) {
        setClockMs((prev) =>
          prev === null ? null : { ...prev, [state.turn]: prev[state.turn] + clockConfig.incrementMs },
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
        setAnnouncement(`${state.turn === 'w' ? 'White' : 'Black'} played ${rec.san}.`);
      }
      return true;
    },
    [clockConfig, state],
  );

  // Run custom bot off the main thread in engineWorker (capped depth 1–2 + node/time caps)
  useEffect(() => {
    if (!isBotTurn || typeof Worker === 'undefined') {
      return;
    }
    const moveUcis = state.history.map((h) => h.uci);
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
        maxNodes: 25_000,
        timeLimitMs: 600,
      };
      worker.postMessage(req);
    }, 180);

    worker.onmessage = (ev: MessageEvent<EngineWorkerResponse>) => {
      if (cancelled || ev.data.id !== reqId) return;
      setBotThinking(false);
      if (ev.data.type === 'search-result' && ev.data.bestMoveUci !== null) {
        try {
          const parsed = parseUciDims(ev.data.bestMoveUci, state.dims);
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
      if (workerRef.current === worker) {
        workerRef.current = null;
      }
      setBotThinking(false);
    };
  }, [applyMoveRecord, isBotTurn, opponent.botDepth, setup, state.dims, state.history]);

  const startCustomReview = () => {
    if (typeof Worker === 'undefined' || state.history.length === 0) return;
    workerRef.current?.terminate();
    const reqId = ++reqIdRef.current;
    const worker = new Worker(new URL('../workers/engineWorker.ts', import.meta.url), {
      type: 'module',
    });
    workerRef.current = worker;
    setReviewStatus('running');
    setReviewReport(null);

    worker.onmessage = (ev: MessageEvent<EngineWorkerResponse>) => {
      if (ev.data.id !== reqId) return;
      if (ev.data.type === 'custom-review-result') {
        setReviewReport(ev.data.report);
        setReviewStatus('done');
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
      moveUcis: state.history.map((h) => h.uci),
      maxDepth: 1,
    };
    worker.postMessage(req);
  };

  const targets = useMemo(() => {
    const map = new Map<Square, boolean>();
    if (selectedSq === null || isFinished || isBotTurn) return map;
    for (const m of legalMoves) {
      if (m.from === selectedSq) {
        map.set(m.to, m.capturedPieceId !== undefined);
      }
    }
    return map;
  }, [isBotTurn, isFinished, legalMoves, selectedSq]);

  const handleSquareClick = (sq: Square) => {
    if (isFinished || isBotTurn || pendingPromo !== null) return;
    setFocusedSq(sq);
    const piece = state.board[sq] ?? null;
    if (selectedSq === null) {
      if (piece?.color === state.turn) {
        setSelectedSq(sq);
      }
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
    setSelectedSq(piece?.color === state.turn ? sq : null);
  };

  const handleDrop = (e: DragEvent<HTMLButtonElement>, to: Square) => {
    e.preventDefault();
    if (dragFromSq !== null && dragFromSq !== to && !isFinished && !isBotTurn) {
      applyMoveRecord(dragFromSq, to);
    }
    setDragFromSq(null);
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
    setClockMs(clockConfig !== null ? { w: clockConfig.baseMs, b: clockConfig.baseMs } : null);
    setAnnouncement('Custom game restarted.');
  };

  const statusText = (() => {
    if (timeoutWinner !== null) {
      return `${timeoutWinner === 'w' ? 'White' : 'Black'} wins on time`;
    }
    if (state.status.status === 'checkmate') {
      return `Checkmate — ${state.status.winner === 'w' ? 'White' : 'Black'} wins`;
    }
    if (state.status.status === 'resigned') {
      return `${state.status.winner === 'w' ? 'White' : 'Black'} wins by resignation`;
    }
    if (state.status.status === 'draw') {
      return `Draw (${state.status.reason.replace('-', ' ')})`;
    }
    if (botThinking) {
      return `Custom bot thinking (depth ${opponent.botDepth})…`;
    }
    return `${state.turn === 'w' ? 'White' : 'Black'} to move${inCheck ? ' — in check' : ''}`;
  })();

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
    const active = !isFinished && state.turn === color;
    const cap = state.capturedPieces.filter((p) => p.color !== color);
    return (
      <div className={`player-strip${active ? ' player-strip--active' : ''}`}>
        <div className="player-meta">
          <span className={`player-swatch player-swatch--${color}`} aria-hidden="true" />
          <span className="player-name">{color === 'w' ? 'White' : 'Black'}</span>
          {opponent.type === 'bot' && color !== opponent.humanColor && (
            <span className="badge">Bot d{opponent.botDepth}</span>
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

      <div className={`board-column${showRelativeEval ? ' board-column--with-eval' : ''}`} aria-label="Custom chessboard">
        {renderPlayerStrip(topColor)}

        {showRelativeEval && (
          <EvalBar
            whiteWinProb={cpToWhiteWinProb01(relativeCpWhite)}
            label={formatEvalLabel(relativeCpWhite)}
            depth={0}
            flipped={flipped}
            isGameOver={isFinished}
          />
        )}

        <div className="board-bezel custom-board-bezel">
          <div
            className="board-grid custom-board-grid"
            style={boardStyle}
            role="grid"
            aria-label={`Custom ${dims.width} by ${dims.height} chess board`}
          >
            {squares.map((sq) => {
              const piece = state.board[sq] ?? null;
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
                  draggable={piece?.color === state.turn && !isFinished && !isBotTurn}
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
                    if (piece?.color === state.turn && !isFinished && !isBotTurn) {
                      setDragFromSq(sq);
                      setSelectedSq(sq);
                    }
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                  }}
                  onDrop={(e) => {
                    handleDrop(e, sq);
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
          </div>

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
                      <ChessPiece color={state.turn} role={role} />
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
        </div>

        {renderPlayerStrip(bottomColor)}
      </div>

      <aside className="side-panel">
        <div className="panel-card console-header">
          <div className="console-pill-row">
            <span className="badge badge--accent">
              Custom {dims.width}×{dims.height} · {opponent.type === 'bot' ? `vs Bot (d${opponent.botDepth})` : 'Pass & Play'}
            </span>
            {state.history.length > 0 && (
              <span className="help-text mono">Ply {state.history.length}</span>
            )}
          </div>
          <p className="console-status">{statusText}</p>
          {opponent.type === 'bot' && (
            <p className="help-text">
              Bot limited to depth 1–2 with generic eval &amp; node/time cap (no Stockfish).
            </p>
          )}
          {workerError !== null && (
            <p className="san-error" role="alert">{workerError}</p>
          )}
        </div>

        {isFinished && (
          <div className="panel-card gameover-card" role="status">
            <p className="gameover-title">{statusText}</p>
            <div className="controls-row">
              {state.history.length > 0 && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={reviewStatus === 'running'}
                  onClick={startCustomReview}
                >
                  {reviewStatus === 'running' ? 'Analyzing…' : 'Relative review'}
                </button>
              )}
              <button type="button" className="btn btn-primary btn-sm" onClick={resetGame}>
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
              <button type="button" className="btn btn-sm" onClick={onExit}>
                Modes
              </button>
            </div>
          </div>
        )}

        {reviewStatus === 'done' && reviewReport !== null && (
          <section className="panel-card review-panel" aria-label="Relative evaluation review">
            <div className="review-header">
              <div>
                <h2 className="panel-title">Relative Evaluation Review</h2>
                <p className="help-text">
                  Depth {reviewReport.searchDepth} · accuracy % hidden (calibrated for 8×8 only)
                </p>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setReviewStatus('idle');
                  setReviewReport(null);
                }}
              >
                Close
              </button>
            </div>
            <p className="help-text">{reviewReport.note}</p>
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
                  {reviewReport.moves.map((m) => (
                    <tr key={m.ply}>
                      <td className="mono">{m.ply}</td>
                      <td className="mono">{m.san}</td>
                      <td className="mono">{formatEvalLabel(m.relativeEvalAfterWhiteCp)}</td>
                      <td className="mono">{m.bestMoveUci ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <section className="panel-card movelist-card" aria-label="Move list">
          <h2 className="panel-title">Moves</h2>
          {state.history.length === 0 ? (
            <p className="help-text">No moves yet.</p>
          ) : (
            <ol className="custom-moves-list mono">
              {state.history.map((rec, idx) => (
                <li key={`${idx}-${rec.uci}`}>
                  <span className="help-text">{idx + 1}.</span> {rec.san}
                </li>
              ))}
            </ol>
          )}
        </section>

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
                setHistoryStates((prev) => (prev.length > steps ? prev.slice(0, -steps) : prev.slice(0, 1)));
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
                  setDrawOfferFrom(state.turn);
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
              Relative evaluation: {formatEvalLabel(relativeCpWhite)} (generic material/position; approx.)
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
              <span>Resign as {state.turn === 'w' ? 'White' : 'Black'}?</span>
              <div className="controls-row">
                <button
                  type="button"
                  className="btn btn-sm btn-danger"
                  onClick={() => {
                    setHistoryStates((prev) => [...prev, resignVariableGame(state, state.turn)]);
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
                    setHistoryStates((prev) => [...prev, drawVariableGameByAgreement(state)]);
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
