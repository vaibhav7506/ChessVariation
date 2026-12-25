import {
  parseFen,
  algebraicToSquare,
  type GameReviewReport,
  type ReviewedMove,
} from '@hidden-queen/engine';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Board } from '../src/components/Board.js';
import { LiveAnnouncer } from '../src/components/LiveAnnouncer.js';
import { ModeSelect } from '../src/components/ModeSelect.js';
import { PieceSprite } from '../src/components/PieceSprite.js';
import { ReviewPanel } from '../src/components/ReviewPanel.js';
import { KeyboardMoveInput } from '../src/components/KeyboardMoveInput.js';
import { buildCoachLine } from '../src/game/coachLine.js';
import { GameProvider, useGame } from '../src/game/GameContext.js';
import {
  getKeyMomentPlies,
  getNextKeyMomentPly,
  getPrevKeyMomentPly,
  isKeyMoment,
} from '../src/game/reviewNav.js';
import type { EngineWorkerClient } from '../src/game/workerClient.js';

function makeMove(overrides: Partial<ReviewedMove> & Pick<ReviewedMove, 'ply' | 'color' | 'san' | 'uci'>): ReviewedMove {
  return {
    fenBefore: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
    evalAfterWhiteCp: 30,
    winProbBeforeWhite: 52,
    winProbAfterWhite: 52,
    bestMoveUci: overrides.uci,
    bestMoveSan: overrides.san,
    winProbLoss: 0,
    classification: 'best',
    depth: 4,
    revealedOnThisMove: false,
    ...overrides,
  };
}

const SAMPLE_REPORT: GameReviewReport = {
  rulesetId: 'standard',
  searchDepth: 4,
  startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  accuracy: { w: 82.0, b: 68.0 },
  counts: {
    w: { best: 1, good: 0, inaccuracy: 0, mistake: 1, blunder: 0 },
    b: { best: 0, good: 1, inaccuracy: 0, mistake: 0, blunder: 1 },
  },
  moves: [
    makeMove({
      ply: 1,
      color: 'w',
      san: 'e4',
      uci: 'e2e4',
      fenBefore: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
      bestMoveUci: 'e2e4',
      bestMoveSan: 'e4',
      classification: 'best',
      winProbLoss: 0,
    }),
    makeMove({
      ply: 2,
      color: 'b',
      san: 'e5',
      uci: 'e7e5',
      fenBefore: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
      fenAfter: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
      bestMoveUci: 'c7c5',
      bestMoveSan: 'c5',
      classification: 'good',
      winProbLoss: 3.4,
    }),
    makeMove({
      ply: 3,
      color: 'w',
      san: 'Qh5',
      uci: 'd1h5',
      fenBefore: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
      fenAfter: 'rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2',
      bestMoveUci: 'g1f3',
      bestMoveSan: 'Nf3',
      classification: 'mistake',
      winProbLoss: 11.6,
    }),
    makeMove({
      ply: 4,
      color: 'b',
      san: 'Nf6',
      uci: 'g8f6',
      fenBefore: 'rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2',
      fenAfter: 'rnbqkb1r/pppp1ppp/5n2/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3',
      bestMoveUci: 'b8c6',
      bestMoveSan: 'Nc6',
      classification: 'blunder',
      winProbLoss: 42.2,
    }),
    makeMove({
      ply: 5,
      color: 'w',
      san: 'Qxe5+',
      uci: 'h5e5',
      fenBefore: 'rnbqkb1r/pppp1ppp/5n2/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR w KQkq - 2 3',
      fenAfter: 'rnbqkb1r/pppp1ppp/5n2/4Q3/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 0 3',
      bestMoveUci: 'h5e5',
      bestMoveSan: 'Qxe5+',
      classification: 'best',
      winProbLoss: 0,
      revealedOnThisMove: true,
      revealReason: 'check',
    }),
  ],
};

function Harness() {
  const { snapshot, startReview } = useGame();
  if (snapshot.screen === 'mode-select') {
    return <ModeSelect />;
  }
  return (
    <>
      <PieceSprite />
      <LiveAnnouncer />
      <Board />
      <KeyboardMoveInput />
      <ReviewPanel />
      <button
        type="button"
        onClick={() => {
          startReview(true);
        }}
      >
        Open mock review
      </button>
    </>
  );
}

function createMockWorker(report: GameReviewReport = SAMPLE_REPORT): EngineWorkerClient {
  return {
    cancel: vi.fn(),
    searchStandard: vi.fn(),
    searchHiddenQueen: vi.fn(),
    reviewGame: vi.fn().mockResolvedValue(report),
  } as unknown as EngineWorkerClient;
}

async function openMockReview(user: ReturnType<typeof userEvent.setup>, report = SAMPLE_REPORT) {
  render(
    <GameProvider workerClient={createMockWorker(report)}>
      <Harness />
    </GameProvider>,
  );
  await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));
  const input = screen.getByLabelText('Enter move in standard algebraic notation');
  await user.type(input, 'e4');
  await user.click(screen.getByRole('button', { name: 'Play' }));
  await user.click(screen.getByRole('button', { name: 'Open mock review' }));
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Start review' })).toBeInTheDocument();
  });
  await user.click(screen.getByRole('button', { name: 'Start review' }));
}

describe('coachLine.ts numeric templates', () => {
  it('formats all 5 classifications with SAN and rounded win-chance loss', () => {
    expect(buildCoachLine(makeMove({ ply: 1, color: 'w', san: 'e4', uci: 'e2e4', classification: 'best' }))).toBe(
      'e4 is the best move.',
    );
    expect(
      buildCoachLine(
        makeMove({
          ply: 2,
          color: 'b',
          san: 'e5',
          uci: 'e7e5',
          bestMoveUci: 'c7c5',
          bestMoveSan: 'c5',
          classification: 'good',
          winProbLoss: 3.4,
        }),
      ),
    ).toBe('e5 is a good move. You lost about 3% win chance. Best was c5.');
    expect(
      buildCoachLine(
        makeMove({
          ply: 3,
          color: 'w',
          san: 'd3',
          uci: 'd2d3',
          bestMoveUci: 'g1f3',
          bestMoveSan: 'Nf3',
          classification: 'inaccuracy',
          winProbLoss: 6.7,
        }),
      ),
    ).toBe('d3 is an inaccuracy. You lost about 7% win chance. Best was Nf3.');
    expect(
      buildCoachLine(
        makeMove({
          ply: 4,
          color: 'b',
          san: 'Qh4',
          uci: 'd8h4',
          bestMoveUci: 'g8f6',
          bestMoveSan: 'Nf6',
          classification: 'mistake',
          winProbLoss: 12.2,
        }),
      ),
    ).toBe('Qh4 is a mistake. You lost about 12% win chance. Best was Nf6.');
    expect(
      buildCoachLine(
        makeMove({
          ply: 5,
          color: 'w',
          san: 'Nf3',
          uci: 'g1f3',
          bestMoveUci: 'b1c3',
          bestMoveSan: 'Nc3',
          classification: 'blunder',
          winProbLoss: 38.9,
        }),
      ),
    ).toBe('Nf3 is a blunder. You lost about 39% win chance. Best was Nc3.');
  });

  it('handles reveal text, <1% rounding, and mate/same-as-best edge cases', () => {
    expect(
      buildCoachLine(
        makeMove({
          ply: 7,
          color: 'w',
          san: 'Qe6',
          uci: 'e4e6',
          bestMoveUci: 'e4a8',
          bestMoveSan: 'Qxa8',
          classification: 'blunder',
          winProbLoss: 84.6,
          revealedOnThisMove: true,
          revealReason: 'queen-move',
        }),
      ),
    ).toBe("Qe6 is a blunder. You lost about 85% win chance. Best was Qxa8. It revealed White's Secret Queen.");

    expect(
      buildCoachLine(
        makeMove({
          ply: 8,
          color: 'b',
          san: 'fxe6',
          uci: 'f7e6',
          classification: 'best',
          revealedOnThisMove: true,
          revealReason: 'captured',
        }),
      ),
    ).toBe("fxe6 is the best move. This captured White's hidden queen.");

    expect(
      buildCoachLine(
        makeMove({
          ply: 9,
          color: 'w',
          san: 'e8=Q',
          uci: 'e7e8q',
          classification: 'best',
          revealedOnThisMove: true,
          revealReason: 'promotion',
        }),
      ),
    ).toBe("e8=Q is the best move. It promoted and revealed White's Secret Queen.");

    expect(
      buildCoachLine(
        makeMove({
          ply: 10,
          color: 'w',
          san: 'Ke2',
          uci: 'e1e2',
          classification: 'good',
          winProbLoss: 0.4,
          bestMoveUci: 'e1e2',
          bestMoveSan: 'Ke2',
        }),
      ),
    ).toBe('Ke2 is a good move.');
  });
});

describe('reviewNav helpers', () => {
  it('orders mistakes, blunders, and reveals as key moments', () => {
    const moves = SAMPLE_REPORT.moves;
    expect(moves.map((m) => isKeyMoment(m))).toEqual([false, false, true, true, true]);

    expect(getKeyMomentPlies(moves)).toEqual([3, 4, 5]);
    expect(getNextKeyMomentPly(moves, 1)).toBe(3);
    expect(getNextKeyMomentPly(moves, 3)).toBe(4);
    expect(getNextKeyMomentPly(moves, 4)).toBe(5);
    expect(getNextKeyMomentPly(moves, 5)).toBeNull();
    expect(getPrevKeyMomentPly(moves, 5)).toBe(4);
    expect(getPrevKeyMomentPly(moves, 4)).toBe(3);
    expect(getPrevKeyMomentPly(moves, 3)).toBeNull();
  });
});

describe('Review arrows, badge, highlight, keyboard nav, and autoplay', () => {
  afterEach(() => {
    window.localStorage.clear();
    vi.useRealTimers();
  });

  it('draws post-move arrow + badge + highlight, valid pre-move best arrow, and resets showBestMove on ply change', async () => {
    const user = userEvent.setup();
    await openMockReview(user);

    // Jump to ply 3 (Qh5 mistake, best Nf3)
    await user.click(screen.getByRole('button', { name: '3' }));

    // Post-move default: played arrow, destination badge, selected-ply highlight on d1/h5.
    expect(document.querySelector('[data-arrow-kind="played"]')).not.toBeNull();
    expect(document.querySelector('[data-arrow-kind="best"]')).toBeNull();
    expect(screen.getByTestId('review-dest-badge')).toBeInTheDocument();
    expect(document.querySelector('[data-square="d1"]')?.classList.contains('square--last')).toBe(true);
    expect(document.querySelector('[data-square="h5"]')?.classList.contains('square--last')).toBe(true);

    // Toggle "Show best move": switches to fenBefore; BOTH arrows start from occupied squares!
    await user.click(screen.getByRole('button', { name: 'Show best move' }));
    expect(document.querySelector('[data-arrow-kind="played"]')).not.toBeNull();
    expect(document.querySelector('[data-arrow-kind="best"]')).not.toBeNull();
    expect(screen.queryByTestId('review-dest-badge')).not.toBeInTheDocument();

    const move3 = SAMPLE_REPORT.moves[2];
    expect(move3?.fenBefore).toBeDefined();
    expect(move3?.bestMoveUci).toBeDefined();
    if (move3?.fenBefore !== undefined && move3.bestMoveUci !== null) {
      const preBoard = parseFen(move3.fenBefore).board;
      expect(preBoard[algebraicToSquare(move3.uci.slice(0, 2))]).not.toBeNull();
      expect(preBoard[algebraicToSquare(move3.bestMoveUci.slice(0, 2))]).not.toBeNull();
    }

    // Stepping to ply 4 resets showBestMove back to false (After move view).
    await user.click(screen.getByRole('button', { name: 'Next move' }));
    expect(screen.getByRole('button', { name: 'Show best move' })).toHaveAttribute('aria-pressed', 'false');
    expect(document.querySelector('[data-arrow-kind="best"]')).toBeNull();
    expect(screen.getByTestId('review-dest-badge')).toBeInTheDocument();
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain('Nf6 is a blunder');
  });

  it('supports keyboard shortcuts, ignores inputs/dialogs, and exposes "?" shortcut list', async () => {
    const user = userEvent.setup();
    await openMockReview(user);

    // Starts at ply 5 -> Home -> ply 1 -> ArrowRight -> ply 2 -> End -> ply 5 -> ArrowLeft -> ply 4
    fireEvent.keyDown(window, { key: 'Home' });
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain('Ply 1:');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain('Ply 2:');

    fireEvent.keyDown(window, { key: 'End' });
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain('Ply 5:');

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain('Ply 4:');

    // Shortcuts must NOT fire when focus is inside the SAN text input.
    const sanInput = screen.getByLabelText('Enter move in standard algebraic notation');
    sanInput.focus();
    fireEvent.keyDown(sanInput, { key: 'ArrowLeft' });
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain('Ply 4:');

    // Open "?" shortcut popover -> dialog has focus -> shortcuts ignored until closed.
    await user.click(screen.getByRole('button', { name: 'Keyboard shortcuts' }));
    const dialog = screen.getByRole('dialog', { name: 'Review keyboard shortcuts' });
    expect(dialog).toBeInTheDocument();
    expect(dialog).toHaveTextContent('Home');
    expect(dialog).toHaveTextContent('Space');
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain('Ply 4:');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Review keyboard shortcuts' })).not.toBeInTheDocument();
  });

  it('autoplays through moves, stops at the last ply, and pauses on user interaction', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await openMockReview(user);

    await user.click(screen.getByRole('button', { name: 'First move' }));
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain('Ply 1:');

    const playBtn = screen.getByRole('button', { name: 'Play moves' });
    expect(playBtn).toHaveAttribute('aria-pressed', 'false');
    await user.click(playBtn);
    expect(screen.getByRole('button', { name: 'Pause autoplay' })).toHaveAttribute('aria-pressed', 'true');

    act(() => {
      vi.advanceTimersByTime(1050);
    });
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain('Ply 2:');

    // User clicks Next move -> pauses autoplay.
    await user.click(screen.getByRole('button', { name: 'Next move' }));
    expect(screen.getByRole('button', { name: 'Play moves' })).toHaveAttribute('aria-pressed', 'false');

    // Resume from ply 3 -> advances to 4 -> 5 -> stops automatically at last ply!
    await user.click(screen.getByRole('button', { name: 'Play moves' }));
    act(() => {
      vi.advanceTimersByTime(1050);
    });
    act(() => {
      vi.advanceTimersByTime(1050);
    });
    expect(document.querySelector('[aria-live="polite"]')?.textContent).toContain('Ply 5:');
    expect(screen.getByRole('button', { name: 'Play moves' })).toHaveAttribute('aria-pressed', 'false');
  });
});
