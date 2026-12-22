import { useGame } from '../game/GameContext.js';

export function GameControls() {
  const { snapshot, dispatch } = useGame();
  const {
    mode,
    setupPhase,
    remindMeEnabled,
    view,
    timeoutWinner,
    drawOfferFrom,
    confirmingResign,
    clock,
  } = snapshot;
  const isFinished = timeoutWinner !== null || view.status.status !== 'ongoing';
  const isActive = setupPhase === 'active';
  const currentTurnLabel = view.turn === 'w' ? 'White' : 'Black';

  const canPeekOwn =
    mode === 'hidden-queen' &&
    isActive &&
    !isFinished &&
    view.viewerSecret !== null &&
    view.viewerSecret !== undefined &&
    !view.viewerSecret.revealed;

  return (
    <section className="panel-card" aria-labelledby="controls-heading">
      <h2 id="controls-heading" className="panel-title">
        Controls
      </h2>

      <div className="controls-row">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            dispatch({ type: 'flip-board' });
          }}
        >
          Flip board
        </button>

        {isActive && !isFinished && (
          <>
            <button
              type="button"
              className="btn btn-sm"
              disabled={drawOfferFrom !== null}
              onClick={() => {
                dispatch({ type: 'offer-draw' });
              }}
            >
              Offer draw
            </button>
            <button
              type="button"
              className="btn btn-sm btn-danger"
              disabled={confirmingResign}
              onClick={() => {
                dispatch({ type: 'request-resign' });
              }}
            >
              Resign
            </button>
          </>
        )}

        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            dispatch({
              type: 'start-game',
              mode,
              clockConfig: clock?.config ?? null,
            });
          }}
        >
          New game
        </button>

        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            dispatch({ type: 'return-to-menu' });
          }}
        >
          Modes
        </button>
      </div>

      {mode === 'hidden-queen' && isActive && !isFinished && (
        <div className="remind-controls">
          <label className="remind-toggle">
            <input
              type="checkbox"
              checked={remindMeEnabled}
              onChange={() => {
                dispatch({ type: 'toggle-remind-me' });
              }}
            />
            <span>Remind me (hold-to-peek)</span>
          </label>
          {remindMeEnabled && canPeekOwn && (
            <button
              type="button"
              className="btn btn-sm"
              onPointerDown={() => {
                dispatch({ type: 'set-peeking', peeking: true });
              }}
              onPointerUp={() => {
                dispatch({ type: 'set-peeking', peeking: false });
              }}
              onPointerLeave={() => {
                dispatch({ type: 'set-peeking', peeking: false });
              }}
              onPointerCancel={() => {
                dispatch({ type: 'set-peeking', peeking: false });
              }}
              onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  dispatch({ type: 'set-peeking', peeking: true });
                }
              }}
              onKeyUp={(e) => {
                if (e.key === ' ' || e.key === 'Enter') {
                  dispatch({ type: 'set-peeking', peeking: false });
                }
              }}
              onBlur={() => {
                dispatch({ type: 'set-peeking', peeking: false });
              }}
            >
              Hold to peek ({currentTurnLabel})
            </button>
          )}
        </div>
      )}

      {confirmingResign && !isFinished && (
        <div className="inline-prompt" role="alertdialog" aria-label="Confirm resignation">
          <span>Resign as {currentTurnLabel}?</span>
          <div className="controls-row">
            <button
              type="button"
              className="btn btn-sm btn-danger"
              onClick={() => {
                dispatch({ type: 'confirm-resign' });
              }}
            >
              Confirm resign
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                dispatch({ type: 'cancel-resign' });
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
                dispatch({ type: 'accept-draw' });
              }}
            >
              Accept draw
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                dispatch({ type: 'decline-draw' });
              }}
            >
              Decline
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
