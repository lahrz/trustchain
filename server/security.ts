import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

interface StoredAuthRecord {
  version: number;
  salt: string;
  hash: string;
  updated_at: string;
}

interface TokenPayload {
  role: 'operator';
  iat: number;
  exp: number;
  jti: string;
}

export interface AccessStatus {
  protection_enabled: boolean;
  configured_via: 'env' | 'file' | 'unset';
  setup_required: boolean;
  unlocked: boolean;
  protected_routes: string[];
  public_routes: string[];
}

export const PROTECTED_OPERATIONS = [
  'POST /api/decide',
  'POST /api/cases/:caseId/outcome',
  'POST /api/config',
  'POST /api/reset',
  'POST /api/state/import',
  'POST /api/selftest',
];

export const PUBLIC_AND_DEMO_OPERATIONS = [
  'GET /api/health',
  'GET /api/meta',
  'GET /api/cases',
  'GET /api/cases/compare',
  'GET /api/cases/:caseId',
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
  'GET /api/validation/inspect',
  'POST /api/validation/run',
];

function hashPassphrase(passphrase: string, saltHex: string): string {
  return crypto.scryptSync(passphrase, Buffer.from(saltHex, 'hex'), 64).toString('hex');
}

function constantTimeHexEqual(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length !== b.length || a.length === 0) return false;
  return crypto.timingSafeEqual(a, b);
}

export class OperatorAccessManager {
  private readonly authFilePath: string;
  private readonly signingSecret: Buffer;
  private readonly tokenTtlSeconds: number;
  private envRecord: { salt: string; hash: string } | null = null;
  private revokedTokenIds = new Map<string, number>();

  constructor(dataDir: string) {
    this.authFilePath = path.join(dataDir, 'operator_auth.json');
    const configuredSecret = (process.env.TRUSTCHAIN_SESSION_SECRET || '').trim();
    this.signingSecret = configuredSecret
      ? crypto.createHash('sha256').update(configuredSecret).digest()
      : crypto.randomBytes(32);
    this.tokenTtlSeconds = Math.max(300, Number(process.env.TRUSTCHAIN_TOKEN_TTL_SEC || 14400));

    const envPw = (process.env.TRUSTCHAIN_ADMIN_PASSWORD || '').trim();
    if (envPw.length > 0) {
      const salt = crypto.randomBytes(16).toString('hex');
      this.envRecord = { salt, hash: hashPassphrase(envPw, salt) };
    }
  }

  private readFileRecord(): StoredAuthRecord | null {
    if (!fs.existsSync(this.authFilePath)) return null;
    try {
      const raw = JSON.parse(fs.readFileSync(this.authFilePath, 'utf8')) as Partial<StoredAuthRecord>;
      if (typeof raw.salt === 'string' && typeof raw.hash === 'string' && raw.salt && raw.hash) {
        return {
          version: Number(raw.version || 1),
          salt: raw.salt,
          hash: raw.hash,
          updated_at: String(raw.updated_at || ''),
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  isConfigured(): boolean {
    return Boolean(this.envRecord || this.readFileRecord());
  }

  getConfiguredSource(): 'env' | 'file' | 'unset' {
    if (this.envRecord) return 'env';
    if (this.readFileRecord()) return 'file';
    return 'unset';
  }

  setupPassphrase(passphrase: string): string {
    if (this.envRecord) {
      throw new Error('FORBIDDEN_ALREADY_CONFIGURED: Operator passphrase is managed by server environment.');
    }
    if (this.readFileRecord()) {
      throw new Error('FORBIDDEN_ALREADY_CONFIGURED: Operator passphrase is already configured.');
    }
    if (typeof passphrase !== 'string' || passphrase.trim().length < 8) {
      throw new Error('Operator passphrase must be at least 8 characters long.');
    }
    const clean = passphrase.trim();
    const salt = crypto.randomBytes(16).toString('hex');
    const record: StoredAuthRecord = {
      version: 1,
      salt,
      hash: hashPassphrase(clean, salt),
      updated_at: new Date().toISOString(),
    };
    const dir = path.dirname(this.authFilePath);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.authFilePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.authFilePath);
    try {
      fs.chmodSync(this.authFilePath, 0o600);
    } catch {
      // ignore chmod failures on filesystems that don't support POSIX modes
    }
    return this.issueToken();
  }

  verifyAndUnlock(passphrase: string): string | null {
    if (typeof passphrase !== 'string' || !passphrase.trim()) return null;
    const clean = passphrase.trim();
    const record = this.envRecord || this.readFileRecord();
    if (!record) return null;
    const candidateHash = hashPassphrase(clean, record.salt);
    if (!constantTimeHexEqual(candidateHash, record.hash)) return null;
    return this.issueToken();
  }

  private issueToken(): string {
    const now = Math.floor(Date.now() / 1000);
    const payload: TokenPayload = {
      role: 'operator',
      iat: now,
      exp: now + this.tokenTtlSeconds,
      jti: crypto.randomBytes(12).toString('hex'),
    };
    const bodyB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sigB64 = crypto
      .createHmac('sha256', this.signingSecret)
      .update(bodyB64)
      .digest('base64url');
    return `${bodyB64}.${sigB64}`;
  }

  verifyToken(token: string): TokenPayload | null {
    if (!token || !token.includes('.')) return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [bodyB64, sigB64] = parts;
    const expectedSig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(bodyB64)
      .digest('base64url');
    const a = Buffer.from(sigB64, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    try {
      const payload = JSON.parse(Buffer.from(bodyB64, 'base64url').toString('utf8')) as TokenPayload;
      if (payload.role !== 'operator') return null;
      if (this.revokedTokenIds.has(payload.jti)) return null;
      const now = Math.floor(Date.now() / 1000);
      if (typeof payload.exp !== 'number' || payload.exp <= now) return null;
      return payload;
    } catch {
      return null;
    }
  }

  revokeToken(token: string): void {
    const verified = this.verifyToken(token);
    if (verified?.jti) {
      const now = Math.floor(Date.now() / 1000);
      if (this.revokedTokenIds.size > 500) {
        for (const [jti, exp] of this.revokedTokenIds.entries()) {
          if (exp <= now) this.revokedTokenIds.delete(jti);
        }
      }
      this.revokedTokenIds.set(verified.jti, verified.exp);
    }
  }

  extractBearerToken(req: Request): string | null {
    const auth = req.headers.authorization;
    if (!auth || typeof auth !== 'string') return null;
    const m = /^Bearer\s+(.+)$/i.exec(auth.trim());
    return m ? m[1].trim() : null;
  }

  getStatus(req?: Request): AccessStatus {
    const src = this.getConfiguredSource();
    const token = req ? this.extractBearerToken(req) : null;
    const unlocked = Boolean(token && this.verifyToken(token));
    return {
      protection_enabled: true,
      configured_via: src,
      setup_required: src === 'unset',
      unlocked,
      protected_routes: PROTECTED_OPERATIONS,
      public_routes: PUBLIC_AND_DEMO_OPERATIONS,
    };
  }

  requireOperator = (req: Request, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader) {
      res.status(401).json({
        ok: false,
        code: this.isConfigured() ? 'OPERATOR_AUTH_REQUIRED' : 'OPERATOR_SETUP_REQUIRED',
        error: this.isConfigured()
          ? 'Operator authorization token required for this state-mutating action. Unlock Operator Access and retry.'
          : 'Operator access has not been claimed yet. Set a one-time operator passphrase to enable privileged actions.',
      });
      return;
    }
    const token = this.extractBearerToken(req);
    if (!token) {
      res.status(403).json({
        ok: false,
        code: 'INVALID_AUTH_SCHEME',
        error: 'Authorization header must use Bearer token authentication.',
      });
      return;
    }
    const payload = this.verifyToken(token);
    if (!payload) {
      res.status(401).json({
        ok: false,
        code: 'INVALID_OR_EXPIRED_TOKEN',
        error: 'Operator access token is invalid or expired. Unlock Operator Access again.',
      });
      return;
    }
    next();
  };
}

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
  const addCandidate = (raw?: string) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed || trimmed === 'MY_APP_URL') return;
    try {
      const u = new URL(trimmed);
      allowed.add(u.origin);
    } catch {
      // ignore invalid URLs
    }
  };
  addCandidate(process.env.APP_URL);
  const extra = (process.env.TRUSTCHAIN_ALLOWED_ORIGINS || '').split(',');
  for (const item of extra) addCandidate(item);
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
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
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
