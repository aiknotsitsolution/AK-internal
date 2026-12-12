import { describe, it, expect, vi } from 'vitest';
import { runSequentialBatch } from '../../src/shared/utils/batchRunner.js';

describe('runSequentialBatch', () => {
  it('runs items strictly one-by-one, reports progress, and enforces stagger delay', async () => {
    const activeOrder = [];
    const progressEvents = [];
    let concurrent = 0;
    let maxConcurrent = 0;

    const start = Date.now();
    const res = await runSequentialBatch({
      items: ['a', 'b', 'c'],
      delayMs: 40,
      onProgress: (p) => progressEvents.push({ current: p.current, total: p.total, item: p.item }),
      task: async (item) => {
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        activeOrder.push(`start:${item}`);
        await new Promise((r) => setTimeout(r, 10));
        activeOrder.push(`end:${item}`);
        concurrent -= 1;
        return { ok: true };
      },
    });
    const elapsed = Date.now() - start;

    expect(maxConcurrent).toBe(1);
    expect(activeOrder).toEqual(['start:a', 'end:a', 'start:b', 'end:b', 'start:c', 'end:c']);
    expect(progressEvents).toEqual([
      { current: 1, total: 3, item: 'a' },
      { current: 2, total: 3, item: 'b' },
      { current: 3, total: 3, item: 'c' },
    ]);
    expect(elapsed).toBeGreaterThanOrEqual(75);
    expect(res).toEqual({
      total: 3,
      processed: 3,
      succeeded: 3,
      failures: [],
      cancelled: false,
    });
  });

  it('stops cleanly when cancelled mid-batch and aggregates failures without throwing', async () => {
    let cancelFlag = false;
    const task = vi.fn(async (item) => {
      if (item.id === 's1') return { ok: true };
      if (item.id === 's2') {
        cancelFlag = true;
        return { ok: false, error: 'Proxy down' };
      }
      return { ok: true };
    });

    const res = await runSequentialBatch({
      items: [{ id: 's1' }, { id: 's2' }, { id: 's3' }],
      delayMs: 25,
      isCancelled: () => cancelFlag,
      formatFailure: (item, r) => `${item.id}: ${r.error}`,
      task,
    });

    expect(task).toHaveBeenCalledTimes(2);
    expect(res).toEqual({
      total: 3,
      processed: 2,
      succeeded: 1,
      failures: ['s2: Proxy down'],
      cancelled: true,
    });
  });
});
