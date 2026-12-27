import { useGame } from '../game/GameContext.js';

export interface SoundControlRowProps {
  readonly soundEnabled: boolean;
  readonly soundVolume: number;
  readonly onToggle: () => void;
  readonly onVolumeChange: (volume: number) => void;
}

export function SoundControlRow({
  soundEnabled,
  soundVolume,
  onToggle,
  onVolumeChange,
}: SoundControlRowProps) {
  return (
    <div className="sound-control-row" role="group" aria-label="Audio controls">
      <button
        type="button"
        className="btn btn-sm sound-toggle-btn"
        aria-pressed={!soundEnabled}
        aria-label={soundEnabled ? 'Mute sound effects' : 'Unmute sound effects'}
        onClick={onToggle}
      >
        {soundEnabled ? (
          <svg className="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M2.5 6h2.8L8.5 3.2v9.6L5.3 10H2.5z" strokeLinejoin="round" />
            <path d="M11 5.5a3.5 3.5 0 0 1 0 5M12.8 3.8a6 6 0 0 1 0 8.4" strokeLinecap="round" />
          </svg>
        ) : (
          <svg className="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M2.5 6h2.8L8.5 3.2v9.6L5.3 10H2.5z" strokeLinejoin="round" />
            <path d="M11 6l4 4M15 6l-4 4" strokeLinecap="round" />
          </svg>
        )}
        <span>{soundEnabled ? 'SFX on' : 'SFX muted'}</span>
      </button>
      <label htmlFor="sfx-volume" className="sr-only">
        Sound volume
      </label>
      <input
        id="sfx-volume"
        type="range"
        min={0}
        max={1}
        step={0.05}
        value={soundVolume}
        disabled={!soundEnabled}
        className="sound-volume-slider"
        aria-label="Sound volume"
        onChange={(e) => {
          onVolumeChange(Number(e.target.value));
        }}
      />
    </div>
  );
}

export function GameControls() {
  const {
    snapshot,
    dispatch,
    showEval,
    toggleShowEval,
    liveEvalAvailability,
    askPremovePromo,
    toggleAskPremovePromo,
    showPremoveArrow,
    toggleShowPremoveArrow,
    soundEnabled,
    toggleSound,
    soundVolume,
    setSoundVolume,
  } = useGame();
  const {
    mode,
    setupPhase,
    remindMeEnabled,
    peeking,
    view,
    timeoutWinner,
    drawOfferFrom,
    confirmingResign,
    clock,
    canUndo,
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
    <section className="panel-card controls-card" aria-labelledby="controls-heading">
      <h2 id="controls-heading" className="panel-title">
        Controls
      </h2>

      <div className="controls-grid">
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            dispatch({ type: 'flip-board' });
          }}
        >
          <svg className="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M5 3v10M5 3L2.5 5.5M5 3l2.5 2.5M11 13V3m0 10l-2.5-2.5M11 13l2.5-2.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>Flip board</span>
        </button>

        {isActive && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={!canUndo}
            onClick={() => {
              dispatch({ type: 'undo' });
            }}
          >
            <svg className="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M5.5 3.5L2.5 6.5l3 3M3 6.5h6.5a3.5 3.5 0 0 1 0 7H7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Undo</span>
          </button>
        )}

        {isActive && !isFinished && (
          <button
            type="button"
            className="btn btn-sm"
            disabled={drawOfferFrom !== null}
            onClick={() => {
              dispatch({ type: 'offer-draw' });
            }}
          >
            <svg className="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M3 6h10M3 10h10" strokeLinecap="round" />
            </svg>
            <span>Offer draw</span>
          </button>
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
          <svg className="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <path d="M13 8a5 5 0 1 1-1.3-3.4M13 2.5V6H9.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>New game</span>
        </button>

        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            dispatch({ type: 'return-to-menu' });
          }}
        >
          <svg className="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="0.8" />
            <rect x="9" y="2.5" width="4.5" height="4.5" rx="0.8" />
            <rect x="2.5" y="9" width="4.5" height="4.5" rx="0.8" />
            <rect x="9" y="9" width="4.5" height="4.5" rx="0.8" />
          </svg>
          <span>Modes</span>
        </button>

        {isActive && !isFinished && (
          <button
            type="button"
            className="btn btn-sm btn-danger btn-resign"
            disabled={confirmingResign}
            onClick={() => {
              dispatch({ type: 'request-resign' });
            }}
          >
            <svg className="btn-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
              <path d="M4 13.5V2.5M4 3h7l-1.5 2.5L11 8H4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <span>Resign</span>
          </button>
        )}
      </div>

      <SoundControlRow
        soundEnabled={soundEnabled}
        soundVolume={soundVolume}
        onToggle={toggleSound}
        onVolumeChange={setSoundVolume}
      />

      {isActive && !isFinished && (
        <div className="eval-controls">
          {liveEvalAvailability.available ? (
            <>
              <label className="remind-toggle">
                <input
                  type="checkbox"
                  checked={showEval}
                  onChange={toggleShowEval}
                />
                <span>Show evaluation</span>
              </label>
              {mode === 'hidden-queen' && (
                <p className="help-text">
                  Belief eval from your view only · approx.
                </p>
              )}
            </>
          ) : (
            <p className="help-text eval-unavailable-note">
              {liveEvalAvailability.reason}
            </p>
          )}
        </div>
      )}

      {snapshot.opponentType === 'bot' && isActive && !isFinished && (
        <div className="premove-prefs">
          <label className="remind-toggle">
            <input
              type="checkbox"
              checked={askPremovePromo}
              onChange={toggleAskPremovePromo}
            />
            <span>Ask when premoving a promotion</span>
          </label>
          <label className="remind-toggle">
            <input
              type="checkbox"
              checked={showPremoveArrow}
              onChange={toggleShowPremoveArrow}
            />
            <span>Show premove arrow</span>
          </label>
        </div>
      )}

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
              className={`btn btn-sm peek-btn${peeking ? ' peek-btn--active' : ''}`}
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
              <span className="peek-btn-fill" aria-hidden="true" />
              <span className="peek-btn-label">
                Hold to peek ({currentTurnLabel})
              </span>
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
