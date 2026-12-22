import { squareToAlgebraic } from '@hidden-queen/engine';
import { useGame } from '../game/GameContext.js';

export function SecretSetupBanner() {
  const { snapshot, dispatch } = useGame();
  const { setupPhase, selectedSetupPawn } = snapshot;

  if (setupPhase !== 'pick-white' && setupPhase !== 'pick-black') {
    return null;
  }

  const picker = setupPhase === 'pick-white' ? 'White' : 'Black';

  return (
    <section className="panel-card setup-card" aria-live="polite">
      <h2 className="panel-title">Secret Queen Setup</h2>
      <p className="setup-text">
        <strong>{picker}</strong>: click one of your pawns to secretly make it your Hidden Queen.
        No marker will appear during the game.
      </p>
      <div className="setup-confirm-row">
        <span className="setup-choice">
          {selectedSetupPawn !== null
            ? `Selected: ${squareToAlgebraic(selectedSetupPawn)}`
            : 'No pawn selected'}
        </span>
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={selectedSetupPawn === null}
          onClick={() => {
            dispatch({ type: 'confirm-setup-pawn' });
          }}
        >
          Confirm secret pawn
        </button>
      </div>
    </section>
  );
}

export function CurtainOverlay() {
  const { snapshot, dispatch } = useGame();
  const { setupPhase } = snapshot;

  if (setupPhase !== 'curtain-to-black' && setupPhase !== 'curtain-to-white') {
    return null;
  }

  const toBlack = setupPhase === 'curtain-to-black';

  return (
    <div
      className="curtain-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="curtain-title"
    >
      <div className="curtain-card">
        <p className="curtain-kicker">Pass &amp; Play Privacy Screen</p>
        <h2 id="curtain-title" className="curtain-title">
          {toBlack ? 'Pass the device to Black' : 'Pass the device to White'}
        </h2>
        <p className="curtain-desc">
          {toBlack
            ? 'White’s secret pawn is locked in. Hand the screen to Black so they can choose their pawn privately.'
            : 'Both secret pawns are locked in. Hand the screen back to White to make the first move.'}
        </p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            dispatch({ type: 'advance-curtain' });
          }}
        >
          {toBlack ? 'I am Black — pick my pawn' : 'Start game as White'}
        </button>
      </div>
    </div>
  );
}
