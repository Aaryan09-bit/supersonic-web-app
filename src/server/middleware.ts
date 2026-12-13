import type { Request, Response, NextFunction } from 'express';
import { monitorEventLoopDelay } from 'node:perf_hooks';

// Monitor Node.js event loop lag continuously with zero heavy overhead
const eventLoopMonitor = monitorEventLoopDelay({ resolution: 20 });
eventLoopMonitor.enable();

export interface ServerMetrics {
  startedAt: number;
  inFlightRequests: number;
  peakInFlightRequests: number;
  totalRequests: number;
  totalErrors5xx: number;
  rateLimitedCount: number;
  overloadShedCount: number;
  timeoutCount: number;
}

export const serverMetrics: ServerMetrics = {
  startedAt: Date.now(),
  inFlightRequests: 0,
  peakInFlightRequests: 0,
  totalRequests: 0,
  totalErrors5xx: 0,
  rateLimitedCount: 0,
  overloadShedCount: 0,
  timeoutCount: 0,
};

export function getEventLoopLagMs() {
  return {
    meanMs: Number((eventLoopMonitor.mean / 1e6).toFixed(2)),
    p95Ms: Number((eventLoopMonitor.percentile(95) / 1e6).toFixed(2)),
    maxMs: Number((eventLoopMonitor.max / 1e6).toFixed(2)),
  };
}

/**
 * Tracks active in-flight requests and guards against catastrophic overload.
 * Allows graceful 503 degradation with Retry-After instead of OOM crash.
 */
export function overloadGuardMiddleware(
  maxConcurrentRequests = Number(process.env.MAX_CONCURRENT_REQUESTS || 1200),
  maxHeapMb = Number(process.env.MAX_HEAP_MB || 2048)
) {
  return (req: Request, res: Response, next: NextFunction) => {
    // Never shed health checks
    if (req.path === '/health' || req.path === '/metrics') {
      next();
      return;
    }

    const heapMb = process.memoryUsage().heapUsed / (1024 * 1024);
    if (
      serverMetrics.inFlightRequests >= maxConcurrentRequests ||
      heapMb >= maxHeapMb
    ) {
      serverMetrics.overloadShedCount++;
      res.setHeader('Retry-After', '2');
      res.status(503).json({
        error:
          'Server is currently experiencing peak load. Your request was not lost—please retry in a moment.',
        retryable: true,
      });
      return;
    }

    serverMetrics.inFlightRequests++;
    serverMetrics.totalRequests++;
    if (serverMetrics.inFlightRequests > serverMetrics.peakInFlightRequests) {
      serverMetrics.peakInFlightRequests = serverMetrics.inFlightRequests;
    }

    let decremented = false;
    const done = () => {
      if (decremented) return;
      decremented = true;
      serverMetrics.inFlightRequests = Math.max(0, serverMetrics.inFlightRequests - 1);
      if (res.statusCode >= 500) {
        serverMetrics.totalErrors5xx++;
      }
    };

    res.on('finish', done);
    res.on('close', done);
    next();
  };
}

/**
 * Enforces per-request timeouts so hung clients/queries never leak sockets or memory.
 */
export function requestTimeoutMiddleware(defaultTimeoutMs = 25_000, uploadTimeoutMs = 120_000) {
  return (req: Request, res: Response, next: NextFunction) => {
    const isHeavyUpload = req.path.includes('extract-pdf') || req.path.includes('extract-text');
    const timeoutMs = isHeavyUpload ? uploadTimeoutMs : defaultTimeoutMs;

    const timer = setTimeout(() => {
      if (!res.headersSent) {
        serverMetrics.timeoutCount++;
        res.status(504).json({
          error: 'Request timed out while waiting for server processing. Please retry.',
          retryable: true,
        });
      }
    }, timeoutMs);
    timer.unref();

    const clear = () => clearTimeout(timer);
    res.on('finish', clear);
    res.on('close', clear);
    next();
  };
}

interface RateBucket {
  count: number;
  resetAt: number;
}

/**
 * Memory-bounded sliding/fixed window rate limiter keyed by authenticated user or client IP.
 * Protects against brute force and runaway clients while comfortably supporting 500+
 * legitimate students behind shared campus NAT IP addresses.
 */
export function createRateLimiter(options: {
  windowMs: number;
  maxRequests: number;
  keyGenerator?: (req: Request) => string;
  message?: string;
  onRateLimit?: (
    req: Request,
    info: { key: string; count: number; limit: number; retryAfterSeconds: number }
  ) => void;
}) {
  const buckets = new Map<string, RateBucket>();
  const { windowMs, maxRequests, keyGenerator, message, onRateLimit } = options;

  // Periodic cleanup prevents memory leaks from one-off client IPs
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [k, b] of buckets.entries()) {
      if (now >= b.resetAt) buckets.delete(k);
    }
  }, Math.max(15_000, windowMs));
  cleanup.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    if (process.env.DISABLE_RATE_LIMIT === 'true') {
      next();
      return;
    }

    const key = keyGenerator
      ? keyGenerator(req)
      : req.headers.authorization
      ? `tok:${req.headers.authorization.slice(-24)}`
      : `ip:${req.ip || req.socket.remoteAddress || 'unknown'}`;

    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      // Bound map size defensively
      if (buckets.size > 20_000) {
        const firstKey = buckets.keys().next().value;
        if (firstKey !== undefined) buckets.delete(firstKey);
      }
      bucket = { count: 1, resetAt: now + windowMs };
      buckets.set(key, bucket);
    } else {
      bucket.count++;
    }

    const remaining = Math.max(0, maxRequests - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > maxRequests) {
      serverMetrics.rateLimitedCount++;
      const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      if (onRateLimit) {
        try {
          onRateLimit(req, {
            key,
            count: bucket.count,
            limit: maxRequests,
            retryAfterSeconds: retryAfterSec,
          });
        } catch {
          // Never break rate-limit response if audit callback throws
        }
      }
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error:
          message ||
          'Too many requests. Please slow down and try again in a few seconds.',
        retryable: true,
        retryAfterSeconds: retryAfterSec,
      });
      return;
    }

    next();
  };
}
