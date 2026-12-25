import {
  algebraicToSquare,
  applySanMove,
  asPieceId,
  createGame,
  formatFen,
  hiddenQueenRuleset,
  type GameReviewReport,
  type ReviewedMove,
} from '@hidden-queen/engine';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Board } from '../src/components/Board.js';
import { ModeSelect } from '../src/components/ModeSelect.js';
import { PieceSprite } from '../src/components/PieceSprite.js';
import { ReviewPanel } from '../src/components/ReviewPanel.js';
import { CurtainOverlay, SecretSetupBanner } from '../src/components/SecretSetupOverlay.js';
import type { EvalAnalyzeCallbacks, EvalWorkerClient } from '../src/game/evalWorkerClient.js';
import { GameProvider, useGame } from '../src/game/GameContext.js';
import {
  applySandboxMove,
  createSandboxSession,
  toSandboxPublicView,
} from '../src/game/sandbox.js';
import type { EngineWorkerClient } from '../src/game/workerClient.js';

const STD_MOVE_2: ReviewedMove = {
  ply: 3,
  color: 'w',
  san: 'Qh5',
  uci: 'd1h5',
  fenBefore: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
  fenAfter: 'rnbqkbnr/pppp1ppp/8/4p2Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2',
  evalAfterWhiteCp: -20,
  winProbBeforeWhite: 53,
  winProbAfterWhite: 48,
  bestMoveUci: 'g1f3',
  bestMoveSan: 'Nf3',
  winProbLoss: 5,
  classification: 'inaccuracy',
  depth: 4,
  revealedOnThisMove: false,
};

const STD_REPORT: GameReviewReport = {
  rulesetId: 'standard',
  searchDepth: 4,
  startFen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  accuracy: { w: 88.0, b: 91.0 },
  counts: {
    w: { best: 1, good: 0, inaccuracy: 1, mistake: 0, blunder: 0 },
    b: { best: 1, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
  },
  moves: [
    {
      ...STD_MOVE_2,
      ply: 1,
      san: 'e4',
      uci: 'e2e4',
      fenBefore: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      fenAfter: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
      bestMoveUci: 'e2e4',
      bestMoveSan: 'e4',
      classification: 'best',
      winProbLoss: 0,
    },
    {
      ...STD_MOVE_2,
      ply: 2,
      color: 'b',
      san: 'e5',
      uci: 'e7e5',
      fenBefore: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
      fenAfter: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2',
      bestMoveUci: 'e7e5',
      bestMoveSan: 'e5',
      classification: 'best',
      winProbLoss: 0,
    },
    STD_MOVE_2,
  ],
};

function Harness() {
  const { snapshot, dispatch, startReview } = useGame();
  if (snapshot.screen === 'mode-select') {
    return <ModeSelect />;
  }
  return (
    <>
      <PieceSprite />
      <CurtainOverlay />
      <SecretSetupBanner />
      <Board />
      <ReviewPanel />
      <button
        type="button"
        onClick={() => {
          dispatch({ type: 'request-resign' });
          dispatch({ type: 'confirm-resign' });
        }}
      >
        End game
      </button>
      <button
        type="button"
        onClick={() => {
          startReview(true);
        }}
      >
        Open review
      </button>
    </>
  );
}

describe('sandbox pure helpers', () => {
  it('refuses to open during any live game state', () => {
    expect(
      createSandboxSession({
        isGameFinished: false,
        isReviewOpen: true,
        rulesetId: 'standard',
        targetMove: STD_MOVE_2,
        history: [],
      }),
    ).toBeNull();
    expect(
      createSandboxSession({
        isGameFinished: true,
        isReviewOpen: false,
        rulesetId: 'standard',
        targetMove: STD_MOVE_2,
        history: [],
      }),
    ).toBeNull();
  });

  it('plays Hidden Queen sandbox variations using real post-game secrets without mutating history', () => {
    let g = createGame(hiddenQueenRuleset, {
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-d7'),
      },
    });
    g = applySanMove(g, 'e4', hiddenQueenRuleset);
    g = applySanMove(g, 'a6', hiddenQueenRuleset);
    const beforeFen = formatFen(g);

    const session = createSandboxSession({
      isGameFinished: true,
      isReviewOpen: true,
      rulesetId: 'hidden-queen',
      targetMove: {
        ...STD_MOVE_2,
        ply: 3,
        fenBefore: beforeFen,
      },
      history: g.history,
      secretNotes: [
        { color: 'w', pieceId: asPieceId('w-p-e2'), revealedAtPly: null, revealReason: null, note: '' },
        { color: 'b', pieceId: asPieceId('b-p-d7'), revealedAtPly: null, revealReason: null, note: '' },
      ],
    });
    expect(session).not.toBeNull();
    if (session === null) return;

    // Queen-style reveal move e4->e6 works in sandbox and reveals White's secret pawn!
    const moved = applySandboxMove(session, {
      from: algebraicToSquare('e4'),
      to: algebraicToSquare('e6'),
    });
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.session.movesSan).toEqual(['Qe6']);
    const pub = toSandboxPublicView(
      moved.session,
      { evalCpWhite: -900, evalDepth: 2, bestReplySan: 'fxe6', pending: false },
      null,
    );
    expect(pub.board[algebraicToSquare('e6')]?.role).toBe('q');
    // Original game state untouched.
    expect(g.publicVariantState.revealed.w).toBe(false);
    expect(g.board[algebraicToSquare('e4')]?.role).toBe('p');
  });
});

describe('"Try it" sandbox UI flow', () => {
  it('activates from ReviewPanel, plays a variation with eval/reply, and resets cleanly', async () => {
    let evalCb: EvalAnalyzeCallbacks | null = null;
    const mockEval = {
      cancel: vi.fn(),
      analyzeStandard: vi.fn((_p: unknown, cb: EvalAnalyzeCallbacks) => {
        evalCb = cb;
        return vi.fn();
      }),
      analyzeHiddenQueen: vi.fn(),
      analyzeSandboxHq: vi.fn(),
    } as unknown as EvalWorkerClient;

    const worker = {
      cancel: vi.fn(),
      searchStandard: vi.fn(),
      searchHiddenQueen: vi.fn(),
      reviewGame: vi.fn().mockResolvedValue(STD_REPORT),
    } as unknown as EngineWorkerClient;

    const user = userEvent.setup();
    render(
      <GameProvider workerClient={worker} evalWorkerClient={mockEval}>
        <Harness />
      </GameProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));
    // Play e2->e4 then end game & open review
    const e2 = document.querySelector<HTMLButtonElement>('[data-square="e2"]');
    const e4 = document.querySelector<HTMLButtonElement>('[data-square="e4"]');
    if (e2 !== null) await user.click(e2);
    if (e4 !== null) await user.click(e4);
    await user.click(screen.getByRole('button', { name: 'End game' }));
    await user.click(screen.getByRole('button', { name: 'Open review' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Start review' })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'Start review' }));

    // Enter sandbox from ply 3 (pre-move Qh5 -> White can play Nf3!)
    await user.click(screen.getByRole('button', { name: 'Try it' }));
    expect(screen.getByTestId('sandbox-card')).toBeInTheDocument();

    // Play Nf3 on the sandbox board and wait for the post-Nf3 eval call.
    const g1 = document.querySelector<HTMLButtonElement>('[data-square="g1"]');
    const f3 = document.querySelector<HTMLButtonElement>('[data-square="f3"]');
    if (g1 !== null) await user.click(g1);
    if (f3 !== null) await user.click(f3);
    expect(screen.getByTestId('sandbox-card')).toHaveTextContent('Nf3');
    const callsBeforeWait = (mockEval.analyzeStandard as ReturnType<typeof vi.fn>).mock.calls.length;
    await waitFor(
      () => {
        expect(
          (mockEval.analyzeStandard as ReturnType<typeof vi.fn>).mock.calls.length,
        ).toBeGreaterThan(callsBeforeWait);
      },
      { timeout: 1000 },
    );
    act(() => {
      evalCb?.onUpdate({
        scoreCpWhite: 45,
        depth: 4,
        isBelief: false,
        bestMoveUci: 'b8c6',
        done: true,
      });
    });
    expect(screen.getByTestId('sandbox-card')).toHaveTextContent('Eval +0.5');
    expect(screen.getByTestId('sandbox-card')).toHaveTextContent('Best: Nc6');

    // Reset returns cleanly to the reviewed game coach card.
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.queryByTestId('sandbox-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('coach-card')).toBeInTheDocument();
  });
});
