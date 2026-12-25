import { cpToWinProb, type MoveClassification } from '@hidden-queen/engine';
import { useState } from 'react';
import { useGame } from '../game/GameContext.js';

type CurveFilter = 'both' | 'truth' | 'belief';

const CLASS_LABEL: Record<MoveClassification, string> = {
  best: 'Best',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
};

function formatEval(cp: number): string {
  if (cp >= 25_000) return '+M';
  if (cp <= -25_000) return '-M';
  const pawns = cp / 100;
  return `${pawns >= 0 ? '+' : ''}${pawns.toFixed(1)}`;
}

export function ReviewPanel() {
  const { snapshot, dispatch, startReview, cancelReview } = useGame();
  const [curveFilter, setCurveFilter] = useState<CurveFilter>('both');
  const { review, view } = snapshot;

  if (!review.open) {
    return null;
  }

  const report = review.report;
  const isHQ = report?.rulesetId === 'hidden-queen';

  return (
    <section className="panel-card review-panel" aria-labelledby="review-heading">
      <div className="review-header">
        <div>
          <h2 id="review-heading" className="panel-title">
            Game Review
          </h2>
          {report !== null && (
            <p className="help-text">
              Custom TS engine · depth {report.searchDepth} · tapered MG/EG eval
              {isHQ ? ' · Belief vs Truth' : ''}
            </p>
          )}
        </div>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            cancelReview();
            dispatch({ type: 'close-review' });
          }}
        >
          Close
        </button>
      </div>

      {review.status === 'running' && (
        <div className="review-progress" role="status" aria-live="polite">
          <p className="review-status-text">
            Analyzing move {review.progress?.done ?? 0} of{' '}
            {review.progress?.total ?? view.moveCount}…
          </p>
          <progress
            className="progress-bar"
            value={review.progress?.done ?? 0}
            max={Math.max(1, review.progress?.total ?? view.moveCount)}
          />
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              cancelReview();
            }}
          >
            Cancel analysis
          </button>
        </div>
      )}

      {review.status === 'error' && (
        <div className="review-error" role="alert">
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
          <p className="review-honesty-note">
            Analyzed at <strong>depth {report.searchDepth}</strong> (tapered MG/EG eval + mobility/pawn structure).
            Shallow search can miss long-range tactics, so treat &ldquo;mistake&rdquo; and
            &ldquo;blunder&rdquo; tags as rough hints. Select or hover any point on the graph to
            inspect the position, eval bar, and best-move arrow.
          </p>

          <div className="accuracy-grid">
            <div className="accuracy-card">
              <span className="field-label">White accuracy</span>
              <span className="accuracy-value">{report.accuracy.w.toFixed(1)}%</span>
              <div className="accuracy-meter" aria-hidden="true">
                <div
                  className="accuracy-meter-fill"
                  style={{ width: `${Math.max(2, Math.min(100, report.accuracy.w))}%` }}
                />
              </div>
            </div>
            <div className="accuracy-card">
              <span className="field-label">Black accuracy</span>
              <span className="accuracy-value">{report.accuracy.b.toFixed(1)}%</span>
              <div className="accuracy-meter" aria-hidden="true">
                <div
                  className="accuracy-meter-fill"
                  style={{ width: `${Math.max(2, Math.min(100, report.accuracy.b))}%` }}
                />
              </div>
            </div>
          </div>

          {isHQ && (
            <div className="segmented-toggle" role="group" aria-label="Evaluation curve">
              <button
                type="button"
                className="segmented-btn"
                aria-pressed={curveFilter === 'both'}
                onClick={() => {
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
                  setCurveFilter('belief');
                }}
              >
                Player View
              </button>
              <button
                type="button"
                className="segmented-btn"
                aria-pressed={curveFilter === 'truth'}
                onClick={() => {
                  setCurveFilter('truth');
                }}
              >
                Full Truth
              </button>
            </div>
          )}

          {isHQ && (
            <p className="eval-legend">
              <span className="eval-legend-bar">
                <span className="legend-swatch" aria-hidden="true" />
                Bar fill: <strong>Belief</strong> (player&apos;s view)
              </span>
              <span className="eval-legend-bar">
                <span className="legend-marker" aria-hidden="true" />
                Marker: <strong>Truth</strong> (all secrets known)
              </span>
            </p>
          )}

          <EvalGraph
            moves={report.moves}
            selectedPly={review.selectedPly}
            showTruth={!isHQ || curveFilter !== 'belief'}
            showBelief={isHQ && curveFilter !== 'truth'}
            onSelectPly={(ply) => {
              dispatch({ type: 'select-review-ply', ply });
            }}
          />

          {isHQ && report.secretNotes !== undefined && (
            <div className="hq-notes">
              <h3 className="panel-title">Secret Pawn Choice</h3>
              {report.secretNotes.map((sn) => (
                <p key={sn.color} className="hq-note-line">
                  <strong>{sn.color === 'w' ? 'White' : 'Black'}:</strong> {sn.note}
                </p>
              ))}
            </div>
          )}

          {isHQ && report.revealTimingNotes !== undefined && (
            <div className="hq-notes">
              <h3 className="panel-title">Reveal Timing</h3>
              {report.revealTimingNotes.map((rn) => (
                <p key={rn.color} className="hq-note-line">
                  <strong>{rn.color === 'w' ? 'White' : 'Black'}:</strong> {rn.note}
                </p>
              ))}
            </div>
          )}

          <div className="review-moves-scroll">
            <table className="review-table">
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
                {report.moves.map((m) => {
                  const selected = review.selectedPly === m.ply;
                  return (
                    <tr
                      key={m.ply}
                      className={selected ? 'review-row--selected' : undefined}
                    >
                      <td>
                        <button
                          type="button"
                          className="ply-btn"
                          onClick={() => {
                            dispatch({ type: 'select-review-ply', ply: m.ply });
                          }}
                        >
                          {m.ply}
                        </button>
                      </td>
                      <td className="mono">{m.san}</td>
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
                          {CLASS_LABEL[m.classification]}
                        </span>
                      </td>
                      <td className="mono">{m.bestMoveUci ?? '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}

interface EvalGraphProps {
  readonly moves: readonly {
    readonly ply: number;
    readonly winProbAfterWhite: number;
    readonly beliefEvalAfterWhiteCp?: number;
  }[];
  readonly selectedPly: number | null;
  readonly showTruth: boolean;
  readonly showBelief: boolean;
  readonly onSelectPly: (ply: number) => void;
}

function EvalGraph({
  moves,
  selectedPly,
  showTruth,
  showBelief,
  onSelectPly,
}: EvalGraphProps) {
  if (moves.length === 0) {
    return null;
  }
  const width = 300;
  const height = 108;
  const padX = 8;
  const innerW = width - padX * 2;
  const stepX = moves.length > 1 ? innerW / (moves.length - 1) : 0;

  const toX = (i: number) => padX + (moves.length > 1 ? i * stepX : innerW / 2);
  const toY = (wp: number) => height - (wp / 100) * height;

  const truthPoints = moves
    .map((m, i) => `${toX(i).toFixed(1)},${toY(m.winProbAfterWhite).toFixed(1)}`)
    .join(' ');
  const truthArea = `${toX(0).toFixed(1)},${height} ${truthPoints} ${toX(moves.length - 1).toFixed(1)},${height}`;

  const beliefPoints = moves
    .map((m, i) => {
      const wp =
        m.beliefEvalAfterWhiteCp !== undefined
          ? cpToWinProb(m.beliefEvalAfterWhiteCp)
          : m.winProbAfterWhite;
      return `${toX(i).toFixed(1)},${toY(wp).toFixed(1)}`;
    })
    .join(' ');

  const selIdx = moves.findIndex((m) => m.ply === selectedPly);

  return (
    <div className="eval-graph-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="eval-graph"
        role="img"
        aria-label={
          showBelief && showTruth
            ? 'Evaluation graph showing truth (solid) and player belief (dashed)'
            : 'Evaluation graph'
        }
      >
        {/* Subtle gridlines */}
        <line x1={0} y1={height * 0.25} x2={width} y2={height * 0.25} stroke="var(--hq-border)" strokeWidth={0.75} />
        <line x1={0} y1={height * 0.75} x2={width} y2={height * 0.75} stroke="var(--hq-border)" strokeWidth={0.75} />
        {/* Zero-eval midline */}
        <line
          x1={0}
          y1={height / 2}
          x2={width}
          y2={height / 2}
          stroke="var(--hq-border-strong)"
          strokeWidth={1}
          strokeDasharray="3 3"
        />
        <text x={4} y={height / 2 - 4} fill="var(--hq-text-subtle)" fontSize="8" fontFamily="monospace">
          0.0
        </text>

        {selIdx >= 0 && (
          <line
            x1={toX(selIdx)}
            y1={0}
            x2={toX(selIdx)}
            y2={height}
            stroke="var(--hq-accent)"
            strokeWidth={1}
            strokeOpacity={0.55}
          />
        )}

        {showTruth && (
          <>
            <polygon points={truthArea} fill="var(--hq-text)" fillOpacity={0.1} />
            <polyline
              points={truthPoints}
              fill="none"
              stroke="var(--hq-text)"
              strokeWidth={2}
            />
          </>
        )}

        {showBelief && (
          <polyline
            points={beliefPoints}
            fill="none"
            stroke="var(--hq-accent)"
            strokeWidth={1.85}
            strokeDasharray="4 3"
          />
        )}

        {moves.map((m, i) => {
          const cx = toX(i);
          const cy = toY(m.winProbAfterWhite);
          const isSel = selectedPly === m.ply;
          return (
            <circle
              key={m.ply}
              cx={cx}
              cy={cy}
              r={isSel ? 4.5 : 3}
              fill={isSel ? 'var(--hq-accent)' : 'var(--hq-text)'}
              style={{ cursor: 'pointer' }}
              onMouseEnter={() => {
                onSelectPly(m.ply);
              }}
              onClick={() => {
                onSelectPly(m.ply);
              }}
            />
          );
        })}
      </svg>
      {(showBelief || showTruth) && (
        <p className="eval-legend">
          {showTruth && (
            <span>
              <strong className="legend-solid">—</strong> Truth
            </span>
          )}
          {showBelief && (
            <span>
              <strong className="legend-dash">- -</strong> Player belief
            </span>
          )}
        </p>
      )}
    </div>
  );
}
