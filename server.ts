import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(process.env.TRUSTCHAIN_DATA_DIR || path.join(__dirname, 'trustchain_out'));

interface PendingRequest {
  resolve: (data: unknown) => void;
  reject: (err: Error) => void;
}

class PythonBridge {
  private proc: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<number, PendingRequest>();
  private nextId = 1;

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
        req.reject(new Error(`Python bridge exited with code ${code}`));
      }
      this.pending.clear();
      this.proc = null;
    });

    this.proc = proc;
    return proc;
  }

  call<T = unknown>(action: string, params: Record<string, unknown> = {}): Promise<T> {
    const proc = this.ensureProcess();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: (data) => resolve(data as T),
        reject,
      });
      const payload = JSON.stringify({ id, action, params }) + '\n';
      proc.stdin.write(payload, (err) => {
        if (err) {
          this.pending.delete(id);
          reject(err);
        }
      });
    });
  }
}

async function startServer() {
  const app = express();
  const bridge = new PythonBridge();

  app.use(express.json({ limit: '10mb' }));
  app.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ ok: false, error: 'Invalid JSON request body.' });
      return;
    }
    next(err);
  });

  const handle =
    (fn: (req: Request) => Promise<unknown>) =>
    async (req: Request, res: Response) => {
      try {
        const data = await fn(req);
        res.json({ ok: true, data });
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Unexpected server error';
        res.status(400).json({ ok: false, error: message });
      }
    };

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      data: {
        status: 'ok',
        auth_required: false,
      },
    });
  });

  app.get('/api/meta', handle(() => bridge.call('get_meta')));
  app.post(
    '/api/demo',
    handle((req) => bridge.call('run_demo_case', { case_id: req.body?.case_id || 'DEMO-001' }))
  );
  app.post(
    '/api/world-case',
    handle((req) => bridge.call('generate_world_case', { seed: req.body?.seed ?? null }))
  );
  app.post(
    '/api/decide',
    handle((req) => {
      if (typeof req.body?.case_id !== 'string' || !req.body.case_id.trim()) {
        throw new Error('case_id must be a non-empty string.');
      }
      if (!Array.isArray(req.body?.observations)) {
        throw new Error('observations must be an array.');
      }
      return bridge.call('decide', {
        case_id: req.body.case_id,
        observations: req.body.observations,
        context: req.body?.context && typeof req.body.context === 'object' ? req.body.context : {},
      });
    })
  );
  app.get(
    '/api/cases/:caseId',
    handle((req) => bridge.call('get_case', { case_id: req.params.caseId }))
  );
  app.post(
    '/api/cases/:caseId/outcome',
    handle((req) => {
      if (typeof req.body?.actual_good !== 'boolean') {
        throw new Error('actual_good must be explicitly provided as a boolean (true or false).');
      }
      return bridge.call('record_outcome', {
        case_id: req.params.caseId,
        actual_good: req.body.actual_good,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : '',
      });
    })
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
    '/api/simulate',
    handle((req) =>
      bridge.call('simulate', {
        n: req.body?.n ?? 800,
        seed: req.body?.seed ?? 7,
        batch: req.body?.batch ?? 25,
      })
    )
  );
  app.get(
    '/api/simulate/cases/:caseId',
    handle((req) => bridge.call('get_sim_case', { case_id: req.params.caseId }))
  );
  app.post(
    '/api/verify-log',
    handle((req) =>
      bridge.call('verify_log', {
        entries: req.body?.entries ?? null,
        jsonl_text: req.body?.jsonl_text ?? null,
      })
    )
  );
  app.get('/api/state/export', handle(() => bridge.call('export_state')));

  app.post('/api/selftest', handle(() => bridge.call('selftest')));
  app.post(
    '/api/config',
    handle((req) => bridge.call('update_config', { cfg_dict: req.body?.config || {} }))
  );
  app.post(
    '/api/reset',
    handle((req) => bridge.call('reset_engine', { keep_config: Boolean(req.body?.keep_config) }))
  );
  app.post(
    '/api/state/import',
    handle((req) =>
      bridge.call('import_state', {
        state: req.body?.state,
        audit_log_jsonl: req.body?.audit_log_jsonl ?? null,
      })
    )
  );

  app.all('/api/*', (_req, res) => {
    res.status(404).json({ ok: false, error: 'API endpoint not found.' });
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const idx = path.join(distDir, 'index.html');
      if (fs.existsSync(idx)) {
        res.sendFile(idx);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`TrustChain AI server running on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
