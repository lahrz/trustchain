import type { NextFunction, Request, Response } from 'express';

export const PUBLIC_DEMO_OPERATIONS = [
  'GET /api/health',
  'GET /api/meta',
  'GET /api/cases',
  'GET /api/cases/compare',
  'GET /api/cases/:caseId',
  'POST /api/decide',
  'POST /api/cases/:caseId/outcome',
  'POST /api/cases/:caseId/counterfactuals',
  'POST /api/cases/:caseId/robustness',
  'POST /api/cases/:caseId/replay',
  'POST /api/upstream',
  'POST /api/demo',
  'POST /api/demo/showcase',
  'POST /api/world-case',
  'POST /api/simulate',
  'GET /api/simulate/cases/:caseId',
  'POST /api/verify-log',
  'GET /api/state/export',
  'POST /api/state/import',
  'POST /api/config',
  'POST /api/reset',
  'POST /api/selftest',
  'GET /api/validation/inspect',
  'POST /api/validation/run',
];

export function createSecurityHeadersMiddleware() {
  return (req: Request, res: Response, next: NextFunction): void => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  };
}

function buildAllowedOrigins(): Set<string> {
  const allowed = new Set<string>([
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'https://localhost:3000',
  ]);
  const appUrl = (process.env.APP_URL || '').trim();
  if (appUrl && appUrl !== 'MY_APP_URL') {
    try {
      allowed.add(new URL(appUrl).origin);
    } catch {
      // ignore invalid URLs
    }
  }
  return allowed;
}

export function createStrictCorsMiddleware() {
  const allowedOrigins = buildAllowedOrigins();
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.path.startsWith('/api/')) {
      next();
      return;
    }
    const origin = req.headers.origin;
    if (!origin) {
      next();
      return;
    }

    const hostCandidates = [req.headers.host, req.headers['x-forwarded-host']]
      .flatMap((v) => (typeof v === 'string' ? v.split(',') : Array.isArray(v) ? v : []))
      .map((v) => v.trim())
      .filter(Boolean);
    let isSameHostOrigin = false;
    if (hostCandidates.length > 0) {
      try {
        const parsed = new URL(origin);
        isSameHostOrigin = hostCandidates.includes(parsed.host);
      } catch {
        isSameHostOrigin = false;
      }
    }

    if (!isSameHostOrigin && !allowedOrigins.has(origin)) {
      res.status(403).json({
        ok: false,
        code: 'CORS_ORIGIN_DENIED',
        error: 'Cross-origin API request denied by CORS policy.',
      });
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

export class SlidingWindowRateLimiter {
  private buckets = new Map<string, number[]>();
  private opsSincePrune = 0;
  private static readonly MAX_BUCKETS = 10_000;

  private pruneExpired(cutoff: number): void {
    for (const [k, timestamps] of this.buckets.entries()) {
      const latest = timestamps[timestamps.length - 1];
      if (latest === undefined || latest <= cutoff) {
        this.buckets.delete(k);
      }
    }
    if (this.buckets.size > SlidingWindowRateLimiter.MAX_BUCKETS) {
      const excess = this.buckets.size - SlidingWindowRateLimiter.MAX_BUCKETS;
      let removed = 0;
      for (const k of this.buckets.keys()) {
        this.buckets.delete(k);
        removed += 1;
        if (removed >= excess) break;
      }
    }
  }

  consume(key: string, limit: number, windowMs: number): { allowed: boolean; remaining: number; retryAfterSec: number } {
    const now = Date.now();
    const cutoff = now - windowMs;
    this.opsSincePrune += 1;
    if (this.opsSincePrune >= 200 || this.buckets.size >= 1000) {
      this.opsSincePrune = 0;
      this.pruneExpired(cutoff);
    }

    const arr = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (arr.length >= limit) {
      const oldest = arr[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      this.buckets.set(key, arr);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    arr.push(now);
    this.buckets.set(key, arr);
    return { allowed: true, remaining: Math.max(0, limit - arr.length), retryAfterSec: 0 };
  }

  middleware(bucketName: string, limit: number, windowMs: number) {
    return (req: Request, res: Response, next: NextFunction): void => {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const result = this.consume(`${bucketName}:${ip}`, limit, windowMs);
      res.setHeader('X-RateLimit-Limit', String(limit));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      if (!result.allowed) {
        res.setHeader('Retry-After', String(result.retryAfterSec));
        res.status(429).json({
          ok: false,
          code: 'RATE_LIMIT_EXCEEDED',
          error: `Rate limit exceeded for ${bucketName}. Retry in ${result.retryAfterSec}s.`,
        });
        return;
      }
      next();
    };
  }
}

export function createStructuredRequestLogger() {
  const silent = process.env.TRUSTCHAIN_QUIET_LOGS === 'true';
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.path.startsWith('/api/') || silent) {
      next();
      return;
    }
    const start = process.hrtime.bigint();
    res.on('finish', () => {
      const durMs = Number(process.hrtime.bigint() - start) / 1e6;
      const entry = {
        ts: new Date().toISOString(),
        method: req.method,
        path: req.path,
        status: res.statusCode,
        duration_ms: Math.round(durMs * 10) / 10,
      };
      console.log(JSON.stringify(entry));
    });
    next();
  };
}
