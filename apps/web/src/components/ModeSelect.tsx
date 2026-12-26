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
import { ChessPiece } from './PieceSprite.js';

export function ModeSelect({
  onOpenOnline,
  onOpenCustom,
}: {
  readonly onOpenOnline?: (ruleset: GameModeId) => void;
  readonly onOpenCustom?: (clockConfig: ClockConfig | null) => void;
}) {
  const { dispatch } = useGame();
  const [selectedMode, setSelectedMode] = useState<GameModeId>('standard');
  const [opponentType, setOpponentType] = useState<OpponentType>('human');
  const [humanColor, setHumanColor] = useState<Color>('w');
  const [difficulty, setDifficulty] = useState<BotDifficultyConfig>(
    BOT_DIFFICULTIES[1] ?? {
      id: 'medium',
      label: 'Medium (depth 5)',
      maxDepth: 5,
      timeLimitMs: 700,
      sampleCount: 4,
    },
  );
  const [selectedClock, setSelectedClock] = useState<ClockConfig | null>(null);

  return (
    <main className="mode-page">
      <div className="mode-container">
        <div className="mode-hero">
          <div className="mode-hero-copy">
            <p className="mode-kicker">Hidden-information chess variant</p>
            <h2 className="mode-heading">Choose a game mode</h2>
            <p className="mode-lead">
              Play face to face, challenge the custom TypeScript search bot, or share a live room
              code. One pure rules engine enforces legality and projects viewer-safe state.
            </p>
          </div>

          <div className="reveal-diagram" aria-hidden="true">
            <span className="diagram-label">How the secret pawn works</span>
            <div className="diagram-stage">
              <div className="diagram-tile">
                <ChessPiece color="w" role="p" />
              </div>
              <div className="diagram-arrow">
                <svg viewBox="0 0 36 12" width="36" height="12" fill="none">
                  <line x1="2" y1="6" x2="30" y2="6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                  <polyline points="25 2 32 6 25 10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span>Reveal</span>
              </div>
              <div className="diagram-tile diagram-tile--dark diagram-tile--revealed">
                <ChessPiece color="w" role="q" />
              </div>
            </div>
            <p className="diagram-caption">
              Looks and attacks strictly as a pawn until a queen move, check, capture, or rank-8 promotion reveals it.
            </p>
          </div>
        </div>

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
            <div className="rule-pills">
              <span className="rule-pill">Perft verified</span>
              <span className="rule-pill">FEN / PGN</span>
              <span className="rule-pill">Promotion picker</span>
            </div>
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
              <span className="badge badge--accent">Variant</span>
            </div>
            <p className="mode-card-desc">
              Each player secretly designates one pawn as a hidden queen. It moves as a pawn
              until revealed by a queen move, check, capture, or promotion.
            </p>
            <div className="rule-pills">
              <span className="rule-pill">No marker</span>
              <span className="rule-pill">Pawn-only while hidden</span>
              <span className="rule-pill">1 → 9 material shift</span>
            </div>
          </button>

          <div className="mode-card mode-card--elo">
            <div className="mode-card-header">
              <h3 className="mode-card-title">Know your Elo</h3>
              <span className="badge badge--accent">1-Game Test</span>
            </div>
            <p className="mode-card-desc">
              Play one standard game against our custom engine. Right after the game ends,
              your estimated Elo flashes from move accuracy (ACPL), length, and result.
            </p>
            <div className="rule-pills">
              <span className="rule-pill">Auto-analyzed</span>
              <span className="rule-pill">Elo range</span>
              <span className="rule-pill">vs Medium bot</span>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              style={{ alignSelf: 'flex-start', marginTop: 'auto' }}
              onClick={() => {
                const medium = BOT_DIFFICULTIES[1] ?? difficulty;
                dispatch({
                  type: 'start-game',
                  mode: 'standard',
                  opponentType: 'bot',
                  knowYourElo: true,
                  humanColor,
                  botDifficulty: medium,
                  clockConfig: selectedClock,
                });
              }}
            >
              Start Elo test game
            </button>
          </div>

          {onOpenCustom !== undefined && (
            <div className="mode-card">
              <div className="mode-card-header">
                <h3 className="mode-card-title">Custom Setup</h3>
                <span className="badge">4×4 – 12×12</span>
              </div>
              <p className="mode-card-desc">
                Build any board size from 4×4 to 12×12 and pick exact piece counts for each side
                (e.g. Queen &amp; Rooks vs 40 Pawns). Presets and share links included.
              </p>
              <div className="rule-pills">
                <span className="rule-pill">Drag editor</span>
                <span className="rule-pill">5 presets</span>
                <span className="rule-pill">Share URL</span>
              </div>
              <button
                type="button"
                className="btn btn-sm"
                style={{ alignSelf: 'flex-start', marginTop: 'auto' }}
                onClick={() => {
                  onOpenCustom(selectedClock);
                }}
              >
                Open Custom Setup
              </button>
            </div>
          )}
        </div>

        <div className="mode-setup-bar">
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
            <p className="help-text">
              {opponentType === 'bot'
                ? `Custom alpha-beta TS engine in a Web Worker (zero GPL deps).${
                    selectedMode === 'hidden-queen'
                      ? ' Uses determinization over PlayerView only.'
                      : ''
                  }`
                : 'Keyboard navigation, screen-reader announcements, and post-game review included.'}
            </p>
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
