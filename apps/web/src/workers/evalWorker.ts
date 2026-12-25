import {
  createGame,
  hiddenQueenRuleset,
  MATE_SCORE,
  searchBestMove,
  searchHiddenQueenFromView,
  standardRuleset,
  type HiddenQueenPublicVariantState,
  type HiddenQueenSetupConfig,
  type HiddenQueenViewerSecret,
  type PlayerView,
} from '@hidden-queen/engine';

const MATE_BOUND = MATE_SCORE - 256;

export type EvalWorkerRequest =
  | {
      readonly type: 'analyze-standard';
      readonly id: number;
      readonly fen: string;
      readonly minDepth: number;
      readonly maxDepth: number;
      readonly timeLimitMs: number;
    }
  | {
      readonly type: 'analyze-hidden-queen';
      readonly id: number;
      /** Live Hidden Queen eval receives ONLY a PlayerView — never FullState. */
      readonly view: PlayerView<HiddenQueenPublicVariantState, HiddenQueenViewerSecret>;
      readonly minDepth: number;
      readonly maxDepth: number;
      readonly timeLimitMs: number;
      readonly sampleCount: number;
    }
  | {
      /** Strictly for post-game review sandbox where both secrets are already public. */
      readonly type: 'analyze-sandbox-hq';
      readonly id: number;
      readonly fen: string;
      readonly setupConfig: HiddenQueenSetupConfig;
      readonly minDepth: number;
      readonly maxDepth: number;
      readonly timeLimitMs: number;
    };

export type EvalWorkerResponse =
  | {
      readonly type: 'eval-update';
      readonly id: number;
      /** Centipawn score from White's perspective. */
      readonly scoreCpWhite: number;
      readonly depth: number;
      readonly isBelief: boolean;
      readonly bestMoveUci?: string | null;
      readonly done: boolean;
    }
  | {
      readonly type: 'eval-error';
      readonly id: number;
      readonly message: string;
    };

function post(msg: EvalWorkerResponse): void {
  self.postMessage(msg);
}

self.onmessage = (event: MessageEvent<EvalWorkerRequest>) => {
  const req = event.data;
  const startedAt = Date.now();
  const minDepth = Math.max(1, req.minDepth);
  const maxDepth = Math.max(minDepth, req.maxDepth);

  try {
    if (req.type === 'analyze-standard') {
      const state = createGame(standardRuleset, { fen: req.fen });
      if (state.status.status !== 'ongoing') {
        return;
      }

      const turnSign = state.turn === 'w' ? 1 : -1;
      for (let depth = minDepth; depth <= maxDepth; depth++) {
        const elapsed = Date.now() - startedAt;
        const remaining = req.timeLimitMs - elapsed;
        if (depth > minDepth && remaining < 60) {
          break;
        }
        const budget = depth === minDepth ? req.timeLimitMs : Math.max(60, remaining);
        const res = searchBestMove(state, standardRuleset, {
          maxDepth: depth,
          timeLimitMs: budget,
          useBook: false,
        });
        if (res.depth >= minDepth) {
          const isLast =
            depth === maxDepth ||
            res.depth < depth ||
            Math.abs(res.scoreCp) >= MATE_BOUND ||
            Date.now() - startedAt >= req.timeLimitMs - 60;
          post({
            type: 'eval-update',
            id: req.id,
            scoreCpWhite: res.scoreCp * turnSign,
            depth: res.depth,
            isBelief: false,
            bestMoveUci: res.bestMoveUci,
            done: isLast,
          });
          if (isLast) {
            return;
          }
        } else if (res.timedOut) {
          return;
        }
      }
      return;
    }

    // Post-game Hidden Queen sandbox (both secrets already public after game end).
    if (req.type === 'analyze-sandbox-hq') {
      const state = createGame(hiddenQueenRuleset, {
        fen: req.fen,
        setupConfig: req.setupConfig,
      });
      if (state.status.status !== 'ongoing') {
        return;
      }
      const turnSign = state.turn === 'w' ? 1 : -1;
      for (let depth = minDepth; depth <= maxDepth; depth++) {
        const elapsed = Date.now() - startedAt;
        const remaining = req.timeLimitMs - elapsed;
        if (depth > minDepth && remaining < 80) {
          break;
        }
        const budget = depth === minDepth ? req.timeLimitMs : Math.max(80, remaining);
        const res = searchBestMove(state, hiddenQueenRuleset, {
          maxDepth: depth,
          timeLimitMs: budget,
          useBook: false,
        });
        if (res.depth >= minDepth) {
          const isLast =
            depth === maxDepth ||
            res.depth < depth ||
            Math.abs(res.scoreCp) >= MATE_BOUND ||
            Date.now() - startedAt >= req.timeLimitMs - 80;
          post({
            type: 'eval-update',
            id: req.id,
            scoreCpWhite: res.scoreCp * turnSign,
            depth: res.depth,
            isBelief: false,
            bestMoveUci: res.bestMoveUci,
            done: isLast,
          });
          if (isLast) {
            return;
          }
        } else if (res.timedOut) {
          return;
        }
      }
      return;
    }

    // Hidden Queen: PlayerView-only Belief evaluation (never FullState or Truth).
    if (req.view.status.status !== 'ongoing') {
      return;
    }
    const turnSign = req.view.turn === 'w' ? 1 : -1;
    for (let depth = minDepth; depth <= maxDepth; depth++) {
      const elapsed = Date.now() - startedAt;
      const remaining = req.timeLimitMs - elapsed;
      if (depth > minDepth && remaining < 80) {
        break;
      }
      const budget = depth === minDepth ? req.timeLimitMs : Math.max(80, remaining);
      const res = searchHiddenQueenFromView(req.view, {
        maxDepth: depth,
        timeLimitMs: budget,
        sampleCount: req.sampleCount,
        useBook: false,
      });
      if (res.depth >= minDepth) {
        const isLast = depth === maxDepth || res.depth < depth || Date.now() - startedAt >= req.timeLimitMs - 80;
        post({
          type: 'eval-update',
          id: req.id,
          scoreCpWhite: res.scoreCp * turnSign,
          depth: res.depth,
          isBelief: true,
          done: isLast,
        });
        if (isLast) {
          return;
        }
      }
    }
  } catch (err) {
    post({
      type: 'eval-error',
      id: req.id,
      message: err instanceof Error ? err.message : 'Eval worker error',
    });
  }
};
