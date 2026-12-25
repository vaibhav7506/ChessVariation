import { squareToAlgebraic, type Color, type PieceId } from '@hidden-queen/engine';
import { useEffect, useMemo, useState } from 'react';
import { Board } from './components/Board.js';
import { CapturedPieces } from './components/CapturedPieces.js';
import { Clock } from './components/Clock.js';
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
import {
  loadPieceSetPreference,
  PIECE_SETS,
  savePieceSetPreference,
  type PieceSetId,
} from './game/pieceSet.js';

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

function GameWorkspace() {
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
        <Board />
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
        <ReviewPanel />
        <MoveList />
        {snapshot.setupPhase === 'active' && !snapshot.review.open && <KeyboardMoveInput />}
        <GameControls />
      </aside>
    </main>
  );
}

function AppContent() {
  const { snapshot, muted, toggleMute } = useGame();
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

  const isInGame = onlineState !== null || snapshot.screen === 'playing';
  const isReviewOpen = onlineState === null && snapshot.review.open;

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [snapshot.screen, onlineState]);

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
      ) : snapshot.screen === 'mode-select' ? (
        <ModeSelect
          onOpenOnline={(ruleset) => {
            setOnlineState({ ruleset });
          }}
        />
        ) : (
          <GameWorkspace />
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
