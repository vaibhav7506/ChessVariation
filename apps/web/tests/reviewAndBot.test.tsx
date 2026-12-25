import type {
  GameReviewReport,
  HiddenQueenPublicVariantState,
  HiddenQueenViewerSecret,
  PlayerView,
} from '@hidden-queen/engine';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { PieceSprite } from '../src/components/PieceSprite.js';
import { Board } from '../src/components/Board.js';
import { GameOverBanner } from '../src/components/GameOverBanner.js';
import { KeyboardMoveInput } from '../src/components/KeyboardMoveInput.js';
import { ModeSelect } from '../src/components/ModeSelect.js';
import { ReviewPanel } from '../src/components/ReviewPanel.js';
import { SecretSetupBanner } from '../src/components/SecretSetupOverlay.js';
import { GameProvider, useGame } from '../src/game/GameContext.js';
import type { EngineWorkerClient, SearchWorkerOutput } from '../src/game/workerClient.js';

function Harness() {
  const { snapshot } = useGame();
  if (snapshot.screen === 'mode-select') {
    return <ModeSelect />;
  }
  return (
    <>
      <PieceSprite />
      <SecretSetupBanner />
      <Board />
      <GameOverBanner />
      <ReviewPanel />
      <KeyboardMoveInput />
    </>
  );
}

function createMockWorker(overrides?: {
  searchStandard?: (
    fen: string,
    maxDepth: number,
    timeLimitMs: number,
  ) => Promise<SearchWorkerOutput>;
  searchHiddenQueen?: (
    view: PlayerView<HiddenQueenPublicVariantState, HiddenQueenViewerSecret>,
    maxDepth: number,
    timeLimitMs: number,
    sampleCount: number,
  ) => Promise<SearchWorkerOutput>;
  reviewGame?: (
    params: unknown,
    onProgress?: (done: number, total: number) => void,
  ) => Promise<GameReviewReport>;
}): EngineWorkerClient {
  return {
    cancel: vi.fn(),
    searchStandard:
      overrides?.searchStandard ??
      vi.fn().mockResolvedValue({
        bestMoveUci: 'e7e5',
        scoreCp: 10,
        depth: 2,
        nodes: 120,
      }),
    searchHiddenQueen:
      overrides?.searchHiddenQueen ??
      vi.fn().mockResolvedValue({
        bestMoveUci: 'd7d5',
        scoreCp: 0,
        depth: 1,
        nodes: 90,
      }),
    reviewGame:
      overrides?.reviewGame ??
      vi.fn().mockResolvedValue({
        rulesetId: 'standard',
        searchDepth: 2,
        startFen: 'start',
        accuracy: { w: 94.5, b: 61.2 },
        counts: {
          w: { best: 4, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
          b: { best: 1, good: 0, inaccuracy: 1, mistake: 0, blunder: 1 },
        },
        moves: [
          {
            ply: 1,
            color: 'w',
            san: 'e4',
            uci: 'e2e4',
            fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
            evalAfterWhiteCp: 35,
            winProbAfterWhite: 53.2,
            bestMoveUci: 'e2e4',
            winProbLoss: 0,
            classification: 'best',
            depth: 2,
            revealedOnThisMove: false,
          },
        ],
      }),
  } as unknown as EngineWorkerClient;
}

describe('vs Bot and Post-Game Review UI', () => {
  it('ModeSelect exposes vs Bot controls and renders cleanly inside App', async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole('button', { name: 'vs Bot' }));
    expect(screen.getByRole('group', { name: 'Your color' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Bot difficulty' })).toBeInTheDocument();
  });

  it('plays Hidden Queen vs Bot and sends ONLY PlayerView to the worker', async () => {
    const searchHQ = vi.fn().mockResolvedValue({
      bestMoveUci: 'c7c5',
      scoreCp: 0,
      depth: 1,
      nodes: 80,
    });
    const worker = createMockWorker({ searchHiddenQueen: searchHQ });
    const user = userEvent.setup();

    render(
      <GameProvider workerClient={worker}>
        <Harness />
      </GameProvider>,
    );

    await user.click(screen.getByRole('radio', { name: /Hidden Queen/i }));
    await user.click(screen.getByRole('button', { name: 'vs Bot' }));
    await user.click(screen.getByRole('button', { name: 'Start Hidden Queen' }));

    // Human (White) picks e2; bot auto-picks Black's secret pawn immediately
    const e2 = document.querySelector<HTMLButtonElement>('[data-square="e2"]');
    expect(e2).not.toBeNull();
    if (e2 !== null) await user.click(e2);
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));

    // Human plays e4
    const input = screen.getByLabelText('Enter move in standard algebraic notation');
    await user.type(input, 'e4');
    await user.click(screen.getByRole('button', { name: 'Play' }));

    await waitFor(() => {
      expect(searchHQ).toHaveBeenCalledTimes(1);
    });

    const firstArg = searchHQ.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(firstArg['__kind']).toBe('PlayerView');
    expect('variantState' in firstArg).toBe(false);
  });

  it('renders Hidden Queen post-game review with dual eval, depth, and notes', async () => {
    const hqReport: GameReviewReport = {
      rulesetId: 'hidden-queen',
      searchDepth: 2,
      startFen: 'start',
      accuracy: { w: 91.0, b: 74.5 },
      counts: {
        w: { best: 1, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
        b: { best: 0, good: 1, inaccuracy: 0, mistake: 0, blunder: 0 },
      },
      moves: [
        {
          ply: 1,
          color: 'w',
          san: 'Qe5',
          uci: 'e2e5',
          fenAfter: 'rnbqkbnr/pppppppp/8/4Q3/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
          evalAfterWhiteCp: 140,
          beliefEvalAfterWhiteCp: 90,
          winProbAfterWhite: 62.6,
          bestMoveUci: 'e2e5',
          winProbLoss: 0,
          classification: 'best',
          depth: 2,
          revealedOnThisMove: true,
        },
      ],
      secretNotes: [
        {
          color: 'w',
          pieceId: 'w-p-e2' as never,
          revealedAtPly: 1,
          revealReason: 'queen-move',
          note: 'Chose the e-pawn, revealed voluntarily via a queen move on ply 1.',
        },
        {
          color: 'b',
          pieceId: 'b-p-d7' as never,
          revealedAtPly: null,
          revealReason: null,
          note: 'Chose the d-pawn. It stayed disguised as a pawn for the entire game.',
        },
      ],
      revealTimingNotes: [
        {
          color: 'w',
          note: 'Revealed very early (ply 1).',
        },
        {
          color: 'b',
          note: 'Never revealed — maintained deception throughout the game.',
        },
      ],
    };

    const worker = createMockWorker({
      reviewGame: vi.fn().mockResolvedValue(hqReport),
    });
    const user = userEvent.setup();

    render(
      <GameProvider workerClient={worker}>
        <Harness />
      </GameProvider>,
    );

    await user.click(screen.getByRole('radio', { name: /Standard Chess/i }));
    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));

    const input = screen.getByLabelText('Enter move in standard algebraic notation');
    const play = screen.getByRole('button', { name: 'Play' });
    for (const san of ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4', 'Nf6', 'Qxf7#']) {
      await user.type(input, san);
      await user.click(play);
    }

    await user.click(screen.getByRole('button', { name: 'Review game' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Game Review' })).toBeInTheDocument();
    });
    expect(screen.getAllByText(/depth 2/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Shallow search can miss deep tactics/i)).toBeInTheDocument();
    expect(document.querySelector('.board-arrow-layer line')).not.toBeNull();
    expect(screen.getByText('91.0%')).toBeInTheDocument();
    expect(screen.getByText('74.5%')).toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Move classification counts' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Secret Pawn Choice/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Reveal Timing/i })).toBeInTheDocument();

    // Summary screen appears first; click "Start review" to inspect moves table.
    await user.click(screen.getByRole('button', { name: 'Start review' }));
    expect(screen.getByRole('columnheader', { name: 'Truth' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Belief' })).toBeInTheDocument();
  });

  it('auto-estimates Elo after a Know your Elo game ends without forcing the review table open', async () => {
    const sampleMoves = Array.from({ length: 12 }, (_, idx) => ({
      ply: idx + 1,
      color: idx % 2 === 0 ? 'w' : 'b',
      san: idx % 2 === 0 ? 'e4' : 'e5',
      uci: idx % 2 === 0 ? 'e2e4' : 'e7e5',
      fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      evalAfterWhiteCp: 30 + idx * 5,
      winProbAfterWhite: 55,
      bestMoveUci: 'e2e4',
      winProbLoss: 1.5,
      classification: 'best' as const,
      depth: 3,
      revealedOnThisMove: false,
    }));

    const botReplies = ['e7e5', 'b8c6', 'g8f6'];
    let botIdx = 0;
    const worker = createMockWorker({
      searchStandard: vi.fn().mockImplementation(() => {
        const bestMoveUci = botReplies[botIdx++] ?? 'g8f6';
        return Promise.resolve({
          bestMoveUci,
          scoreCp: 0,
          depth: 5,
          nodes: 500,
        });
      }),
      reviewGame: vi.fn().mockResolvedValue({
        rulesetId: 'standard',
        searchDepth: 3,
        startFen: 'start',
        accuracy: { w: 92.4, b: 84.1 },
        counts: {
          w: { best: 6, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
          b: { best: 6, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
        },
        moves: sampleMoves,
      }),
    });
    const user = userEvent.setup();

    render(
      <GameProvider workerClient={worker}>
        <Harness />
      </GameProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Start Elo test game' }));

    // Play Scholar's mate as White? Even faster: play 1 move and resign (too short -> shows min moves guard? No, verify Elo card flashes with sampleMoves!).
    const input = screen.getByLabelText('Enter move in standard algebraic notation');
    const play = screen.getByRole('button', { name: 'Play' });
    const expectedBotSquares = ['e5', 'c6', 'f6'];
    const moves = ['e4', 'Qh5', 'Bc4', 'Qxf7#'];
    for (let i = 0; i < moves.length; i++) {
      const san = moves[i] ?? '';
      await user.type(input, san);
      await user.click(play);
      const sq = expectedBotSquares[i];
      if (sq !== undefined) {
        await waitFor(
          () => {
            expect(document.querySelector(`[data-square="${sq}"]`)?.getAttribute('aria-label')).toContain('Black');
          },
          { timeout: 2500 },
        );
      }
    }

    // Even if Scholar's mate ends early, mocked review returns 12 plies (6 White moves) -> Elo card displays!
    await waitFor(() => {
      expect(screen.getByText('Estimated Elo')).toBeInTheDocument();
    });
    expect(screen.getByText(/Range:/i)).toBeInTheDocument();
    expect(screen.getByText(/ACPL/i)).toBeInTheDocument();
    expect(screen.getByText(/blunders/i)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Game Review' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'View analysis' }));
    expect(screen.getByRole('heading', { name: 'Game Review' })).toBeInTheDocument();
  });

  it('re-runs the bot automatically after a Hidden Queen check rejection reveals the human queen', async () => {
    // 1. e4 (White secret on e4) a6 2. d3 b6 3. Bg5 c6 4. Bf6:
    // Bot tries 4... exf6 (rejected because it exposes Black's king on e8 to White's hidden queen on e4).
    // The rejection publicly reveals White's queen on e4 without changing history.length,
    // and the controller must immediately re-run the bot to pick a legal move (4... gxf6).
    const botMoves = ['a7a6', 'b7b6', 'c7c6', 'e7f6', 'g7f6'];
    let idx = 0;
    const searchHQ = vi.fn().mockImplementation(() => {
      const bestMoveUci = botMoves[idx++] ?? 'g7f6';
      return Promise.resolve({
        bestMoveUci,
        scoreCp: 0,
        depth: 2,
        nodes: 100,
      });
    });
    const worker = createMockWorker({ searchHiddenQueen: searchHQ });
    const user = userEvent.setup();

    render(
      <GameProvider workerClient={worker}>
        <Harness />
      </GameProvider>,
    );

    await user.click(screen.getByRole('radio', { name: /Hidden Queen/i }));
    await user.click(screen.getByRole('button', { name: 'vs Bot' }));
    await user.click(screen.getByRole('button', { name: 'Start Hidden Queen' }));

    const e2 = document.querySelector<HTMLButtonElement>('[data-square="e2"]');
    expect(e2).not.toBeNull();
    if (e2 !== null) await user.click(e2);
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));

    const input = screen.getByLabelText('Enter move in standard algebraic notation');
    const play = screen.getByRole('button', { name: 'Play' });

    const humanMoves = ['e4', 'd3', 'Bg5', 'Bf6'];
    const botReplySquares = ['a6', 'b6', 'c6'];
    for (let i = 0; i < humanMoves.length; i++) {
      const san = humanMoves[i] ?? '';
      await user.type(input, san);
      await user.click(play);
      const sq = botReplySquares[i];
      if (sq !== undefined) {
        await waitFor(
          () => {
            expect(document.querySelector(`[data-square="${sq}"]`)?.getAttribute('aria-label')).toContain('Black Pawn');
          },
          { timeout: 2500 },
        );
      }
    }

    // Call 1..3: a6, b6, c6. Call 4: exf6 (REJECTED -> reveals White Queen!). Call 5: gxf6 (AUTO-RETRIED!).
    await waitFor(
      () => {
        expect(searchHQ).toHaveBeenCalledTimes(5);
      },
      { timeout: 3000 },
    );
    await waitFor(
      () => {
        expect(document.querySelector('[data-square="f6"]')?.getAttribute('aria-label')).toContain('Black Pawn');
      },
      { timeout: 2500 },
    );
    expect(document.querySelector('[data-square="e4"]')?.getAttribute('aria-label')).toContain('White Queen');
  }, 10_000);
});
