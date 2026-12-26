import {
  decodeCustomSetupFromUrlParam,
  squareToAlgebraic,
  type Color,
  type CustomSetup,
  type PieceId,
} from '@hidden-queen/engine';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Board } from './components/Board.js';
import { CapturedPieces } from './components/CapturedPieces.js';
import { Clock } from './components/Clock.js';
import { CustomGameView } from './components/CustomGameView.js';
import { CustomOnlineRoomView } from './components/CustomOnlineRoomView.js';
import { CustomSetupEditor, type CustomOpponentConfig } from './components/CustomSetupEditor.js';
import { EvalBar } from './components/EvalBar.js';
import { GameControls } from './components/GameControls.js';
import { GameOverBanner } from './components/GameOverBanner.js';
import { KeyboardMoveInput } from './components/KeyboardMoveInput.js';
import { LiveAnnouncer } from './components/LiveAnnouncer.js';
import { ModeSelect } from './components/ModeSelect.js';
import { MoveList } from './components/MoveList.js';
import { OnlineRoomView } from './components/OnlineRoomView.js';
import { ChessPiece, PieceSetProvider, PieceSprite } from './components/PieceSprite.js';
import { ReviewPanel } from './components/ReviewPanel.js';
import { CurtainOverlay, SecretSetupBanner } from './components/SecretSetupOverlay.js';
import {
  cpToWhiteWinProb01,
  formatEvalLabel,
  gameResultToEvalBar,
  type EvalBarDisplay,
} from './game/evalBar.js';
import { GameProvider, useGame } from './game/GameContext.js';
import type { ClockConfig } from './game/gameTypes.js';
import {
  BOARD_3D_THEMES,
  loadBoard3DThemePreference,
  loadBoardViewModePreference,
  saveBoard3DThemePreference,
  saveBoardViewModePreference,
  type Board3DThemeId,
  type BoardViewMode,
} from './features/board3d/types.js';
import { detectWebGL2Support } from './features/board3d/webglSupport.js';
import {
  loadPieceSetPreference,
  PIECE_SETS,
  savePieceSetPreference,
  type PieceSetId,
} from './game/pieceSet.js';

const LazyBoard3D = lazy(() => import('./features/board3d/components/Board3D.js'));

type ThemeId = 'linen-sage' | 'warm-walnut' | 'obsidian-slate';

const THEME_STORAGE_KEY = 'hq-board-theme';

function loadThemePreference(): ThemeId {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'warm-walnut' || saved === 'obsidian-slate' || saved === 'linen-sage') {
      return saved;
    }
  } catch {
    // Ignore storage errors.
  }
  return 'linen-sage';
}

function PlayerStrip({ color }: { readonly color: Color }) {
  const { snapshot } = useGame();
  const { view, clock, timeoutWinner } = snapshot;
  const isFinished = timeoutWinner !== null || view.status.status !== 'ongoing';
  const isActive = !isFinished && view.turn === color;
  const label = color === 'w' ? 'White' : 'Black';
  const revealedQueenIds = useMemo(() => {
    const ids = new Set<PieceId>();
    const pub = view.publicVariantState;
    if (pub !== undefined) {
      for (const ev of pub.revealEvents) {
        ids.add(ev.pieceId);
      }
      if (pub.gameOverSecrets !== undefined) {
        ids.add(pub.gameOverSecrets.w.pieceId);
        ids.add(pub.gameOverSecrets.b.pieceId);
      }
    }
    return ids;
  }, [view.publicVariantState]);

  return (
    <div className={`player-strip${isActive ? ' player-strip--active' : ''}`}>
      <div className="player-meta">
        <span className={`player-swatch player-swatch--${color}`} aria-hidden="true" />
        <span className="player-name">{label}</span>
        {isActive && (
          <span className="turn-tag">
            {view.inCheck ? 'In check' : 'To move'}
          </span>
        )}
        <CapturedPieces
          owner={color}
          capturedPieces={view.capturedPieces}
          board={view.board}
          revealedQueenIds={revealedQueenIds}
        />
      </div>
      <Clock color={color} active={isActive} clock={clock} />
    </div>
  );
}

function MatchConsoleHeader() {
  const { snapshot } = useGame();
  const { mode, opponentType, botDifficulty, setupPhase, view, timeoutWinner } = snapshot;
  const isFinished = timeoutWinner !== null || view.status.status !== 'ongoing';

  const modeLabel = snapshot.knowYourElo
    ? 'Know your Elo'
    : mode === 'hidden-queen'
      ? 'Hidden Queen'
      : 'Standard';
  const oppLabel = opponentType === 'bot' ? 'vs Bot' : 'Pass & Play';
  const statusLine = isFinished
    ? 'Match complete'
    : setupPhase === 'pick-white'
      ? 'White secretly choosing pawn…'
      : setupPhase === 'pick-black'
        ? 'Black secretly choosing pawn…'
        : snapshot.botThinking
          ? `Bot thinking (up to depth ${botDifficulty.maxDepth})…`
          : `${view.turn === 'w' ? 'White' : 'Black'} to move${view.inCheck ? ' — in check' : ''}`;

  return (
    <div className="console-header">
      <div className="console-pill-row">
        <span className={`badge${mode === 'hidden-queen' ? ' badge--accent' : ''}`}>
          {modeLabel} · {oppLabel}
        </span>
        {view.moveCount > 0 && (
          <span className="help-text mono">Ply {view.moveCount}</span>
        )}
      </div>
      <p className="console-status">{statusLine}</p>
    </div>
  );
}

function GameWorkspace({
  viewMode,
  board3DTheme,
  replayTrigger,
  onFallbackTo2D,
  onReplayReveal,
}: {
  readonly viewMode: BoardViewMode;
  readonly board3DTheme: Board3DThemeId;
  readonly replayTrigger: number;
  readonly onFallbackTo2D: () => void;
  readonly onReplayReveal: () => void;
}) {
  const { snapshot, dispatch, showEval, liveEval, liveEvalAvailability, sandbox } = useGame();
  const isPickingBlack = snapshot.setupPhase === 'pick-black';
  const effectiveFlipped =
    isPickingBlack
      ? true
      : snapshot.setupPhase === 'pick-white'
        ? false
        : snapshot.flipped;
  const topColor: Color = effectiveFlipped ? 'w' : 'b';
  const bottomColor: Color = effectiveFlipped ? 'b' : 'w';
  const reveal = snapshot.latestRevealEvent;

  const evalBarData = useMemo<(EvalBarDisplay & { readonly pending?: boolean }) | null>(() => {
    const { review, view, timeoutWinner, setupPhase } = snapshot;
    if (setupPhase !== 'active') {
      return null;
    }

    if (sandbox !== null && sandbox.evalCpWhite !== null) {
      return {
        whiteWinProb: cpToWhiteWinProb01(sandbox.evalCpWhite),
        label: formatEvalLabel(sandbox.evalCpWhite),
        ...(sandbox.evalDepth !== null ? { depth: sandbox.evalDepth } : {}),
        pending: sandbox.pending,
      };
    }

    if (review.open && review.selectedPly !== null) {
      const moves = review.report?.moves ?? review.streamedMoves;
      const move = moves.find((m) => m.ply === review.selectedPly);
      if (move !== undefined) {
        const isHQ = (review.report?.rulesetId ?? snapshot.mode) === 'hidden-queen';
        const truthProb = move.winProbAfterWhite / 100;
        const truthLabel = formatEvalLabel(move.evalAfterWhiteCp);
        if (isHQ && move.beliefEvalAfterWhiteCp !== undefined) {
          return {
            whiteWinProb: cpToWhiteWinProb01(move.beliefEvalAfterWhiteCp),
            label: formatEvalLabel(move.beliefEvalAfterWhiteCp),
            depth: move.depth,
            isBeliefMain: true,
            truthWinProb: truthProb,
            truthLabel,
          };
        }
        return {
          whiteWinProb: truthProb,
          label: truthLabel,
          depth: move.depth,
        };
      }
    }

    const resultBar = gameResultToEvalBar(view.status, timeoutWinner);
    if (resultBar !== null) {
      return resultBar;
    }

    if (showEval && liveEvalAvailability.available && liveEval !== null) {
      return {
        whiteWinProb: cpToWhiteWinProb01(liveEval.scoreCpWhite),
        label: formatEvalLabel(liveEval.scoreCpWhite),
        depth: liveEval.depth,
        isBeliefMain: liveEval.isBelief,
        pending: liveEval.pending,
      };
    }

    return null;
  }, [liveEval, liveEvalAvailability.available, sandbox, showEval, snapshot]);

  return (
    <main className="game-layout">
      <CurtainOverlay />
      <div className={`board-column${evalBarData !== null ? ' board-column--with-eval' : ''}`}>
        <PlayerStrip color={topColor} />
        {evalBarData !== null && (
          <EvalBar
            whiteWinProb={evalBarData.whiteWinProb}
            label={evalBarData.label}
            {...(evalBarData.depth !== undefined ? { depth: evalBarData.depth } : {})}
            flipped={effectiveFlipped}
            {...(evalBarData.isGameOver !== undefined ? { isGameOver: evalBarData.isGameOver } : {})}
            {...(evalBarData.truthWinProb !== undefined ? { truthWinProb: evalBarData.truthWinProb } : {})}
            {...(evalBarData.truthLabel !== undefined ? { truthLabel: evalBarData.truthLabel } : {})}
            {...(evalBarData.isBeliefMain !== undefined ? { isBeliefMain: evalBarData.isBeliefMain } : {})}
            {...(evalBarData.pending !== undefined ? { pending: evalBarData.pending } : {})}
          />
        )}
        {viewMode === '2d' ? (
          <Board />
        ) : (
          <Suspense fallback={<Board />}>
            <LazyBoard3D
              themeId={board3DTheme}
              cameraMode={viewMode === '3d-top-down' ? 'top-down' : 'perspective'}
              replayTrigger={replayTrigger}
              onFallbackTo2D={onFallbackTo2D}
            />
          </Suspense>
        )}
        <PlayerStrip color={bottomColor} />
      </div>

      <aside className="side-panel" aria-label="Game panel">
        <MatchConsoleHeader />
        <SecretSetupBanner />
        {reveal !== null && (
          <div className="reveal-toast" role="status" aria-live="polite">
            {reveal.reason === 'king-safety'
              ? `Move rejected — ${reveal.color === 'w' ? 'White' : 'Black'}'s Secret Queen revealed on `
              : `${reveal.color === 'w' ? 'White' : 'Black'}'s Secret Queen revealed on `}
            <span className="mono">{squareToAlgebraic(reveal.square)}</span>
            {reveal.reason === 'king-safety' ? '. Choose another move.' : ''}
          </div>
        )}
        {snapshot.premoveNotice !== null && (
          <div className="premove-notice" role="status" aria-live="polite">
            {snapshot.premoveNotice}
          </div>
        )}
        {snapshot.botError !== null && (
          <div className="inline-prompt" role="alert">
            <span className="san-error">{snapshot.botError}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                dispatch({ type: 'retry-bot' });
              }}
            >
              Retry
            </button>
          </div>
        )}
        <GameOverBanner />
        <ReviewPanel
          {...(viewMode !== '2d' ? { onReplayReveal } : {})}
        />
        <MoveList />
        {snapshot.setupPhase === 'active' && !snapshot.review.open && <KeyboardMoveInput />}
        <GameControls />
      </aside>
    </main>
  );
}

function AppContent() {
  const { snapshot, muted, toggleMute } = useGame();
  const [hasWebGL2] = useState(() => detectWebGL2Support());
  const [viewMode, setViewMode] = useState<BoardViewMode>(() =>
    loadBoardViewModePreference(detectWebGL2Support()),
  );
  const [board3DTheme, setBoard3DTheme] = useState<Board3DThemeId>(() =>
    loadBoard3DThemePreference(),
  );
  const [replayTrigger, setReplayTrigger] = useState(0);
  const [theme, setTheme] = useState<ThemeId>(() => loadThemePreference());
  const [pieceSet, setPieceSet] = useState<PieceSetId>(() => loadPieceSetPreference());
  const [highContrast, setHighContrast] = useState(false);
  const [onlineState, setOnlineState] = useState<{
    readonly ruleset: 'standard' | 'hidden-queen';
    readonly initialRoomCode?: string;
  } | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    if (roomParam !== null && roomParam.trim().length > 0) {
      return {
        ruleset: 'standard',
        initialRoomCode: roomParam.trim().toUpperCase(),
      };
    }
    return null;
  });
  const [customState, setCustomState] = useState<{
    readonly phase: 'editor' | 'play' | 'online';
    readonly setup?: CustomSetup;
    readonly opponent?: CustomOpponentConfig;
    readonly error?: string | null;
    readonly clockConfig: ClockConfig | null;
  } | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const customParam = params.get('custom');
    if (customParam !== null && customParam.trim().length > 0) {
      try {
        const decoded = decodeCustomSetupFromUrlParam(customParam);
        return { phase: 'editor', setup: decoded, error: null, clockConfig: null };
      } catch {
        return {
          phase: 'editor',
          error: 'Shared custom setup link could not be decoded.',
          clockConfig: null,
        };
      }
    }
    return null;
  });

  const isInGame =
    onlineState !== null ||
    customState?.phase === 'play' ||
    customState?.phase === 'online' ||
    snapshot.screen === 'playing';
  const isReviewOpen = onlineState === null && customState === null && snapshot.review.open;

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [snapshot.screen, onlineState, customState?.phase]);

  useEffect(() => {
    const applied = highContrast ? 'high-contrast' : theme;
    document.documentElement.setAttribute('data-theme', applied);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors.
    }
  }, [theme, highContrast]);

  useEffect(() => {
    document.documentElement.setAttribute('data-piece-set', pieceSet);
    savePieceSetPreference(pieceSet);
  }, [pieceSet]);

  useEffect(() => {
    saveBoardViewModePreference(viewMode);
  }, [viewMode]);

  useEffect(() => {
    saveBoard3DThemePreference(board3DTheme);
  }, [board3DTheme]);

  return (
    <PieceSetProvider value={pieceSet}>
      <div
        className={`app-shell${isInGame ? ' app-shell--game' : ''}${isReviewOpen ? ' app-shell--review' : ''}`}
      >
      <PieceSprite />
      <LiveAnnouncer />
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <ChessPiece color="w" role="q" small />
          </span>
          <h1 className="brand-title">Hidden Queen</h1>
          <span className="brand-subtitle">
            {onlineState !== null
              ? 'Online Room'
              : snapshot.screen === 'playing'
                ? `${snapshot.mode === 'hidden-queen' ? 'Hidden Queen' : 'Standard'} · ${snapshot.opponentType === 'bot' ? `vs Bot (${snapshot.botDifficulty.label})` : 'Pass & Play'}`
                : 'Chess Variants'}
          </span>
        </div>
        <div className="header-actions">
          <label htmlFor="view-mode-select" className="sr-only">
            Board view
          </label>
          {(customState === null || customState.phase === 'play') && (
            <>
              <select
                id="view-mode-select"
                className="theme-select view-mode-select"
                aria-label="Board view"
                value={viewMode}
                onChange={(e) => {
                  const next = e.target.value as BoardViewMode;
                  if (!hasWebGL2 && next !== '2d') {
                    setViewMode('2d');
                    return;
                  }
                  setViewMode(next);
                }}
              >
                <option value="3d-perspective" disabled={!hasWebGL2}>3D View</option>
                <option value="3d-top-down" disabled={!hasWebGL2}>Top-Down 3D</option>
                <option value="2d">2D Flat</option>
              </select>
              {viewMode !== '2d' && (
                <>
                  <label htmlFor="board3d-theme-select" className="sr-only">
                    3D board theme
                  </label>
                  <select
                    id="board3d-theme-select"
                    className="theme-select board3d-theme-select"
                    aria-label="3D board theme"
                    value={board3DTheme}
                    onChange={(e) => {
                      setBoard3DTheme(e.target.value as Board3DThemeId);
                    }}
                  >
                    {BOARD_3D_THEMES.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </>
          )}
          <label htmlFor="piece-set-select" className="sr-only">
            Piece set
          </label>
          <select
            id="piece-set-select"
            className="theme-select piece-set-select"
            aria-label="Piece set"
            value={pieceSet}
            onChange={(e) => {
              setPieceSet(e.target.value as PieceSetId);
            }}
          >
            {PIECE_SETS.map((set) => (
              <option key={set.id} value={set.id}>
                {set.label}
              </option>
            ))}
          </select>
          <label htmlFor="theme-select" className="sr-only">
            Board theme
          </label>
          <select
            id="theme-select"
            className="theme-select"
            value={theme}
            disabled={highContrast}
            onChange={(e) => {
              setTheme(e.target.value as ThemeId);
            }}
          >
            <option value="linen-sage">Linen &amp; Sage</option>
            <option value="warm-walnut">Warm Walnut</option>
            <option value="obsidian-slate">Obsidian Slate</option>
          </select>
          <button
            type="button"
            className="btn btn-sm"
            aria-pressed={muted}
            onClick={toggleMute}
          >
            {muted ? 'Sound off' : 'Sound on'}
          </button>
          <button
            type="button"
            className="btn btn-sm"
            aria-pressed={highContrast}
            onClick={() => {
              setHighContrast((prev) => !prev);
            }}
          >
            {highContrast ? 'Default theme' : 'High contrast'}
          </button>
        </div>
      </header>

      {onlineState !== null ? (
        <OnlineRoomView
          initialRuleset={onlineState.ruleset}
          {...(onlineState.initialRoomCode !== undefined
            ? { initialRoomCode: onlineState.initialRoomCode }
            : {})}
          onExit={() => {
            setOnlineState(null);
          }}
        />
      ) : customState !== null ? (
        customState.phase === 'editor' || customState.setup === undefined ? (
          <CustomSetupEditor
            {...(customState.setup !== undefined ? { initialSetup: customState.setup } : {})}
            initialError={customState.error ?? null}
            onStart={(setup, opponent) => {
              setCustomState({
                phase: 'play',
                setup,
                opponent,
                error: null,
                clockConfig: customState.clockConfig,
              });
            }}
            onStartOnline={(setup) => {
              setCustomState({
                phase: 'online',
                setup,
                error: null,
                clockConfig: customState.clockConfig,
              });
            }}
            onBack={() => {
              setCustomState(null);
            }}
          />
        ) : customState.phase === 'online' ? (
          <CustomOnlineRoomView
            setup={customState.setup}
            onExit={() => {
              setCustomState(null);
            }}
          />
        ) : (
          <CustomGameView
            setup={customState.setup}
            opponent={customState.opponent ?? { type: 'human', humanColor: 'w', botDepth: 4, botDifficulty: 'medium', botTimeLimitMs: 1100 }}
            clockConfig={customState.clockConfig}
            viewMode={viewMode}
            board3DTheme={board3DTheme}
            onFallbackTo2D={() => {
              setViewMode('2d');
            }}
            onEditSetup={(setup) => {
              setCustomState({
                phase: 'editor',
                setup,
                error: null,
                clockConfig: customState.clockConfig,
              });
            }}
            onExit={() => {
              setCustomState(null);
            }}
          />
        )
      ) : snapshot.screen === 'mode-select' ? (
        <ModeSelect
          onOpenOnline={(ruleset) => {
            setOnlineState({ ruleset });
          }}
          onOpenCustom={(clockConfig) => {
            setCustomState({ phase: 'editor', error: null, clockConfig });
          }}
        />
        ) : (
          <GameWorkspace
            viewMode={viewMode}
            board3DTheme={board3DTheme}
            replayTrigger={replayTrigger}
            onFallbackTo2D={() => {
              setViewMode('2d');
            }}
            onReplayReveal={() => {
              setReplayTrigger((n) => n + 1);
            }}
          />
        )}
      </div>
    </PieceSetProvider>
  );
}

export function App() {
  return (
    <GameProvider>
      <AppContent />
    </GameProvider>
  );
}
