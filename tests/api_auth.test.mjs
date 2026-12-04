import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function startTestServer(envOverrides = {}, existingDataDir = null) {
  const tmpDir = existingDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'tc-api-test-'));
  const port = 3200 + Math.floor(Math.random() * 600);
  const env = {
    ...process.env,
    PORT: String(port),
    TRUSTCHAIN_DATA_DIR: tmpDir,
    TRUSTCHAIN_QUIET_LOGS: 'true',
    DISABLE_HMR: 'true',
    NODE_ENV: 'production',
    ...envOverrides,
  };

  const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');
  const proc = spawn(tsxBin, ['server.ts'], {
    cwd: process.cwd(),
    env,
    detached: true,
    stdio: 'ignore',
  });

  const killGroup = () => {
    try {
      if (proc.pid) process.kill(-proc.pid, 'SIGKILL');
    } catch {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  };

  const baseUrl = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {
      // wait
    }
    await sleep(250);
  }
  if (!ready) {
    killGroup();
    if (!existingDataDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    throw new Error('Test server failed to start');
  }

  return {
    baseUrl,
    dataDir: tmpDir,
    stopOnly: () => killGroup(),
    cleanup: () => {
      killGroup();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('Zero Startup Password Wall: Public/Demo Endpoints Work Openly While Privileged Mutations Require Operator Bearer Auth', async () => {
  const srv = await startTestServer();

  try {
    // 1. Health & meta succeed with zero startup lock and security headers attached
    const healthRes = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('cache-control'), 'no-store');
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.data.auth_required, false);
    assert.equal(healthJson.data.operator_protection, true);
    assert.equal(healthJson.data.operator_setup_required, true);
    assert.equal(
      fs.existsSync(path.join(srv.dataDir, 'auth_credentials.json')),
      false,
      'Server must never auto-create auth_credentials.json'
    );

    const metaRes = await fetch(`${srv.baseUrl}/api/meta`);
    assert.equal(metaRes.status, 200);

    // 2. Demo showcase, counterfactuals, robustness, replay, and compare work without auth
    const showcaseRes = await fetch(`${srv.baseUrl}/api/demo/showcase`, { method: 'POST' });
    assert.equal(showcaseRes.status, 200);
    const showcaseData = (await showcaseRes.json()).data;
    assert.equal(showcaseData.cases.length, 3);

    const cfRes = await fetch(`${srv.baseUrl}/api/cases/DEMO-001/counterfactuals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ omit_sources: ['applicant_self_report'] }),
    });
    assert.equal(cfRes.status, 200);
    const cfData = (await cfRes.json()).data;
    assert.equal(cfData.original_trace_mutated, false);

    const robRes = await fetch(`${srv.baseUrl}/api/cases/DEMO-001/robustness`, { method: 'POST' });
    assert.equal(robRes.status, 200);
    const robData = (await robRes.json()).data;
    assert.ok(robData.perturbations_tested >= 7);

    const cmpRes = await fetch(`${srv.baseUrl}/api/cases/compare?case_a=CLEAN-001&case_b=SANC-002`);
    assert.equal(cmpRes.status, 200);
    const cmpData = (await cmpRes.json()).data;
    assert.equal(cmpData.case_a.action, 'APPROVE');
    assert.equal(cmpData.case_b.action, 'DENY');

    // 3. Unauthenticated privileged mutations must be rejected with 401
    const protectedCalls = [
      ['/api/decide', { case_id: 'AUTH-TEST-1', observations: [] }],
      ['/api/cases/DEMO-001/outcome', { actual_good: false }],
      ['/api/config', { config: { approve_thr: 0.72 } }],
      ['/api/reset', { keep_config: false }],
      ['/api/state/import', { state: {} }],
      ['/api/selftest', {}],
    ];
    for (const [endpoint, payload] of protectedCalls) {
      const r = await fetch(`${srv.baseUrl}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(r.status, 401, `Expected 401 without token for ${endpoint}`);
    }

    // 4. Non-Bearer scheme returns 403; bogus Bearer returns 401
    const basicRes = await fetch(`${srv.baseUrl}/api/selftest`, {
      method: 'POST',
      headers: { Authorization: 'Basic dXNlcjpwYXNz' },
    });
    assert.equal(basicRes.status, 403);

    const bogusBearer = await fetch(`${srv.baseUrl}/api/selftest`, {
      method: 'POST',
      headers: { Authorization: 'Bearer fake.token' },
    });
    assert.equal(bogusBearer.status, 401);

    // 5. Claim one-time passphrase: reject short (<8), then configure and block second setup with 403
    const shortSetup = await fetch(`${srv.baseUrl}/api/access/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase: 'short' }),
    });
    assert.equal(shortSetup.status, 400);

    const goodSetup = await fetch(`${srv.baseUrl}/api/access/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase: 'hackathon-operator-key' }),
    });
    assert.equal(goodSetup.status, 200);
    const { token } = (await goodSetup.json()).data;
    assert.ok(typeof token === 'string' && token.includes('.'));

    const secondSetup = await fetch(`${srv.baseUrl}/api/access/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase: 'another-passphrase' }),
    });
    assert.equal(secondSetup.status, 403);

    // 6. Authenticated mutations succeed end-to-end (outcome -> export -> tamper reject -> reset -> restore -> selftest)
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    };
    const recOut = await fetch(`${srv.baseUrl}/api/cases/DEMO-001/outcome`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ actual_good: false, notes: 'operator verified default' }),
    });
    assert.equal(recOut.status, 200);
    const recOutJson = (await recOut.json()).data;
    assert.equal(recOutJson.log_verify.ok, true);
    assert.ok(recOutJson.log_verify.entries_count >= 6);

    const dupOut = await fetch(`${srv.baseUrl}/api/cases/DEMO-001/outcome`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ actual_good: true, notes: 'duplicate attempt' }),
    });
    assert.equal(dupOut.status, 400);

    const demoCaseRes = await fetch(`${srv.baseUrl}/api/cases/DEMO-001`);
    assert.equal(demoCaseRes.status, 200);
    const demoCaseJson = (await demoCaseRes.json()).data;
    assert.equal(demoCaseJson.engine_version, 2);
    assert.equal(demoCaseJson.log_verify.ok, true);
    assert.equal(demoCaseJson.log_verify.entries_count, recOutJson.log_verify.entries_count);

    const [repCleanRes, repDemoRes] = await Promise.all([
      fetch(`${srv.baseUrl}/api/cases/CLEAN-001/replay`, { method: 'POST' }),
      fetch(`${srv.baseUrl}/api/cases/DEMO-001/replay`, { method: 'POST' }),
    ]);
    assert.equal(repCleanRes.status, 200);
    assert.equal(repDemoRes.status, 200);
    assert.equal((await repCleanRes.json()).data.ok, true);
    assert.equal((await repDemoRes.json()).data.ok, true);

    const expRes = await fetch(`${srv.baseUrl}/api/state/export`);
    assert.equal(expRes.status, 200);
    const expData = (await expRes.json()).data;
    assert.equal(expData.complete_backup.backup_format, 'trustchain.backup.v1');
    assert.equal(expData.complete_backup.audit_log_verified, true);

    const badBackup = structuredClone(expData.complete_backup);
    badBackup.audit_log[0].payload.tampered = true;
    const badImport = await fetch(`${srv.baseUrl}/api/state/import`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ state: badBackup }),
    });
    assert.equal(badImport.status, 400);

    const resetRes = await fetch(`${srv.baseUrl}/api/reset`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ keep_config: false }),
    });
    assert.equal(resetRes.status, 200);

    const goodImport = await fetch(`${srv.baseUrl}/api/state/import`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ state: expData.complete_backup }),
    });
    assert.equal(goodImport.status, 200);
    const importMeta = (await goodImport.json()).data;
    assert.equal(importMeta.restore_report.mode, 'COMPLETE_BACKUP');
    assert.equal(importMeta.restore_report.audit_log_restored, true);
    assert.equal(importMeta.engine_version, 2);

    const selfTestRes = await fetch(`${srv.baseUrl}/api/selftest`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(selfTestRes.status, 200);
    const selfTestJson = await selfTestRes.json();
    assert.equal(selfTestJson.data.ok, true);
    assert.equal(selfTestJson.data.tests_run, 16);

    // 7. Locking revokes active token immediately
    const lockRes = await fetch(`${srv.baseUrl}/api/access/lock`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(lockRes.status, 200);
    const afterLock = await fetch(`${srv.baseUrl}/api/selftest`, {
      method: 'POST',
      headers: authHeaders,
    });
    assert.equal(afterLock.status, 401);
  } finally {
    srv.cleanup();
  }
});

test('Env-Configured Password Unlock, Strict CORS, Rate Limiting, Validation & Cross-Restart Persistence', async () => {
  const sharedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-restart-test-'));

  const srv1 = await startTestServer(
    {
      TRUSTCHAIN_ADMIN_PASSWORD: 'env-secret-passphrase',
      TRUSTCHAIN_SESSION_SECRET: 'deterministic-test-secret-for-restart',
      TRUSTCHAIN_AUTH_RATE_LIMIT: '3',
    },
    sharedDir
  );

  let operatorToken = '';
  try {
    // 1. CORS blocks untrusted foreign origin
    const badCors = await fetch(`${srv1.baseUrl}/api/meta`, {
      headers: { Origin: 'https://evil-attacker.example' },
    });
    assert.equal(badCors.status, 403);

    const goodCors = await fetch(`${srv1.baseUrl}/api/meta`, {
      headers: { Origin: 'http://localhost:3000' },
    });
    assert.equal(goodCors.status, 200);
    assert.equal(goodCors.headers.get('access-control-allow-origin'), 'http://localhost:3000');

    // 2. Setup rejected when env password is active; unlock validates credentials & rate limits brute force
    const envSetup = await fetch(`${srv1.baseUrl}/api/access/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase: 'override-attempt' }),
    });
    assert.equal(envSetup.status, 403);

    const wrongUnlock1 = await fetch(`${srv1.baseUrl}/api/access/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase: 'wrong-1' }),
    });
    assert.equal(wrongUnlock1.status, 401);

    const goodUnlock = await fetch(`${srv1.baseUrl}/api/access/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase: 'env-secret-passphrase' }),
    });
    assert.equal(goodUnlock.status, 200);
    operatorToken = (await goodUnlock.json()).data.token;

    // Next attempt hits rate limit (3rd used? wait: 1=envSetup(authRateLimit), 2=wrongUnlock1(authRateLimit), 3=goodUnlock(authRateLimit) -> 4th gets 429!)
    const rateLimited = await fetch(`${srv1.baseUrl}/api/access/unlock`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ passphrase: 'env-secret-passphrase' }),
    });
    assert.equal(rateLimited.status, 429);

    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${operatorToken}`,
    };

    // 3. Malformed JSON + unknown /api/* + invalid decide payload
    const badJson = await fetch(`${srv1.baseUrl}/api/decide`, {
      method: 'POST',
      headers: authHeaders,
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).ok, false);

    const unknownApi = await fetch(`${srv1.baseUrl}/api/does-not-exist`);
    assert.equal(unknownApi.status, 404);
    assert.equal((await unknownApi.json()).ok, false);

    const invalidDecide = await fetch(`${srv1.baseUrl}/api/decide`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ case_id: '', observations: 'not-an-array' }),
    });
    assert.equal(invalidDecide.status, 400);

    // 4. Demo + outcome validation + persistence
    const demoRes = await fetch(`${srv1.baseUrl}/api/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ case_id: 'DEMO-001' }),
    });
    assert.equal(demoRes.status, 200);

    const badOutcome = await fetch(`${srv1.baseUrl}/api/cases/DEMO-001/outcome`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ actual_good: 'false' }),
    });
    assert.equal(badOutcome.status, 400);

    const goodOutcome = await fetch(`${srv1.baseUrl}/api/cases/DEMO-001/outcome`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ actual_good: false, notes: 'defaulted pre-restart' }),
    });
    assert.equal(goodOutcome.status, 200);
  } finally {
    srv1.stopOnly();
  }

  // Restart with same data dir and verify state + model_registry + audit chain survived
  const srv2 = await startTestServer(
    {
      TRUSTCHAIN_ADMIN_PASSWORD: 'env-secret-passphrase',
      TRUSTCHAIN_SESSION_SECRET: 'deterministic-test-secret-for-restart',
    },
    sharedDir
  );
  try {
    const meta2 = await (await fetch(`${srv2.baseUrl}/api/meta`)).json();
    assert.equal(meta2.ok, true);
    assert.equal(meta2.data.engine_version, 2);
    assert.equal(meta2.data.cases.length, 1);
    assert.equal(meta2.data.cases[0].case_id, 'DEMO-001');
    assert.equal(meta2.data.cases[0].model_version, 1);
    assert.equal(meta2.data.cases[0].has_outcome, true);
    assert.equal(meta2.data.model_registry.length, 2);
    assert.equal(meta2.data.log_verify.ok, true);
    assert.equal(meta2.data.log_entries.length, 4);

    // Also verify simulate confusion_matrix + batch_progression determinism via HTTP
    const simRes = await fetch(`${srv2.baseUrl}/api/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ n: 40, seed: 7, batch: 10 }),
    });
    assert.equal(simRes.status, 200);
    const simJson = (await simRes.json()).data;
    assert.equal(simJson.n, 40);
    assert.ok(simJson.diagnostics.confusion_matrix);
    assert.ok(simJson.duration_ms > 0);
    assert.equal(simJson.batch_progression.length, 4);
    assert.equal(simJson.batch_progression[3].cases_processed, 40);

    const simRes2 = await fetch(`${srv2.baseUrl}/api/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ n: 40, seed: 7, batch: 10 }),
    });
    assert.equal(simRes2.status, 200);
    const simJson2 = (await simRes2.json()).data;
    assert.deepEqual(simJson2.overall, simJson.overall);
    assert.deepEqual(simJson2.batch_progression, simJson.batch_progression);

    const simCaseRes = await fetch(`${srv2.baseUrl}/api/simulate/cases/C00000`);
    assert.equal(simCaseRes.status, 200);
    const simCaseJson = (await simCaseRes.json()).data;
    assert.equal(simCaseJson.log_verify.ok, true);
    assert.ok(simCaseJson.log_verify.entries_count >= 1);

    // Isolated Real-World Validation Lab HTTP endpoints
    const valInspectRes = await fetch(`${srv2.baseUrl}/api/validation/inspect`);
    assert.equal(valInspectRes.status, 200);
    const valInspect = (await valInspectRes.json()).data;
    assert.equal(valInspect.inspection.rows_count, 30000);
    assert.equal(valInspect.inspection.columns_count, 25);
    assert.equal(valInspect.inspection.behavioral_features.length, 19);

    const badValSeed = await fetch(`${srv2.baseUrl}/api/validation/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ seed: -5 }),
    });
    assert.equal(badValSeed.status, 400);

    // 5. Scenario E non-destructive tamper probe & input shape hardening
    const cfArrGuard = await fetch(`${srv2.baseUrl}/api/cases/DEMO-001/counterfactuals`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ feature_overrides: ['bad'] }),
    });
    assert.equal(cfArrGuard.status, 400);

    const badJsonlVerify = await fetch(`${srv2.baseUrl}/api/verify-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonl_text: '{broken-json' }),
    });
    assert.equal(badJsonlVerify.status, 400);

    assert.ok(Array.isArray(meta2.data.log_jsonl_lines) && meta2.data.log_jsonl_lines.length >= 2);
    const cleanJsonlRes = await fetch(`${srv2.baseUrl}/api/verify-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonl_text: meta2.data.log_jsonl_lines.join('\n') }),
    });
    assert.equal(cleanJsonlRes.status, 200);
    assert.equal((await cleanJsonlRes.json()).data.ok, true);

    const clonedLines = [...meta2.data.log_jsonl_lines];
    const tamperedObj = JSON.parse(clonedLines[1]);
    tamperedObj.payload = { ...tamperedObj.payload, tampered_probe: true };
    clonedLines[1] = JSON.stringify(tamperedObj);
    const probeRes = await fetch(`${srv2.baseUrl}/api/verify-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonl_text: clonedLines.join('\n') }),
    });
    assert.equal(probeRes.status, 200);
    const probeJson = (await probeRes.json()).data;
    assert.equal(probeJson.ok, false);
    assert.equal(probeJson.first_bad_seq, tamperedObj.seq);

    const persistedCheck = await fetch(`${srv2.baseUrl}/api/verify-log`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(persistedCheck.status, 200);
    assert.equal((await persistedCheck.json()).data.ok, true);

    // 6. Proxy X-Forwarded-For isolation with trust proxy enabled & array context rejection
    const arrCtxDecide = await fetch(`${srv2.baseUrl}/api/decide`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${operatorToken}`,
      },
      body: JSON.stringify({ case_id: 'BAD-CTX-1', observations: [], context: ['not-obj'] }),
    });
    assert.equal(arrCtxDecide.status, 400);

    const srvProxy = await startTestServer({
      TRUSTCHAIN_ADMIN_PASSWORD: 'proxy-test-passphrase',
      TRUSTCHAIN_AUTH_RATE_LIMIT: '1',
    });
    try {
      const r1 = await fetch(`${srvProxy.baseUrl}/api/access/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
        body: JSON.stringify({ passphrase: 'wrong' }),
      });
      assert.equal(r1.status, 401);
      const r2 = await fetch(`${srvProxy.baseUrl}/api/access/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
        body: JSON.stringify({ passphrase: 'wrong' }),
      });
      assert.equal(r2.status, 429);
      const otherIp = await fetch(`${srvProxy.baseUrl}/api/access/unlock`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.11' },
        body: JSON.stringify({ passphrase: 'proxy-test-passphrase' }),
      });
      assert.equal(otherIp.status, 200);
    } finally {
      srvProxy.cleanup();
    }
  } finally {
    srv2.cleanup();
  }
});

test('Native Production Startup (`node server.ts` without tsx): Serves dist/, /api/health, /api/meta, /api/demo/showcase & Proxy CORS', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-node-prod-'));
  const port = 3400 + Math.floor(Math.random() * 400);
  const distIndexPath = path.resolve(process.cwd(), 'dist', 'index.html');
  const hasDist = fs.existsSync(distIndexPath);
  const env = { ...process.env };
  delete env.NODE_ENV;
  env.PORT = String(port);
  env.TRUSTCHAIN_DATA_DIR = tmpDir;
  env.TRUSTCHAIN_QUIET_LOGS = 'true';
  env.DISABLE_HMR = 'true';

  let stderrBuf = '';
  const proc = spawn(process.execPath, ['server.ts'], {
    cwd: process.cwd(),
    env,
    detached: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  proc.stderr.on('data', (d) => {
    stderrBuf += d.toString();
  });

  const killGroup = () => {
    try {
      if (proc.pid) process.kill(-proc.pid, 'SIGKILL');
    } catch {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
  };

  try {
    const baseUrl = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`${baseUrl}/api/health`);
        if (res.ok) {
          ready = true;
          break;
        }
      } catch {
        // wait
      }
      await sleep(250);
    }
    assert.equal(ready, true, `node server.ts failed to start cleanly. stderr: ${stderrBuf}`);

    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.data.status, 'ok');

    if (hasDist) {
      const rootRes = await fetch(`${baseUrl}/`);
      assert.equal(rootRes.status, 200);
      const html = await rootRes.text();
      assert.ok(html.includes('<div id="root"></div>'), 'Root / must serve compiled SPA HTML');

      const jsMatch = html.match(/src="(\/assets\/[^"]+\.js)"/);
      assert.ok(jsMatch, 'Built index.html must reference a compiled JS bundle');
      const assetRes = await fetch(`${baseUrl}${jsMatch[1]}`);
      assert.equal(assetRes.status, 200);
    }

    const metaRes = await fetch(`${baseUrl}/api/meta`);
    assert.equal(metaRes.status, 200);
    const metaJson = await metaRes.json();
    assert.equal(metaJson.ok, true);
    assert.equal(metaJson.data.log_verify.ok, true);

    const showcaseRes = await fetch(`${baseUrl}/api/demo/showcase`, { method: 'POST' });
    assert.equal(showcaseRes.status, 200);
    const showcaseJson = await showcaseRes.json();
    assert.equal(showcaseJson.ok, true);
    assert.equal(showcaseJson.data.cases.length, 3);

    const proxyCors = await fetch(`${baseUrl}/api/health`, {
      headers: {
        Origin: 'https://ais-pre-example.asia-northeast1.run.app',
        'X-Forwarded-Host': 'ais-pre-example.asia-northeast1.run.app',
      },
    });
    assert.equal(proxyCors.status, 200);
  } finally {
    killGroup();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
