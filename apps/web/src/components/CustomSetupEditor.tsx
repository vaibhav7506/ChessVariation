import {
  ALL_PIECE_ROLES,
  autoPlaceCustomSetup,
  buildBoardFromCustomSetup,
  countPlacementsBySide,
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

export type CustomBotDifficulty = 'easy' | 'medium' | 'hard';

export interface CustomOpponentConfig {
  readonly type: 'human' | 'bot';
  readonly humanColor: Color;
  readonly botDepth: number;
  readonly botDifficulty?: CustomBotDifficulty;
  readonly botTimeLimitMs?: number;
}

export const DEFAULT_CUSTOM_BOT_DIFFICULTY: {
  readonly id: CustomBotDifficulty;
  readonly label: string;
  readonly depth: number;
  readonly timeLimitMs: number;
  readonly maxNodes: number;
} = {
  id: 'medium',
  label: 'Medium (depth 5)',
  depth: 5,
  timeLimitMs: 900,
  maxNodes: 600_000,
};

export const CUSTOM_BOT_DIFFICULTIES: readonly {
  readonly id: CustomBotDifficulty;
  readonly label: string;
  readonly depth: number;
  readonly timeLimitMs: number;
  readonly maxNodes: number;
}[] = [
  { id: 'easy', label: 'Easy (depth 2)', depth: 2, timeLimitMs: 300, maxNodes: 200_000 },
  DEFAULT_CUSTOM_BOT_DIFFICULTY,
  { id: 'hard', label: 'Hard (1.8s, d8–10 avg)', depth: 12, timeLimitMs: 1800, maxNodes: 1_500_000 },
];

type BrushTool =
  | { readonly kind: 'move' }
  | { readonly kind: 'erase' }
  | { readonly kind: 'place'; readonly color: Color; readonly role: PieceRole };

export interface CustomSetupEditorProps {
  readonly initialSetup?: CustomSetup;
  readonly initialError?: string | null;
  readonly onStart: (setup: CustomSetup, opponent: CustomOpponentConfig) => void;
  readonly onStartOnline?: (setup: CustomSetup) => void;
  readonly onBack: () => void;
}

const DEFAULT_PRESET: CustomSetup =
  CUSTOM_SETUP_PRESETS[2] ??
  autoPlaceCustomSetup({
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
  const [brush, setBrush] = useState<BrushTool>({ kind: 'move' });
  const [selectedSq, setSelectedSq] = useState<Square | null>(null);
  const [dragFromSq, setDragFromSq] = useState<Square | null>(null);
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  const [opponentType, setOpponentType] = useState<'human' | 'bot'>('bot');
  const [humanColor, setHumanColor] = useState<Color>('w');
  const [botDiff, setBotDiff] = useState<CustomBotDifficulty>('medium');

  const dims: BoardDims = useMemo(
    () => ({ width: setup.width, height: setup.height }),
    [setup.height, setup.width],
  );
  const board = useMemo(() => buildBoardFromCustomSetup(setup), [setup]);
  const validation = useMemo(() => validateCustomSetup(setup), [setup]);
  const maxSquares = setup.width * setup.height;

  const commitPlacements = (nextPlacements: readonly CustomPlacement[]) => {
    const nextCounts = countPlacementsBySide(nextPlacements);
    setSetup({
      ...setup,
      counts: nextCounts,
      placements: nextPlacements,
    });
  };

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
    if (role === 'k') return;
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

  const clearNonKings = () => {
    setSelectedSq(null);
    commitPlacements(setup.placements.filter((p) => p.role === 'k'));
  };

  const moveOrSwapPiece = (from: Square, to: Square) => {
    if (from === to) return;
    const nextPlacements: CustomPlacement[] = setup.placements.map((p) => {
      if (p.square === from) return { ...p, square: to };
      if (p.square === to) return { ...p, square: from };
      return p;
    });
    commitPlacements(nextPlacements);
    setSelectedSq(null);
  };

  const handleSquareClick = (sq: Square) => {
    if (brush.kind === 'erase') {
      const existing = setup.placements.find((p) => p.square === sq);
      if (existing !== undefined && existing.role !== 'k') {
        commitPlacements(setup.placements.filter((p) => p.square !== sq));
      }
      return;
    }

    if (brush.kind === 'place') {
      let next = setup.placements.filter((p) => p.square !== sq);
      if (brush.role === 'k') {
        next = next.filter((p) => !(p.color === brush.color && p.role === 'k'));
      }
      next.push({ square: sq, color: brush.color, role: brush.role });
      commitPlacements(next);
      return;
    }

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

  const chosenDiff =
    CUSTOM_BOT_DIFFICULTIES.find((d) => d.id === botDiff) ?? DEFAULT_CUSTOM_BOT_DIFFICULTY;

  return (
    <main className="mode-page custom-editor-page">
      <div className="mode-container custom-editor-grid">
        <section className="panel-card custom-preview-card" aria-label="Custom board preview">
          <div className="review-header">
            <div>
              <h2 className="panel-title">
                Board Preview ({setup.width}×{setup.height})
              </h2>
              <p className="help-text">
                {totalRoleCounts(setup.counts.w) + totalRoleCounts(setup.counts.b)} / {maxSquares} squares · Right-click any piece to erase.
              </p>
            </div>
            <div className="controls-row">
              <button type="button" className="btn btn-sm" onClick={clearNonKings}>
                Clear
              </button>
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
          </div>

          <div className="custom-palette-bar" role="toolbar" aria-label="Placement brush">
            <button
              type="button"
              className="preset-btn"
              aria-pressed={brush.kind === 'move'}
              onClick={() => {
                setBrush({ kind: 'move' });
              }}
            >
              Move
            </button>
            <button
              type="button"
              className="preset-btn"
              aria-pressed={brush.kind === 'erase'}
              onClick={() => {
                setBrush({ kind: 'erase' });
              }}
            >
              Erase
            </button>
            {(['w', 'b'] as const).map((color) => (
              <div key={color} className="custom-palette-group">
                {ALL_PIECE_ROLES.map((role) => {
                  const active =
                    brush.kind === 'place' &&
                    brush.color === color &&
                    brush.role === role;
                  return (
                    <button
                      key={`${color}-${role}`}
                      type="button"
                      className={`custom-brush-btn${active ? ' custom-brush-btn--active' : ''}`}
                      aria-label={`Place ${color === 'w' ? 'White' : 'Black'} ${ROLE_NAME[role]}`}
                      aria-pressed={active}
                      onClick={() => {
                        setSelectedSq(null);
                        setBrush({ kind: 'place', color, role });
                      }}
                    >
                      <ChessPiece color={color} role={role} />
                    </button>
                  );
                })}
              </div>
            ))}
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
                    draggable={brush.kind === 'move' && piece !== null}
                    className={`square${light ? ' square--light' : ' square--dark'}${isSelected ? ' square--selected' : ''}`}
                    aria-label={`${alg}, ${piece !== null ? `${piece.color === 'w' ? 'White' : 'Black'} ${ROLE_NAME[piece.role]}` : 'empty'}`}
                    onClick={() => {
                      handleSquareClick(sq);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      const existing = setup.placements.find((p) => p.square === sq);
                      if (existing !== undefined && existing.role !== 'k') {
                        commitPlacements(setup.placements.filter((p) => p.square !== sq));
                      }
                    }}
                    onDragStart={() => {
                      if (brush.kind === 'move' && piece !== null) {
                        setDragFromSq(sq);
                        setSelectedSq(sq);
                      }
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

          {!validation.ok ? (
            <ul className="custom-validation-list" role="alert" aria-label="Setup validation errors">
              {validation.errors.map((err, i) => (
                <li key={`${err.code}-${i}`}>{err.message}</li>
              ))}
            </ul>
          ) : (
            <p className="custom-valid-pill" role="status">
              Setup valid — ready to play in 3D or 2D.
            </p>
          )}
        </section>

        <section className="panel-card custom-editor-controls" aria-labelledby="custom-editor-heading">
          <div className="review-header">
            <div>
              <h2 id="custom-editor-heading" className="panel-title">
                Custom Setup
              </h2>
              <p className="help-text">
                Pick a preset or customize board size ({MIN_BOARD_DIM}–{MAX_BOARD_DIM}) and piece counts.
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
              <span className="field-label">Columns: {setup.width}</span>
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
              <span className="field-label">Rows: {setup.height}</span>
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
                      {totalRoleCounts(setup.counts[color])} pcs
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
            <span className="field-label">To move</span>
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
          </div>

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
                vs Bot
              </button>
            </div>
          </div>

          {opponentType === 'bot' && (
            <div className="custom-bot-opts">
              <div className="preset-row" role="group" aria-label="Bot strength">
                {CUSTOM_BOT_DIFFICULTIES.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    className="preset-btn"
                    aria-pressed={botDiff === d.id}
                    onClick={() => {
                      setBotDiff(d.id);
                    }}
                  >
                    {d.label}
                  </button>
                ))}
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
                Iterative deepening alpha-beta with quiescence search, transposition table, passed-pawn &amp; mobility eval (zero Stockfish).
              </p>
            </div>
          )}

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
                onStart(setup, {
                  type: opponentType,
                  humanColor,
                  botDepth: chosenDiff.depth,
                  botDifficulty: chosenDiff.id,
                  botTimeLimitMs: chosenDiff.timeLimitMs,
                });
              }}
            >
              Start Custom Game
            </button>
          </div>
          {shareMsg !== null && (
            <p className="help-text" role="status">{shareMsg}</p>
          )}
        </section>
      </div>
    </main>
  );
}
