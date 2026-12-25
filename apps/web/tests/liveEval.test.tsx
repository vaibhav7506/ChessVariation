import {
  createGame,
  hiddenQueenRuleset,
  type HiddenQueenPublicVariantState,
  type HiddenQueenViewerSecret,
  type PlayerView,
} from '@hidden-queen/engine';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Board } from '../src/components/Board.js';
import { EvalBar } from '../src/components/EvalBar.js';
import { GameControls } from '../src/components/GameControls.js';
import { KeyboardMoveInput } from '../src/components/KeyboardMoveInput.js';
import { ModeSelect } from '../src/components/ModeSelect.js';
import { PieceSprite } from '../src/components/PieceSprite.js';
import { CurtainOverlay, SecretSetupBanner } from '../src/components/SecretSetupOverlay.js';
import { cpToWhiteWinProb01, formatEvalLabel } from '../src/game/evalBar.js';
import {
  assertPlayerViewOnly,
  type EvalAnalyzeCallbacks,
  type EvalWorkerClient,
} from '../src/game/evalWorkerClient.js';
import { GameProvider, useGame } from '../src/game/GameContext.js';
import {
  getLiveEvalAvailability,
  shouldComputeLiveEval,
  SHOW_EVAL_STORAGE_KEY,
} from '../src/game/liveEval.js';
import type { EngineWorkerClient } from '../src/game/workerClient.js';

function TestShell() {
  const { snapshot, showEval, liveEval, liveEvalAvailability } = useGame();
  if (snapshot.screen === 'mode-select') {
    return <ModeSelect />;
  }
  return (
    <>
      <PieceSprite />
      <CurtainOverlay />
      <SecretSetupBanner />
      {snapshot.setupPhase === 'active' &&
        showEval &&
        liveEvalAvailability.available &&
        liveEval !== null && (
          <EvalBar
            whiteWinProb={cpToWhiteWinProb01(liveEval.scoreCpWhite)}
            label={formatEvalLabel(liveEval.scoreCpWhite)}
            depth={liveEval.depth}
            isBeliefMain={liveEval.isBelief}
            pending={liveEval.pending}
          />
        )}
      <Board />
      <KeyboardMoveInput />
      <GameControls />
    </>
  );
}

function createMockBotWorker(): EngineWorkerClient {
  return {
    cancel: vi.fn(),
    searchStandard: vi.fn().mockResolvedValue({
      bestMoveUci: 'e7e5',
      scoreCp: 0,
      depth: 2,
      nodes: 100,
    }),
    searchHiddenQueen: vi.fn().mockResolvedValue({
      bestMoveUci: 'a7a6',
      scoreCp: 0,
      depth: 2,
      nodes: 100,
    }),
    reviewGame: vi.fn(),
  } as unknown as EngineWorkerClient;
}

interface PendingEvalCall {
  readonly kind: 'standard' | 'hidden-queen';
  readonly payload: unknown;
  readonly callbacks: EvalAnalyzeCallbacks;
  readonly cancel: ReturnType<typeof vi.fn>;
}

function createMockEvalWorker() {
  const calls: PendingEvalCall[] = [];
  const cancelAll = vi.fn();
  const analyzeStandardSpy = vi.fn(
    (params: unknown, callbacks: EvalAnalyzeCallbacks) => {
      const stop = vi.fn();
      calls.push({ kind: 'standard', payload: params, callbacks, cancel: stop });
      return stop;
    },
  );
  const analyzeHiddenQueenSpy = vi.fn(
    (
      params: {
        readonly view: PlayerView<
          HiddenQueenPublicVariantState,
          HiddenQueenViewerSecret
        >;
      },
      callbacks: EvalAnalyzeCallbacks,
    ) => {
      // Run the real runtime leak guard too.
      assertPlayerViewOnly(params.view);
      const stop = vi.fn();
      calls.push({
        kind: 'hidden-queen',
        payload: params,
        callbacks,
        cancel: stop,
      });
      return stop;
    },
  );

  const client = {
    cancel: cancelAll,
    analyzeStandard: analyzeStandardSpy,
    analyzeHiddenQueen: analyzeHiddenQueenSpy,
  } as unknown as EvalWorkerClient;

  return { client, calls, cancelAll, analyzeStandardSpy, analyzeHiddenQueenSpy };
}

describe('live evaluation availability & leak protection', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('enforces availability rules for all modes and online rooms', () => {
    expect(
      getLiveEvalAvailability({ mode: 'standard', opponentType: 'human' }).available,
    ).toBe(true);
    expect(
      getLiveEvalAvailability({ mode: 'standard', opponentType: 'bot' }).available,
    ).toBe(true);
    expect(
      getLiveEvalAvailability({ mode: 'hidden-queen', opponentType: 'bot' }).available,
    ).toBe(true);

    const hqHuman = getLiveEvalAvailability({
      mode: 'hidden-queen',
      opponentType: 'human',
    });
    expect(hqHuman.available).toBe(false);
    expect(hqHuman.reason).toMatch(/share the screen/i);

    const onlineStd = getLiveEvalAvailability({
      mode: 'standard',
      opponentType: 'human',
      isOnline: true,
    });
    expect(onlineStd.available).toBe(false);
    expect(onlineStd.reason).toMatch(/anti-cheat/i);

    const onlineHq = getLiveEvalAvailability({
      mode: 'hidden-queen',
      opponentType: 'human',
      isOnline: true,
    });
    expect(onlineHq.available).toBe(false);
    expect(onlineHq.reason).toMatch(/anti-cheat/i);
  });

  it('only computes Hidden Queen live eval on the human turn', () => {
    expect(
      shouldComputeLiveEval({
        enabled: true,
        screen: 'playing',
        setupPhase: 'active',
        mode: 'hidden-queen',
        opponentType: 'bot',
        reviewOpen: false,
        isFinished: false,
        turn: 'w',
        humanColor: 'w',
      }),
    ).toBe(true);

    expect(
      shouldComputeLiveEval({
        enabled: true,
        screen: 'playing',
        setupPhase: 'active',
        mode: 'hidden-queen',
        opponentType: 'bot',
        reviewOpen: false,
        isFinished: false,
        turn: 'b',
        humanColor: 'w',
      }),
    ).toBe(false);
  });

  it('assertPlayerViewOnly rejects FullState objects', () => {
    const fullState = createGame(hiddenQueenRuleset);
    expect(() => {
      assertPlayerViewOnly(fullState as unknown as Parameters<typeof assertPlayerViewOnly>[0]);
    }).toThrow(/non-PlayerView|FullState/i);
  });

  it('disables live meter in Hidden Queen pass-and-play even when localStorage is ON', async () => {
    window.localStorage.setItem(SHOW_EVAL_STORAGE_KEY, '1');
    const mockEval = createMockEvalWorker();
    const user = userEvent.setup();

    render(
      <GameProvider
        workerClient={createMockBotWorker()}
        evalWorkerClient={mockEval.client}
      >
        <TestShell />
      </GameProvider>,
    );

    await user.click(screen.getByRole('radio', { name: /Hidden Queen/i }));
    await user.click(screen.getByRole('button', { name: 'Start Hidden Queen' }));

    // Complete White pick -> curtain -> Black pick -> curtain -> active play.
    const e2 = document.querySelector<HTMLButtonElement>('[data-square="e2"]');
    expect(e2).not.toBeNull();
    if (e2 !== null) await user.click(e2);
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));
    await user.click(screen.getByRole('button', { name: 'I am Black — pick my pawn' }));

    const d7 = document.querySelector<HTMLButtonElement>('[data-square="d7"]');
    expect(d7).not.toBeNull();
    if (d7 !== null) await user.click(d7);
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));
    await user.click(screen.getByRole('button', { name: 'Start game as White' }));

    // In active HQ pass-and-play: toggle is absent, reason shown, no meter, no worker call.
    expect(screen.queryByRole('checkbox', { name: 'Show evaluation' })).not.toBeInTheDocument();
    expect(screen.getByText(/share the screen/i)).toBeInTheDocument();
    expect(screen.queryByRole('meter')).not.toBeInTheDocument();
    expect(mockEval.analyzeHiddenQueenSpy).not.toHaveBeenCalled();
    expect(mockEval.analyzeStandardSpy).not.toHaveBeenCalled();
  });

  it('Hidden Queen vs bot serializes ONLY PlayerView without FullState or opponent secret id', async () => {
    window.localStorage.setItem(SHOW_EVAL_STORAGE_KEY, '1');
    const mockEval = createMockEvalWorker();
    const user = userEvent.setup();

    render(
      <GameProvider
        workerClient={createMockBotWorker()}
        evalWorkerClient={mockEval.client}
      >
        <TestShell />
      </GameProvider>,
    );

    await user.click(screen.getByRole('radio', { name: /Hidden Queen/i }));
    await user.click(screen.getByRole('button', { name: 'vs Bot' }));
    await user.click(screen.getByRole('button', { name: 'Start Hidden Queen' }));

    // Human (White) picks e2; bot auto-picks Black's secret pawn.
    const e2 = document.querySelector<HTMLButtonElement>('[data-square="e2"]');
    expect(e2).not.toBeNull();
    if (e2 !== null) await user.click(e2);
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));

    await waitFor(
      () => {
        expect(mockEval.calls.length).toBeGreaterThanOrEqual(1);
      },
      { timeout: 2000 },
    );

    const call = mockEval.calls[0];
    expect(call?.kind).toBe('hidden-queen');
    const payload = call?.payload as { view: Record<string, unknown> };
    const serialized = JSON.stringify(payload);

    expect(payload.view['__kind']).toBe('PlayerView');
    expect(payload.view['viewer']).toBe('w');
    expect('variantState' in payload.view).toBe(false);
    expect('positionCounts' in payload.view).toBe(false);
    expect(serialized).not.toContain('"variantState"');
    expect(serialized).not.toContain('"positionCounts"');
    expect(serialized).not.toContain('"secrets"');
    expect(serialized).not.toContain('blackSecretPieceId');
    expect(serialized).not.toContain('whiteSecretPieceId');

    // viewerSecret contains ONLY White's chosen pawn (w-p-e2), never any Black pawn id.
    const viewerSecretJson = JSON.stringify(payload.view['viewerSecret']);
    expect(viewerSecretJson).toContain('w-p-e2');
    expect(viewerSecretJson).not.toContain('b-p-');

    // Public variant state contains zero secret pawn IDs while both are unrevealed.
    const publicJson = JSON.stringify(payload.view['publicVariantState']);
    expect(publicJson).not.toContain('w-p-');
    expect(publicJson).not.toContain('b-p-');
  });

  it('persists Show evaluation toggle (OFF by default), gates on minDepth, holds prior value, and cancels stale searches', async () => {
    const mockEval = createMockEvalWorker();
    const user = userEvent.setup();

    const { unmount } = render(
      <GameProvider
        workerClient={createMockBotWorker()}
        evalWorkerClient={mockEval.client}
      >
        <TestShell />
      </GameProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));

    const toggle = screen.getByRole('checkbox', { name: 'Show evaluation' });
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole('meter')).not.toBeInTheDocument();

    // Toggle ON -> persists to localStorage and starts live eval worker.
    await user.click(toggle);
    expect(toggle).toBeChecked();
    expect(window.localStorage.getItem(SHOW_EVAL_STORAGE_KEY)).toBe('1');

    await waitFor(
      () => {
        expect(mockEval.calls.length).toBe(1);
      },
      { timeout: 2000 },
    );

    const firstCall = mockEval.calls[0];
    expect(firstCall).toBeDefined();

    // Below minDepth (depth 1 < 3): bar must stay hidden.
    act(() => {
      firstCall?.callbacks.onUpdate({
        scoreCpWhite: 90,
        depth: 1,
        isBelief: false,
        done: false,
      });
    });
    expect(screen.queryByRole('meter')).not.toBeInTheDocument();

    // At minDepth (depth 3): bar renders.
    act(() => {
      firstCall?.callbacks.onUpdate({
        scoreCpWhite: 40,
        depth: 3,
        isBelief: false,
        done: true,
      });
    });
    expect(screen.getByRole('meter')).toBeInTheDocument();
    expect(screen.getByRole('meter').getAttribute('aria-label')).toContain('eval +0.4');

    // Play a new move: stale search cancels AND previous value stays visible (pending) until minDepth completes.
    const input = screen.getByLabelText('Enter move in standard algebraic notation');
    await user.type(input, 'e4');
    await user.click(screen.getByRole('button', { name: 'Play' }));

    expect(firstCall?.cancel).toHaveBeenCalled();
    expect(mockEval.cancelAll).toHaveBeenCalled();
    expect(screen.getByRole('meter').getAttribute('aria-label')).toContain('eval +0.4');
    expect(document.querySelector('.eval-bar--pending')).not.toBeNull();

    await waitFor(
      () => {
        expect(mockEval.calls.length).toBe(2);
      },
      { timeout: 2000 },
    );

    const secondCall = mockEval.calls[1];
    act(() => {
      secondCall?.callbacks.onUpdate({
        scoreCpWhite: -120,
        depth: 3,
        isBelief: false,
        done: true,
      });
    });
    expect(screen.getByRole('meter').getAttribute('aria-label')).toContain('eval -1.2');
    expect(document.querySelector('.eval-bar--pending')).toBeNull();

    // Remount confirms localStorage persistence keeps toggle ON.
    unmount();
    render(
      <GameProvider
        workerClient={createMockBotWorker()}
        evalWorkerClient={createMockEvalWorker().client}
      >
        <TestShell />
      </GameProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Start Standard Game' }));
    expect(screen.getByRole('checkbox', { name: 'Show evaluation' })).toBeChecked();
  });
});
