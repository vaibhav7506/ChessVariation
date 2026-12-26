import {
  ALL_PIECE_ROLES,
  autoPlaceCustomSetup,
  buildBoardFromCustomSetup,
  CUSTOM_SETUP_PRESETS,
  encodeCustomSetupToUrlParam,
  fileOfDims,
  isLightSquareDims,
  makeSquareDims,
  MAX_BOARD_DIM,
  MIN_BOARD_DIM,
  rankOfDims,
  squareToAlgebraicDims,
  totalRoleCounts,
  validateCustomSetup,
  VAR_FILES,
  VAR_RANKS,
  type BoardDims,
  type Color,
  type CustomPlacement,
  type CustomSetup,
  type PieceRole,
  type RoleCounts,
  type Square,
} from '@hidden-queen/engine';
import { useMemo, useState, type CSSProperties, type DragEvent } from 'react';
import { ROLE_NAME } from '../game/pieceLabels.js';
import { ChessPiece } from './PieceSprite.js';

export interface CustomOpponentConfig {
  readonly type: 'human' | 'bot';
  readonly humanColor: Color;
  readonly botDepth: 1 | 2;
}

export interface CustomSetupEditorProps {
  readonly initialSetup?: CustomSetup;
  readonly initialError?: string | null;
  readonly onStart: (setup: CustomSetup, opponent: CustomOpponentConfig) => void;
  readonly onStartOnline?: (setup: CustomSetup) => void;
  readonly onBack: () => void;
}

const DEFAULT_PRESET: CustomSetup = CUSTOM_SETUP_PRESETS[2] ?? autoPlaceCustomSetup({
  width: 6,
  height: 6,
  counts: {
    w: { p: 6, n: 1, b: 1, r: 1, q: 1, k: 1 },
    b: { p: 6, n: 1, b: 1, r: 1, q: 1, k: 1 },
  },
  turn: 'w',
  presetId: 'small-6x6-skirmish',
  name: 'Small 6x6 Skirmish',
});

export function CustomSetupEditor({
  initialSetup,
  initialError = null,
  onStart,
  onStartOnline,
  onBack,
}: CustomSetupEditorProps) {
  const [setup, setSetup] = useState<CustomSetup>(initialSetup ?? DEFAULT_PRESET);
  const [selectedSq, setSelectedSq] = useState<Square | null>(null);
  const [dragFromSq, setDragFromSq] = useState<Square | null>(null);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const [opponentType, setOpponentType] = useState<'human' | 'bot'>('human');
  const [humanColor, setHumanColor] = useState<Color>('w');
  const [botDepth, setBotDepth] = useState<1 | 2>(1);

  const dims: BoardDims = useMemo(
    () => ({ width: setup.width, height: setup.height }),
    [setup.height, setup.width],
  );
  const board = useMemo(() => buildBoardFromCustomSetup(setup), [setup]);
  const validation = useMemo(() => validateCustomSetup(setup), [setup]);
  const maxSquares = setup.width * setup.height;

  const updateDimensions = (width: number, height: number) => {
    const clampedW = Math.max(MIN_BOARD_DIM, Math.min(MAX_BOARD_DIM, width));
    const clampedH = Math.max(MIN_BOARD_DIM, Math.min(MAX_BOARD_DIM, height));
    setSelectedSq(null);
    setSetup((prev) =>
      autoPlaceCustomSetup({
        width: clampedW,
        height: clampedH,
        counts: prev.counts,
        turn: prev.turn,
      }),
    );
  };

  const updateCount = (color: Color, role: PieceRole, nextVal: number) => {
    if (role === 'k') return; // King is mandatory and fixed at 1 per side
    const clamped = Math.max(0, Math.min(maxSquares, nextVal));
    const nextCounts: { w: RoleCounts; b: RoleCounts } = {
      w: color === 'w' ? { ...setup.counts.w, [role]: clamped } : { ...setup.counts.w },
      b: color === 'b' ? { ...setup.counts.b, [role]: clamped } : { ...setup.counts.b },
    };
    setSelectedSq(null);
    setSetup(
      autoPlaceCustomSetup({
        width: setup.width,
        height: setup.height,
        counts: nextCounts,
        turn: setup.turn,
      }),
    );
  };

  const moveOrSwapPiece = (from: Square, to: Square) => {
    if (from === to) return;
    const nextPlacements: CustomPlacement[] = setup.placements.map((p) => {
      if (p.square === from) return { ...p, square: to };
      if (p.square === to) return { ...p, square: from };
      return p;
    });
    setSetup({
      ...setup,
      placements: nextPlacements,
    });
    setSelectedSq(null);
  };

  const handleSquareClick = (sq: Square) => {
    if (selectedSq === null) {
      if (board[sq] !== null && board[sq] !== undefined) {
        setSelectedSq(sq);
      }
      return;
    }
    if (selectedSq === sq) {
      setSelectedSq(null);
      return;
    }
    moveOrSwapPiece(selectedSq, sq);
  };

  const handleDragStart = (sq: Square) => {
    if (board[sq] !== null && board[sq] !== undefined) {
      setDragFromSq(sq);
      setSelectedSq(sq);
    }
  };

  const handleDrop = (e: DragEvent<HTMLButtonElement>, sq: Square) => {
    e.preventDefault();
    if (dragFromSq !== null && dragFromSq !== sq) {
      moveOrSwapPiece(dragFromSq, sq);
    }
    setDragFromSq(null);
  };

  const handleCopyShare = async () => {
    try {
      const encoded = encodeCustomSetupToUrlParam(setup);
      const url = `${window.location.origin}${window.location.pathname}?custom=${encoded}`;
      if (typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(url);
        setShareMsg('Share link copied.');
      } else {
        setShareMsg(`Share param: ?custom=${encoded.slice(0, 24)}…`);
      }
    } catch {
      setShareMsg('Could not copy link.');
    }
  };

  const boardStyle = {
    '--board-cols': String(dims.width),
    '--board-rows': String(dims.height),
    aspectRatio: `${dims.width} / ${dims.height}`,
  } as CSSProperties;

  const squares: Square[] = [];
  for (let row = 0; row < dims.height; row++) {
    const rank = dims.height - 1 - row;
    for (let col = 0; col < dims.width; col++) {
      squares.push(makeSquareDims(col, rank, dims));
    }
  }

  return (
    <main className="mode-page custom-editor-page">
      <div className="mode-container custom-editor-grid">
        <section className="panel-card custom-editor-controls" aria-labelledby="custom-editor-heading">
          <div className="review-header">
            <div>
              <h2 id="custom-editor-heading" className="panel-title">
                Custom Setup
              </h2>
              <p className="help-text">
                Choose board size ({MIN_BOARD_DIM}–{MAX_BOARD_DIM}) and pieces. Drag or click pieces on the preview board to adjust placement.
              </p>
            </div>
            <button type="button" className="btn btn-sm" onClick={onBack}>
              Back
            </button>
          </div>

          {initialError !== null && (
            <div className="inline-error" role="alert">
              {initialError}
            </div>
          )}

          <div className="field-group">
            <span className="field-label">Presets</span>
            <div className="preset-row custom-preset-row">
              {CUSTOM_SETUP_PRESETS.map((preset) => (
                <button
                  key={preset.presetId ?? preset.name}
                  type="button"
                  className="preset-btn"
                  aria-pressed={setup.presetId === preset.presetId}
                  onClick={() => {
                    setSelectedSq(null);
                    setShareMsg(null);
                    setSetup(preset);
                  }}
                >
                  {preset.name ?? `${preset.width}x${preset.height}`}
                </button>
              ))}
            </div>
          </div>

          <div className="custom-dims-row">
            <label className="field-group custom-dim-control" htmlFor="custom-width-slider">
              <span className="field-label">Columns (width): {setup.width}</span>
              <div className="dim-stepper">
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Decrease width"
                  disabled={setup.width <= MIN_BOARD_DIM}
                  onClick={() => {
                    updateDimensions(setup.width - 1, setup.height);
                  }}
                >
                  −
                </button>
                <input
                  id="custom-width-slider"
                  type="range"
                  min={MIN_BOARD_DIM}
                  max={MAX_BOARD_DIM}
                  value={setup.width}
                  onChange={(e) => {
                    updateDimensions(Number(e.target.value), setup.height);
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Increase width"
                  disabled={setup.width >= MAX_BOARD_DIM}
                  onClick={() => {
                    updateDimensions(setup.width + 1, setup.height);
                  }}
                >
                  +
                </button>
              </div>
            </label>

            <label className="field-group custom-dim-control" htmlFor="custom-height-slider">
              <span className="field-label">Rows (height): {setup.height}</span>
              <div className="dim-stepper">
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Decrease height"
                  disabled={setup.height <= MIN_BOARD_DIM}
                  onClick={() => {
                    updateDimensions(setup.width, setup.height - 1);
                  }}
                >
                  −
                </button>
                <input
                  id="custom-height-slider"
                  type="range"
                  min={MIN_BOARD_DIM}
                  max={MAX_BOARD_DIM}
                  value={setup.height}
                  onChange={(e) => {
                    updateDimensions(setup.width, Number(e.target.value));
                  }}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  aria-label="Increase height"
                  disabled={setup.height >= MAX_BOARD_DIM}
                  onClick={() => {
                    updateDimensions(setup.width, setup.height + 1);
                  }}
                >
                  +
                </button>
              </div>
            </label>
          </div>

          <div className="custom-counters-grid">
            {(['w', 'b'] as const).map((color) => {
              const sideName = color === 'w' ? 'White' : 'Black';
              return (
                <div key={color} className="custom-side-box">
                  <div className="custom-side-head">
                    <strong>{sideName}</strong>
                    <span className="help-text mono">
                      {totalRoleCounts(setup.counts[color])} pieces
                    </span>
                  </div>
                  <div className="custom-role-list">
                    {ALL_PIECE_ROLES.map((role) => {
                      const val = setup.counts[color][role];
                      return (
                        <div key={role} className="custom-role-row">
                          <span className="custom-role-label">
                            <span className="custom-role-icon" aria-hidden="true">
                              <ChessPiece color={color} role={role} />
                            </span>
                            <span>{ROLE_NAME[role]}</span>
                          </span>
                          <div className="custom-role-stepper">
                            <button
                              type="button"
                              className="btn btn-sm"
                              aria-label={`Remove ${sideName} ${ROLE_NAME[role]}`}
                              disabled={role === 'k' || val <= 0}
                              onClick={() => {
                                updateCount(color, role, val - 1);
                              }}
                            >
                              −
                            </button>
                            <span className="mono custom-role-val">{val}</span>
                            <button
                              type="button"
                              className="btn btn-sm"
                              aria-label={`Add ${sideName} ${ROLE_NAME[role]}`}
                              disabled={role === 'k'}
                              onClick={() => {
                                updateCount(color, role, val + 1);
                              }}
                            >
                              +
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="custom-turn-row">
            <span className="field-label">Side to move</span>
            <div className="preset-row" role="group" aria-label="Side to move">
              <button
                type="button"
                className="preset-btn"
                aria-pressed={setup.turn === 'w'}
                onClick={() => {
                  setSetup({ ...setup, turn: 'w' });
                }}
              >
                White
              </button>
              <button
                type="button"
                className="preset-btn"
                aria-pressed={setup.turn === 'b'}
                onClick={() => {
                  setSetup({ ...setup, turn: 'b' });
                }}
              >
                Black
              </button>
            </div>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setSelectedSq(null);
                setSetup(
                  autoPlaceCustomSetup({
                    width: setup.width,
                    height: setup.height,
                    counts: setup.counts,
                    turn: setup.turn,
                  }),
                );
              }}
            >
              Auto-place
            </button>
          </div>

          {!validation.ok && (
            <ul className="custom-validation-list" role="alert" aria-label="Setup validation errors">
              {validation.errors.map((err, i) => (
                <li key={`${err.code}-${i}`}>{err.message}</li>
              ))}
            </ul>
          )}

          <div className="custom-turn-row">
            <span className="field-label">Opponent</span>
            <div className="preset-row" role="group" aria-label="Custom opponent">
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
                vs Bot (depth 1–2)
              </button>
            </div>
            {opponentType === 'bot' && (
              <>
                <div className="preset-row" role="group" aria-label="Bot depth">
                  <button
                    type="button"
                    className="preset-btn"
                    aria-pressed={botDepth === 1}
                    onClick={() => {
                      setBotDepth(1);
                    }}
                  >
                    Depth 1
                  </button>
                  <button
                    type="button"
                    className="preset-btn"
                    aria-pressed={botDepth === 2}
                    onClick={() => {
                      setBotDepth(2);
                    }}
                  >
                    Depth 2
                  </button>
                </div>
                <div className="preset-row" role="group" aria-label="Play as">
                  <button
                    type="button"
                    className="preset-btn"
                    aria-pressed={humanColor === 'w'}
                    onClick={() => {
                      setHumanColor('w');
                    }}
                  >
                    Play White
                  </button>
                  <button
                    type="button"
                    className="preset-btn"
                    aria-pressed={humanColor === 'b'}
                    onClick={() => {
                      setHumanColor('b');
                    }}
                  >
                    Play Black
                  </button>
                </div>
                <p className="help-text">
                  Custom bot uses generic eval (no 8×8 PST, no Stockfish) capped at depth 1–2 with node/time limits.
                </p>
              </>
            )}
          </div>

          <div className="controls-row custom-actions-row">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                void handleCopyShare();
              }}
            >
              Copy share link
            </button>
            {onStartOnline !== undefined && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={!validation.ok}
                onClick={() => {
                  onStartOnline(setup);
                }}
              >
                Create online room
              </button>
            )}
            <button
              type="button"
              className="btn btn-primary"
              disabled={!validation.ok}
              onClick={() => {
                onStart(setup, { type: opponentType, humanColor, botDepth });
              }}
            >
              Start Custom Game
            </button>
          </div>
          {shareMsg !== null && (
            <p className="help-text" role="status">{shareMsg}</p>
          )}
        </section>

        <section className="panel-card custom-preview-card" aria-label="Custom board preview">
          <div className="review-header">
            <h3 className="panel-title">
              Preview ({setup.width}×{setup.height})
            </h3>
            <span className="help-text">
              {totalRoleCounts(setup.counts.w) + totalRoleCounts(setup.counts.b)} / {maxSquares} squares
            </span>
          </div>
          <div className="board-bezel custom-board-bezel">
            <div
              className="board-grid custom-board-grid"
              style={boardStyle}
              role="grid"
              aria-label={`Custom ${setup.width} by ${setup.height} preview board`}
            >
              {squares.map((sq) => {
                const piece = board[sq] ?? null;
                const f = fileOfDims(sq, dims);
                const r = rankOfDims(sq, dims);
                const light = isLightSquareDims(sq, dims);
                const isSelected = selectedSq === sq;
                const alg = squareToAlgebraicDims(sq, dims);
                return (
                  <button
                    key={sq}
                    type="button"
                    role="gridcell"
                    data-square={alg}
                    draggable={piece !== null}
                    className={`square${light ? ' square--light' : ' square--dark'}${isSelected ? ' square--selected' : ''}`}
                    aria-label={`${alg}, ${piece !== null ? `${piece.color === 'w' ? 'White' : 'Black'} ${ROLE_NAME[piece.role]}` : 'empty'}`}
                    onClick={() => {
                      handleSquareClick(sq);
                    }}
                    onDragStart={() => {
                      handleDragStart(sq);
                    }}
                    onDragOver={(e) => {
                      e.preventDefault();
                    }}
                    onDrop={(e) => {
                      handleDrop(e, sq);
                    }}
                  >
                    {f === 0 && (
                      <span className="square-coord square-coord--rank" aria-hidden="true">
                        {VAR_RANKS[r]}
                      </span>
                    )}
                    {r === 0 && (
                      <span className="square-coord square-coord--file" aria-hidden="true">
                        {VAR_FILES[f]}
                      </span>
                    )}
                    {piece !== null && (
                      <span className="piece-slot">
                        <ChessPiece color={piece.color} role={piece.role} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
          <p className="help-text">
            Drag any piece to another square (or click piece → click square) to swap or move it.
          </p>
        </section>
      </div>
    </main>
  );
}
