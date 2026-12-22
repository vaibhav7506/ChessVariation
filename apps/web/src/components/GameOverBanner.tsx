import { useGame } from '../game/GameContext.js';
import { describeResult } from '../game/gameReducer.js';

export function GameOverBanner() {
  const { snapshot, dispatch, startReview } = useGame();
  const { view, timeoutWinner, clock, review } = snapshot;

  if (timeoutWinner === null && view.status.status === 'ongoing') {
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

  return (
    <section className="game-over-banner" role="status" aria-live="polite">
      <h2 className="game-over-title">{headline}</h2>
      <p className="game-over-detail">{describeResult(view.status, timeoutWinner)}</p>
      <div className="controls-row">
        {view.moveCount > 0 && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={review.status === 'running'}
            onClick={() => {
              startReview();
            }}
          >
            {review.status === 'running' ? 'Analyzing…' : 'Review game'}
          </button>
        )}
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            dispatch({
              type: 'start-game',
              mode: snapshot.mode,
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
