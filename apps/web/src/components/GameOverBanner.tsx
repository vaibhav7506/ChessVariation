import {
  estimateSingleGameElo,
  formatTerminalSecretGuard,
  squareToAlgebraic,
} from '@hidden-queen/engine';
import { useMemo } from 'react';
import { useGame } from '../game/GameContext.js';
import { describeResult } from '../game/gameReducer.js';

export function GameOverBanner() {
  const { snapshot, dispatch, startReview } = useGame();
  const { view, timeoutWinner, clock, review, knowYourElo, humanColor } = snapshot;

  const isFinished = timeoutWinner !== null || view.status.status !== 'ongoing';

  const eloResult = useMemo(() => {
    if (!knowYourElo || !isFinished || review.status !== 'done' || review.report === null) {
      return null;
    }
    const winner =
      timeoutWinner !== null
        ? timeoutWinner
        : view.status.status === 'checkmate' || view.status.status === 'resigned'
          ? view.status.winner
          : null;
    const outcome: 'win' | 'draw' | 'loss' =
      winner === null ? 'draw' : winner === humanColor ? 'win' : 'loss';

    return estimateSingleGameElo({
      moves: review.report.moves,
      playerColor: humanColor,
      outcome,
    });
  }, [
    humanColor,
    isFinished,
    knowYourElo,
    review.report,
    review.status,
    timeoutWinner,
    view.status,
  ]);

  if (!isFinished || review.open) {
    return null;
  }

  const headline =
    timeoutWinner !== null
      ? 'Time expired'
      : view.status.status === 'checkmate'
        ? 'Checkmate'
        : view.status.status === 'resigned'
          ? 'Game resigned'
          : 'Draw';

  const terminalGuard = view.publicVariantState?.terminalSecretGuard;
  const gameOverSecrets = view.publicVariantState?.gameOverSecrets;

  return (
    <section className="game-over-banner" role="status" aria-live="polite">
      <h2 className="game-over-title">{headline}</h2>
      <p className="game-over-detail">
        {describeResult(view.status, timeoutWinner)}
        {terminalGuard !== undefined ? ` ${formatTerminalSecretGuard(terminalGuard)}` : ''}
      </p>
      {gameOverSecrets !== undefined && (
        <p className="help-text">
          Secrets revealed — White:{' '}
          <strong className="mono">
            {gameOverSecrets.w.square !== null
              ? squareToAlgebraic(gameOverSecrets.w.square)
              : 'captured'}
          </strong>
          , Black:{' '}
          <strong className="mono">
            {gameOverSecrets.b.square !== null
              ? squareToAlgebraic(gameOverSecrets.b.square)
              : 'captured'}
          </strong>
        </p>
      )}

      {knowYourElo && review.status === 'running' && (
        <div className="elo-card elo-card--loading">
          <span className="field-label">Calculating your estimated Elo…</span>
          <progress
            className="progress-bar"
            value={review.progress?.done ?? 0}
            max={Math.max(1, review.progress?.total ?? view.moveCount)}
          />
          <span className="help-text mono">
            Analyzing move {review.progress?.done ?? 0} of {review.progress?.total ?? view.moveCount}
          </span>
        </div>
      )}

      {knowYourElo && eloResult !== null && (
        <div className="elo-card elo-card--reveal">
          <div className="elo-card-top">
            <span className="badge badge--accent">Estimated Elo</span>
            {eloResult.sufficientMoves && eloResult.tier !== null && (
              <span className="elo-tier">{eloResult.tier}</span>
            )}
          </div>
          {eloResult.sufficientMoves &&
          eloResult.elo !== null &&
          eloResult.low !== null &&
          eloResult.high !== null ? (
            <>
              <div className="elo-value-row">
                <span className="elo-value mono">~{eloResult.elo.toLocaleString()}</span>
                <span className="elo-range mono">
                  Range: {eloResult.low.toLocaleString()}–{eloResult.high.toLocaleString()}
                </span>
              </div>
              <p className="elo-meta mono">
                Accuracy {eloResult.accuracy?.toFixed(1)}% · ACPL {eloResult.acpl} ·{' '}
                d{review.report?.searchDepth ?? 0}
              </p>
              <p className="elo-meta mono">
                {eloResult.analyzedMovesCount} scored moves · {eloResult.blunders} blunders ·{' '}
                {eloResult.mistakes} mistakes · {eloResult.inaccuracies} inaccuracies
              </p>
              <p className="help-text">
                Estimated strictly from move-by-move engine analysis (depth{' '}
                {review.report?.searchDepth ?? 0}, excluding already-decided positions).
                Play multiple games for a tighter read.
              </p>
            </>
          ) : (
            <p className="elo-meta">
              {eloResult.reason ?? 'Not enough moves to estimate Elo.'}
            </p>
          )}
        </div>
      )}

      <div className="controls-row">
        {view.moveCount > 0 && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={review.status === 'running'}
            onClick={() => {
              if (review.status === 'done') {
                dispatch({ type: 'open-review' });
              } else {
                startReview(true);
              }
            }}
          >
            {review.status === 'running'
              ? 'Analyzing…'
              : review.status === 'done'
                ? 'View analysis'
                : 'Review game'}
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            dispatch({
              type: 'start-game',
              mode: snapshot.mode,
              knowYourElo: snapshot.knowYourElo,
              clockConfig: clock?.config ?? null,
            });
          }}
        >
          Rematch
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            dispatch({ type: 'return-to-menu' });
          }}
        >
          Choose mode
        </button>
      </div>
    </section>
  );
}
