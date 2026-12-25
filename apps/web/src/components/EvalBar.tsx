import { useState, type CSSProperties } from 'react';
import {
  buildEvalAriaLabel,
  clampWinProb,
  formatWinSummary,
  getAdvantagedSide,
} from '../game/evalBar.js';

export interface EvalBarProps {
  /** White win probability in [0, 1]. Drives fill boundary and advantaged side. */
  readonly whiteWinProb: number;
  /** Short evaluation label (e.g. "+1.4", "-0.6", "M3", "1-0", "½-½"). */
  readonly label?: string;
  /** Search depth used to produce the evaluation. */
  readonly depth?: number;
  /** True when the board is flipped (Black at bottom / White at top). */
  readonly flipped?: boolean;
  /** True when displaying a terminal game result. */
  readonly isGameOver?: boolean;
  /** Optional Truth evaluation marker (0..1) for Hidden Queen review. */
  readonly truthWinProb?: number;
  /** Optional Truth evaluation label for tooltip & aria text. */
  readonly truthLabel?: string;
  /** True when the main fill represents Belief eval (Hidden Queen review/live). */
  readonly isBeliefMain?: boolean;
  /** True while a new search is pending (dims subtly while keeping previous value). */
  readonly pending?: boolean;
}

export function EvalBar({
  whiteWinProb,
  label,
  depth,
  flipped = false,
  isGameOver = false,
  truthWinProb,
  truthLabel,
  isBeliefMain = false,
  pending = false,
}: EvalBarProps) {
  const [tooltipOpen, setTooltipOpen] = useState(false);

  const clamped = clampWinProb(whiteWinProb);
  const whitePct = Math.round(clamped * 100);
  const advantaged = getAdvantagedSide(clamped);
  const isCenteredDraw = isGameOver && clamped === 0.5;
  const clampedTruth =
    truthWinProb !== undefined ? clampWinProb(truthWinProb) : undefined;
  const truthPct =
    clampedTruth !== undefined ? Math.round(clampedTruth * 100) : undefined;

  const ariaLabel = buildEvalAriaLabel({
    whiteWinProb: clamped,
    ...(label !== undefined ? { label } : {}),
    ...(depth !== undefined ? { depth } : {}),
    isGameOver,
    isBeliefMain,
    ...(clampedTruth !== undefined ? { truthWinProb: clampedTruth } : {}),
    ...(truthLabel !== undefined ? { truthLabel } : {}),
  });

  const displayLabel = label ?? `${whitePct}%`;

  const barStyle = {
    '--hq-eval-p': `${clamped}`,
    '--hq-eval-truth-pct': `${(clampedTruth ?? 0.5) * 100}%`,
  } as CSSProperties;

  const classes = ['eval-bar'];
  if (flipped) classes.push('eval-bar--flipped');
  if (pending) classes.push('eval-bar--pending');

  const labelClasses = [
    'eval-bar-label',
    'mono',
    isCenteredDraw
      ? 'eval-bar-label--center'
      : advantaged === 'w'
        ? 'eval-bar-label--white'
        : 'eval-bar-label--black',
  ].join(' ');

  return (
    <div
      className={classes.join(' ')}
      style={barStyle}
      role="meter"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={whitePct}
      aria-valuetext={ariaLabel}
      onMouseEnter={() => {
        setTooltipOpen(true);
      }}
      onMouseLeave={() => {
        setTooltipOpen(false);
      }}
      onFocus={() => {
        setTooltipOpen(true);
      }}
      onBlur={() => {
        setTooltipOpen(false);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          setTooltipOpen(false);
        }
      }}
    >
      <div className="eval-bar-track" aria-hidden="true">
        <div className="eval-bar-fill" />
        <div className="eval-bar-midline" />
        {clampedTruth !== undefined && (
          <div className="eval-bar-truth-marker" data-testid="eval-truth-marker" />
        )}
      </div>

      <span className={labelClasses} aria-hidden="true">
        {displayLabel}
      </span>

      {tooltipOpen && (
        <div className="eval-bar-popover" role="tooltip">
          {isGameOver ? (
            <>
              <div className="eval-popover-row">
                <strong>Result</strong>
                <span className="mono">{displayLabel}</span>
              </div>
              <p className="eval-popover-meta">
                {displayLabel === '1-0'
                  ? 'White won the game.'
                  : displayLabel === '0-1'
                    ? 'Black won the game.'
                    : 'Game ended in a draw.'}
              </p>
            </>
          ) : (
            <>
              <div className="eval-popover-row">
                <strong>
                  {isBeliefMain ? 'Belief' : 'Eval'}
                </strong>
                <span className="mono">
                  {displayLabel} ({formatWinSummary(clamped)})
                </span>
              </div>
              {clampedTruth !== undefined && truthLabel !== undefined && (
                <div className="eval-popover-row eval-popover-row--truth">
                  <strong>Truth marker</strong>
                  <span className="mono">
                    {truthLabel} ({truthPct}% W)
                  </span>
                </div>
              )}
              <p className="eval-popover-meta">
                {depth !== undefined && depth > 0
                  ? `approx., depth ${depth}`
                  : 'approx. (custom TS engine)'}
                {pending ? ' · updating…' : ''}
              </p>
              {clampedTruth !== undefined && (
                <p className="eval-popover-meta">
                  Fill shows the player&apos;s Hidden Queen Belief; the marker shows Full Truth.
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
