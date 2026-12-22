import type { Color } from '@hidden-queen/engine';
import type { ClockState } from '../game/gameTypes.js';

function formatClockMs(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSeconds = Math.ceil(clamped / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

interface ClockProps {
  readonly color: Color;
  readonly active: boolean;
  readonly clock: ClockState | null;
}

export function Clock({ color, active, clock }: ClockProps) {
  if (clock === null) {
    return null;
  }
  const ms = clock.remainingMs[color];
  const isLow = ms < 30_000;
  const classes = ['clock-box'];
  if (active && clock.running) {
    classes.push('clock-box--active');
  }
  if (isLow) {
    classes.push('clock-box--low');
  }
  return (
    <div
      className={classes.join(' ')}
      aria-label={`${color === 'w' ? 'White' : 'Black'} clock ${formatClockMs(ms)}`}
    >
      {formatClockMs(ms)}
    </div>
  );
}
