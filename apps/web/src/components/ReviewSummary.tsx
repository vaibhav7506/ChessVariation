import { cpToWinProb, type GameReviewReport, type ReviewedMove } from '@hidden-queen/engine';
import { buildHqSecretCards } from '../game/hqReviewNotes.js';
import {
  CLASS_COLOR,
  CLASS_LABEL,
  CLASS_ORDER,
} from '../game/reviewMeta.js';
import { ClassificationIcon } from './ClassificationIcon.js';

export interface ReviewEvalGraphProps {
  readonly moves: readonly ReviewedMove[];
  readonly selectedPly: number | null;
  readonly showTruth: boolean;
  readonly showBelief: boolean;
  readonly onSelectPly: (ply: number) => void;
}

export function ReviewEvalGraph({
  moves,
  selectedPly,
  showTruth,
  showBelief,
  onSelectPly,
}: ReviewEvalGraphProps) {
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
            ? 'Evaluation graph showing truth (solid) and player belief (dashed) with colored key-moment markers'
            : 'Evaluation graph with colored key-moment markers'
        }
      >
        <line x1={0} y1={height * 0.25} x2={width} y2={height * 0.25} stroke="var(--hq-border)" strokeWidth={0.75} />
        <line x1={0} y1={height * 0.75} x2={width} y2={height * 0.75} stroke="var(--hq-border)" strokeWidth={0.75} />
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
            strokeWidth={1.25}
            strokeOpacity={0.65}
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
          const isKeyMoment =
            m.revealedOnThisMove ||
            m.classification === 'blunder' ||
            m.classification === 'mistake';
          const fill = m.revealedOnThisMove
            ? 'var(--hq-accent)'
            : isKeyMoment
              ? CLASS_COLOR[m.classification]
              : isSel
                ? 'var(--hq-accent)'
                : 'var(--hq-text)';
          return (
            <g key={m.ply}>
              {m.revealedOnThisMove && (
                <g data-testid={`eval-reveal-marker-${m.ply}`}>
                  <line
                    x1={cx}
                    y1={0}
                    x2={cx}
                    y2={height}
                    stroke="var(--hq-accent)"
                    strokeWidth={1.25}
                    strokeDasharray="2 2"
                    strokeOpacity={0.8}
                  />
                  <rect
                    x={Math.max(1, Math.min(width - 17, cx - 8))}
                    y={2}
                    width={16}
                    height={11}
                    rx={2}
                    fill="var(--hq-accent)"
                  />
                  <text
                    x={Math.max(9, Math.min(width - 9, cx))}
                    y={10.5}
                    textAnchor="middle"
                    fill="#ffffff"
                    fontSize="7.5"
                    fontWeight="700"
                    fontFamily="ui-monospace, monospace"
                  >
                    Q!
                  </text>
                </g>
              )}
              <circle
                cx={cx}
                cy={cy}
                r={isSel ? 5 : isKeyMoment ? 4 : 2.6}
                fill={fill}
                stroke={isSel || isKeyMoment ? '#fff' : 'none'}
                strokeWidth={isSel || isKeyMoment ? 1 : 0}
                style={{ cursor: 'pointer' }}
                onClick={() => {
                  onSelectPly(m.ply);
                }}
              >
                <title>
                  Ply {m.ply}: {m.san} ({CLASS_LABEL[m.classification]}
                  {m.revealedOnThisMove ? ', reveal' : ''})
                </title>
              </circle>
            </g>
          );
        })}
      </svg>
      <p className="eval-legend">
        {showTruth && (
          <span>
            <strong className="legend-solid">—</strong> Truth
          </span>
        )}
        {showBelief && (
          <span>
            <strong className="legend-dash">- -</strong> Belief
          </span>
        )}
        <span className="legend-key-hint">
          <span className="legend-dot legend-dot--mistake" aria-hidden="true" /> Mistake
        </span>
        <span className="legend-key-hint">
          <span className="legend-dot legend-dot--blunder" aria-hidden="true" /> Blunder
        </span>
        {moves.some((m) => m.revealedOnThisMove) && (
          <span className="legend-key-hint">
            <span className="legend-dot legend-dot--reveal" aria-hidden="true" /> Reveal (Q!)
          </span>
        )}
      </p>
    </div>
  );
}

interface ReviewSummaryProps {
  readonly report: GameReviewReport;
  readonly cacheHit: boolean;
  readonly selectedPly: number | null;
  readonly showTruth: boolean;
  readonly showBelief: boolean;
  readonly onSelectPlyAndStep: (ply: number) => void;
  readonly onStartReview: () => void;
  readonly showGraph?: boolean;
  readonly showNotes?: boolean;
}

export function ReviewSummaryNotes({
  report,
  cacheHit,
}: {
  readonly report: GameReviewReport;
  readonly cacheHit: boolean;
}) {
  const hqCards = buildHqSecretCards(report);
  return (
    <div className="review-summary-notes">
      {hqCards.length > 0 && (
        <>
          <section className="hq-notes" aria-label="Secret pawn choice">
            <h3 className="panel-title">Secret Pawn Choice</h3>
            {hqCards.map((card) => (
              <p key={card.color} className="hq-note-line">
                <strong>{card.color === 'w' ? 'White' : 'Black'}:</strong> {card.choiceLine}
              </p>
            ))}
          </section>
          <section className="hq-notes" aria-label="Reveal timing">
            <h3 className="panel-title">Reveal Timing</h3>
            {hqCards.map((card) => (
              <p key={card.color} className="hq-note-line">
                <strong>{card.color === 'w' ? 'White' : 'Black'}:</strong> {card.timingLine}
              </p>
            ))}
          </section>
        </>
      )}

      <p className="review-honesty-note">
        Analyzed at <strong>depth {report.searchDepth}</strong> (tapered MG/EG eval)
        {cacheHit ? ' · loaded from cache.' : '.'}{' '}
        Shallow search can miss deep tactics — treat tags as approximate hints.
      </p>
    </div>
  );
}

export function ReviewSummary({
  report,
  cacheHit,
  selectedPly,
  showTruth,
  showBelief,
  onSelectPlyAndStep,
  onStartReview,
  showGraph = true,
  showNotes = true,
}: ReviewSummaryProps) {
  return (
    <div className="review-summary">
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

      <table className="class-counts-table" aria-label="Move classification counts">
        <thead>
          <tr>
            <th scope="col">Move type</th>
            <th scope="col" className="num-col">White</th>
            <th scope="col" className="num-col">Black</th>
          </tr>
        </thead>
        <tbody>
          {CLASS_ORDER.map((cls) => (
            <tr key={cls}>
              <td>
                <span className="class-count-label">
                  <ClassificationIcon classification={cls} size={14} />
                  <span>{CLASS_LABEL[cls]}</span>
                </span>
              </td>
              <td className="num-col mono">{report.counts.w[cls]}</td>
              <td className="num-col mono">{report.counts.b[cls]}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <button
        type="button"
        className="btn btn-primary review-start-btn"
        onClick={onStartReview}
      >
        Start review
      </button>

      {showGraph && (
        <ReviewEvalGraph
          moves={report.moves}
          selectedPly={selectedPly}
          showTruth={showTruth}
          showBelief={showBelief}
          onSelectPly={onSelectPlyAndStep}
        />
      )}

      {showNotes && (
        <ReviewSummaryNotes report={report} cacheHit={cacheHit} />
      )}
    </div>
  );
}
