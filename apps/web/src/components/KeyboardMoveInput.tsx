import { useState, type SyntheticEvent } from 'react';
import { useGame } from '../game/GameContext.js';

export function KeyboardMoveInput() {
  const { snapshot, dispatch } = useGame();
  const [text, setText] = useState('');
  const isFinished =
    snapshot.timeoutWinner !== null || snapshot.view.status.status !== 'ongoing';

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isFinished) {
      return;
    }
    dispatch({ type: 'submit-san', san: text, now: Date.now() });
    setText('');
  };

  return (
    <section className="panel-card san-card" aria-labelledby="san-input-heading">
      <h2 id="san-input-heading" className="panel-title">
        Type move
      </h2>
      <form className="san-form" onSubmit={handleSubmit}>
        <label htmlFor="san-move-input" className="sr-only">
          Enter move in standard algebraic notation
        </label>
        <input
          id="san-move-input"
          type="text"
          className="san-input"
          placeholder="e.g. e4, Nf3, O-O"
          autoComplete="off"
          spellCheck={false}
          disabled={isFinished}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
          }}
        />
        <button type="submit" className="btn btn-sm" disabled={isFinished}>
          Play
        </button>
      </form>
      {snapshot.sanError !== null && (
        <p className="san-error" role="alert">
          {snapshot.sanError}
        </p>
      )}
      <p className="help-text san-help-text">
        Board keys: arrows move focus, Enter/Space selects or moves, Esc cancels.
      </p>
    </section>
  );
}
