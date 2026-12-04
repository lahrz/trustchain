import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import {
  OperatorAccessManager,
  SlidingWindowRateLimiter,
  createSecurityHeadersMiddleware,
  createStrictCorsMiddleware,
  createStructuredRequestLogger,
} from './server/security.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function resolveWritableDataDir(): string {
  const preferred = path.resolve(process.env.TRUSTCHAIN_DATA_DIR || path.join(__dirname, 'trustchain_out'));
  try {
    fs.mkdirSync(preferred, { recursive: true });
    fs.accessSync(preferred, fs.constants.R_OK | fs.constants.W_OK);
    return preferred;
  } catch {
    const fallback = path.join(os.tmpdir(), 'trustchain_out');
    fs.mkdirSync(fallback, { recursive: true });
    console.warn(`Preferred DATA_DIR (${preferred}) is not writable; falling back to ${fallback}`);
    return fallback;
  }
}

const DATA_DIR = resolveWritableDataDir();

interface PendingRequest {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

const HEAVY_BRIDGE_ACTIONS = new Set(['simulate', 'validation_run', 'selftest']);

class PythonBridge {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, PendingRequest>();
  private nextId = 1;

  isAlive(): boolean {
    return Boolean(this.proc && !this.proc.killed && this.proc.exitCode === null);
  }

  private ensureProcess(): ChildProcessWithoutNullStreams {
    if (this.proc && !this.proc.killed && this.proc.exitCode === null) {
      return this.proc;
    }

    const scriptPath = path.resolve(__dirname, 'server', 'python_bridge.py');
    const proc = spawn('python3', [scriptPath], {
      cwd: __dirname,
      env: { ...process.env, TRUSTCHAIN_DATA_DIR: DATA_DIR },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed) as { id?: number; ok?: boolean; data?: unknown; error?: string };
        const reqId = msg.id;
        if (typeof reqId === 'number' && this.pending.has(reqId)) {
          const item = this.pending.get(reqId)!;
          this.pending.delete(reqId);
          clearTimeout(item.timer);
          if (msg.ok) {
            item.resolve(msg.data);
          } else {
            item.reject(new Error(msg.error || 'Python bridge error'));
          }
        }
      } catch (err) {
        console.error('Failed to parse Python bridge output:', err);
      }
    });

    proc.stderr.on('data', (chunk) => {
      console.error('[python_bridge]', chunk.toString());
    });

    proc.on('exit', (code) => {
      for (const [, req] of this.pending) {
        clearTimeout(req.timer);
        req.reject(new Error(`Python bridge exited with code ${code}`));
      }
      this.pending.clear();
      this.proc = null;
    });

    this.proc = proc;
    return proc;
  }

  call<T = unknown>(action: string, params: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
    const proc = this.ensureProcess();
    const id = this.nextId++;
    const effectiveTimeout = timeoutMs ?? (HEAVY_BRIDGE_ACTIONS.has(action) ? 120_000 : 30_000);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`Python bridge action '${action}' timed out after ${effectiveTimeout}ms.`));
        }
      }, effectiveTimeout);
      timer.unref?.();

      this.pending.set(id, {
        resolve: (data) => resolve(data as T),
        reject,
        timer,
      });
      const payload = JSON.stringify({ id, action, params }) + '\n';
      proc.stdin.write(payload, (err) => {
        if (err) {
          clearTimeout(timer);
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }

  shutdown(): void {
    if (this.proc && !this.proc.killed) {
      try {
        this.proc.stdin.end();
        this.proc.kill('SIGTERM');
      } catch {
        // ignore shutdown errors
      }
      this.proc = null;
    }
  }
}

class ReadCache<T> {
  private value: T | null = null;
  private expiresAt = 0;
  private readonly ttlMs: number;
  public hits = 0;
  public misses = 0;

  constructor(ttlMs: number) {
    this.ttlMs = ttlMs;
  }

  get(): T | null {
    if (this.value !== null && Date.now() < this.expiresAt) {
      this.hits += 1;
      return this.value;
    }
    this.misses += 1;
    return null;
  }

  set(next: T): void {
    this.value = next;
    this.expiresAt = Date.now() + this.ttlMs;
  }

  invalidate(): void {
    this.value = null;
    this.expiresAt = 0;
  }
}

async function startServer() {
  const app = express();
  const bridge = new PythonBridge();
  const access = new OperatorAccessManager(DATA_DIR);
  const limiter = new SlidingWindowRateLimiter();
  const metaCache = new ReadCache<unknown>(5000);
  const startedAt = Date.now();

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(createSecurityHeadersMiddleware());
  app.use(createStrictCorsMiddleware());
  app.use(createStructuredRequestLogger());
  app.use(express.json({ limit: '10mb' }));
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  });

  const handle =
    (fn: (req: Request) => Promise<unknown>, invalidateCache = false) =>
    async (req: Request, res: Response) => {
      try {
        const data = await fn(req);
        if (invalidateCache) {
          metaCache.invalidate();
        }
        res.json({ ok: true, data });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unexpected server error';
        if (message.startsWith('FORBIDDEN_ALREADY_CONFIGURED:')) {
          res.status(403).json({ ok: false, error: message.replace('FORBIDDEN_ALREADY_CONFIGURED: ', '') });
          return;
        }
        if (message.startsWith('Unknown case_id:') || message.startsWith('Simulated case not found:')) {
          res.status(404).json({ ok: false, error: message });
          return;
        }
        res.status(400).json({ ok: false, error: message });
      }
    };

  const authRateLimit = limiter.middleware(
    'operator-auth',
    Number(process.env.TRUSTCHAIN_AUTH_RATE_LIMIT || 20),
    60_000
  );
  const simRateLimit = limiter.middleware(
    'simulation',
    Number(process.env.TRUSTCHAIN_SIM_RATE_LIMIT || 15),
    60_000
  );
  const apiBurstLimit = limiter.middleware(
    'api',
    Number(process.env.TRUSTCHAIN_API_RATE_LIMIT || 300),
    60_000
  );

  app.use('/api', apiBurstLimit);

  // Public Health & Access Discovery Endpoints (no secrets returned)
  app.get('/api/health', (req, res) => {
    const mem = process.memoryUsage();
    const status = access.getStatus(req);
    res.json({
      ok: true,
      data: {
        status: 'ok',
        auth_required: false,
        operator_protection: status.protection_enabled,
        operator_unlocked: status.unlocked,
        operator_setup_required: status.setup_required,
        bridge_alive: bridge.isAlive(),
        uptime_s: Math.round((Date.now() - startedAt) / 1000),
        memory_rss_mb: Math.round((mem.rss / (1024 * 1024)) * 10) / 10,
        cache: {
          meta_hits: metaCache.hits,
          meta_misses: metaCache.misses,
        },
      },
    });
  });

  app.get('/api/access/status', (req, res) => {
    res.json({ ok: true, data: access.getStatus(req) });
  });

  app.post('/api/access/setup', authRateLimit, (req, res) => {
    try {
      const passphrase = typeof req.body?.passphrase === 'string' ? req.body.passphrase : '';
      const token = access.setupPassphrase(passphrase);
      res.json({ ok: true, data: { token, expires_in_hint: 'session' } });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Setup failed';
      if (msg.startsWith('FORBIDDEN_ALREADY_CONFIGURED:')) {
        res.status(403).json({ ok: false, error: msg.replace('FORBIDDEN_ALREADY_CONFIGURED: ', '') });
        return;
      }
      res.status(400).json({ ok: false, error: msg });
    }
  });

  app.post('/api/access/unlock', authRateLimit, (req, res) => {
    if (!access.isConfigured()) {
      res.status(400).json({
        ok: false,
        code: 'OPERATOR_SETUP_REQUIRED',
        error: 'Operator passphrase is not yet configured. Use setup first.',
      });
      return;
    }
    const passphrase = typeof req.body?.passphrase === 'string' ? req.body.passphrase : '';
    const token = access.verifyAndUnlock(passphrase);
    if (!token) {
      res.status(401).json({
        ok: false,
        code: 'INVALID_CREDENTIALS',
        error: 'Invalid operator passphrase.',
      });
      return;
    }
    res.json({ ok: true, data: { token } });
  });

  app.post('/api/access/lock', (req, res) => {
    const token = access.extractBearerToken(req);
    if (token) access.revokeToken(token);
    res.json({ ok: true, data: { locked: true } });
  });

  // Public Read & Controlled Sandbox Showcase Endpoints
  app.get(
    '/api/meta',
    handle(async () => {
      const cached = metaCache.get();
      if (cached) return cached;
      const fresh = await bridge.call('get_meta');
      metaCache.set(fresh);
      return fresh;
    })
  );

  app.get(
    '/api/cases',
    handle((req) =>
      bridge.call('list_cases', {
        page: Number(req.query.page || 1),
        page_size: Number(req.query.page_size || 25),
        q: typeof req.query.q === 'string' ? req.query.q : '',
        action: typeof req.query.action === 'string' ? req.query.action : 'ALL',
        has_outcome: typeof req.query.has_outcome === 'string' ? req.query.has_outcome : 'ALL',
        has_conflict: typeof req.query.has_conflict === 'string' ? req.query.has_conflict : 'ALL',
      })
    )
  );

  // Register /api/cases/compare BEFORE /api/cases/:caseId
  app.get(
    '/api/cases/compare',
    handle((req) => {
      const caseA = typeof req.query.case_a === 'string' ? req.query.case_a.trim() : '';
      const caseB = typeof req.query.case_b === 'string' ? req.query.case_b.trim() : '';
      if (!caseA || !caseB) {
        throw new Error('Both case_a and case_b query parameters are required.');
      }
      return bridge.call('compare_cases', { case_a: caseA, case_b: caseB });
    })
  );

  app.get(
    '/api/cases/:caseId',
    handle((req) => bridge.call('get_case', { case_id: req.params.caseId }))
  );

  app.post(
    '/api/cases/:caseId/counterfactuals',
    handle((req) => {
      const overrides = req.body?.feature_overrides;
      if (overrides !== undefined && overrides !== null && (typeof overrides !== 'object' || Array.isArray(overrides))) {
        throw new Error('feature_overrides must be a JSON object.');
      }
      return bridge.call('counterfactuals', {
        case_id: req.params.caseId,
        omit_sources: Array.isArray(req.body?.omit_sources) ? req.body.omit_sources : null,
        feature_overrides: overrides ?? null,
        add_observations: Array.isArray(req.body?.add_observations) ? req.body.add_observations : null,
      });
    })
  );

  app.post(
    '/api/cases/:caseId/robustness',
    handle((req) => bridge.call('robustness', { case_id: req.params.caseId }))
  );

  app.post(
    '/api/cases/:caseId/replay',
    handle((req) => bridge.call('replay_check', { case_id: req.params.caseId }))
  );

  app.post(
    '/api/upstream',
    handle((req) =>
      bridge.call('upstream', {
        case_id: req.body?.case_id,
        node_id: req.body?.node_id,
        source: req.body?.source || 'engine',
      })
    )
  );

  app.post(
    '/api/demo',
    handle((req) => bridge.call('run_demo_case', { case_id: req.body?.case_id || 'DEMO-001' }), true)
  );

  app.post(
    '/api/demo/showcase',
    handle(() => bridge.call('seed_showcase_cases'), true)
  );

  app.post(
    '/api/world-case',
    handle((req) => bridge.call('generate_world_case', { seed: req.body?.seed ?? null }))
  );

  app.post(
    '/api/simulate',
    simRateLimit,
    handle(
      (req) =>
        bridge.call('simulate', {
          n: req.body?.n ?? 800,
          seed: req.body?.seed ?? 7,
          batch: req.body?.batch ?? 25,
        }),
      false
    )
  );

  app.get(
    '/api/simulate/cases/:caseId',
    handle((req) => bridge.call('get_sim_case', { case_id: req.params.caseId }))
  );

  app.post(
    '/api/verify-log',
    handle((req) => {
      const entries = req.body?.entries;
      const jsonlText = req.body?.jsonl_text;
      if (entries !== undefined && entries !== null && !Array.isArray(entries)) {
        throw new Error('entries must be an array of audit records.');
      }
      if (jsonlText !== undefined && jsonlText !== null && typeof jsonlText !== 'string') {
        throw new Error('jsonl_text must be a string.');
      }
      return bridge.call('verify_log', {
        entries: entries ?? null,
        jsonl_text: jsonlText ?? null,
      });
    })
  );

  app.get('/api/state/export', handle(() => bridge.call('export_state')));

  // Isolated Real-World Validation Lab Endpoints (never mutate TrustChainEngine)
  app.get('/api/validation/inspect', handle(() => bridge.call('validation_inspect')));

  app.post(
    '/api/validation/run',
    simRateLimit,
    handle((req) => {
      const rawSeed = req.body?.seed ?? 42;
      if (typeof rawSeed !== 'number' || !Number.isInteger(rawSeed) || rawSeed < 0 || rawSeed > 999999) {
        throw new Error('seed must be an integer between 0 and 999999.');
      }
      return bridge.call('validation_run', { seed: rawSeed });
    })
  );

  // Privileged Operator-Protected Mutating Endpoints
  app.post(
    '/api/decide',
    access.requireOperator,
    handle((req) => {
      if (typeof req.body?.case_id !== 'string' || !req.body.case_id.trim()) {
        throw new Error('case_id must be a non-empty string.');
      }
      if (!Array.isArray(req.body?.observations)) {
        throw new Error('observations must be an array.');
      }
      const ctx = req.body?.context;
      if (ctx !== undefined && ctx !== null && (typeof ctx !== 'object' || Array.isArray(ctx))) {
        throw new Error('context must be a JSON object.');
      }
      return bridge.call('decide', {
        case_id: req.body.case_id,
        observations: req.body.observations,
        context: ctx ?? {},
      });
    }, true)
  );

  app.post(
    '/api/cases/:caseId/outcome',
    access.requireOperator,
    handle((req) => {
      if (typeof req.body?.actual_good !== 'boolean') {
        throw new Error('actual_good must be explicitly provided as a boolean (true or false).');
      }
      return bridge.call('record_outcome', {
        case_id: req.params.caseId,
        actual_good: req.body.actual_good,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : '',
      });
    }, true)
  );

  app.post('/api/selftest', access.requireOperator, handle(() => bridge.call('selftest')));

  app.post(
    '/api/config',
    access.requireOperator,
    handle((req) => bridge.call('update_config', { cfg_dict: req.body?.config || {} }), true)
  );

  app.post(
    '/api/reset',
    access.requireOperator,
    handle((req) => bridge.call('reset_engine', { keep_config: Boolean(req.body?.keep_config) }), true)
  );

  app.post(
    '/api/state/import',
    access.requireOperator,
    handle(
      (req) =>
        bridge.call('import_state', {
          state: req.body?.state,
          audit_log_jsonl: req.body?.audit_log_jsonl ?? null,
        }),
      true
    )
  );

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API endpoint not found.' });
  });

  const distDir = path.resolve(__dirname, 'dist');
  const distIndex = path.join(distDir, 'index.html');
  const runningViaTsx =
    process.execArgv.some((arg) => arg.includes('tsx')) ||
    process.env.npm_lifecycle_event === 'dev';
  const isProd =
    process.env.NODE_ENV === 'production' ||
    (process.env.NODE_ENV !== 'development' && !runningViaTsx && fs.existsSync(distIndex));

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      if (fs.existsSync(distIndex)) {
        res.sendFile(distIndex);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const parsedPort = Number(process.env.PORT || 3000);
  const port = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3000;
  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`TrustChain AI server running on http://0.0.0.0:${port} (${isProd ? 'production' : 'development'})`);
  });

  const shutdown = () => {
    bridge.shutdown();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
