import type {
  HiddenQueenPublicVariantState,
  HiddenQueenSetupConfig,
  HiddenQueenViewerSecret,
  PlayerView,
} from '@hidden-queen/engine';
import type {
  EvalWorkerRequest,
  EvalWorkerResponse,
} from '../workers/evalWorker.js';

export interface EvalUpdateOutput {
  readonly scoreCpWhite: number;
  readonly depth: number;
  readonly isBelief: boolean;
  readonly bestMoveUci?: string | null;
  readonly done: boolean;
}

export interface EvalAnalyzeCallbacks {
  readonly onUpdate: (update: EvalUpdateOutput) => void;
  readonly onError?: (message: string) => void;
}

/**
 * Runtime guard ensuring live Hidden Queen evaluation never sends FullState
 * (or any object carrying `variantState` / `positionCounts`) to the worker.
 */
export function assertPlayerViewOnly(
  view: PlayerView<HiddenQueenPublicVariantState, HiddenQueenViewerSecret>,
): void {
  const raw = view as unknown as Record<string, unknown>;
  if (raw['__kind'] !== 'PlayerView') {
    throw new Error('Live eval refused non-PlayerView input.');
  }
  if ('variantState' in raw || 'positionCounts' in raw) {
    throw new Error('Live eval refused object containing FullState fields.');
  }
}

/**
 * Dedicated Web Worker client for live evaluation, strictly separate from the
 * bot's `EngineWorkerClient` so live analysis never delays bot moves.
 * Cancelling terminates the running worker immediately and discards stale replies.
 */
export class EvalWorkerClient {
  private worker: Worker | null = null;
  private activeId = 0;

  private ensureWorker(): Worker {
    if (this.worker === null) {
      this.worker = new Worker(
        new URL('../workers/evalWorker.ts', import.meta.url),
        { type: 'module' },
      );
    }
    return this.worker;
  }

  public cancel(): void {
    this.activeId++;
    if (this.worker !== null) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  private start(
    request: Omit<EvalWorkerRequest, 'id'>,
    callbacks: EvalAnalyzeCallbacks,
  ): () => void {
    this.cancel();
    const id = this.activeId;
    const worker = this.ensureWorker();

    worker.onmessage = (event: MessageEvent<EvalWorkerResponse>) => {
      const msg = event.data;
      if (msg.id !== id || id !== this.activeId) {
        return;
      }
      if (msg.type === 'eval-error') {
        callbacks.onError?.(msg.message);
        return;
      }
      callbacks.onUpdate({
        scoreCpWhite: msg.scoreCpWhite,
        depth: msg.depth,
        isBelief: msg.isBelief,
        ...(msg.bestMoveUci !== undefined ? { bestMoveUci: msg.bestMoveUci } : {}),
        done: msg.done,
      });
    };

    worker.onerror = (event) => {
      if (id !== this.activeId) {
        return;
      }
      callbacks.onError?.(event.message || 'Eval worker failed');
    };

    worker.postMessage({ ...request, id });

    return () => {
      if (this.activeId === id) {
        this.cancel();
      }
    };
  }

  public analyzeStandard(
    params: {
      readonly fen: string;
      readonly minDepth: number;
      readonly maxDepth: number;
      readonly timeLimitMs: number;
    },
    callbacks: EvalAnalyzeCallbacks,
  ): () => void {
    return this.start(
      {
        type: 'analyze-standard',
        fen: params.fen,
        minDepth: params.minDepth,
        maxDepth: params.maxDepth,
        timeLimitMs: params.timeLimitMs,
      } as Omit<EvalWorkerRequest, 'id'>,
      callbacks,
    );
  }

  public analyzeHiddenQueen(
    params: {
      readonly view: PlayerView<
        HiddenQueenPublicVariantState,
        HiddenQueenViewerSecret
      >;
      readonly minDepth: number;
      readonly maxDepth: number;
      readonly timeLimitMs: number;
      readonly sampleCount: number;
    },
    callbacks: EvalAnalyzeCallbacks,
  ): () => void {
    assertPlayerViewOnly(params.view);
    return this.start(
      {
        type: 'analyze-hidden-queen',
        view: params.view,
        minDepth: params.minDepth,
        maxDepth: params.maxDepth,
        timeLimitMs: params.timeLimitMs,
        sampleCount: params.sampleCount,
      } as Omit<EvalWorkerRequest, 'id'>,
      callbacks,
    );
  }

  public analyzeSandboxHq(
    params: {
      readonly fen: string;
      readonly setupConfig: HiddenQueenSetupConfig;
      readonly minDepth: number;
      readonly maxDepth: number;
      readonly timeLimitMs: number;
    },
    callbacks: EvalAnalyzeCallbacks,
  ): () => void {
    return this.start(
      {
        type: 'analyze-sandbox-hq',
        fen: params.fen,
        setupConfig: params.setupConfig,
        minDepth: params.minDepth,
        maxDepth: params.maxDepth,
        timeLimitMs: params.timeLimitMs,
      } as Omit<EvalWorkerRequest, 'id'>,
      callbacks,
    );
  }
}
