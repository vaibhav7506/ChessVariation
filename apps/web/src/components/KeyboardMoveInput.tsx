import { useState, type SyntheticEvent } from 'react';
import { useGame } from '../game/GameContext.js';

export interface KeyboardMoveInputProps {
  readonly disabled?: boolean;
  readonly sanError?: string | null;
  readonly placeholder?: string;
  readonly onSubmitSan?: (san: string) => void;
}

export function KeyboardMoveInput({
  disabled,
  sanError,
  placeholder = 'e.g. e4, Nf3, O-O',
  onSubmitSan,
}: KeyboardMoveInputProps = {}) {
  const { snapshot, dispatch } = useGame();
  const [text, setText] = useState('');
  const isFinished =
    disabled ?? (snapshot.timeoutWinner !== null || snapshot.view.status.status !== 'ongoing');
  const activeError = sanError !== undefined ? sanError : snapshot.sanError;

  const handleSubmit = (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isFinished) {
      return;
    }
    if (onSubmitSan !== undefined) {
      onSubmitSan(text);
    } else {
      dispatch({ type: 'submit-san', san: text, now: Date.now() });
    }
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
          placeholder={placeholder}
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
      {activeError !== null && (
        <p className="san-error" role="alert">
          {activeError}
        </p>
      )}
      <p className="help-text san-help-text">
        Board keys: arrows move focus, Enter/Space selects or moves, Esc cancels.
      </p>
    </section>
  );
}
