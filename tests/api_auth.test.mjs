import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ApiError, parseApiResponse } from '../src/api/client.ts';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 3500;
      srv.close(() => resolve(port));
    });
  });
}

async function startTestServer(envOverrides = {}, existingDataDir = null) {
  const tmpDir = existingDataDir || fs.mkdtempSync(path.join(os.tmpdir(), 'tc-api-test-'));
  const port = await getFreePort();
  const env = {
    ...process.env,
    PORT: String(port),
    TRUSTCHAIN_DATA_DIR: tmpDir,
    TRUSTCHAIN_QUIET_LOGS: 'true',
    DISABLE_HMR: 'true',
    NODE_ENV: 'production',
    ...envOverrides,
  };

  let stderrBuf = '';
  const proc = spawn(process.execPath, ['server.ts'], {
    cwd: process.cwd(),
    env,
    detached: true,
    stdio: ['ignore', 'ignore', 'pipe'],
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

  const baseUrl = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        ready = true;
        break;
      }
    } catch {
      // wait
    }
    await sleep(200);
  }
  if (!ready) {
    killGroup();
    if (!existingDataDir) fs.rmSync(tmpDir, { recursive: true, force: true });
    throw new Error(`Test server failed to start on port ${port}: ${stderrBuf}`);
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

test('Password-Free Public Hackathon Demo: Judges Can Run All Evaluations, Outcome Feedback, Config, Replay & Self-Tests Without Auth', async () => {
  const srv = await startTestServer();

  try {
    // 1. Health reports password-free public demo mode, attaches security headers, and never creates credential files
    const healthRes = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(healthRes.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(healthRes.headers.get('cache-control'), 'no-store');
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.data.demo_mode, 'public');
    assert.equal(healthJson.data.auth_required, false);
    assert.equal(fs.existsSync(path.join(srv.dataDir, 'operator_auth.json')), false);
    assert.equal(fs.existsSync(path.join(srv.dataDir, 'auth_credentials.json')), false);

    // Removed passphrase endpoints return 404
    for (const removedRoute of ['/api/access/setup', '/api/access/unlock', '/api/access/lock']) {
      const r = await fetch(`${srv.baseUrl}${removedRoute}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passphrase: 'ignored' }),
      });
      assert.equal(r.status, 404, `Legacy auth route ${removedRoute} must be removed`);
    }

    const metaRes = await fetch(`${srv.baseUrl}/api/meta`);
    assert.equal(metaRes.status, 200);

    // 2. Demo showcase, counterfactuals, robustness, and trace compare work openly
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

    // 3. Judges can evaluate custom synthetic cases, record outcome learning, update config, export/import, reset & run selftests with ZERO auth headers
    const jsonHeaders = { 'Content-Type': 'application/json' };

    const decideRes = await fetch(`${srv.baseUrl}/api/decide`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({
        case_id: 'JUDGE-SYNTH-001',
        observations: [
          { feature: 'credit_score', value: 735, source: 'credit_bureau', age_days: 3 },
          { feature: 'income_monthly', value: 8200, source: 'bank_statements', age_days: 4 },
          { feature: 'debt_ratio', value: 0.22, source: 'credit_bureau', age_days: 3 },
          { feature: 'requested_amount', value: 30000, source: 'applicant_self_report', age_days: 1 },
          { feature: 'employment_years', value: 7, source: 'applicant_self_report', age_days: 1 },
          { feature: 'prior_defaults', value: 0, source: 'credit_bureau', age_days: 3 },
          { feature: 'collateral_value', value: 50000, source: 'bank_statements', age_days: 4 },
          { feature: 'identity_verified', value: true, source: 'kyc_provider', age_days: 1 },
          { feature: 'sanctions_hit', value: false, source: 'kyc_provider', age_days: 1 },
        ],
        context: { product: 'SMB term loan', demo: true },
      }),
    });
    assert.equal(decideRes.status, 200);
    const decidedData = (await decideRes.json()).data;
    assert.equal(decidedData.trace.case_id, 'JUDGE-SYNTH-001');
    assert.equal(decidedData.trace.decision.action, 'APPROVE');

    const recOut = await fetch(`${srv.baseUrl}/api/cases/DEMO-001/outcome`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ actual_good: false, notes: 'judge public demo feedback' }),
    });
    assert.equal(recOut.status, 200);
    const recOutJson = (await recOut.json()).data;
    assert.equal(recOutJson.log_verify.ok, true);
    assert.equal(recOutJson.engine_version, 2);

    const dupOut = await fetch(`${srv.baseUrl}/api/cases/DEMO-001/outcome`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ actual_good: true, notes: 'duplicate attempt' }),
    });
    assert.equal(dupOut.status, 400);

    // Config validation & update without auth
    const badCfg = await fetch(`${srv.baseUrl}/api/config`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ config: { deny_thr: 0.9, approve_thr: 0.4 } }),
    });
    assert.equal(badCfg.status, 400);

    const goodCfg = await fetch(`${srv.baseUrl}/api/config`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ config: { approve_thr: 0.72 } }),
    });
    assert.equal(goodCfg.status, 200);
    assert.equal((await goodCfg.json()).data.config.approve_thr, 0.72);

    // Historical replay remains deterministic across model version evolution
    const [repCleanRes, repDemoRes] = await Promise.all([
      fetch(`${srv.baseUrl}/api/cases/CLEAN-001/replay`, { method: 'POST' }),
      fetch(`${srv.baseUrl}/api/cases/DEMO-001/replay`, { method: 'POST' }),
    ]);
    assert.equal(repCleanRes.status, 200);
    assert.equal(repDemoRes.status, 200);
    assert.equal((await repCleanRes.json()).data.ok, true);
    assert.equal((await repDemoRes.json()).data.ok, true);

    // Export, tamper rejection, reset, restore, and selftest without auth
    const expRes = await fetch(`${srv.baseUrl}/api/state/export`);
    assert.equal(expRes.status, 200);
    const expData = (await expRes.json()).data;
    assert.equal(expData.complete_backup.backup_format, 'trustchain.backup.v1');
    assert.equal(expData.complete_backup.audit_log_verified, true);

    const badBackup = structuredClone(expData.complete_backup);
    badBackup.audit_log[0].payload.tampered = true;
    const badImport = await fetch(`${srv.baseUrl}/api/state/import`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ state: badBackup }),
    });
    assert.equal(badImport.status, 400);

    const resetRes = await fetch(`${srv.baseUrl}/api/reset`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ keep_config: false }),
    });
    assert.equal(resetRes.status, 200);

    const goodImport = await fetch(`${srv.baseUrl}/api/state/import`, {
      method: 'POST',
      headers: jsonHeaders,
      body: JSON.stringify({ state: expData.complete_backup }),
    });
    assert.equal(goodImport.status, 200);
    const importMeta = (await goodImport.json()).data;
    assert.equal(importMeta.restore_report.mode, 'COMPLETE_BACKUP');
    assert.equal(importMeta.restore_report.audit_log_restored, true);
    assert.equal(importMeta.engine_version, 2);

    const selfTestRes = await fetch(`${srv.baseUrl}/api/selftest`, {
      method: 'POST',
    });
    assert.equal(selfTestRes.status, 200);
    const selfTestJson = await selfTestRes.json();
    assert.equal(selfTestJson.data.ok, true);
    assert.equal(selfTestJson.data.tests_run, 16);
  } finally {
    srv.cleanup();
  }
});

test('Preserved Security Controls: Strict CORS, Proxy-Aware Rate Limiting, Input Validation, Simulation, Validation Lab & Persistence', async () => {
  const sharedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tc-restart-test-'));

  const srv1 = await startTestServer({}, sharedDir);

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

    // 2. Malformed JSON, unknown /api/*, invalid decide payload, and invalid outcome payload return 400/404
    const badJson = await fetch(`${srv1.baseUrl}/api/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);
    assert.equal((await badJson.json()).ok, false);

    const unknownApi = await fetch(`${srv1.baseUrl}/api/does-not-exist`);
    assert.equal(unknownApi.status, 404);
    assert.equal((await unknownApi.json()).ok, false);

    const invalidDecide = await fetch(`${srv1.baseUrl}/api/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ case_id: '', observations: 'not-an-array' }),
    });
    assert.equal(invalidDecide.status, 400);

    // 3. Demo + outcome validation + persistence (uses mutation rate limit 1 & 2 out of 3)
    const demoRes = await fetch(`${srv1.baseUrl}/api/demo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ case_id: 'DEMO-001' }),
    });
    assert.equal(demoRes.status, 200);

    const badOutcome = await fetch(`${srv1.baseUrl}/api/cases/DEMO-001/outcome`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actual_good: 'false' }),
    });
    assert.equal(badOutcome.status, 400);

    const goodOutcome = await fetch(`${srv1.baseUrl}/api/cases/DEMO-001/outcome`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actual_good: false, notes: 'defaulted pre-restart' }),
    });
    assert.equal(goodOutcome.status, 200);
  } finally {
    srv1.stopOnly();
  }

  // Restart with same data dir and verify state + model_registry + audit chain survived
  const srv2 = await startTestServer({}, sharedDir);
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

    // Verify simulate confusion_matrix + batch_progression determinism via HTTP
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

    // Scenario E non-destructive tamper probe & input shape hardening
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

    // Proxy X-Forwarded-For isolation with trust proxy enabled & array context rejection
    const arrCtxDecide = await fetch(`${srv2.baseUrl}/api/decide`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ case_id: 'BAD-CTX-1', observations: [], context: ['not-obj'] }),
    });
    assert.equal(arrCtxDecide.status, 400);

    const srvProxy = await startTestServer();
    try {
      // Built-in 15/min heavy-analytics limit triggers 429 on 16th request for IP1 while isolating IP2
      for (let i = 0; i < 15; i++) {
        const r = await fetch(`${srvProxy.baseUrl}/api/validation/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
          body: JSON.stringify({ seed: -1 }),
        });
        assert.equal(r.status, 400);
      }
      const rateLimited = await fetch(`${srvProxy.baseUrl}/api/validation/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.10' },
        body: JSON.stringify({ seed: -1 }),
      });
      assert.equal(rateLimited.status, 429);
      const otherIp = await fetch(`${srvProxy.baseUrl}/api/validation/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': '203.0.113.11' },
        body: JSON.stringify({ seed: -1 }),
      });
      assert.equal(otherIp.status, 400);
    } finally {
      srvProxy.cleanup();
    }
  } finally {
    srv2.cleanup();
  }
});

test('Zero-Config Native Production Startup (`node server.ts` using default os.tmpdir() storage): Serves dist/, Showcase & Password-Free Mutations', async () => {
  const port = 3400 + Math.floor(Math.random() * 400);
  const distIndexPath = path.resolve(process.cwd(), 'dist', 'index.html');
  const hasDist = fs.existsSync(distIndexPath);
  const defaultTempDataDir = path.join(os.tmpdir(), 'trustchain_out');
  const env = { ...process.env };
  delete env.NODE_ENV;
  delete env.TRUSTCHAIN_DATA_DIR;
  env.PORT = String(port);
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
    assert.equal(healthJson.data.auth_required, false);
    assert.equal(healthJson.data.demo_mode, 'public');
    assert.equal(healthJson.data.python_available, true);
    assert.equal(healthJson.data.backend_ready, true);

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

    // Judge records outcome feedback on DEMO-001 without any password
    const outRes = await fetch(`${baseUrl}/api/cases/DEMO-001/outcome`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actual_good: false, notes: 'public prod check' }),
    });
    assert.equal(outRes.status, 200);
    const outJson = await outRes.json();
    assert.equal(outJson.data.engine_version, 2);

    // Reset default temp storage cleanly after zero-config test
    const resetRes = await fetch(`${baseUrl}/api/reset`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keep_config: false }),
    });
    assert.equal(resetRes.status, 200);
    assert.equal(fs.existsSync(defaultTempDataDir), true);

    const proxyCors = await fetch(`${baseUrl}/api/health`, {
      headers: {
        Origin: 'https://ais-pre-example.asia-northeast1.run.app',
        'X-Forwarded-Host': 'ais-pre-example.asia-northeast1.run.app',
      },
    });
    assert.equal(proxyCors.status, 200);
  } finally {
    killGroup();
  }
});

test('Missing Python Runtime Does Not Crash Express: Returns Degraded /api/health and Structured 503 JSON on /api/meta', async () => {
  const srv = await startTestServer({ PYTHON_BIN: '/nonexistent/python3-missing' });
  try {
    const healthRes = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.data.status, 'degraded');
    assert.equal(healthJson.data.python_available, false);
    assert.equal(healthJson.data.backend_ready, false);
    assert.match(healthJson.data.python_error, /Python 3 runtime is not available/i);

    const metaRes = await fetch(`${srv.baseUrl}/api/meta`);
    assert.equal(metaRes.status, 503);
    const metaJson = await metaRes.json();
    assert.equal(metaJson.ok, false);
    assert.equal(metaJson.code, 'PYTHON_BRIDGE_UNAVAILABLE');
    assert.match(metaJson.error, /Python 3 runtime is not available/i);

    const showcaseRes = await fetch(`${srv.baseUrl}/api/demo/showcase`, { method: 'POST' });
    assert.equal(showcaseRes.status, 503);
    const showcaseJson = await showcaseRes.json();
    assert.equal(showcaseJson.ok, false);
    assert.equal(showcaseJson.code, 'PYTHON_BRIDGE_UNAVAILABLE');

    // Express process stays healthy after failed bridge calls
    const healthAfter = await fetch(`${srv.baseUrl}/api/health`);
    assert.equal(healthAfter.status, 200);
  } finally {
    srv.cleanup();
  }
});

test('Frontend API Client Safely Handles 503 Service Unavailable, HTML Gateway Errors & Static SPA Fallbacks', () => {
  assert.throws(
    () =>
      parseApiResponse('/api/meta', {
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        contentType: 'text/plain',
        rawText: 'Service Unavailable',
      }),
    (err) =>
      err instanceof ApiError &&
      err.status === 503 &&
      err.code === 'BACKEND_UNAVAILABLE' &&
      err.endpoint === '/api/meta' &&
      /HTTP 503 Service Unavailable at \/api\/meta/.test(err.message) &&
      !/Unexpected token/.test(err.message)
  );

  assert.throws(
    () =>
      parseApiResponse('/api/health', {
        ok: false,
        status: 502,
        statusText: 'Bad Gateway',
        contentType: 'text/html',
        rawText: '<html><head><title>502</title></head><body><h1>502 Bad Gateway</h1></body></html>',
      }),
    (err) =>
      err instanceof ApiError &&
      err.status === 502 &&
      err.code === 'HTTP_ERROR' &&
      /HTTP 502 Bad Gateway at \/api\/health/.test(err.message) &&
      !/<html>/.test(err.message)
  );

  assert.throws(
    () =>
      parseApiResponse('/api/meta', {
        ok: true,
        status: 200,
        statusText: 'OK',
        contentType: 'text/html',
        rawText: '<!doctype html><html><body><div id="root"></div></body></html>',
      }),
    (err) =>
      err instanceof ApiError &&
      err.status === 200 &&
      err.code === 'NON_JSON_RESPONSE' &&
      /Expected JSON response from \/api\/meta/.test(err.message)
  );

  const valid = parseApiResponse('/api/health', {
    ok: true,
    status: 200,
    statusText: 'OK',
    contentType: 'application/json',
    rawText: JSON.stringify({ ok: true, data: { status: 'ok' } }),
  });
  assert.deepEqual(valid, { status: 'ok' });
});
