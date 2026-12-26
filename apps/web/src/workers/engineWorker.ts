import {
  applyVariableMove,
  createGame,
  createGameFromCustomSetup,
  parseUciDims,
  reviewCustomGame,
  reviewHiddenQueenGame,
  reviewStandardGame,
  searchBestMove,
  searchCustomBestMove,
  searchHiddenQueenFromView,
  standardRuleset,
  type CustomGameReviewReport,
  type CustomSetup,
  type GameReviewReport,
  type HiddenQueenPublicVariantState,
  type HiddenQueenSetupConfig,
  type HiddenQueenViewerSecret,
  type MoveRecord,
  type PlayerView,
  type ReviewedMove,
} from '@hidden-queen/engine';

export type EngineWorkerRequest =
  | {
      readonly type: 'search-standard';
      readonly id: number;
      readonly fen: string;
      readonly maxDepth: number;
      readonly timeLimitMs: number;
    }
  | {
      readonly type: 'search-hidden-queen';
      readonly id: number;
      /** Bot receives ONLY a PlayerView — never FullState. */
      readonly view: PlayerView<HiddenQueenPublicVariantState, HiddenQueenViewerSecret>;
      readonly maxDepth: number;
      readonly timeLimitMs: number;
      readonly sampleCount: number;
    }
  | {
      readonly type: 'review-game';
      readonly id: number;
      readonly rulesetId: 'standard' | 'hidden-queen';
      readonly history: readonly MoveRecord[];
      readonly startFen: string;
      readonly setupConfig?: HiddenQueenSetupConfig;
      readonly depth: number;
      readonly timePerPlyMs: number;
      readonly sampleCount: number;
    }
  | {
      readonly type: 'search-custom';
      readonly id: number;
      readonly setup: CustomSetup;
      readonly moveUcis: readonly string[];
      readonly maxDepth: number;
      readonly maxNodes: number;
      readonly timeLimitMs: number;
    }
  | {
      readonly type: 'review-custom';
      readonly id: number;
      readonly setup: CustomSetup;
      readonly moveUcis: readonly string[];
      readonly maxDepth: number;
    };

export type EngineWorkerResponse =
  | {
      readonly type: 'search-result';
      readonly id: number;
      readonly bestMoveUci: string | null;
      readonly scoreCp: number;
      readonly depth: number;
      readonly nodes: number;
    }
  | {
      readonly type: 'review-progress';
      readonly id: number;
      readonly done: number;
      readonly total: number;
    }
  | {
      readonly type: 'review-move-batch';
      readonly id: number;
      readonly rulesetId: 'standard' | 'hidden-queen';
      readonly searchDepth: number;
      readonly startFen: string;
      readonly moves: readonly ReviewedMove[];
      readonly done: number;
      readonly total: number;
    }
  | {
      readonly type: 'review-result';
      readonly id: number;
      readonly report: GameReviewReport;
    }
  | {
      readonly type: 'custom-review-result';
      readonly id: number;
      readonly report: CustomGameReviewReport;
    }
  | {
      readonly type: 'error';
      readonly id: number;
      readonly message: string;
    };

function post(msg: EngineWorkerResponse): void {
  self.postMessage(msg);
}

self.onmessage = (event: MessageEvent<EngineWorkerRequest>) => {
  const req = event.data;
  try {
    switch (req.type) {
      case 'search-standard': {
        const state = createGame(standardRuleset, { fen: req.fen });
        const res = searchBestMove(state, standardRuleset, {
          maxDepth: req.maxDepth,
          timeLimitMs: req.timeLimitMs,
        });
        post({
          type: 'search-result',
          id: req.id,
          bestMoveUci: res.bestMoveUci,
          scoreCp: res.scoreCp,
          depth: res.depth,
          nodes: res.nodes,
        });
        return;
      }

      case 'search-hidden-queen': {
        const res = searchHiddenQueenFromView(req.view, {
          maxDepth: req.maxDepth,
          timeLimitMs: req.timeLimitMs,
          sampleCount: req.sampleCount,
        });
        post({
          type: 'search-result',
          id: req.id,
          bestMoveUci: res.bestMoveUci,
          scoreCp: res.scoreCp,
          depth: res.depth,
          nodes: res.nodes,
        });
        return;
      }

      case 'review-game': {
        const STREAM_BATCH_SIZE = 5;
        let batch: ReviewedMove[] = [];
        const flushBatch = (done: number, total: number) => {
          if (batch.length === 0) return;
          post({
            type: 'review-move-batch',
            id: req.id,
            rulesetId: req.rulesetId,
            searchDepth: req.depth,
            startFen: req.startFen,
            moves: batch,
            done,
            total,
          });
          batch = [];
        };

        const report =
          req.rulesetId === 'hidden-queen' && req.setupConfig !== undefined
            ? reviewHiddenQueenGame(req.history, req.setupConfig, req.startFen, {
                depth: req.depth,
                timePerPlyMs: req.timePerPlyMs,
                sampleCount: req.sampleCount,
                onMove(move, done, total) {
                  batch.push(move);
                  if (batch.length >= STREAM_BATCH_SIZE || done === total) {
                    flushBatch(done, total);
                  }
                },
                onProgress(done, total) {
                  post({ type: 'review-progress', id: req.id, done, total });
                },
              })
            : reviewStandardGame(req.history, req.startFen, {
                depth: req.depth,
                timePerPlyMs: req.timePerPlyMs,
                onMove(move, done, total) {
                  batch.push(move);
                  if (batch.length >= STREAM_BATCH_SIZE || done === total) {
                    flushBatch(done, total);
                  }
                },
                onProgress(done, total) {
                  post({ type: 'review-progress', id: req.id, done, total });
                },
              });
        flushBatch(req.history.length, req.history.length);
        post({ type: 'review-result', id: req.id, report });
        return;
      }

      case 'search-custom': {
        let state = createGameFromCustomSetup(req.setup);
        for (const uci of req.moveUcis) {
          state = applyVariableMove(state, parseUciDims(uci, state.dims));
        }
        const res = searchCustomBestMove(state, {
          maxDepth: req.maxDepth,
          maxNodes: req.maxNodes,
          timeLimitMs: req.timeLimitMs,
        });
        post({
          type: 'search-result',
          id: req.id,
          bestMoveUci: res.bestMoveUci,
          scoreCp: res.relativeEvalCpWhite,
          depth: res.depth,
          nodes: res.nodes,
        });
        return;
      }

      case 'review-custom': {
        const report = reviewCustomGame(req.setup, req.moveUcis, {
          maxDepth: req.maxDepth,
        });
        post({
          type: 'custom-review-result',
          id: req.id,
          report,
        });
        return;
      }
    }
  } catch (err) {
    post({
      type: 'error',
      id: req.id,
      message: err instanceof Error ? err.message : 'Worker error',
    });
  }
};
