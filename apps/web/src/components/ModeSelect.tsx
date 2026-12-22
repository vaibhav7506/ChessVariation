import type { Color } from '@hidden-queen/engine';
import { useState } from 'react';
import { useGame } from '../game/GameContext.js';
import {
  BOT_DIFFICULTIES,
  CLOCK_PRESETS,
  type BotDifficultyConfig,
  type ClockConfig,
  type GameModeId,
  type OpponentType,
} from '../game/gameTypes.js';

export function ModeSelect({
  onOpenOnline,
}: {
  readonly onOpenOnline?: (ruleset: GameModeId) => void;
}) {
  const { dispatch } = useGame();
  const [selectedMode, setSelectedMode] = useState<GameModeId>('standard');
  const [opponentType, setOpponentType] = useState<OpponentType>('human');
  const [humanColor, setHumanColor] = useState<Color>('w');
  const [difficulty, setDifficulty] = useState<BotDifficultyConfig>(
    BOT_DIFFICULTIES[1] ?? {
      id: 'medium',
      label: 'Medium (depth 2, ~beginner)',
      maxDepth: 2,
      timeLimitMs: 1000,
      sampleCount: 4,
    },
  );
  const [selectedClock, setSelectedClock] = useState<ClockConfig | null>(null);

  return (
    <main className="mode-page">
      <div className="mode-container">
        <h2 className="mode-heading">Choose a game mode</h2>
        <p className="mode-lead">
          Play face to face or against the custom TypeScript search bot. Every rule runs in one pure engine.
        </p>

        <div className="mode-grid" role="radiogroup" aria-label="Game mode">
          <button
            type="button"
            role="radio"
            aria-checked={selectedMode === 'standard'}
            className={`mode-card mode-card--btn${selectedMode === 'standard' ? ' mode-card--selected' : ''}`}
            onClick={() => {
              setSelectedMode('standard');
            }}
          >
            <div className="mode-card-header">
              <h3 className="mode-card-title">Standard Chess</h3>
              <span className="badge">Classic</span>
            </div>
            <p className="mode-card-desc">
              Classical chess with castling, en passant, promotion, threefold repetition,
              fifty-move rule, and insufficient material detection.
            </p>
          </button>

          <button
            type="button"
            role="radio"
            aria-checked={selectedMode === 'hidden-queen'}
            className={`mode-card mode-card--btn${selectedMode === 'hidden-queen' ? ' mode-card--selected' : ''}`}
            onClick={() => {
              setSelectedMode('hidden-queen');
            }}
          >
            <div className="mode-card-header">
              <h3 className="mode-card-title">Hidden Queen</h3>
              <span className="badge">Variant</span>
            </div>
            <p className="mode-card-desc">
              Each player secretly designates one pawn as a hidden queen. It moves as a pawn
              until revealed by a queen move, check, capture, or promotion.
            </p>
          </button>
        </div>

        <div className="mode-setup-bar mode-setup-stack">
          <div className="setup-options-row">
            <div className="field-group">
              <span className="field-label">Opponent</span>
              <div className="preset-row" role="group" aria-label="Opponent">
                <button
                  type="button"
                  className="preset-btn"
                  aria-pressed={opponentType === 'human'}
                  onClick={() => {
                    setOpponentType('human');
                  }}
                >
                  Pass &amp; Play
                </button>
                <button
                  type="button"
                  className="preset-btn"
                  aria-pressed={opponentType === 'bot'}
                  onClick={() => {
                    setOpponentType('bot');
                  }}
                >
                  vs Bot
                </button>
              </div>
            </div>

            {opponentType === 'bot' && (
              <>
                <div className="field-group">
                  <span className="field-label">Your color</span>
                  <div className="preset-row" role="group" aria-label="Your color">
                    <button
                      type="button"
                      className="preset-btn"
                      aria-pressed={humanColor === 'w'}
                      onClick={() => {
                        setHumanColor('w');
                      }}
                    >
                      White
                    </button>
                    <button
                      type="button"
                      className="preset-btn"
                      aria-pressed={humanColor === 'b'}
                      onClick={() => {
                        setHumanColor('b');
                      }}
                    >
                      Black
                    </button>
                  </div>
                </div>

                <div className="field-group">
                  <span className="field-label">Bot depth</span>
                  <div className="preset-row" role="group" aria-label="Bot difficulty">
                    {BOT_DIFFICULTIES.map((diff) => (
                      <button
                        key={diff.id}
                        type="button"
                        className="preset-btn"
                        aria-pressed={difficulty.id === diff.id}
                        onClick={() => {
                          setDifficulty(diff);
                        }}
                      >
                        {diff.label}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}

            <div className="field-group">
              <span className="field-label">Time control (optional)</span>
              <div className="preset-row" role="group" aria-label="Time control">
                {CLOCK_PRESETS.map((preset) => {
                  const key = preset?.id ?? 'untimed';
                  const label = preset?.label ?? 'Untimed';
                  const active = (selectedClock?.id ?? 'untimed') === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      className="preset-btn"
                      aria-pressed={active}
                      onClick={() => {
                        setSelectedClock(preset);
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="mode-start-row">
            {opponentType === 'bot' && (
              <p className="help-text">
                Custom alpha-beta TS engine running in a Web Worker (zero GPL deps).
                {selectedMode === 'hidden-queen'
                  ? ' Uses determinization over PlayerView only.'
                  : ''}
              </p>
            )}
            <div className="controls-row">
              {onOpenOnline !== undefined && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    onOpenOnline(selectedMode);
                  }}
                >
                  Online room
                </button>
              )}
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  dispatch({
                    type: 'start-game',
                    mode: selectedMode,
                    opponentType,
                    humanColor,
                    botDifficulty: difficulty,
                    clockConfig: selectedClock,
                  });
                }}
              >
                {selectedMode === 'hidden-queen'
                  ? 'Start Hidden Queen'
                  : 'Start Standard Game'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
