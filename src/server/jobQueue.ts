/**
 * Lightweight concurrency-bounded background job queue & batched activity log writer.
 * Keeps heavy/non-blocking tasks (PDF OCR, bulk exam notifications, audit logs)
 * from starving time-critical examination API requests.
 */

export interface QueuedTask<T> {
  id: string;
  label: string;
  run: () => Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
  enqueuedAt: number;
}

export class AsyncJobQueue {
  private readonly concurrency: number;
  private readonly maxQueueLength: number;
  private active = 0;
  private completed = 0;
  private failed = 0;
  private readonly queue: QueuedTask<any>[] = [];

  constructor(concurrency = 3, maxQueueLength = 200) {
    this.concurrency = Math.max(1, concurrency);
    this.maxQueueLength = Math.max(10, maxQueueLength);
  }

  enqueue<T>(label: string, run: () => Promise<T>): Promise<T> {
    if (this.queue.length >= this.maxQueueLength) {
      return Promise.reject(
        new Error('Server background queue is temporarily full. Please retry shortly.')
      );
    }

    return new Promise<T>((resolve, reject) => {
      this.queue.push({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        label,
        run,
        resolve,
        reject,
        enqueuedAt: Date.now(),
      });
      this.drain();
    });
  }

  /**
   * Fire-and-forget enqueue for non-critical background jobs (e.g. bulk notifications).
   */
  dispatch(label: string, run: () => Promise<void>): boolean {
    if (this.queue.length >= this.maxQueueLength) return false;
    this.enqueue(label, run).catch((err) => {
      console.error(`[JobQueue:${label}] background job error:`, err);
    });
    return true;
  }

  private drain() {
    while (this.active < this.concurrency && this.queue.length > 0) {
      const task = this.queue.shift()!;
      this.active++;
      Promise.resolve()
        .then(() => task.run())
        .then((res) => {
          this.completed++;
          task.resolve(res);
        })
        .catch((err) => {
          this.failed++;
          task.reject(err);
        })
        .finally(() => {
          this.active--;
          this.drain();
        });
    }
  }

  stats() {
    return {
      active: this.active,
      queued: this.queue.length,
      completed: this.completed,
      failed: this.failed,
      concurrency: this.concurrency,
    };
  }
}

// Separate queues so heavy PDF OCR never blocks quick notification dispatches
export const pdfJobQueue = new AsyncJobQueue(2, 25);
export const backgroundJobQueue = new AsyncJobQueue(4, 500);

export interface ActivityLogItem {
  actorUserId: number | null;
  actorName: string;
  actorRole: string;
  action: string;
  details: string;
}

/**
 * Buffers audit log writes and flushes them in a single SQLite transaction
 * every 250ms (or when batch reaches 50 entries), eliminating 500 individual
 * write locks during concurrent login / submission bursts.
 */
export class BatchedActivityLogger {
  private buffer: ActivityLogItem[] = [];
  private readonly flushFn: (items: ActivityLogItem[]) => void;
  private readonly maxBatchSize: number;
  private timer: ReturnType<typeof setInterval> | null = null;
  private flushedTotal = 0;

  constructor(
    flushFn: (items: ActivityLogItem[]) => void,
    flushIntervalMs = 250,
    maxBatchSize = 50
  ) {
    this.flushFn = flushFn;
    this.maxBatchSize = maxBatchSize;
    this.timer = setInterval(() => this.flush(), flushIntervalMs);
    this.timer.unref();
  }

  push(item: ActivityLogItem) {
    this.buffer.push(item);
    if (this.buffer.length >= this.maxBatchSize) {
      this.flush();
    }
  }

  flush() {
    if (this.buffer.length === 0) return;
    const batch = this.buffer;
    this.buffer = [];
    try {
      this.flushFn(batch);
      this.flushedTotal += batch.length;
    } catch (err) {
      console.error('[ActivityLogger] batch flush failed:', err);
      // Re-queue up to cap to avoid unbounded memory growth on persistent DB fault
      if (this.buffer.length < 500) {
        this.buffer = batch.slice(0, 500 - this.buffer.length).concat(this.buffer);
      }
    }
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.flush();
  }

  stats() {
    return {
      pending: this.buffer.length,
      flushedTotal: this.flushedTotal,
    };
  }
}
