import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BoundedTTLCache } from './cache.ts';
import { AsyncJobQueue, BatchedActivityLogger } from './jobQueue.ts';
import { hashPasswordAsync, verifyPasswordAsync } from './auth.ts';

describe('High-Concurrency Infrastructure Unit Tests', () => {
  it('BoundedTTLCache enforces LRU capacity, TTL expiry, and prefix invalidation', async () => {
    const cache = new BoundedTTLCache(50);
    for (let i = 0; i < 65; i++) {
      cache.set(`item:${i}`, i, 5000);
    }
    assert.equal(cache.stats().size, 50);
    assert.equal(cache.get('item:0'), undefined); // evicted oldest
    assert.equal(cache.get('item:64'), 64);

    cache.set('teacher:dashboard:1', { ok: 1 }, 5000);
    cache.set('teacher:dashboard:2', { ok: 2 }, 5000);
    const removed = cache.invalidatePrefix('teacher:dashboard:');
    assert.equal(removed, 2);
    assert.equal(cache.get('teacher:dashboard:1'), undefined);

    cache.set('short', 'val', 25);
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(cache.get('short'), undefined);
  });

  it('AsyncJobQueue bounds active concurrency and resolves all queued jobs', async () => {
    const queue = new AsyncJobQueue(2, 50);
    let active = 0;
    let peak = 0;

    const jobs = Array.from({ length: 8 }, (_, idx) =>
      queue.enqueue(`job-${idx}`, async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 15));
        active--;
        return idx * 2;
      })
    );

    const results = await Promise.all(jobs);
    assert.deepEqual(results, [0, 2, 4, 6, 8, 10, 12, 14]);
    assert.ok(peak <= 2, `Expected peak concurrency <= 2, got ${peak}`);
    assert.equal(queue.stats().completed, 8);
    assert.equal(queue.stats().failed, 0);
  });

  it('BatchedActivityLogger batches writes and flushes cleanly on stop', () => {
    const batches: number[] = [];
    const logger = new BatchedActivityLogger(
      (items) => batches.push(items.length),
      10_000,
      5
    );
    for (let i = 0; i < 12; i++) {
      logger.push({
        actorUserId: i,
        actorName: `User ${i}`,
        actorRole: 'student',
        action: 'Test',
        details: '',
      });
    }
    // 12 pushes with batch size 5 triggers two automatic batches of 5, leaving 2 pending
    assert.deepEqual(batches, [5, 5]);
    logger.stop();
    assert.deepEqual(batches, [5, 5, 2]);
    assert.equal(logger.stats().flushedTotal, 12);
  });

  it('hashPasswordAsync and verifyPasswordAsync work reliably under parallel concurrency', async () => {
    const hash = await hashPasswordAsync('SuperSonic@2026');
    const checks = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        verifyPasswordAsync(i % 2 === 0 ? 'SuperSonic@2026' : 'WrongPass', hash)
      )
    );
    assert.deepEqual(
      checks,
      [true, false, true, false, true, false, true, false, true, false, true, false]
    );
  });
});
