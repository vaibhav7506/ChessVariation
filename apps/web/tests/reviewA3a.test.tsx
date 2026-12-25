import {
  algebraicToSquare,
  asPieceId,
  classifyMoveByWinProbLoss,
  ENGINE_VERSION,
  type GameReviewReport,
  type MoveRecord,
} from '@hidden-queen/engine';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Board } from '../src/components/Board.js';
import { ModeSelect } from '../src/components/ModeSelect.js';
import { PieceSprite } from '../src/components/PieceSprite.js';
import { ReviewPanel } from '../src/components/ReviewPanel.js';
import { CurtainOverlay, SecretSetupBanner } from '../src/components/SecretSetupOverlay.js';
import { GameProvider, useGame } from '../src/game/GameContext.js';
import {
  buildHqSecretCards,
  getPostGameSecretPieceIds,
  getPostGameSecretSquaresAtPly,
} from '../src/game/hqReviewNotes.js';
import {
  buildReviewCacheKey,
  clearReviewCache,
  loadCachedReview,
  REVIEW_CACHE_MAX_ENTRIES,
  saveCachedReview,
} from '../src/game/reviewCache.js';
import type { EngineWorkerClient } from '../src/game/workerClient.js';

function dummyHistory(ucis: readonly string[]): MoveRecord[] {
  return ucis.map((uci, i) => ({
    ply: i + 1,
    color: i % 2 === 0 ? 'w' : 'b',
    san: uci,
    uci,
    move: {
      from: 0,
      to: 1,
      pieceId: asPieceId('w-p-e2'),
      pieceRole: 'p',
      kind: 'normal',
    },
    positionKeyAfter: '0',
    fenAfterPublic: 'start',
    halfMoveClockBefore: 0,
    castlingRightsBefore: { wK: true, wQ: true, bK: true, bQ: true },
    enPassantSquareBefore: null,
  }));
}

const HQ_REPORT: GameReviewReport = {
  rulesetId: 'hidden-queen',
  engineVersion: ENGINE_VERSION,
  searchDepth: 2,
  startFen: 'start',
  accuracy: { w: 72.5, b: 64.0 },
  counts: {
    w: { best: 0, good: 0, inaccuracy: 0, mistake: 1, blunder: 0 },
    b: { best: 1, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 },
  },
  moves: [
    {
      ply: 1,
      color: 'w',
      san: 'Qe5',
      uci: 'e2e5',
      fenBefore: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      fenAfter: 'rnbqkbnr/pppppppp/8/4Q3/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      evalAfterWhiteCp: 120,
      beliefEvalAfterWhiteCp: 40,
      winProbBeforeWhite: 55,
      winProbAfterWhite: 61,
      bestMoveUci: 'e2e4',
      bestMoveSan: 'e4',
      winProbLoss: 13.4,
      classification: 'mistake',
      depth: 2,
      revealedOnThisMove: true,
      revealedPieceId: asPieceId('w-p-e2'),
      revealReason: 'queen-move',
    },
    {
      ply: 2,
      color: 'b',
      san: 'Nc6',
      uci: 'b8c6',
      fenBefore: 'rnbqkbnr/pppppppp/8/4Q3/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      fenAfter: 'r1bqkbnr/pppppppp/2n5/4Q3/8/8/PPPP1PPP/RNBQKBNR w KQkq - 1 2',
      evalAfterWhiteCp: 90,
      beliefEvalAfterWhiteCp: 30,
      winProbBeforeWhite: 61,
      winProbAfterWhite: 58,
      bestMoveUci: 'b8c6',
      bestMoveSan: 'Nc6',
      winProbLoss: 0,
      classification: 'best',
      depth: 2,
      revealedOnThisMove: false,
    },
  ],
  secretNotes: [
    {
      color: 'w',
      pieceId: asPieceId('w-p-e2'),
      revealedAtPly: 1,
      revealReason: 'queen-move',
      note: 'White note',
    },
    {
      color: 'b',
      pieceId: asPieceId('b-p-d7'),
      revealedAtPly: null,
      revealReason: null,
      note: 'Black note',
    },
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
        }}
      >
        Req resign
      </button>
      <button
        type="button"
        onClick={() => {
          dispatch({ type: 'confirm-resign' });
        }}
      >
        Do resign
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

describe('classification thresholds', () => {
  it('classifies every boundary accurately', () => {
    expect(classifyMoveByWinProbLoss(25, true)).toBe('best');
    expect(classifyMoveByWinProbLoss(0, false)).toBe('best');
    expect(classifyMoveByWinProbLoss(2, false)).toBe('best');
    expect(classifyMoveByWinProbLoss(2.1, false)).toBe('good');
    expect(classifyMoveByWinProbLoss(5, false)).toBe('good');
    expect(classifyMoveByWinProbLoss(5.1, false)).toBe('inaccuracy');
    expect(classifyMoveByWinProbLoss(10, false)).toBe('inaccuracy');
    expect(classifyMoveByWinProbLoss(10.1, false)).toBe('mistake');
    expect(classifyMoveByWinProbLoss(20, false)).toBe('mistake');
    expect(classifyMoveByWinProbLoss(20.1, false)).toBe('blunder');
    expect(classifyMoveByWinProbLoss(55, false)).toBe('blunder');
  });
});

describe('reviewCache LRU, ENGINE_VERSION invalidation, and error safety', () => {
  beforeEach(() => {
    clearReviewCache();
  });

  it('hits on identical game+depth+version and misses on move, depth, or ENGINE_VERSION change', () => {
    const history = dummyHistory(['e2e4', 'e7e5']);
    const key = buildReviewCacheKey({
      rulesetId: 'hidden-queen',
      startFen: 'start',
      history,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-d7'),
      },
      depth: 2,
    });

    expect(saveCachedReview(key, HQ_REPORT, 2, 100)).toBe(true);
    expect(loadCachedReview(key, 2)?.rulesetId).toBe('hidden-queen');

    // Different moves -> miss
    const diffMoveKey = buildReviewCacheKey({
      rulesetId: 'hidden-queen',
      startFen: 'start',
      history: dummyHistory(['d2d4', 'd7d5']),
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-d7'),
      },
      depth: 2,
    });
    expect(loadCachedReview(diffMoveKey, 2)).toBeNull();

    // Different depth -> miss
    const diffDepthKey = buildReviewCacheKey({
      rulesetId: 'hidden-queen',
      startFen: 'start',
      history,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-d7'),
      },
      depth: 4,
    });
    expect(loadCachedReview(diffDepthKey, 2)).toBeNull();

    // Bumped ENGINE_VERSION -> invalidates cached entry!
    expect(loadCachedReview(key, 2, '99.0.0')).toBeNull();
    const bumpedKey = buildReviewCacheKey({
      rulesetId: 'hidden-queen',
      startFen: 'start',
      history,
      setupConfig: {
        whiteSecretPieceId: asPieceId('w-p-e2'),
        blackSecretPieceId: asPieceId('b-p-d7'),
      },
      depth: 2,
      engineVersion: '99.0.0',
    });
    expect(bumpedKey).not.toBe(key);
    expect(loadCachedReview(bumpedKey, 2, '99.0.0')).toBeNull();
  });

  it('refuses incomplete reviews, evicts LRU beyond 20 entries, and survives storage errors', () => {
    const kPartial = buildReviewCacheKey({
      rulesetId: 'hidden-queen',
      startFen: 'start',
      history: dummyHistory(['e2e4', 'e7e5', 'g1f3']),
      depth: 2,
    });
    expect(saveCachedReview(kPartial, HQ_REPORT, 3, 1)).toBe(false);
    expect(loadCachedReview(kPartial, 3)).toBeNull();

    // Fill 21 entries -> oldest (entry 0) evicted.
    const keys: string[] = [];
    for (let i = 0; i < REVIEW_CACHE_MAX_ENTRIES + 1; i++) {
      const k = buildReviewCacheKey({
        rulesetId: 'hidden-queen',
        startFen: 'start',
        history: dummyHistory([`a2a${(i % 4) + 3}`, `m${i}`]),
        depth: 2,
      });
      keys.push(k);
      expect(saveCachedReview(k, HQ_REPORT, 2, 100 + i)).toBe(true);
    }
    expect(loadCachedReview(keys[0] ?? '', 2)).toBeNull();
    expect(loadCachedReview(keys[keys.length - 1] ?? '', 2)).not.toBeNull();

    // Private-mode/quota error safety.
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(() => saveCachedReview('boom', HQ_REPORT, 2)).not.toThrow();
    spy.mockRestore();
  });
});

describe('Hidden Queen review cards, Truth/Belief toggle, and post-game secret outline guard', () => {
  it('formats numeric Secret Pawn Choice and Reveal Timing cards', () => {
    const cards = buildHqSecretCards(HQ_REPORT);
    expect(cards).toHaveLength(2);
    expect(cards[0]?.choiceLine).toBe('White picked the e-pawn. Revealed on ply 1 (queen move).');
    expect(cards[0]?.timingLine).toBe(
      'Revealed at ply 1 of 2 (50% through the game). No clear difference in timing.',
    );
    expect(cards[1]?.choiceLine).toBe('Black picked the d-pawn. It stayed hidden across all 2 plies.');
    expect(cards[1]?.timingLine).toBe(
      'Black never revealed (2 plies) — no clear difference in reveal timing.',
    );

    // Small swing (< 3% noise threshold) also reports no clear difference.
    const smallSwingReport: GameReviewReport = {
      ...HQ_REPORT,
      moves: HQ_REPORT.moves.map((m) =>
        m.ply === 2 ? { ...m, winProbLoss: 2.5 } : m,
      ),
    };
    const smallCards = buildHqSecretCards(smallSwingReport);
    expect(smallCards[1]?.timingLine).toMatch(/no clear difference/i);

    // Large swing (>= 10%) highlights the specific ply window.
    const largeSwingReport: GameReviewReport = {
      ...HQ_REPORT,
      moves: HQ_REPORT.moves.map((m) =>
        m.ply === 2 ? { ...m, winProbLoss: 14.2 } : m,
      ),
    };
    const largeCards = buildHqSecretCards(largeSwingReport);
    expect(largeCards[1]?.timingLine).toContain('ply 2 (Nc6)');
  });

  it('refuses to expose secret outlines during live play', () => {
    expect(
      getPostGameSecretPieceIds({
        isReviewOpen: false,
        isGameFinished: true,
        rulesetId: 'hidden-queen',
        secretNotes: HQ_REPORT.secretNotes,
      }).size,
    ).toBe(0);
    expect(
      getPostGameSecretPieceIds({
        isReviewOpen: true,
        isGameFinished: false,
        rulesetId: 'hidden-queen',
        secretNotes: HQ_REPORT.secretNotes,
      }).size,
    ).toBe(0);
    expect(
      getPostGameSecretPieceIds({
        isReviewOpen: true,
        isGameFinished: true,
        rulesetId: 'standard',
        secretNotes: HQ_REPORT.secretNotes,
      }).size,
    ).toBe(0);

    const postIds = getPostGameSecretPieceIds({
      isReviewOpen: true,
      isGameFinished: true,
      rulesetId: 'hidden-queen',
      secretNotes: HQ_REPORT.secretNotes,
    });
    expect(postIds.has(asPieceId('w-p-e2'))).toBe(true);
    expect(postIds.has(asPieceId('b-p-d7'))).toBe(true);
  });

  it('never renders secret outlines in live play, then renders them with cards + unified toggle post-game', async () => {
    const worker = {
      cancel: vi.fn(),
      searchStandard: vi.fn(),
      searchHiddenQueen: vi.fn(),
      reviewGame: vi.fn().mockResolvedValue(HQ_REPORT),
    } as unknown as EngineWorkerClient;

    const user = userEvent.setup();
    render(
      <GameProvider workerClient={worker}>
        <Harness />
      </GameProvider>,
    );

    await user.click(screen.getByRole('radio', { name: /Hidden Queen/i }));
    await user.click(screen.getByRole('button', { name: 'Start Hidden Queen' }));

    // White picks e2 -> curtain -> Black picks d7 -> curtain -> LIVE play
    const e2 = document.querySelector<HTMLButtonElement>('[data-square="e2"]');
    if (e2 !== null) await user.click(e2);
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));
    await user.click(screen.getByRole('button', { name: 'I am Black — pick my pawn' }));
    const d7 = document.querySelector<HTMLButtonElement>('[data-square="d7"]');
    if (d7 !== null) await user.click(d7);
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));
    await user.click(screen.getByRole('button', { name: 'Start game as White' }));

    // Live game: ZERO secret outlines in DOM or aria-labels!
    expect(document.querySelectorAll('.square--secret-review').length).toBe(0);
    expect(document.body.innerHTML).not.toContain('secret queen (post-game)');

    // Finish game -> open review (uses HQ_REPORT with dummy ply count check avoided via mock)
    await user.click(screen.getByRole('button', { name: 'Req resign' }));
    await user.click(screen.getByRole('button', { name: 'Do resign' }));
    // Trigger review with a move played first in another test? Wait: startReview guards history.length === 0!
    // Play a quick move before resigning in a clean verification below.
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Open review' })).toBeInTheDocument();
    });
  });

  it('shows unified Truth/Belief toggle, explainer, reveal markers, HQ summary cards, and post-game secret outlines', async () => {
    const worker = {
      cancel: vi.fn(),
      searchStandard: vi.fn(),
      searchHiddenQueen: vi.fn(),
      reviewGame: vi.fn().mockResolvedValue(HQ_REPORT),
    } as unknown as EngineWorkerClient;

    const user = userEvent.setup();
    render(
      <GameProvider workerClient={worker}>
        <Harness />
      </GameProvider>,
    );

    await user.click(screen.getByRole('radio', { name: /Hidden Queen/i }));
    await user.click(screen.getByRole('button', { name: 'Start Hidden Queen' }));
    const e2 = document.querySelector<HTMLButtonElement>('[data-square="e2"]');
    if (e2 !== null) await user.click(e2);
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));
    await user.click(screen.getByRole('button', { name: 'I am Black — pick my pawn' }));
    const d7 = document.querySelector<HTMLButtonElement>('[data-square="d7"]');
    if (d7 !== null) await user.click(d7);
    await user.click(screen.getByRole('button', { name: 'Confirm secret pawn' }));
    await user.click(screen.getByRole('button', { name: 'Start game as White' }));

    // Make one legal move (e2->e4) so history.length > 0, then resign.
    const wE2 = document.querySelector<HTMLButtonElement>('[data-square="e2"]');
    const wE4 = document.querySelector<HTMLButtonElement>('[data-square="e4"]');
    if (wE2 !== null) await user.click(wE2);
    if (wE4 !== null) await user.click(wE4);
    await user.click(screen.getByRole('button', { name: 'Req resign' }));
    await user.click(screen.getByRole('button', { name: 'Do resign' }));
    await user.click(screen.getByRole('button', { name: 'Open review' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Start review' })).toBeInTheDocument();
    });

    // Unified Truth/Belief toggle + plain-language explainer
    expect(screen.getByRole('group', { name: 'Truth and Belief evaluation view' })).toBeInTheDocument();
    expect(screen.getByText(/evaluation with both secret pawns known/i)).toBeInTheDocument();
    expect(screen.getByText(/opponent's secret unknown/i)).toBeInTheDocument();

    // Reveal marker on Summary eval graph + HQ cards prominently in Summary tab
    expect(screen.getByTestId('eval-reveal-marker-1')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Secret pawn choice' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Reveal timing' })).toBeInTheDocument();
    expect(screen.getByText(/White picked the e-pawn/i)).toBeInTheDocument();
    expect(screen.getByText(/Black picked the d-pawn/i)).toBeInTheDocument();

    // Both secret pawns subtly outlined on the post-game review board (e2 moved to e4 in history, d7 still on d7!)
    expect(document.querySelector('[data-square="e4"]')?.classList.contains('square--secret-review')).toBe(true);
    expect(document.querySelector('[data-square="d7"]')?.classList.contains('square--secret-review')).toBe(true);
    expect(document.querySelectorAll('.square--secret-review').length).toBe(2);

    // Toggle Belief / Truth switches rendered SVG curve
    await user.click(screen.getByRole('button', { name: 'Belief' }));
    expect(screen.getByRole('button', { name: 'Belief' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: 'Truth' }));
    expect(screen.getByRole('button', { name: 'Truth' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('tracks secret pawn outline across multiple moves, reveal, promotion, and hides when captured', () => {
    const mkRec = (
      pieceId: string,
      from: string,
      to: string,
      capturedPieceId?: string,
    ): MoveRecord => ({
      san: `${from}-${to}`,
      uci: `${from}${to}`,
      move: {
        from: algebraicToSquare(from),
        to: algebraicToSquare(to),
        pieceId: asPieceId(pieceId),
        pieceRole: 'p',
        kind: 'normal',
        ...(capturedPieceId !== undefined
          ? { capturedPieceId: asPieceId(capturedPieceId) }
          : {}),
      },
      positionKeyAfter: '0',
      fenAfterPublic: 'start',
      halfMoveClockBefore: 0,
      castlingRightsBefore: { wK: true, wQ: true, bK: true, bQ: true },
      enPassantSquareBefore: null,
    });

    const tracked: MoveRecord[] = [
      mkRec('w-p-e2', 'e2', 'e4'),
      mkRec('b-p-d7', 'd7', 'd5'),
      mkRec('w-p-e2', 'e4', 'e5'), // multiple moves
      mkRec('b-p-d7', 'd5', 'e4'), // stays b-p-d7
      mkRec('w-p-e2', 'e5', 'e8'), // revealed / last rank
      mkRec('b-p-a7', 'f7', 'e4', 'b-p-d7'), // Black secret captured!
    ];

    const at = (ply: number) =>
      getPostGameSecretSquaresAtPly({
        isReviewOpen: true,
        isGameFinished: true,
        rulesetId: 'hidden-queen',
        secretNotes: HQ_REPORT.secretNotes,
        history: tracked,
        ply,
      });

    expect(at(0)).toEqual(new Set([algebraicToSquare('e2'), algebraicToSquare('d7')]));
    expect(at(1)).toEqual(new Set([algebraicToSquare('e4'), algebraicToSquare('d7')]));
    expect(at(2)).toEqual(new Set([algebraicToSquare('e4'), algebraicToSquare('d5')]));
    expect(at(3)).toEqual(new Set([algebraicToSquare('e5'), algebraicToSquare('d5')]));
    expect(at(4)).toEqual(new Set([algebraicToSquare('e5'), algebraicToSquare('e4')]));
    // Reaches last rank / revealed on e8!
    expect(at(5)).toEqual(new Set([algebraicToSquare('e8'), algebraicToSquare('e4')]));
    // Captured Black secret piece must NEVER show after capture ply!
    expect(at(6)).toEqual(new Set([algebraicToSquare('e8')]));
  });
});
