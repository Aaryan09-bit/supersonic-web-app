/**
 * Bounded LRU + TTL in-memory cache with prefix invalidation and telemetry.
 * Designed to eliminate redundant database aggregation queries under 500+ concurrent users
 * while guaranteeing strict memory bounds (zero unbounded growth / memory leaks).
 */

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class BoundedTTLCache {
  private readonly store = new Map<string, CacheEntry<unknown>>();
  private readonly maxEntries: number;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(maxEntries = 1000) {
    this.maxEntries = Math.max(50, maxEntries);
  }

  get<T>(key: string): T | undefined {
    const entry = this.store.get(key);
    if (!entry) {
      this.misses++;
      return undefined;
    }
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      this.misses++;
      return undefined;
    }
    // Refresh LRU position
    this.store.delete(key);
    this.store.set(key, entry);
    this.hits++;
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs: number): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      // Evict oldest entry (Map maintains insertion order)
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
        this.evictions++;
      }
    }
    this.store.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
    });
  }

  getOrCompute<T>(key: string, ttlMs: number, compute: () => T): T {
    const cached = this.get<T>(key);
    if (cached !== undefined) return cached;
    const computed = compute();
    this.set(key, computed, ttlMs);
    return computed;
  }

  invalidate(key: string): void {
    this.store.delete(key);
  }

  invalidatePrefix(prefix: string): number {
    let removed = 0;
    for (const key of this.store.keys()) {
      if (key.startsWith(prefix)) {
        this.store.delete(key);
        removed++;
      }
    }
    return removed;
  }

  clear(): void {
    this.store.clear();
  }

  pruneExpired(): number {
    const now = Date.now();
    let pruned = 0;
    for (const [k, v] of this.store.entries()) {
      if (now > v.expiresAt) {
        this.store.delete(k);
        pruned++;
      }
    }
    return pruned;
  }

  stats() {
    const total = this.hits + this.misses;
    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      hitRate: total > 0 ? Number(((this.hits / total) * 100).toFixed(2)) : 0,
    };
  }
}

export const appCache = new BoundedTTLCache(1500);

// Periodic stale entry cleanup (unref so it never blocks graceful exit)
const pruneTimer = setInterval(() => {
  appCache.pruneExpired();
}, 30_000);
pruneTimer.unref();
