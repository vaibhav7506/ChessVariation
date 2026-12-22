import { cpToWinProb, type MoveClassification } from '@hidden-queen/engine';
import { useGame } from '../game/GameContext.js';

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
              Custom TS engine · depth {report.searchDepth} · material + PST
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
            Analyzed at <strong>depth {report.searchDepth}</strong> (material + piece-square tables).
            Shallow search can miss long-range tactics, so treat &ldquo;mistake&rdquo; and
            &ldquo;blunder&rdquo; tags as rough hints. Select any ply to see the best-move arrow on the board.
          </p>
          <div className="accuracy-grid">
            <div className="accuracy-card">
              <span className="field-label">White accuracy</span>
              <span className="accuracy-value">{report.accuracy.w.toFixed(1)}%</span>
            </div>
            <div className="accuracy-card">
              <span className="field-label">Black accuracy</span>
              <span className="accuracy-value">{report.accuracy.b.toFixed(1)}%</span>
            </div>
          </div>

          <EvalGraph
            moves={report.moves}
            selectedPly={review.selectedPly}
            showBelief={isHQ}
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
  readonly showBelief: boolean;
  readonly onSelectPly: (ply: number) => void;
}

function EvalGraph({ moves, selectedPly, showBelief, onSelectPly }: EvalGraphProps) {
  if (moves.length === 0) {
    return null;
  }
  const width = 300;
  const height = 96;
  const stepX = moves.length > 1 ? width / (moves.length - 1) : 0;

  const toY = (wp: number) => height - (wp / 100) * height;
  const truthPoints = moves
    .map((m, i) => `${(i * stepX).toFixed(1)},${toY(m.winProbAfterWhite).toFixed(1)}`)
    .join(' ');
  const truthArea = `0,${height} ${truthPoints} ${width},${height}`;

  const beliefPoints = showBelief
    ? moves
        .map((m, i) => {
          const wp =
            m.beliefEvalAfterWhiteCp !== undefined
              ? cpToWinProb(m.beliefEvalAfterWhiteCp)
              : m.winProbAfterWhite;
          return `${(i * stepX).toFixed(1)},${toY(wp).toFixed(1)}`;
        })
        .join(' ')
    : '';

  return (
    <div className="eval-graph-wrap">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="eval-graph"
        role="img"
        aria-label={
          showBelief
            ? 'Evaluation graph showing truth (solid) and player belief (dashed)'
            : 'Evaluation graph'
        }
      >
        <line
          x1={0}
          y1={height / 2}
          x2={width}
          y2={height / 2}
          stroke="#9f9a8f"
          strokeWidth={1}
          strokeDasharray="3 3"
        />
        <polygon points={truthArea} fill="rgba(31, 35, 40, 0.12)" />
        <polyline
          points={truthPoints}
          fill="none"
          stroke="#1f2328"
          strokeWidth={2}
        />
        {showBelief && (
          <polyline
            points={beliefPoints}
            fill="none"
            stroke="#8a5a1b"
            strokeWidth={1.75}
            strokeDasharray="4 3"
          />
        )}
        {moves.map((m, i) => {
          const cx = i * stepX;
          const cy = toY(m.winProbAfterWhite);
          const isSel = selectedPly === m.ply;
          return (
            <circle
              key={m.ply}
              cx={cx}
              cy={cy}
              r={isSel ? 4.5 : 3}
              fill={isSel ? '#8a5a1b' : '#1f2328'}
              style={{ cursor: 'pointer' }}
              onClick={() => {
                onSelectPly(m.ply);
              }}
            />
          );
        })}
      </svg>
      {showBelief && (
        <p className="eval-legend">
          <span>
            <strong className="legend-solid">—</strong> Truth
          </span>
          <span>
            <strong className="legend-dash">- -</strong> Player belief
          </span>
        </p>
      )}
    </div>
  );
}
