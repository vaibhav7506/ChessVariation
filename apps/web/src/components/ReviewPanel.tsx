import { type ReviewedMove } from '@hidden-queen/engine';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type TouchEvent,
} from 'react';
import { buildCoachLine } from '../game/coachLine.js';
import { useGame } from '../game/GameContext.js';
import { CLASS_COLOR, CLASS_LABEL } from '../game/reviewMeta.js';
import {
  getNextKeyMomentPly,
  getNextPly,
  getPrevKeyMomentPly,
  getPrevPly,
  shouldHandleReviewShortcut,
} from '../game/reviewNav.js';
import { ClassificationIcon } from './ClassificationIcon.js';
import { ReviewEvalGraph, ReviewSummary } from './ReviewSummary.js';

type CurveFilter = 'both' | 'truth' | 'belief';
type MobileTab = 'summary' | 'graph' | 'moves';

const SWIPE_THRESHOLD_PX = 42;
const AUTOPLAY_INTERVAL_MS = 1000;

function formatEval(cp: number): string {
  if (cp >= 25_000) return '+M';
  if (cp <= -25_000) return '-M';
  const pawns = cp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export function ReviewPanel({
  onReplayReveal,
}: {
  readonly onReplayReveal?: () => void;
} = {}) {
  const {
    snapshot,
    dispatch,
    startReview,
    cancelReview,
    sandbox,
    startSandbox,
    resetSandbox,
  } = useGame();
  const [curveFilter, setCurveFilter] = useState<CurveFilter>('both');
  const [graphTabActive, setGraphTabActive] = useState(false);
  const [autoPlaying, setAutoPlaying] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const { review, view } = snapshot;

  const report = review.report;
  const activeMoves: readonly ReviewedMove[] =
    report !== null ? report.moves : review.streamedMoves;
  const isHQ = (report?.rulesetId ?? snapshot.mode) === 'hidden-queen';
  const searchDepth = report?.searchDepth ?? (isHQ ? 2 : snapshot.knowYourElo ? 6 : 4);
  const totalPlies = review.progress?.total ?? view.moveCount;
  const donePlies = review.progress?.done ?? activeMoves.length;
  const lastPly = activeMoves[activeMoves.length - 1]?.ply ?? null;
  const firstPly = activeMoves[0]?.ply ?? null;

  const selectedMove =
    review.selectedPly !== null
      ? activeMoves.find((m) => m.ply === review.selectedPly) ?? null
      : null;

  const canShowBest =
    selectedMove !== null &&
    selectedMove.fenBefore !== undefined &&
    selectedMove.bestMoveUci !== null &&
    selectedMove.bestMoveUci !== selectedMove.uci;

  const activeTab: MobileTab = graphTabActive
    ? 'graph'
    : review.viewMode === 'summary'
      ? 'summary'
      : 'moves';

  const stopAutoplay = useCallback(() => {
    setAutoPlaying(false);
  }, []);

  const jumpToPly = useCallback(
    (ply: number, pause = true) => {
      if (pause) {
        setAutoPlaying(false);
      }
      resetSandbox();
      dispatch({ type: 'select-review-ply', ply });
      if (review.viewMode === 'summary') {
        dispatch({ type: 'set-review-view-mode', viewMode: 'steps' });
        setGraphTabActive(false);
      }
    },
    [dispatch, resetSandbox, review.viewMode],
  );

  const prevPly = getPrevPly(activeMoves, review.selectedPly);
  const nextPly = getNextPly(activeMoves, review.selectedPly);
  const prevKeyPly = getPrevKeyMomentPly(activeMoves, review.selectedPly);
  const nextKeyPly = getNextKeyMomentPly(activeMoves, review.selectedPly);

  // Stop autoplay automatically when reaching the last ply or closing review.
  const isAutoplayActive =
    autoPlaying &&
    review.open &&
    review.status === 'done' &&
    nextPly !== null;

  useEffect(() => {
    if (!isAutoplayActive) {
      return;
    }
    const id = window.setInterval(() => {
      const upcoming = getNextPly(activeMoves, review.selectedPly);
      if (upcoming === null) {
        setAutoPlaying(false);
        return;
      }
      dispatch({ type: 'select-review-ply', ply: upcoming });
      if (getNextPly(activeMoves, upcoming) === null) {
        setAutoPlaying(false);
      }
    }, AUTOPLAY_INTERVAL_MS);
    return () => {
      window.clearInterval(id);
    };
  }, [activeMoves, dispatch, isAutoplayActive, review.selectedPly]);

  // Safe keyboard navigation (never fires inside inputs, editable elements, or dialogs).
  useEffect(() => {
    if (!review.open || activeMoves.length === 0) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && shortcutsOpen) {
        event.preventDefault();
        setShortcutsOpen(false);
        return;
      }
      if (!shouldHandleReviewShortcut(event.target)) {
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      switch (event.key) {
        case 'ArrowLeft':
          if (prevPly !== null) {
            event.preventDefault();
            jumpToPly(prevPly, true);
          }
          break;
        case 'ArrowRight':
          if (nextPly !== null) {
            event.preventDefault();
            jumpToPly(nextPly, true);
          }
          break;
        case 'Home':
          if (firstPly !== null && review.viewMode === 'steps') {
            event.preventDefault();
            jumpToPly(firstPly, true);
          }
          break;
        case 'End':
          if (lastPly !== null && review.viewMode === 'steps') {
            event.preventDefault();
            jumpToPly(lastPly, true);
          }
          break;
        case ' ': {
          const isButton =
            event.target instanceof Element &&
            event.target.closest('button, a, [role="tab"]') !== null;
          if (!isButton && review.status === 'done') {
            event.preventDefault();
            setAutoPlaying((prev) => {
              if (!prev && nextPly === null && firstPly !== null) {
                dispatch({ type: 'select-review-ply', ply: firstPly });
                dispatch({ type: 'set-review-view-mode', viewMode: 'steps' });
                setGraphTabActive(false);
              }
              return !prev;
            });
          }
          break;
        }
        case '?':
          event.preventDefault();
          setShortcutsOpen((prev) => !prev);
          break;
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    activeMoves.length,
    dispatch,
    firstPly,
    jumpToPly,
    lastPly,
    nextPly,
    prevPly,
    review.open,
    review.status,
    review.viewMode,
    shortcutsOpen,
  ]);

  if (!review.open) {
    return null;
  }

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    const touch = e.touches[0];
    if (touch === undefined) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (e: TouchEvent<HTMLDivElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const touch = e.changedTouches[0];
    if (start === null || touch === undefined) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) <= Math.abs(dy) * 1.4) {
      return;
    }
    if (dx < 0 && nextPly !== null) {
      jumpToPly(nextPly, true);
    } else if (dx > 0 && prevPly !== null) {
      jumpToPly(prevPly, true);
    }
  };

  const switchTab = (tab: MobileTab) => {
    stopAutoplay();
    if (tab === 'graph') {
      setGraphTabActive(true);
    } else if (tab === 'summary') {
      setGraphTabActive(false);
      dispatch({ type: 'set-review-view-mode', viewMode: 'summary' });
    } else {
      setGraphTabActive(false);
      dispatch({ type: 'set-review-view-mode', viewMode: 'steps' });
    }
  };

  const togglePlay = () => {
    if (isAutoplayActive) {
      setAutoPlaying(false);
      return;
    }
    if (nextPly === null && firstPly !== null) {
      dispatch({ type: 'select-review-ply', ply: firstPly });
    }
    setGraphTabActive(false);
    dispatch({ type: 'set-review-view-mode', viewMode: 'steps' });
    setAutoPlaying(true);
  };

  return (
    <section className="panel-card review-panel" aria-labelledby="review-heading">
      <div className="review-header">
        <div>
          <h2 id="review-heading" className="panel-title">
            Game Review
          </h2>
          <p className="help-text">
            Depth {searchDepth} · tapered MG/EG
            {isHQ ? ' · Belief vs Truth' : ''}
            {review.cacheHit ? ' · cached' : ''}
          </p>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            stopAutoplay();
            resetSandbox();
            if (review.status === 'running') {
              cancelReview();
            }
            dispatch({ type: 'close-review' });
          }}
        >
          Close
        </button>
      </div>

      {review.status === 'running' && (
        <div className="review-progress review-tab-body" role="status" aria-live="polite">
          <p className="review-status-text">
            Analyzing move {Math.min(donePlies, totalPlies)} of {totalPlies}…
          </p>
          <progress
            className="progress-bar"
            value={donePlies}
            max={Math.max(1, totalPlies)}
          />
          {activeMoves.length > 0 && (
            <>
              <ReviewEvalGraph
                moves={activeMoves}
                selectedPly={review.selectedPly}
                showTruth={!isHQ || curveFilter !== 'belief'}
                showBelief={isHQ && curveFilter !== 'truth'}
                onSelectPly={(ply) => {
                  jumpToPly(ply, true);
                }}
              />
              <p className="help-text">
                Click analyzed moves while the rest finishes.
              </p>
              <div className="review-moves-scroll review-moves-scroll--compact">
                <ReviewMoveTable
                  moves={activeMoves}
                  selectedPly={review.selectedPly}
                  isHQ={isHQ}
                  onSelectPly={(ply) => {
                    jumpToPly(ply, true);
                  }}
                />
              </div>
            </>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              stopAutoplay();
              cancelReview();
            }}
          >
            Cancel analysis
          </button>
        </div>
      )}

      {review.status === 'error' && (
        <div className="review-error review-tab-body" role="alert">
          <p className="san-error">{review.error ?? 'Review failed.'}</p>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              startReview();
            }}
          >
            Retry review
          </button>
        </div>
      )}

      {review.status === 'done' && report !== null && (
        <>
          <div className="segmented-toggle" role="tablist" aria-label="Review view">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'summary'}
              className="segmented-btn"
              onClick={() => {
                switchTab('summary');
              }}
            >
              Summary
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'graph'}
              className="segmented-btn review-tab--graph"
              onClick={() => {
                switchTab('graph');
              }}
            >
              Graph
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'moves'}
              className="segmented-btn"
              onClick={() => {
                switchTab('moves');
              }}
            >
              Moves
            </button>
          </div>

          <div className="review-tab-body">
            {isHQ && (
              <>
                <div className="segmented-toggle" role="group" aria-label="Truth and Belief evaluation view">
                  <button
                    type="button"
                    className="segmented-btn"
                    aria-pressed={curveFilter === 'both'}
                    onClick={() => {
                      stopAutoplay();
                      setCurveFilter('both');
                    }}
                  >
                    Both
                  </button>
                  <button
                    type="button"
                    className="segmented-btn"
                    aria-pressed={curveFilter === 'belief'}
                    onClick={() => {
                      stopAutoplay();
                      setCurveFilter('belief');
                    }}
                  >
                    Belief
                  </button>
                  <button
                    type="button"
                    className="segmented-btn"
                    aria-pressed={curveFilter === 'truth'}
                    onClick={() => {
                      stopAutoplay();
                      setCurveFilter('truth');
                    }}
                  >
                    Truth
                  </button>
                </div>
                <p className="hq-curve-explainer">
                  <strong>Truth</strong> = evaluation with both secret pawns known.{' '}
                  <strong>Belief</strong> = evaluation from what the player actually knew
                  (the opponent&apos;s secret unknown).
                </p>
              </>
            )}

            {activeTab === 'graph' && (
              <div className="review-graph-tab">
                <ReviewEvalGraph
                  moves={report.moves}
                  selectedPly={review.selectedPly}
                  showTruth={!isHQ || curveFilter !== 'belief'}
                  showBelief={isHQ && curveFilter !== 'truth'}
                  onSelectPly={(ply) => {
                    jumpToPly(ply, true);
                  }}
                />
                <p className="help-text">
                  Tap any dot on the curve to jump to that move.
                </p>
              </div>
            )}

            {activeTab === 'summary' && (
              <ReviewSummary
                report={report}
                cacheHit={review.cacheHit}
                selectedPly={review.selectedPly}
                showTruth={!isHQ || curveFilter !== 'belief'}
                showBelief={isHQ && curveFilter !== 'truth'}
                onSelectPlyAndStep={(ply) => {
                  stopAutoplay();
                  setGraphTabActive(false);
                  dispatch({ type: 'select-review-ply', ply });
                  dispatch({ type: 'set-review-view-mode', viewMode: 'steps' });
                }}
                onStartReview={() => {
                  stopAutoplay();
                  setGraphTabActive(false);
                  if (review.selectedPly === null && report.moves.length > 0) {
                    dispatch({ type: 'select-review-ply', ply: 1 });
                  }
                  dispatch({ type: 'set-review-view-mode', viewMode: 'steps' });
                }}
              />
            )}

            {activeTab === 'moves' && (
              <div className="review-steps-content">
                <div className="review-inline-graph">
                  <ReviewEvalGraph
                    moves={report.moves}
                    selectedPly={review.selectedPly}
                    showTruth={!isHQ || curveFilter !== 'belief'}
                    showBelief={isHQ && curveFilter !== 'truth'}
                    onSelectPly={(ply) => {
                      jumpToPly(ply, true);
                    }}
                  />
                </div>

                <div className="review-moves-scroll">
                  <ReviewMoveTable
                    moves={report.moves}
                    selectedPly={review.selectedPly}
                    isHQ={isHQ}
                    onSelectPly={(ply) => {
                      jumpToPly(ply, true);
                    }}
                  />
                </div>

                <p className="review-honesty-note">
                  Analyzed at <strong>depth {report.searchDepth}</strong> (tapered MG/EG eval).
                  Tags are approximate hints.
                </p>
              </div>
            )}
          </div>

          <div className="review-pinned-footer">
            {sandbox !== null ? (
              <div className="coach-card sandbox-card" data-testid="sandbox-card">
                <div className="coach-card-top">
                  <span className="coach-move-badge">
                    <strong>Sandbox</strong>
                    <span className="coach-class-tag">from ply {sandbox.originPly}</span>
                  </span>
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={resetSandbox}
                  >
                    Reset
                  </button>
                </div>
                <p className="coach-line mono">
                  {sandbox.movesSan.length > 0
                    ? sandbox.movesSan.join(' ')
                    : 'Play any legal move on the board to try a variation.'}
                </p>
                <p className="coach-premove-note">
                  {sandbox.evalCpWhite !== null
                    ? `Eval ${formatEval(sandbox.evalCpWhite)} (approx.${sandbox.evalDepth !== null ? `, d${sandbox.evalDepth}` : ''})`
                    : sandbox.pending
                      ? 'Evaluating…'
                      : 'Ready'}
                  {sandbox.bestReplySan !== null
                    ? ` · Best: ${sandbox.bestReplySan}`
                    : ''}
                  {sandbox.rulesetId === 'hidden-queen'
                    ? ' · both secrets known'
                    : ''}
                </p>
                {sandbox.error !== null && (
                  <p className="san-error">{sandbox.error}</p>
                )}
              </div>
            ) : selectedMove !== null && (
              <div
                className={`coach-card coach-card--${selectedMove.classification}`}
                data-testid="coach-card"
                onTouchStart={handleTouchStart}
                onTouchEnd={handleTouchEnd}
              >
                <div className="coach-card-top">
                  <span className="coach-move-badge">
                    <ClassificationIcon
                      classification={selectedMove.classification}
                      size={15}
                    />
                    <strong className="mono">
                      {Math.ceil(selectedMove.ply / 2)}
                      {selectedMove.color === 'w' ? '.' : '…'} {selectedMove.san}
                    </strong>
                    <span className="coach-class-tag">
                      {CLASS_LABEL[selectedMove.classification]}
                    </span>
                  </span>
                  <div className="coach-actions">
                    <button
                      type="button"
                      className="btn btn-sm coach-best-btn"
                      aria-pressed={review.showBestMove}
                      disabled={!canShowBest}
                      onClick={() => {
                        stopAutoplay();
                        dispatch({ type: 'toggle-review-best-move' });
                      }}
                    >
                      {review.showBestMove ? 'After move' : 'Show best move'}
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={selectedMove.fenBefore === undefined}
                      onClick={() => {
                        stopAutoplay();
                        startSandbox(selectedMove);
                      }}
                    >
                      Try it
                    </button>
                    {onReplayReveal !== undefined && selectedMove.revealedOnThisMove && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          stopAutoplay();
                          onReplayReveal();
                        }}
                      >
                        Replay reveal
                      </button>
                    )}
                  </div>
                </div>
                <p className="coach-line">{buildCoachLine(selectedMove)}</p>
                {review.showBestMove && canShowBest && (
                  <p className="coach-premove-note">
                    Position <strong>before</strong> {selectedMove.san}: played vs{' '}
                    <strong className="legend-best">
                      {selectedMove.bestMoveSan ?? selectedMove.bestMoveUci}
                    </strong>
                    .
                  </p>
                )}
              </div>
            )}

            <div className="review-nav-bar" role="group" aria-label="Review navigation">
              <button
                type="button"
                className="btn btn-sm review-nav-btn"
                aria-label="First move"
                title="First move (Home)"
                disabled={firstPly === null || review.selectedPly === firstPly}
                onClick={() => {
                  if (firstPly !== null) jumpToPly(firstPly, true);
                }}
              >
                |&lt;
              </button>
              <button
                type="button"
                className="btn btn-sm review-nav-btn"
                aria-label="Previous key moment"
                title="Previous mistake, blunder, or reveal"
                disabled={prevKeyPly === null}
                onClick={() => {
                  if (prevKeyPly !== null) jumpToPly(prevKeyPly, true);
                }}
              >
                &laquo;
              </button>
              <button
                type="button"
                className="btn btn-sm review-nav-btn"
                aria-label="Previous move"
                title="Previous move (Left Arrow)"
                disabled={prevPly === null}
                onClick={() => {
                  if (prevPly !== null) jumpToPly(prevPly, true);
                }}
              >
                &lsaquo;
              </button>
              <button
                type="button"
                className="btn btn-sm review-nav-btn review-nav-play"
                aria-label={isAutoplayActive ? 'Pause autoplay' : 'Play moves'}
                aria-pressed={isAutoplayActive}
                title="Autoplay (Space)"
                disabled={activeMoves.length === 0}
                onClick={togglePlay}
              >
                {isAutoplayActive ? 'Pause' : 'Play'}
              </button>
              <button
                type="button"
                className="btn btn-sm review-nav-btn"
                aria-label="Next move"
                title="Next move (Right Arrow)"
                disabled={nextPly === null}
                onClick={() => {
                  if (nextPly !== null) jumpToPly(nextPly, true);
                }}
              >
                &rsaquo;
              </button>
              <button
                type="button"
                className="btn btn-sm review-nav-btn"
                aria-label="Next key moment"
                title="Next mistake, blunder, or reveal"
                disabled={nextKeyPly === null}
                onClick={() => {
                  if (nextKeyPly !== null) jumpToPly(nextKeyPly, true);
                }}
              >
                &raquo;
              </button>
              <button
                type="button"
                className="btn btn-sm review-nav-btn"
                aria-label="Last move"
                title="Last move (End)"
                disabled={lastPly === null || review.selectedPly === lastPly}
                onClick={() => {
                  if (lastPly !== null) jumpToPly(lastPly, true);
                }}
              >
                &gt;|
              </button>
              <div className="review-shortcut-wrap">
                <button
                  type="button"
                  className="btn btn-sm review-nav-btn"
                  aria-label="Keyboard shortcuts"
                  aria-expanded={shortcutsOpen}
                  aria-controls="review-shortcut-popover"
                  onClick={() => {
                    setShortcutsOpen((prev) => !prev);
                  }}
                >
                  ?
                </button>
                {shortcutsOpen && (
                  <div
                    id="review-shortcut-popover"
                    className="review-shortcut-popover"
                    role="dialog"
                    aria-label="Review keyboard shortcuts"
                  >
                    <div className="shortcut-popover-head">
                      <strong>Shortcuts</strong>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => {
                          setShortcutsOpen(false);
                        }}
                      >
                        Close
                      </button>
                    </div>
                    <ul className="shortcut-list">
                      <li><kbd>&larr;</kbd> / <kbd>&rarr;</kbd> Previous / Next move</li>
                      <li><kbd>Home</kbd> / <kbd>End</kbd> First / Last move</li>
                      <li><kbd>Space</kbd> Play / Pause autoplay</li>
                      <li><kbd>&laquo;</kbd> / <kbd>&raquo;</kbd> Prev / Next key moment (mistake, blunder, reveal)</li>
                      <li><kbd>Esc</kbd> Close this dialog</li>
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

function ReviewMoveTable({
  moves,
  selectedPly,
  isHQ,
  onSelectPly,
}: {
  readonly moves: readonly ReviewedMove[];
  readonly selectedPly: number | null;
  readonly isHQ: boolean;
  readonly onSelectPly: (ply: number) => void;
}) {
  return (
    <table className="review-table" aria-label="Reviewed moves">
      <thead>
        <tr>
          <th>Ply</th>
          <th>Move</th>
          <th>{isHQ ? 'Truth' : 'Eval'}</th>
          {isHQ && <th>Belief</th>}
          <th>Class</th>
          <th>Best</th>
        </tr>
      </thead>
      <tbody>
        {moves.map((m) => {
          const selected = selectedPly === m.ply;
          return (
            <tr
              key={m.ply}
              className={selected ? 'review-row--selected' : undefined}
              onClick={() => {
                onSelectPly(m.ply);
              }}
            >
              <td>
                <button
                  type="button"
                  className="ply-btn"
                  aria-current={selected ? 'true' : undefined}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectPly(m.ply);
                  }}
                >
                  {m.ply}
                </button>
              </td>
              <td className="mono">
                <span className="review-san-inner">
                  <span
                    className="move-class-dot"
                    style={{ backgroundColor: CLASS_COLOR[m.classification] }}
                    aria-hidden="true"
                  />
                  <span>{m.san}</span>
                  {m.revealedOnThisMove && (
                    <span className="move-strip-reveal" title="Queen revealed">
                      Q!
                    </span>
                  )}
                </span>
              </td>
              <td className="mono">{formatEval(m.evalAfterWhiteCp)}</td>
              {isHQ && (
                <td className="mono">
                  {m.beliefEvalAfterWhiteCp !== undefined
                    ? formatEval(m.beliefEvalAfterWhiteCp)
                    : '—'}
                </td>
              )}
              <td>
                <span className={`class-pill class-pill--${m.classification}`}>
                  <ClassificationIcon classification={m.classification} size={11} />
                  <span>{CLASS_LABEL[m.classification]}</span>
                </span>
              </td>
              <td className="mono">{m.bestMoveSan ?? m.bestMoveUci ?? '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
