import type {
  GameReviewReport,
  HiddenQueenPublicVariantState,
  HiddenQueenSetupConfig,
  HiddenQueenViewerSecret,
  MoveRecord,
  PlayerView,
  ReviewedMove,
} from '@hidden-queen/engine';
import type {
  EngineWorkerRequest,
  EngineWorkerResponse,
} from '../workers/engineWorker.js';

export interface SearchWorkerOutput {
  readonly bestMoveUci: string | null;
  readonly scoreCp: number;
  readonly depth: number;
  readonly nodes: number;
}

export interface ReviewStreamBatch {
  readonly rulesetId: 'standard' | 'hidden-queen';
  readonly searchDepth: number;
  readonly startFen: string;
  readonly moves: readonly ReviewedMove[];
  readonly done: number;
  readonly total: number;
}

export interface ReviewCallbacks {
  readonly onProgress?: (done: number, total: number) => void;
  readonly onMoveBatch?: (batch: ReviewStreamBatch) => void;
}

/**
 * Manages a dedicated Web Worker for bot search and post-game review.
 * Cancelling terminates the running worker immediately so UI stays responsive.
 */
export class EngineWorkerClient {
  private worker: Worker | null = null;
  private nextId = 1;
  private activeId: number | null = null;
  private activeReject: ((reason: Error) => void) | null = null;

  private ensureWorker(): Worker {
    if (this.worker === null) {
      this.worker = new Worker(
        new URL('../workers/engineWorker.ts', import.meta.url),
        { type: 'module' },
      );
    }
    return this.worker;
  }

  private terminateWorker(): void {
    if (this.worker !== null) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  /**
   * Cancels any in-flight request. When the worker is idle (previous request
   * already completed), it is kept alive so subsequent turns avoid respawning
   * the worker bundle and re-allocating the transposition table.
   */
  public cancel(): void {
    if (this.activeReject === null) {
      return;
    }
    this.activeId = null;
    this.terminateWorker();
    const reject = this.activeReject;
    this.activeReject = null;
    reject(new Error('CANCELLED'));
  }

  /** Unconditionally cancels any active work and terminates the worker. */
  public dispose(): void {
    this.cancel();
    this.terminateWorker();
  }

  private run<T>(
    request: Omit<EngineWorkerRequest, 'id'>,
    callbacks?: ReviewCallbacks,
  ): Promise<T> {
    this.cancel();

    return new Promise<T>((resolve, reject) => {
      let settled = false;

      const finishResolve = (value: T) => {
        if (settled) return;
        settled = true;
        this.activeId = null;
        this.activeReject = null;
        resolve(value);
      };

      const finishReject = (reason: Error) => {
        if (settled) return;
        settled = true;
        this.activeId = null;
        this.activeReject = null;
        reject(reason);
      };

      const executeAttempt = (isRetry: boolean) => {
        if (settled) return;
        const id = this.nextId++;
        this.activeId = id;
        this.activeReject = finishReject;

        let worker: Worker;
        try {
          worker = this.ensureWorker();
        } catch (err) {
          this.terminateWorker();
          if (!isRetry) {
            executeAttempt(true);
            return;
          }
          finishReject(err instanceof Error ? err : new Error('Engine worker failed'));
          return;
        }

        worker.onmessage = (event: MessageEvent<EngineWorkerResponse>) => {
          if (settled || this.activeId !== id) {
            return;
          }
          const msg = event.data;
          if (msg.id !== id) {
            return;
          }
          if (msg.type === 'review-progress') {
            callbacks?.onProgress?.(msg.done, msg.total);
            return;
          }
          if (msg.type === 'review-move-batch') {
            callbacks?.onMoveBatch?.({
              rulesetId: msg.rulesetId,
              searchDepth: msg.searchDepth,
              startFen: msg.startFen,
              moves: msg.moves,
              done: msg.done,
              total: msg.total,
            });
            return;
          }
          if (msg.type === 'error') {
            finishReject(new Error(msg.message));
          } else if (msg.type === 'search-result') {
            finishResolve({
              bestMoveUci: msg.bestMoveUci,
              scoreCp: msg.scoreCp,
              depth: msg.depth,
              nodes: msg.nodes,
            } as T);
          } else {
            finishResolve(msg.report as T);
          }
        };

        worker.onerror = (event) => {
          if (settled || this.activeId !== id) {
            return;
          }
          // Reset the broken worker and retry once on a fresh instance before
          // surfacing an error to the UI.
          this.terminateWorker();
          if (!isRetry) {
            executeAttempt(true);
            return;
          }
          const message = event.message || 'Engine worker failed';
          finishReject(new Error(message));
        };

        try {
          worker.postMessage({ ...request, id });
        } catch (err) {
          this.terminateWorker();
          if (!isRetry) {
            executeAttempt(true);
            return;
          }
          finishReject(err instanceof Error ? err : new Error('Engine worker failed'));
        }
      };

      executeAttempt(false);
    });
  }

  public searchStandard(
    fen: string,
    maxDepth: number,
    timeLimitMs: number,
  ): Promise<SearchWorkerOutput> {
    return this.run<SearchWorkerOutput>({
      type: 'search-standard',
      fen,
      maxDepth,
      timeLimitMs,
    } as Omit<EngineWorkerRequest, 'id'>);
  }

  public searchHiddenQueen(
    view: PlayerView<HiddenQueenPublicVariantState, HiddenQueenViewerSecret>,
    maxDepth: number,
    timeLimitMs: number,
    sampleCount: number,
  ): Promise<SearchWorkerOutput> {
    return this.run<SearchWorkerOutput>({
      type: 'search-hidden-queen',
      view,
      maxDepth,
      timeLimitMs,
      sampleCount,
    } as Omit<EngineWorkerRequest, 'id'>);
  }

  public reviewGame(
    params: {
      readonly rulesetId: 'standard' | 'hidden-queen';
      readonly history: readonly MoveRecord[];
      readonly startFen: string;
      readonly setupConfig?: HiddenQueenSetupConfig;
      readonly depth: number;
      readonly timePerPlyMs: number;
      readonly sampleCount: number;
    },
    callbacksOrOnProgress?:
      | ReviewCallbacks
      | ((done: number, total: number) => void),
  ): Promise<GameReviewReport> {
    const callbacks: ReviewCallbacks | undefined =
      typeof callbacksOrOnProgress === 'function'
        ? { onProgress: callbacksOrOnProgress }
        : callbacksOrOnProgress;
    return this.run<GameReviewReport>(
      {
        type: 'review-game',
        rulesetId: params.rulesetId,
        history: params.history,
        startFen: params.startFen,
        ...(params.setupConfig !== undefined ? { setupConfig: params.setupConfig } : {}),
        depth: params.depth,
        timePerPlyMs: params.timePerPlyMs,
        sampleCount: params.sampleCount,
      } as Omit<EngineWorkerRequest, 'id'>,
      callbacks,
    );
  }
}
