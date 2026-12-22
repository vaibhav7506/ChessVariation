import type { Color } from '@hidden-queen/engine';
import { useEffect, useState } from 'react';
import { Board } from './components/Board.js';
import { CapturedPieces } from './components/CapturedPieces.js';
import { Clock } from './components/Clock.js';
import { GameControls } from './components/GameControls.js';
import { GameOverBanner } from './components/GameOverBanner.js';
import { KeyboardMoveInput } from './components/KeyboardMoveInput.js';
import { LiveAnnouncer } from './components/LiveAnnouncer.js';
import { ModeSelect } from './components/ModeSelect.js';
import { MoveList } from './components/MoveList.js';
import { OnlineRoomView } from './components/OnlineRoomView.js';
import { PieceSprite } from './components/PieceSprite.js';
import { ReviewPanel } from './components/ReviewPanel.js';
import { CurtainOverlay, SecretSetupBanner } from './components/SecretSetupOverlay.js';
import { GameProvider, useGame } from './game/GameContext.js';

function PlayerStrip({ color }: { readonly color: Color }) {
  const { snapshot } = useGame();
  const { view, clock, timeoutWinner } = snapshot;
  const isFinished = timeoutWinner !== null || view.status.status !== 'ongoing';
  const isActive = !isFinished && view.turn === color;
  const label = color === 'w' ? 'White' : 'Black';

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
        />
      </div>
      <Clock color={color} active={isActive} clock={clock} />
    </div>
  );
}

function GameWorkspace() {
  const { snapshot } = useGame();
  const isPickingBlack = snapshot.setupPhase === 'pick-black';
  const effectiveFlipped =
    isPickingBlack
      ? true
      : snapshot.setupPhase === 'pick-white'
        ? false
        : snapshot.flipped;
  const topColor: Color = effectiveFlipped ? 'w' : 'b';
  const bottomColor: Color = effectiveFlipped ? 'b' : 'w';

  return (
    <main className="game-layout">
      <CurtainOverlay />
      <div className="board-column">
        <PlayerStrip color={topColor} />
        <Board />
        <PlayerStrip color={bottomColor} />
      </div>

      <aside className="side-panel" aria-label="Game panel">
        <SecretSetupBanner />
        {snapshot.botThinking && (
          <div className="inline-prompt" role="status" aria-live="polite">
            <span>Bot thinking (depth {snapshot.botDifficulty.maxDepth})…</span>
          </div>
        )}
        {snapshot.botError !== null && (
          <div className="inline-prompt" role="alert">
            <span className="san-error">{snapshot.botError}</span>
          </div>
        )}
        <GameOverBanner />
        <ReviewPanel />
        <GameControls />
        <MoveList />
        {snapshot.setupPhase === 'active' && !snapshot.review.open && <KeyboardMoveInput />}
      </aside>
    </main>
  );
}

function AppContent() {
  const { snapshot, muted, toggleMute } = useGame();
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

  useEffect(() => {
    if (highContrast) {
      document.documentElement.setAttribute('data-theme', 'high-contrast');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }, [highContrast]);

  return (
    <div className="app-shell">
      <PieceSprite />
      <LiveAnnouncer />
      <header className="app-header">
        <div className="brand">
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
  );
}

export function App() {
  return (
    <GameProvider>
      <AppContent />
    </GameProvider>
  );
}
