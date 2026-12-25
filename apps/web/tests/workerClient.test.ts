import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EngineWorkerClient } from '../src/game/workerClient.js';

interface FakeWorkerInstance {
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage: ReturnType<typeof vi.fn>;
  terminate: ReturnType<typeof vi.fn>;
}

describe('EngineWorkerClient lifecycle & auto-retry', () => {
  const created: FakeWorkerInstance[] = [];

  beforeEach(() => {
    created.length = 0;
    class MockWorker implements FakeWorkerInstance {
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: ErrorEvent) => void) | null = null;
      postMessage = vi.fn();
      terminate = vi.fn();
      constructor() {
        created.push(this);
      }
    }
    vi.stubGlobal('Worker', MockWorker);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the worker warm when cancel() is called while idle, and terminates on dispose()', async () => {
    const client = new EngineWorkerClient();
    const p1 = client.searchStandard('start', 2, 100);
    expect(created).toHaveLength(1);
    const w = created[0];
    if (w === undefined) throw new Error('Expected worker');
    const req1 = w.postMessage.mock.calls[0]?.[0] as { id: number };
    w.onmessage?.({
      data: {
        type: 'search-result',
        id: req1.id,
        bestMoveUci: 'e2e4',
        scoreCp: 20,
        depth: 2,
        nodes: 100,
      },
    } as MessageEvent);
    await expect(p1).resolves.toMatchObject({ bestMoveUci: 'e2e4' });

    // Idle cancel must NOT terminate the healthy worker.
    client.cancel();
    expect(w.terminate).not.toHaveBeenCalled();

    // Next search reuses the exact same worker instance.
    const p2 = client.searchStandard('start', 2, 100);
    expect(created).toHaveLength(1);
    const req2 = w.postMessage.mock.calls[1]?.[0] as { id: number };
    w.onmessage?.({
      data: {
        type: 'search-result',
        id: req2.id,
        bestMoveUci: 'd2d4',
        scoreCp: 15,
        depth: 2,
        nodes: 90,
      },
    } as MessageEvent);
    await expect(p2).resolves.toMatchObject({ bestMoveUci: 'd2d4' });

    // dispose() unconditionally terminates the worker.
    client.dispose();
    expect(w.terminate).toHaveBeenCalledTimes(1);
  });

  it('terminates and rejects with CANCELLED when cancel() is called in flight', async () => {
    const client = new EngineWorkerClient();
    const p = client.searchStandard('start', 4, 500);
    const w = created[0];
    if (w === undefined) throw new Error('Expected worker');

    client.cancel();
    expect(w.terminate).toHaveBeenCalledTimes(1);
    await expect(p).rejects.toThrow('CANCELLED');
  });

  it('auto-retries once on a fresh worker after worker.onerror', async () => {
    const client = new EngineWorkerClient();
    const p = client.searchStandard('start', 2, 100);
    const w1 = created[0];
    if (w1 === undefined) throw new Error('Expected first worker');

    // Simulate transient worker error with empty message.
    w1.onerror?.({ message: '' } as ErrorEvent);
    expect(w1.terminate).toHaveBeenCalledTimes(1);
    expect(created).toHaveLength(2);

    const w2 = created[1];
    if (w2 === undefined) throw new Error('Expected retry worker');
    const retryReq = w2.postMessage.mock.calls[0]?.[0] as { id: number };
    w2.onmessage?.({
      data: {
        type: 'search-result',
        id: retryReq.id,
        bestMoveUci: 'c2c4',
        scoreCp: 10,
        depth: 2,
        nodes: 80,
      },
    } as MessageEvent);

    await expect(p).resolves.toMatchObject({ bestMoveUci: 'c2c4' });
  });

  it('rejects cleanly when both initial worker and retry fail', async () => {
    const client = new EngineWorkerClient();
    const p = client.searchStandard('start', 2, 100);
    const w1 = created[0];
    if (w1 === undefined) throw new Error('Expected first worker');
    w1.onerror?.({ message: '' } as ErrorEvent);

    const w2 = created[1];
    if (w2 === undefined) throw new Error('Expected retry worker');
    w2.onerror?.({ message: '' } as ErrorEvent);
    expect(w2.terminate).toHaveBeenCalledTimes(1);
    expect(created).toHaveLength(2);

    await expect(p).rejects.toThrow('Engine worker failed');
  });
});
