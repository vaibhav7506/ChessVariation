import { squareToAlgebraic } from '@hidden-queen/engine';
import { useGame } from '../game/GameContext.js';

export function SecretSetupBanner() {
  const { snapshot, dispatch } = useGame();
  const { setupPhase, selectedSetupPawn } = snapshot;

  if (setupPhase !== 'pick-white' && setupPhase !== 'pick-black') {
    return null;
  }

  const isWhite = setupPhase === 'pick-white';
  const picker = isWhite ? 'White' : 'Black';

  return (
    <section className="panel-card setup-card" aria-live="polite">
      <div className="console-pill-row">
        <h2 className="panel-title">Secret Queen Setup</h2>
        <span className="badge badge--accent">
          {isWhite ? 'Step 1 of 2' : 'Step 2 of 2'}
        </span>
      </div>
      <p className="setup-text">
        <strong>{picker}</strong>: select one of your pawns to secretly become your Hidden Queen.
        No marker will appear once locked in.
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
        <span className="curtain-step-pill">
          {toBlack ? 'Step 1 of 2 Complete · White Locked' : 'Step 2 of 2 Complete · Ready'}
        </span>
        <h2 id="curtain-title" className="curtain-title">
          {toBlack ? 'Pass the device to Black' : 'Pass the device to White'}
        </h2>
        <p className="curtain-desc">
          {toBlack
            ? 'White’s secret pawn is hidden. Hand the screen to Black so they can choose their pawn privately.'
            : 'Both secret pawns are locked in with no on-board markers. Hand the screen back to White to play move 1.'}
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
